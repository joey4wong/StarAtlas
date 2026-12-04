const STORAGE_KEYS = {
  theme: 'staratlas:theme',
  overrides: 'staratlas:overrides',
  sessionKey: 'staratlas:unlocked_link'
};

const BADGER_APP = '5cbed6ac-a083-4e14-b191-b4ba07653de2';
const OD_API = 'https://my.microsoftpersonalcontent.com/_api/v2.0';
const MEDIA_EXT_RE = /\.(jpe?g|png|webp|gif|heic|avif|mp4|mov|webm|m4v)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v)$/i;

const SUGGESTED_PEOPLE = [
  { id: 'suggested_kendall_jenner', name: 'Kendall Jenner' },
  { id: 'suggested_emma_watson', name: 'Emma Watson' },
  { id: 'suggested_kim_kardashian', name: 'Kim Kardashian' },
  { id: 'suggested_taylor_swift', name: 'Taylor Swift' },
  { id: 'suggested_jisoo', name: 'Jisoo', group: 'BLACKPINK' },
  { id: 'suggested_jennie', name: 'Jennie', group: 'BLACKPINK' },
  { id: 'suggested_rose', name: 'Rosé', group: 'BLACKPINK' },
  { id: 'suggested_lisa', name: 'Lisa', group: 'BLACKPINK' }
];

const state = {
  view: 'grid',
  filterPersonId: null,
  renderLimit: 120,
  photos: [],
  people: [],
  pending: [],
  activeLightboxPhotoId: null
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function loadLocalJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveLocalJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

function getOverrides() {
  return loadLocalJSON(STORAGE_KEYS.overrides, {
    renamedPeople: {},
    resolvedPending: {},
    addedPeople: [],
    photoPeople: {}
  });
}

function applyOverrides() {
  const overrides = getOverrides();
  for (const person of overrides.addedPeople || []) {
    if (!state.people.some((p) => p.id === person.id)) {
      state.people.push(person);
    }
  }
  for (const p of state.people) {
    if (overrides.renamedPeople?.[p.id]) {
      p.name = overrides.renamedPeople[p.id];
    }
  }
  // Keep suggested choices available on every device without duplicating a
  // person the user has already created under the same name.
  for (const suggestion of SUGGESTED_PEOPLE) {
    if (!state.people.some((p) => p.id === suggestion.id || p.name.trim().toLocaleLowerCase() === suggestion.name.toLocaleLowerCase())) {
      state.people.push({ ...suggestion, coverPhotoId: null, suggested: true });
    }
  }
  for (const photo of state.photos) {
    const manual = overrides.photoPeople?.[photo.id];
    if (Array.isArray(manual)) {
      for (const pid of manual) {
        if (!photo.people.includes(pid)) photo.people.push(pid);
      }
    }
  }
  const resolved = overrides.resolvedPending || {};
  state.pending = state.pending.filter((item) => {
    const targetPersonId = resolved[item.id];
    if (!targetPersonId) return true;
    const photo = state.photos.find((ph) => ph.id === item.photoId);
    if (photo && !photo.people.includes(targetPersonId)) {
      photo.people.push(targetPersonId);
    }
    return false;
  });
}

function encodeShareUrl(shareUrl) {
  const b64 = btoa(unescape(encodeURIComponent(shareUrl.trim())))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `u!${b64}`;
}

async function getBadgerToken() {
  const cached = loadLocalJSON('staratlas:badger', null);
  if (cached && Date.parse(cached.exp) - Date.now() > 300e3) return cached.token;
  const res = await fetch('https://api-badgerp.svc.ms/v1.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appId: BADGER_APP })
  });
  if (!res.ok) throw new Error(`Badger token ${res.status}`);
  const j = await res.json();
  saveLocalJSON('staratlas:badger', { token: j.token, exp: j.expiryTimeUtc });
  return j.token;
}

