const ORIGIN = 'https://joey4wong.github.io';
const ID = /^[A-Za-z0-9_.!:-]{1,200}$/;
const MAX_BODY = 1_000_000, MAX_PHOTOS = 100, MAX_FACES = 1000, MAX_VECTOR = 1024;
const json = (request, body, status = 200, extra = {}) => new Response(body == null ? null : JSON.stringify(body), { status, headers: { ...(body == null ? {} : { 'Content-Type': 'application/json; charset=utf-8' }), ...(request.headers.get('Origin') === ORIGIN ? { 'Access-Control-Allow-Origin': ORIGIN, Vary: 'Origin' } : {}), ...extra } });
const error = (request, status, code) => json(request, { error: code }, status);
const cors = (request) => request.headers.get('Origin') === ORIGIN ? { 'Access-Control-Allow-Origin': ORIGIN, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' } : {};
const safeJson = (value, fallback) => { try { return JSON.parse(value ?? ''); } catch { return fallback; } };
const validId = (value) => typeof value === 'string' && ID.test(value);
const validBox = (value) => Array.isArray(value) && value.length === 4 && value.every((number) => Number.isFinite(number) && number >= 0) && value[2] > 0 && value[3] > 0;
const validEmbedding = (value) => Array.isArray(value) && value.length > 0 && value.length <= MAX_VECTOR && value.every((number) => Number.isFinite(number) && Math.abs(number) <= 1e6);
const token = () => { const b = new Uint8Array(32); crypto.getRandomValues(b); return [...b].map((n) => n.toString(16).padStart(2, '0')).join(''); };
async function hash(value) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)); return [...new Uint8Array(d)].map((n) => n.toString(16).padStart(2, '0')).join(''); }
function bearer(request) { const header = request.headers.get('Authorization') || ''; return header.startsWith('Bearer ') ? header.slice(7) : ''; }
async function indexer(request, env) { return Boolean(env.OD_LINK) && bearer(request) === env.OD_LINK; }
async function oauth(request, env) { const value = bearer(request); return value && value.length <= 200 ? env.DB.prepare('SELECT github_login FROM sessions WHERE token_hash=? AND expires_at>CURRENT_TIMESTAMP').bind(await hash(value)).first() : null; }
async function body(request) { const declared = Number(request.headers.get('Content-Length') || 0); if (declared > MAX_BODY) throw new Error('body_too_large'); const raw = await request.text(); if (raw.length > MAX_BODY) throw new Error('body_too_large'); try { return JSON.parse(raw); } catch { throw new Error('invalid_json'); } }
function cookies(request) { return Object.fromEntries((request.headers.get('Cookie') || '').split(/;\s*/).filter(Boolean).map((part) => { const i = part.indexOf('='); return i < 0 ? [part, ''] : [part.slice(0, i), decodeURIComponent(part.slice(i + 1))]; })); }
function callbackUrl(env) { return env.GITHUB_REDIRECT_URI || `${env.WORKER_ORIGIN || ''}/auth/callback`; }
function appUrl(env) { return `${env.STAR_ATLAS_ORIGIN || ORIGIN}/StarAtlas/`; }
async function authStart(request, env) {
  if (!env.GITHUB_CLIENT_ID || !callbackUrl(env)) return error(request, 500, 'oauth_not_configured');
  const state = token(), url = new URL('https://github.com/login/oauth/authorize');
  url.search = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, redirect_uri: callbackUrl(env), state, scope: 'read:user' }).toString();
  return new Response(null, { status: 302, headers: { Location: url.toString(), 'Set-Cookie': `star_atlas_oauth_state=${state}; HttpOnly; Secure; SameSite=Lax; Path=/auth/callback; Max-Age=600`, 'Cache-Control': 'no-store' } });
}
async function authCallback(request, env) {
  const url = new URL(request.url), queryState = url.searchParams.get('state'), code = url.searchParams.get('code');
  if (!queryState || !code || queryState !== cookies(request).star_atlas_oauth_state) return error(request, 400, 'invalid_oauth_state');
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return error(request, 500, 'oauth_not_configured');
  const exchange = await fetch('https://github.com/login/oauth/access_token', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: callbackUrl(env) }) });
  const access = await exchange.json(); if (!exchange.ok || !access.access_token) return error(request, 401, 'github_token_exchange_failed');
  const profileResponse = await fetch('https://api.github.com/user', { headers: { Authorization: `Bearer ${access.access_token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'staratlas-faces' } });
  const profile = await profileResponse.json(); if (!profileResponse.ok || profile.login !== (env.GITHUB_LOGIN || 'joey4wong')) return error(request, 403, 'github_account_not_allowed');
  const session = token(), expires = new Date(Date.now() + 8 * 3600e3).toISOString();
  await env.DB.prepare('INSERT INTO sessions (token_hash, github_login, expires_at) VALUES (?, ?, ?)').bind(await hash(session), profile.login, expires).run();
  return new Response(null, { status: 302, headers: { Location: `${appUrl(env)}#session=${encodeURIComponent(session)}`, 'Set-Cookie': 'star_atlas_oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/auth/callback; Max-Age=0', 'Cache-Control': 'no-store' } });
}
async function library(request, env) {
  if (!(await indexer(request, env))) return error(request, 401, 'unauthorized');
  const [people, photos, faces] = await Promise.all([env.DB.prepare('SELECT id,name FROM people ORDER BY name,id').all(), env.DB.prepare('SELECT id,name,tags_json FROM photos ORDER BY created_at,id').all(), env.DB.prepare("SELECT id,photo_id,person_id,suggested_person_id,box_json,confidence,label FROM faces WHERE label != 'skipped' ORDER BY created_at,id").all()]);
  const allFaces = faces.results.map((face) => ({ id: face.id, photoId: face.photo_id, personId: face.person_id, suggestedPersonId: face.suggested_person_id, box: safeJson(face.box_json, null), confidence: face.confidence, label: face.label }));
  const photoMap = Object.fromEntries(photos.results.map((photo) => [photo.id, { name: photo.name, people: [...new Set(allFaces.filter((face) => face.photoId === photo.id && face.personId).map((face) => face.personId))], tags: safeJson(photo.tags_json, []) }]));
  return json(request, { people: people.results, photos: photoMap, pending: allFaces.filter((face) => !face.personId) });
}
async function label(request, env) {
  if (!(await oauth(request, env))) return error(request, 401, 'oauth_session_required');
  let input; try { input = await body(request); } catch (e) { return error(request, e.message === 'body_too_large' ? 413 : 400, e.message); }
  if (!validId(input?.faceId) || (input.personId !== '__skip__' && !validId(input?.personId))) return error(request, 400, 'invalid_face_or_person_id');
  if (input.personId === '__skip__') { const out = await env.DB.prepare("UPDATE faces SET person_id=NULL,suggested_person_id=NULL,label='skipped',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(input.faceId).run(); return out.meta.changes ? json(request, { ok: true, faceId: input.faceId, personId: '__skip__' }) : error(request, 404, 'face_not_found'); }
  if (!(await env.DB.prepare('SELECT id FROM people WHERE id=?').bind(input.personId).first())) return error(request, 404, 'person_not_found');
  const out = await env.DB.prepare("UPDATE faces SET person_id=?,label='labeled',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(input.personId, input.faceId).run();
  return out.meta.changes ? json(request, { ok: true, faceId: input.faceId, personId: input.personId }) : error(request, 404, 'face_not_found');
}
function average(vectors) { const usable = vectors.filter(validEmbedding); if (!usable.length) return null; const n = usable[0].length, same = usable.filter((v) => v.length === n); return same.length ? same[0].map((_, i) => same.reduce((sum, v) => sum + v[i], 0) / same.length) : null; }
async function indexData(request, env) {
  if (!(await indexer(request, env))) return error(request, 401, 'unauthorized');
  const [photos, faces] = await Promise.all([env.DB.prepare('SELECT id FROM photos').all(), env.DB.prepare("SELECT person_id,embedding_json FROM faces WHERE person_id IS NOT NULL AND label='labeled' AND embedding_json IS NOT NULL").all()]);
  const groups = new Map(); for (const face of faces.results) groups.set(face.person_id, [...(groups.get(face.person_id) || []), safeJson(face.embedding_json, null)]);
  return json(request, { indexedIds: photos.results.map((photo) => photo.id), exemplars: [...groups].map(([personId, vectors]) => ({ personId, embedding: average(vectors) })).filter((item) => item.embedding) });
}
function validPhoto(photo) { return photo && validId(photo.id) && typeof photo.name === 'string' && photo.name.length > 0 && photo.name.length <= 500 && Array.isArray(photo.people) && photo.people.every(validId) && Array.isArray(photo.faces); }
function validFace(face) { return face && validId(face.id) && validBox(face.box) && validEmbedding(face.embedding) && (face.personId == null || validId(face.personId)) && (face.suggestedPersonId == null || validId(face.suggestedPersonId)) && Number.isFinite(face.confidence) && face.confidence >= 0 && face.confidence <= 1 && typeof face.label === 'string' && face.label.length <= 100; }
async function indexBatch(request, env) {
  if (!(await indexer(request, env))) return error(request, 401, 'unauthorized');
  let input; try { input = await body(request); } catch (e) { return error(request, e.message === 'body_too_large' ? 413 : 400, e.message); }
  const photos = input?.photos; if (!Array.isArray(photos) || photos.length > MAX_PHOTOS || !photos.every(validPhoto)) return error(request, 400, 'invalid_index_payload');
  const faceCount = photos.reduce((n, photo) => n + photo.faces.length, 0); if (faceCount > MAX_FACES) return error(request, 400, 'invalid_index_payload');
  const statements = [];
  for (const photo of photos) statements.push(env.DB.prepare('INSERT INTO photos (id,name,tags_json) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name').bind(photo.id, photo.name, '[]'));
  for (const photo of photos) for (const face of photo.faces) {
    if (!validFace(face)) return error(request, 400, 'invalid_index_payload');
    statements.push(env.DB.prepare("INSERT INTO faces (id,photo_id,person_id,suggested_person_id,box_json,embedding_json,label,confidence,results_json) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET photo_id=excluded.photo_id,person_id=excluded.person_id,suggested_person_id=excluded.suggested_person_id,box_json=excluded.box_json,embedding_json=excluded.embedding_json,label=excluded.label,confidence=excluded.confidence,results_json=excluded.results_json,updated_at=CURRENT_TIMESTAMP").bind(face.id, photo.id, face.personId || null, face.suggestedPersonId || null, JSON.stringify(face.box), JSON.stringify(face.embedding), face.label, face.confidence, JSON.stringify({ suggestedPersonId: face.suggestedPersonId || null, confidence: face.confidence, label: face.label })));
  }
  await env.DB.batch(statements); return json(request, { ok: true, photos: photos.length, faces: faceCount });
}
export default { async fetch(request, env) { const path = new URL(request.url).pathname; if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(request) }); try { if (request.method === 'GET' && path === '/auth/start') return authStart(request, env); if (request.method === 'GET' && path === '/auth/callback') return authCallback(request, env); if (request.method === 'GET' && path === '/api/library') return library(request, env); if (request.method === 'POST' && path === '/api/label') return label(request, env); if (request.method === 'GET' && path === '/api/index-data') return indexData(request, env); if (request.method === 'POST' && path === '/api/index-batch') return indexBatch(request, env); return error(request, 404, 'not_found'); } catch (e) { console.error(e); return error(request, 500, 'internal_error'); } } };
export const __test = { validBox, validEmbedding, average };
