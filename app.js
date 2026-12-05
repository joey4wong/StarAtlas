const STORAGE_KEYS = {
  sessionKey: 'staratlas:unlocked_link'
};

const BADGER_APP = '5cbed6ac-a083-4e14-b191-b4ba07653de2';
const OD_API = 'https://my.microsoftpersonalcontent.com/_api/v2.0';
const MEDIA_EXT_RE = /\.(jpe?g|png|webp|gif|heic|avif|mp4|mov|webm|m4v)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v)$/i;
const PAGE_SIZE = 120;

const state = { renderLimit: PAGE_SIZE, photos: [], activeId: null, person: null };
// Names that look like "Name_001" but are camera or app prefixes, not people.
const NOT_PEOPLE = new Set(['img', 'dsc', 'pxl', 'vid', 'mov', 'image', 'photo', 'screenshot', 'snapchat', 'wa', 'fb', 'file', 'untitled', 'download']);

// "Kendall_Jenner_012.jpg" -> "Kendall Jenner". Anything else belongs to nobody.
function personFromName(name) {
  const stem = String(name || '').replace(/\.[^.]+$/, '').replace(/ \(\d+\)$/, '');
  const m = stem.match(/^([A-Za-z\u00C0-\u024F]+(?:_[A-Za-z\u00C0-\u024F]+)*)[_-](\d{1,5})$/);
  if (!m || NOT_PEOPLE.has(m[1].split('_')[0].toLowerCase())) return null;
  return m[1].replace(/_/g, ' ');
}

const visiblePhotos = () => (state.person ? state.photos.filter((p) => p.person === state.person) : state.photos);

const $ = (sel) => document.querySelector(sel);
const escapeHTML = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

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

function mapOneDriveItems(items) {
  return items.map((item) => {
    const t = item.thumbnails?.[0];
    return {
      id: item.id,
      name: item.name,
      isVideo: VIDEO_EXT_RE.test(item.name || '') || item.file?.mimeType?.startsWith('video/'),
      addedAt: (item.createdDateTime || '').slice(0, 10),
      person: personFromName(item.name),
      thumb: t?.large?.url || t?.medium?.url || '',
      originalUrl: item['@content.downloadUrl']
    };
  });
}

async function tryLoadData() {
  const shareLink = sessionStorage.getItem(STORAGE_KEYS.sessionKey);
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
          await loadGallery(cfg.onedriveShareUrl);
        } catch {
          $('#unlock-error').textContent = 'Incorrect access code. Please try again.';
          $('#unlock-error').classList.remove('hidden');
        }
      };
      return;
    }
  } catch {}
  if (shareLink) await loadGallery(shareLink);
}

async function loadGallery(shareUrl) {
  try {
    $('#photo-grid').innerHTML = '<div class="empty-state"><p>Loading photos and videos from OneDrive…</p></div>';
    state.renderLimit = PAGE_SIZE;
    let firstBatch = true;
    await fetchOneDriveFolder(shareUrl, (itemsSoFar) => {
      // Keep OneDrive's order. Later pages only extend the list, so cards the
      // user is already looking at never shift.
      state.photos = mapOneDriveItems(itemsSoFar);
      renderGrid(!firstBatch);
      firstBatch = false;
      if (!$('#people-panel').classList.contains('hidden')) renderPeoplePanel();
    });
    $('#grid-empty').classList.toggle('hidden', state.photos.length > 0);
    renderPeoplePanel();
  } catch (err) {
    $('#photo-grid').innerHTML = `<div class="empty-state"><p>OneDrive load failed: ${escapeHTML(err.message)}</p></div>`;
  }
}

function createPhotoCard(photo) {
  const card = document.createElement('article');
  card.className = 'photo-card';
  card.dataset.photoId = photo.id;
  const media = photo.thumb
    ? `<img src="${escapeHTML(photo.thumb)}" alt="${escapeHTML(photo.name)}" loading="lazy" />`
    : `<video src="${escapeHTML(photo.originalUrl)}#t=0.1" muted playsinline preload="metadata" style="width:100%;display:block;"></video>`;
  card.innerHTML = `
    ${media}
    ${photo.isVideo ? '<span class="video-badge" title="Video">▶</span>' : ''}
    <div class="photo-overlay"><span class="photo-stars">${escapeHTML(photo.name)}</span></div>`;
  card.addEventListener('click', () => openLightbox(photo.id));
  return card;
}