async function fetchOneDriveFolder(shareUrl, onBatch) {
  const tok = await getBadgerToken();
  const sid = encodeShareUrl(shareUrl);
  let url = `${OD_API}/shares/${sid}/driveItem/children?$top=200&$expand=thumbnails`;
  const all = [];
  while (url) {
    const res = await fetch(url, {
      headers: { Authorization: `Badger ${tok}`, Prefer: 'autoredeem' }
    });
    if (!res.ok) throw new Error(`OneDrive API error ${res.status}`);
    const data = await res.json();
    const batch = (data.value || []).filter(
      (item) => item.file && MEDIA_EXT_RE.test(item.name || '')
    );
    all.push(...batch);
    if (onBatch) onBatch(all, !!data['@odata.nextLink']);
    url = data['@odata.nextLink'] || null;
  }
  return all;
}

async function decryptConfig(encObj, pass) {
  const enc = new TextEncoder();
  const keyMat = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  const salt = Uint8Array.from(atob(encObj.salt), (c) => c.charCodeAt(0));
  const iv = Uint8Array.from(atob(encObj.iv), (c) => c.charCodeAt(0));
  const ct = Uint8Array.from(atob(encObj.data), (c) => c.charCodeAt(0));
  const aesKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMat,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
  return JSON.parse(new TextDecoder().decode(plainBuf));
}

function mapOneDriveItems(items, lib) {
  return items.map((item) => {
    const indexed = lib.photos?.[item.id] || {};
    const t = item.thumbnails?.[0];
    const isVideo = VIDEO_EXT_RE.test(item.name || '') || item.file?.mimeType?.startsWith('video/');
    return {
      id: item.id,
      name: item.name,
      isVideo,
      addedAt: (item.createdDateTime || '').slice(0, 10),
      people: [...(indexed.people || [])],
      thumb: t?.large?.url || t?.medium?.url || '',
      originalUrl: item['@content.downloadUrl']
    };
  });
}

async function tryLoadData() {
  let shareLink = sessionStorage.getItem(STORAGE_KEYS.sessionKey);
  try {
    const cfgRes = await fetch('./config.enc.json', { cache: 'no-store' });
    if (cfgRes.ok && !shareLink) {
      const encObj = await cfgRes.json();
      $('#lock-screen').classList.remove('hidden');
      $('#lock-screen').setAttribute('aria-hidden', 'false');
      $('#unlock-form').onsubmit = async (e) => {
        e.preventDefault();
        const code = $('#access-code-input').value.trim();
        try {
          const cfg = await decryptConfig(encObj, code);
          sessionStorage.setItem(STORAGE_KEYS.sessionKey, cfg.onedriveShareUrl);
          $('#lock-screen').classList.add('hidden');
          $('#unlock-error').classList.add('hidden');
          await hydrateFromOneDrive(cfg.onedriveShareUrl);
        } catch {
          $('#unlock-error').textContent = 'Incorrect access code. Please try again.';
          $('#unlock-error').classList.remove('hidden');
        }
      };
      return;
    }
  } catch {}

  if (shareLink) {
    await hydrateFromOneDrive(shareLink);
  }
}

async function hydrateFromOneDrive(shareUrl) {
  try {
    $('#photo-grid').innerHTML = '<div class="empty-state"><p>Loading photos and videos from OneDrive…</p></div>';
    const libRes = await fetch('./data/library.json', { cache: 'no-store' }).catch(() => null);
    const lib = libRes && libRes.ok ? await libRes.json() : { people: [], photos: {}, pending: [] };
    state.people = lib.people || [];
    state.pending = lib.pending || [];

    let firstBatch = true;
    await fetchOneDriveFolder(shareUrl, (itemsSoFar, hasMore) => {
      // The shared-link API cannot sort by createdDateTime. Show the first page
      // immediately, then re-sort what we have as each later page arrives.
      // Only the final batch has a globally correct newest-first order.
      const newestFirst = [...itemsSoFar].sort((a, b) => {
        const difference = (Date.parse(b.createdDateTime || '') || 0) - (Date.parse(a.createdDateTime || '') || 0);
        return difference || a.id.localeCompare(b.id);
      });
      state.photos = mapOneDriveItems(newestFirst, lib);
      if (firstBatch) state.renderLimit = 120;
      applyOverrides();
      if (firstBatch) {
        renderAll();
        firstBatch = false;
      } else {
        renderGrid(false);
        if (state.view === 'people' || !hasMore) renderPeople();
        if (state.view === 'review' || !hasMore) renderReview();
      }
    });
  } catch (err) {
    $('#photo-grid').innerHTML = `<div class="empty-state"><p>OneDrive load failed: ${err.message}</p></div>`;
  }
}

