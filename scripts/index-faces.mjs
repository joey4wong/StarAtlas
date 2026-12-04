import fs from 'node:fs/promises';
import path from 'node:path';
import { Human } from '@vladmandic/human';
import { facePolicy } from './face-policy.mjs';

const LIBRARY_PATH = path.resolve('data/library.json');
const HIGH_CONFIDENCE = 0.62;
const REVIEW_THRESHOLD = 0.48;
const MAX_PER_RUN = Number(process.env.MAX_PER_RUN || 80);
const BADGER_APP = '5cbed6ac-a083-4e14-b191-b4ba07653de2';
const OD_API = 'https://my.microsoftpersonalcontent.com/_api/v2.0';

function encodeShareUrl(shareUrl) {
  const b64 = Buffer.from(shareUrl.trim(), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `u!${b64}`;
}

async function getBadgerToken() {
  const res = await fetch('https://api-badgerp.svc.ms/v1.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appId: BADGER_APP })
  });
  if (!res.ok) throw new Error(`Badger token error ${res.status}`);
  const j = await res.json();
  return j.token;
}

async function listUnindexedImages(shareUrl, existingPhotos, limit) {
  const tok = await getBadgerToken();
  const sid = encodeShareUrl(shareUrl);
  let url = `${OD_API}/shares/${sid}/driveItem/children?$top=200&$expand=thumbnails`;
  const pendingItems = [];
  while (url && pendingItems.length < limit) {
    const res = await fetch(url, {
      headers: { Authorization: `Badger ${tok}`, Prefer: 'autoredeem' }
    });
    if (!res.ok) throw new Error(`OneDrive API error ${res.status}`);
    const json = await res.json();
    for (const item of json.value || []) {
      if (
        item.file &&
        /\.(jpe?g|png|gif)$/i.test(item.name || '') &&
        !existingPhotos[item.id]
      ) {
        pendingItems.push(item);
        if (pendingItems.length >= limit) break;
      }
    }
    url = json['@odata.nextLink'] || null;
  }
  return pendingItems;
}

function cosineSimilarity(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) + 1e-8);
}

async function main() {
  const shareUrl = process.env.OD_LINK;
  if (!shareUrl) {
    console.error('Missing OD_LINK environment variable.');
    process.exit(1);
  }

  let lib = { people: [], photos: {}, pending: [], centroids: {} };
  try {
    const raw = await fs.readFile(LIBRARY_PATH, 'utf8');
    lib = JSON.parse(raw);
  } catch {}

  const human = new Human({
    modelBasePath: 'https://cdn.jsdelivr.net/npm/@vladmandic/human/models/',
    face: {
      enabled: true,
      detector: { rotation: true, maxDetected: 10 },
      mesh: { enabled: true },
      description: { enabled: true },
      emotion: { enabled: false }
    },
    body: { enabled: false },
    hand: { enabled: false },
    object: { enabled: false }
  });
  await human.load();

  const items = await listUnindexedImages(shareUrl, lib.photos, MAX_PER_RUN);
  console.log(`Found ${items.length} unindexed images to process.`);
  let processed = 0;
  let skippedMaleFaces = 0;
  let uncertainFaces = 0;

  for (const item of items) {
    const imgUrl = item.thumbnails?.[0]?.large?.url || item['@content.downloadUrl'];
    if (!imgUrl) continue;

    try {
      const imgRes = await fetch(imgUrl);
      if (!imgRes.ok) continue;
      const buf = Buffer.from(await imgRes.arrayBuffer());
      const tensor = human.tf.node.decodeImage(buf, 3);
      const result = await human.detect(tensor);
      human.tf.dispose(tensor);

      const matchedPeople = [];
      for (const face of result.face || []) {
        const policy = facePolicy(face);
        if (policy === 'skip') {
          skippedMaleFaces++;
          continue;
        }
        if (!face.embedding) continue;
        if (policy === 'review') uncertainFaces++;
        let bestId = null;
        let bestScore = 0;
        for (const [personId, vec] of Object.entries(policy === 'match' ? lib.centroids || {} : {})) {
          const sim = cosineSimilarity(face.embedding, vec);
          if (sim > bestScore) {
            bestScore = sim;
            bestId = personId;
          }
        }

        if (bestId && bestScore >= HIGH_CONFIDENCE) {
          if (!matchedPeople.includes(bestId)) matchedPeople.push(bestId);
        } else {
          lib.pending.push({
            id: `pend_${item.id}_${lib.pending.length}`,
            photoId: item.id,
            suggestedPersonId: bestScore >= REVIEW_THRESHOLD ? bestId : null,
            confidence: Number(bestScore.toFixed(2)),
            label: policy === 'review' ? 'Gender uncertain' : bestScore >= REVIEW_THRESHOLD ? 'Possible match' : 'Unidentified face',
            embedding: Array.from(face.embedding).map((v) => Number(v.toFixed(4)))
          });
        }
      }

      lib.photos[item.id] = {
        name: item.name,
        people: matchedPeople,
        tags: []
      };
      processed++;
    } catch (err) {
      console.warn(`Skipped ${item.name}:`, err.message);
    }
  }

  await fs.mkdir(path.dirname(LIBRARY_PATH), { recursive: true });
  await fs.writeFile(LIBRARY_PATH, JSON.stringify(lib, null, 2));
  console.log(`Indexed ${processed} new photos. Skipped ${skippedMaleFaces} confidently male faces; held ${uncertainFaces} uncertain faces for review. Total: ${Object.keys(lib.photos).length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
