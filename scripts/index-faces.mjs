import { Human } from '@vladmandic/human';
import { facePolicy } from './face-policy.mjs';

const MATCH_THRESHOLD = 0.72;
const REVIEW_THRESHOLD = 0.57;
const MAX_PER_RUN = Number(process.env.MAX_PER_RUN || 80);
const BADGER_APP = '5cbed6ac-a083-4e14-b191-b4ba07653de2';
const OD_API = 'https://my.microsoftpersonalcontent.com/_api/v2.0';
const API = process.env.STARATLAS_API;

function encodeShareUrl(shareUrl) {
  const b64 = Buffer.from(shareUrl.trim(), 'utf8').toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `u!${b64}`;
}

async function getBadgerToken() {
  const res = await fetch('https://api-badgerp.svc.ms/v1.0/token', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appId: BADGER_APP })
  });
  if (!res.ok) throw new Error(`Badger token error ${res.status}`);
  return (await res.json()).token;
}

async function api(path, shareUrl, body) {
  const res = await fetch(`${API}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${shareUrl}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  if (!res.ok) throw new Error(`StarAtlas API ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function listUnindexedImages(shareUrl, existingIds, limit) {
  const tok = await getBadgerToken();
  const sid = encodeShareUrl(shareUrl);
  let url = `${OD_API}/shares/${sid}/driveItem/children?$top=200&$expand=thumbnails`;
  const pendingItems = [];
  while (url && pendingItems.length < limit) {
    const res = await fetch(url, { headers: { Authorization: `Badger ${tok}`, Prefer: 'autoredeem' } });
    if (!res.ok) throw new Error(`OneDrive API error ${res.status}`);
    const json = await res.json();
    for (const item of json.value || []) {
      if (item.file && /\.(jpe?g|png|gif)$/i.test(item.name || '') && !existingIds.has(item.id)) {
        pendingItems.push(item);
        if (pendingItems.length >= limit) break;
      }
    }
    url = json['@odata.nextLink'] || null;
  }
  return pendingItems;
}

function cosineSimilarity(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) + 1e-8);
}

function bestMatch(embedding, exemplars) {
  let bestId = null, bestScore = 0;
  for (const sample of exemplars) {
    if (!Array.isArray(sample.embedding) || sample.embedding.length !== embedding.length) continue;
    const score = cosineSimilarity(embedding, sample.embedding);
    if (score > bestScore) { bestId = sample.personId; bestScore = score; }
  }
  return { bestId, bestScore };
}

async function main() {
  const shareUrl = process.env.OD_LINK;
  if (!shareUrl || !API) throw new Error('Missing OD_LINK or STARATLAS_API');
  const index = await api('/api/index-data', shareUrl);
  const existingIds = new Set(index.indexedIds || []);
  const exemplars = index.exemplars || [];
  const human = new Human({
    modelBasePath: 'https://cdn.jsdelivr.net/npm/@vladmandic/human/models/',
    face: { enabled: true, detector: { rotation: true, maxDetected: 10 },
      mesh: { enabled: true }, description: { enabled: true }, emotion: { enabled: false } },
    body: { enabled: false }, hand: { enabled: false }, object: { enabled: false }
  });
  await human.load();
  const items = await listUnindexedImages(shareUrl, existingIds, MAX_PER_RUN);
  console.log(`Processing ${items.length} unindexed images; ${exemplars.length} confirmed face samples.`);
  let processed = 0, skippedMaleFaces = 0;
  for (const item of items) {
    const imgUrl = item.thumbnails?.[0]?.large?.url || item['@content.downloadUrl'];
    if (!imgUrl) continue;
    try {
      const imgRes = await fetch(imgUrl);
      if (!imgRes.ok) throw new Error(`image HTTP ${imgRes.status}`);
      const tensor = human.tf.node.decodeImage(Buffer.from(await imgRes.arrayBuffer()), 3);
      let result;
      try { result = await human.detect(tensor); } finally { human.tf.dispose(tensor); }
      const faces = [], people = [];
      for (const [n, face] of (result.face || []).entries()) {
        const policy = facePolicy(face);
        if (policy === 'skip') { skippedMaleFaces++; continue; }
        if (!face.embedding) continue;
        const { bestId, bestScore } = policy === 'match'
          ? bestMatch(face.embedding, exemplars) : { bestId: null, bestScore: 0 };
        const personId = bestId && bestScore >= MATCH_THRESHOLD ? bestId : null;
        if (personId && !people.includes(personId)) people.push(personId);
        faces.push({
          id: `face_${item.id}_${n}`,
          box: face.boxRaw || null,
          embedding: Array.from(face.embedding).map((v) => Number(v.toFixed(4))),
          personId,
          suggestedPersonId: !personId && bestScore >= REVIEW_THRESHOLD ? bestId : null,
          confidence: Number(bestScore.toFixed(3)),
          label: policy === 'review' ? 'Needs review' : personId ? 'Matched' : bestId ? 'Possible match' : 'Unidentified face'
        });
      }
      await api('/api/index-batch', shareUrl, { photos: [{ id: item.id, name: item.name, people, faces }] });
      processed++;
    } catch (err) {
      console.warn(`Skipped an image: ${err.message}`);
    }
  }
  console.log(`Indexed ${processed} photos; skipped ${skippedMaleFaces} confidently male faces.`);
}

main().catch((err) => { console.error(err); process.exit(1); });