function getPersonName(id) {
  return state.people.find((p) => p.id === id)?.name || id;
}

function getFilteredPhotos() {
  if (!state.filterPersonId) return state.photos;
  return state.photos.filter((photo) => photo.people.includes(state.filterPersonId));
}

function createPhotoCard(photo) {
  const names = photo.people.map(getPersonName).join(' · ') || 'Unassigned';
  const card = document.createElement('article');
  card.className = 'photo-card';
  card.dataset.photoId = photo.id;
  const mediaHtml = photo.thumb
    ? `<img src="${photo.thumb}" alt="${photo.name}" loading="lazy" />`
    : `<video src="${photo.originalUrl}#t=0.1" muted playsinline preload="metadata" style="width:100%;display:block;"></video>`;
  const videoBadge = photo.isVideo ? '<span class="video-badge" title="Video">▶</span>' : '';
  card.innerHTML = `
    ${mediaHtml}
    ${videoBadge}
    <div class="photo-overlay">
      <span class="photo-stars">${names}</span>
    </div>
  `;
  card.addEventListener('click', () => openLightbox(photo.id));
  return card;
}

function renderGrid(appendOnly = false) {
  const grid = $('#photo-grid');
  const list = getFilteredPhotos();

  if (state.filterPersonId) {
    $('#filter-bar').classList.remove('hidden');
    $('#filter-label').textContent = `Person: ${getPersonName(state.filterPersonId)}`;
    $('#result-count').textContent = `${list.length} items`;
  } else {
    $('#filter-bar').classList.add('hidden');
  }

  $('#grid-empty').classList.toggle('hidden', list.length > 0);
  const visible = list.slice(0, state.renderLimit);

  if (appendOnly) {
    const currentCount = grid.children.length;
    visible.slice(currentCount).forEach((p) => grid.appendChild(createPhotoCard(p)));
    return;
  }

  // Reorder existing cards without recreating their images on every OneDrive
  // page. Keep the first visible card near the same scroll position.
  const existing = new Map([...grid.querySelectorAll('.photo-card')].map((card) => [card.dataset.photoId, card]));
  const anchor = [...existing.values()].find((card) => card.getBoundingClientRect().bottom > 65);
  const anchorTop = anchor?.getBoundingClientRect().top;
  for (const photo of visible) {
    const card = existing.get(photo.id) || createPhotoCard(photo);
    grid.appendChild(card);
    existing.delete(photo.id);
  }
  for (const card of existing.values()) card.remove();
  grid.querySelectorAll('.empty-state').forEach((node) => node.remove());
  if (anchor?.isConnected && anchorTop != null && anchorTop < innerHeight) {
    window.scrollBy(0, anchor.getBoundingClientRect().top - anchorTop);
  }
}

function personOptions(selectedId) {
  const suggested = state.people.filter((p) => SUGGESTED_PEOPLE.some((s) => s.id === p.id || s.name.toLocaleLowerCase() === p.name.toLocaleLowerCase()));
  const other = state.people.filter((p) => !suggested.includes(p));
  const option = (p) => `<option value="${p.id}" ${p.id === selectedId ? 'selected' : ''}>${p.name}</option>`;
  const solo = suggested.filter((p) => !['Jisoo', 'Jennie', 'Rosé', 'Lisa'].includes(p.name));
  const members = suggested.filter((p) => ['Jisoo', 'Jennie', 'Rosé', 'Lisa'].includes(p.name));
  return [
    solo.length ? `<optgroup label="Suggested">${solo.map(option).join('')}</optgroup>` : '',
    members.length ? `<optgroup label="BLACKPINK">${members.map(option).join('')}</optgroup>` : '',
    other.length ? `<optgroup label="Other people">${other.map(option).join('')}</optgroup>` : ''
  ].join('');
}