function renderGrid(appendOnly = false) {
  const grid = $('#photo-grid');
  const visible = visiblePhotos().slice(0, state.renderLimit);
  if (!appendOnly) grid.innerHTML = '';
  const have = grid.querySelectorAll('.photo-card').length;
  visible.slice(have).forEach((p) => grid.appendChild(createPhotoCard(p)));
}

function openLightbox(photoId) {
  const photo = state.photos.find((p) => p.id === photoId);
  if (!photo) return;
  state.activeId = photoId;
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
  $('#lightbox').classList.remove('hidden');
}

function closeLightbox() {
  const vidEl = $('#lightbox-video');
  vidEl.pause();
  vidEl.removeAttribute('src');
  $('#lightbox').classList.add('hidden');
  state.activeId = null;
}

function peopleSummary() {
  const people = new Map();
  for (const p of state.photos) {
    if (!p.person) continue;
    const entry = people.get(p.person) || { name: p.person, count: 0, avatar: '' };
    entry.count++;
    if (!entry.avatar && p.thumb && !p.isVideo) entry.avatar = p.thumb;
    people.set(p.person, entry);
  }
  return [...people.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function renderPeoplePanel() {
  const people = peopleSummary();
  $('#people-empty').classList.toggle('hidden', people.length > 0);
  const tile = (key, label, count, avatar) => `<button class="person-tile${state.person === key ? ' on' : ''}" data-person="${escapeHTML(key || '')}">
      <span class="person-avatar">${avatar ? `<img src="${escapeHTML(avatar)}" alt="" loading="lazy" />` : `<span>${escapeHTML(label[0])}</span>`}</span>
      <span class="person-name">${escapeHTML(label)}</span><span class="person-count">${count}</span></button>`;
  $('#people-grid').innerHTML = people.length
    ? tile(null, 'Everyone', state.photos.length, '') + people.map((p) => tile(p.name, p.name, p.count, p.avatar)).join('')
    : '';
}

function togglePeoplePanel(open) {
  const panel = $('#people-panel');
  const show = open ?? panel.classList.contains('hidden');
  if (show) renderPeoplePanel();
  panel.classList.toggle('hidden', !show);
  $('#people-btn').setAttribute('aria-expanded', String(show));
}

function selectPerson(name) {
  state.person = name;
  state.renderLimit = PAGE_SIZE;
  const bar = $('#filter-bar');
  bar.classList.toggle('hidden', !name);
  if (name) {
    $('#filter-label').textContent = name;
    $('#result-count').textContent = `${visiblePhotos().length} items`;
  }
  renderGrid(false);
  togglePeoplePanel(false);
  scrollTo({ top: 0 });
}

function setupInfiniteScroll() {
  const sentinel = $('#scroll-sentinel');
  if (!sentinel) return;
  new IntersectionObserver((entries) => {
    if (!entries[0]?.isIntersecting || state.renderLimit >= visiblePhotos().length) return;
    state.renderLimit += PAGE_SIZE;
    renderGrid(true);
  }, { rootMargin: '600px' }).observe(sentinel);
}

function bindEvents() {
  $('#people-btn').addEventListener('click', (e) => { e.stopPropagation(); togglePeoplePanel(); });
  $('#people-grid').addEventListener('click', (e) => {
    const tile = e.target.closest('.person-tile');
    if (tile) selectPerson(tile.dataset.person || null);
  });
  $('#clear-filter-btn').addEventListener('click', () => selectPerson(null));
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#people-panel') && !e.target.closest('#people-btn')) togglePeoplePanel(false);
  });
  $('#lightbox-close').addEventListener('click', closeLightbox);
  $('#lightbox').addEventListener('click', (e) => { if (e.target === $('#lightbox')) closeLightbox(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (state.activeId) closeLightbox(); else togglePeoplePanel(false);
  });
}

(function boot() {
  const savedTheme = loadLocalJSON(STORAGE_KEYS.theme, null);
  if (savedTheme) document.documentElement.setAttribute('data-theme', savedTheme);
  bindEvents();
  setupInfiniteScroll();
  tryLoadData();
})();
