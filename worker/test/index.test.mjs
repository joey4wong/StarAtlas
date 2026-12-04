import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { __test } from '../src/index.js';
test('validates box and embedding inputs', () => { assert.equal(__test.validBox([0, 1, 2, 3]), true); assert.equal(__test.validBox([0, 1, 0, 3]), false); assert.equal(__test.validEmbedding([0.1, -0.2]), true); assert.equal(__test.validEmbedding(['0.1']), false); });
test('calculates an embedding centroid', () => assert.deepEqual(__test.average([[1, 3], [3, 5]]), [2, 4]));
test('denies index data without OD_LINK and limits CORS', async () => { const env = { OD_LINK: 'secret', DB: {} }; const denied = await worker.fetch(new Request('https://worker.test/api/index-data'), env); assert.equal(denied.status, 401); const yes = await worker.fetch(new Request('https://worker.test/api/library', { method: 'OPTIONS', headers: { Origin: 'https://joey4wong.github.io' } }), env); assert.equal(yes.headers.get('Access-Control-Allow-Origin'), 'https://joey4wong.github.io'); const no = await worker.fetch(new Request('https://worker.test/api/library', { method: 'OPTIONS', headers: { Origin: 'https://other.test' } }), env); assert.equal(no.headers.get('Access-Control-Allow-Origin'), null); });
test('unknown routes expose no data', async () => { const response = await worker.fetch(new Request('https://worker.test/nope'), {}); assert.equal(response.status, 404); assert.deepEqual(await response.json(), { error: 'not_found' }); });
test('library follows its contract and never serializes embeddings', async () => {
  const db = { prepare(sql) { return { all: async () => sql.includes('FROM people') ? { results: [{ id: 'violet', name: 'Violet' }] } : sql.includes('FROM photos') ? { results: [{ id: 'p1', name: 'photo.jpg', tags_json: '[]' }] } : { results: [{ id: 'f1', photo_id: 'p1', person_id: null, suggested_person_id: 'violet', box_json: '[1,2,3,4]', confidence: 0.7, label: 'Possible match', embedding_json: '[99,100]' }] } }; } };
  const response = await worker.fetch(new Request('https://worker.test/api/library', { headers: { Authorization: 'Bearer secret' } }), { OD_LINK: 'secret', DB: db });
  const output = await response.json();
  assert.deepEqual(output, { people: [{ id: 'violet', name: 'Violet' }], photos: { p1: { name: 'photo.jpg', people: [], tags: [] } }, pending: [{ id: 'f1', photoId: 'p1', personId: null, suggestedPersonId: 'violet', box: [1, 2, 3, 4], confidence: 0.7, label: 'Possible match' }] });
  assert.equal(JSON.stringify(output).includes('embedding'), false);
});
test('OAuth start creates a state cookie and uses the configured callback', async () => {
  const response = await worker.fetch(new Request('https://worker.test/auth/start'), { GITHUB_CLIENT_ID: 'client', GITHUB_REDIRECT_URI: 'https://staratlas-api.joey4wong.workers.dev/auth/callback' });
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get('Location'));
  assert.equal(location.origin, 'https://github.com');
  assert.equal(location.searchParams.get('redirect_uri'), 'https://staratlas-api.joey4wong.workers.dev/auth/callback');
  assert.match(response.headers.get('Set-Cookie'), /HttpOnly; Secure; SameSite=Lax/);
  assert.equal(location.searchParams.get('state').length, 64);
});