function renderPeople() {
  const container = $('#people-grid');
  if (!state.people.length) {
    container.innerHTML = '<div class="empty-state"><p>No people yet. Select “Add person” or assign someone from a photo.</p></div>';
    return;
  }
  container.innerHTML = state.people
    .map((person) => {
      const photos = state.photos.filter((p) => p.people.includes(person.id));
      const cover = state.photos.find((p) => p.id === person.coverPhotoId) || photos[0];
      return `
        <article class="person-card" data-person-id="${person.id}">
          ${cover?.thumb
            ? `<img class="person-avatar" src="${cover.thumb}" alt="${person.name}" />`
            : `<div class="person-avatar person-placeholder" aria-hidden="true">${person.name[0]}</div>`}
          <h3 class="person-name">${person.name}</h3>
          <div class="person-count">${photos.length} items</div>
        </article>
      `;
    })
    .join('');

  container.querySelectorAll('.person-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.filterPersonId = card.dataset.personId;
      state.renderLimit = 120;
      switchView('grid');
    });
  });
}

function renderReview() {
  const badge = $('#pending-badge');
  badge.textContent = String(state.pending.length);
  badge.classList.toggle('hidden', state.pending.length === 0);

  const listEl = $('#review-list');
  $('#review-empty').classList.toggle('hidden', state.pending.length > 0);

  listEl.innerHTML = state.pending
    .map((item) => {
      const photo = state.photos.find((p) => p.id === item.photoId);
      if (!photo) return '';
      const options = personOptions(item.suggestedPersonId);
      return `
        <article class="review-card" data-pending-id="${item.id}">
          <div class="review-preview">
            <img class="review-thumb" src="${photo.thumb}" alt="${photo.name}" />
            <div class="review-info">
              <div><strong>${item.label || (item.suggestedPersonId ? 'Possible match' : 'Unidentified face')}</strong></div>
              <div style="color:var(--text-muted)">${photo.name}</div>
              <div style="color:var(--text-muted)">Confidence: ${Math.round((item.confidence || 0) * 100)}%</div>
            </div>
          </div>
          <div class="review-controls">
            <select class="review-select">
              ${options}
              <option value="__new__">+ Add person…</option>
            </select>
            <button class="btn-primary review-confirm-btn">Confirm</button>
          </div>
        </article>
      `;
    })
    .join('');

  listEl.querySelectorAll('.review-card').forEach((card) => {
    const pid = card.dataset.pendingId;
    card.querySelector('.review-confirm-btn').addEventListener('click', () => {
      const sel = card.querySelector('.review-select');
      let targetId = sel.value;
      const overrides = getOverrides();
      if (targetId === '__new__') {
        const newName = prompt('Enter the person’s name:');
        if (!newName || !newName.trim()) return;
        targetId = 'star_' + Date.now();
        const item = state.pending.find((x) => x.id === pid);
        const newPerson = { id: targetId, name: newName.trim(), coverPhotoId: item?.photoId };
        overrides.addedPeople.push(newPerson);
        state.people.push(newPerson);
      }
      overrides.resolvedPending[pid] = targetId;
      saveLocalJSON(STORAGE_KEYS.overrides, overrides);
      applyOverrides();
      renderAll();
    });
  });
}

function populateClassifySelect() {
  const sel = $('#classify-select');
  sel.innerHTML =
    personOptions() +
    '<option value="__new__">+ Add and assign person…</option>';
}

function renderLightboxPeople(photo) {
  const peopleBox = $('#lightbox-people');
  peopleBox.innerHTML = photo.people.length
    ? photo.people
        .map((pid) => `<button class="person-pill" data-person-id="${pid}">${getPersonName(pid)}</button>`)
        .join('')
    : '<span style="font-size:12px;color:var(--text-muted)">Unassigned</span>';

  peopleBox.querySelectorAll('.person-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      closeLightbox();
      state.filterPersonId = pill.dataset.personId;
      state.renderLimit = 120;
      switchView('grid');
    });
  });
}

