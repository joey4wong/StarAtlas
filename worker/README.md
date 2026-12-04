# StarAtlas Worker API

Run `wrangler d1 execute staratlas-faces --file=worker/schema.sql` before deployment. Set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_REDIRECT_URI` (the Worker `/auth/callback`) and `OD_LINK` as Worker secrets.

- `GET /auth/start` sets an HttpOnly, Secure, SameSite state cookie then redirects to GitHub.
- `GET /auth/callback` exchanges the code, allows only GitHub login `joey4wong`, stores a hashed 8-hour session in D1, then redirects to `https://joey4wong.github.io/StarAtlas/#session=...`.
- `GET /api/library`, Bearer `OD_LINK`: `{people, photos: {[id]: {name, people, tags}}, pending}`. `pending` includes face boxes and suggestions, never embeddings.
- `POST /api/label`, Bearer OAuth session: `{faceId, personId}`. `personId` must exist in `people`, or be `__skip__`; skipped faces are removed from `pending` and exemplars.
- `GET /api/index-data`, Bearer `OD_LINK`: `{indexedIds, exemplars:[{personId, embedding}]}`. Each embedding is the centroid of labeled server-side embeddings.
- `POST /api/index-batch`, Bearer `OD_LINK`: `{photos:[{id,name,people,faces:[{id,box:[x,y,w,h],embedding,personId,suggestedPersonId,confidence,label}]}]}`. This trusted endpoint stores index output only; no public endpoint extracts or returns embeddings.

CORS is emitted only for `https://joey4wong.github.io`.