function openLightbox(photoId) {
  const photo = state.photos.find((p) => p.id === photoId);
  if (!photo) return;
  state.activeLightboxPhotoId = photoId;

  const imgEl = $('#lightbox-img');
  const vidEl = $('#lightbox-video');
  if (photo.isVideo) {
    imgEl.classList.add('hidden');
    vidEl.classList.remove('hidden');
    vidEl.src = photo.originalUrl;
    vidEl.play().catch(() => {});
  } else {
    vidEl.pause();
    vidEl.removeAttribute('src');
    vidEl.classList.add('hidden');
    imgEl.classList.remove('hidden');
    imgEl.src = photo.originalUrl || photo.thumb;
  }

  $('#lightbox-title').textContent = photo.name;
  $('#lightbox-meta').textContent = `Added: ${photo.addedAt || 'Unknown'}`;
  $('#download-original-btn').href = photo.originalUrl || photo.thumb;

  renderLightboxPeople(photo);
  populateClassifySelect();
  $('#lightbox').classList.remove('hidden');
}

function closeLightbox() {
  const vidEl = $('#lightbox-video');
  vidEl.pause();
  vidEl.removeAttribute('src');
  $('#lightbox').classList.add('hidden');
  state.activeLightboxPhotoId = null;
}

function switchView(view) {
  state.view = view;
  $$('.nav-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.view === view));
  $$('.view-section').forEach((sec) => sec.classList.toggle('hidden', sec.id !== `view-${view}`));
  renderAll();
}

function renderAll() {
  renderGrid(false);
  renderPeople();
  renderReview();
}

function setupInfiniteScroll() {
  const sentinel = $('#scroll-sentinel');
  if (!sentinel) return;
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries[0]?.isIntersecting || state.view !== 'grid') return;
      const list = getFilteredPhotos();
      if (state.renderLimit < list.length) {
        state.renderLimit += 120;
        renderGrid(true);
      }
    },
    { rootMargin: '600px' }
  );
  io.observe(sentinel);
}

function bindEvents() {
  $$('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  $('#clear-filter-btn').addEventListener('click', () => {
    state.filterPersonId = null;
    state.renderLimit = 120;
    renderGrid(false);
  });

  $('#theme-toggle').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    saveLocalJSON(STORAGE_KEYS.theme, next);
  });

  $('#sync-btn').addEventListener('click', () => tryLoadData());

  $('#add-star-btn').addEventListener('click', () => {
    const name = prompt('Enter the person’s name:');
    if (!name || !name.trim()) return;
    const overrides = getOverrides();
    const person = { id: 'star_' + Date.now(), name: name.trim(), coverPhotoId: null };
    overrides.addedPeople.push(person);
    saveLocalJSON(STORAGE_KEYS.overrides, overrides);
    state.people.push(person);
    renderPeople();
  });

  $('#classify-assign-btn').addEventListener('click', () => {
    const photo = state.photos.find((p) => p.id === state.activeLightboxPhotoId);
    if (!photo) return;
    const sel = $('#classify-select');
    let targetId = sel.value;
    const overrides = getOverrides();

    if (targetId === '__new__') {
      const name = prompt('Enter the person’s name:');
      if (!name || !name.trim()) return;
      targetId = 'star_' + Date.now();
      const newPerson = { id: targetId, name: name.trim(), coverPhotoId: photo.id };
      overrides.addedPeople.push(newPerson);
      state.people.push(newPerson);
      populateClassifySelect();
      sel.value = targetId;
    }

    if (!photo.people.includes(targetId)) {
      photo.people.push(targetId);
    }
    overrides.photoPeople = overrides.photoPeople || {};
    overrides.photoPeople[photo.id] = [...photo.people];
    saveLocalJSON(STORAGE_KEYS.overrides, overrides);

    renderLightboxPeople(photo);
    renderGrid(false);
    renderPeople();
  });

  $('#lightbox-close').addEventListener('click', closeLightbox);
  $('#lightbox').addEventListener('click', (e) => {
    if (e.target === $('#lightbox')) closeLightbox();
  });
}

(function boot() {
  const savedTheme = loadLocalJSON(STORAGE_KEYS.theme, null);
  if (savedTheme) document.documentElement.setAttribute('data-theme', savedTheme);
  bindEvents();
  setupInfiniteScroll();
  tryLoadData();
})();
