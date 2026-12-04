const STORAGE_KEYS = {
  theme: 'staratlas:theme',
  overrides: 'staratlas:overrides',
  canvas: 'staratlas:canvas',
  sessionKey: 'staratlas:unlocked_link'
};

function makeDemoThumb(title, subtitle, bg1, bg2) {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="600" height="780" viewBox="0 0 600 780">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${bg1}"/>
          <stop offset="100%" stop-color="${bg2}"/>
        </linearGradient>
      </defs>
      <rect width="600" height="780" fill="url(#g)"/>
      <circle cx="300" cy="280" r="105" fill="rgba(255,255,255,0.22)"/>
      <path d="M135 610 C135 470, 465 470, 465 610 Z" fill="rgba(255,255,255,0.18)"/>
      <text x="42" y="695" fill="rgba(255,255,255,0.92)" font-family="-apple-system,sans-serif" font-size="34" font-weight="600">${title}</text>
      <text x="42" y="736" fill="rgba(255,255,255,0.68)" font-family="-apple-system,sans-serif" font-size="20">${subtitle}</text>
    </svg>
  `.trim();
  return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
}

const DEMO_DATA = {
  people: [
    { id: 'star_1', name: '高圆圆', coverPhotoId: 'p1' },
    { id: 'star_2', name: '张曼玉', coverPhotoId: 'p3' },
    { id: 'star_3', name: '金城武', coverPhotoId: 'p5' },
    { id: 'star_4', name: '全智贤', coverPhotoId: 'p7' }
  ],
  photos: [
    { id: 'p1', name: 'Gao_Yuanyuan_Paris_01.jpg', width: 600, height: 780, addedAt: '2026-12-03', people: ['star_1'], tags: ['街拍', '巴黎'], thumb: makeDemoThumb('高圆圆', 'Paris Editorial · 示例', '#2f3542', '#57606f') },
    { id: 'p2', name: 'Gao_Yuanyuan_Studio_02.jpg', width: 600, height: 740, addedAt: '2026-12-02', people: ['star_1'], tags: ['写真'], thumb: makeDemoThumb('高圆圆', 'Studio Portrait · 示例', '#3c4043', '#7f8c8d') },
    { id: 'p3', name: 'Maggie_Cheung_90s.jpg', width: 600, height: 800, addedAt: '2026-12-01', people: ['star_2'], tags: ['胶片', '经典'], thumb: makeDemoThumb('张曼玉', '90s Film Still · 示例', '#4a2c2a', '#8c5347') },
    { id: 'p4', name: 'Maggie_Cheung_Cannes.jpg', width: 600, height: 760, addedAt: '2026-11-29', people: ['star_2'], tags: ['红毯'], thumb: makeDemoThumb('张曼玉', 'Cannes Archive · 示例', '#2d3436', '#636e72') },
    { id: 'p5', name: 'Takeshi_Kaneshiro_Chungking.jpg', width: 600, height: 780, addedAt: '2026-11-28', people: ['star_3'], tags: ['剧照'], thumb: makeDemoThumb('金城武', 'Cinema Frame · 示例', '#1e272e', '#485460') },
    { id: 'p6', name: 'Group_RedCarpet_2025.jpg', width: 600, height: 720, addedAt: '2026-11-27', people: ['star_1', 'star_3'], tags: ['合照', '活动'], thumb: makeDemoThumb('高圆圆 · 金城武', '多人合照示例', '#222f3e', '#576574') },
    { id: 'p7', name: 'Jun_Jihyun_Seoul.jpg', width: 600, height: 780, addedAt: '2026-11-25', people: ['star_4'], tags: ['首尔'], thumb: makeDemoThumb('全智贤', 'Seoul Editorial · 示例', '#2c3e50', '#4ca1af') },
    { id: 'p8', name: 'New_Upload_IMG_4921.jpg', width: 600, height: 780, addedAt: '2026-12-04', people: [], tags: ['新上传'], thumb: makeDemoThumb('未命名人物 #1', '待确认示例 · 置信度 76%', '#5f27cd', '#341f97') }
  ],
  pending: [
    { id: 'pend_1', photoId: 'p8', suggestedPersonId: 'star_4', confidence: 0.76, label: '疑似：全智贤' }
  ]
};

const state = {
  view: 'grid',
  density: 'medium',
  search: '',
  filterPersonId: null,
  renderLimit: 120,
  isDemo: true,
  photos: [],
  people: [],
  pending: [],
  canvasItems: [],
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

function applyOverrides() {
  const overrides = loadLocalJSON(STORAGE_KEYS.overrides, { renamedPeople: {}, resolvedPending: {}, addedPeople: [] });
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

const BADGER_APP = '5cbed6ac-a083-4e14-b191-b4ba07653de2';
const OD_API = 'https://my.microsoftpersonalcontent.com/_api/v2.0';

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
    if (!res.ok) throw new Error(`OneDrive API 返回 ${res.status}`);
    const data = await res.json();
    const batch = (data.value || []).filter(
      (item) => item.file && /\.(jpe?g|png|webp|gif|heic|avif)$/i.test(item.name || '')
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

async function tryLoadData() {
  // 1. Check if encrypted config exists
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
          $('#unlock-error').textContent = '访问密码不正确，请重试。';
          $('#unlock-error').classList.remove('hidden');
        }
      };
      return;
    }
  } catch {}

  if (shareLink) {
    await hydrateFromOneDrive(shareLink);
    return;
  }

  // 2. Check if static library.json exists
  try {
    const libRes = await fetch('./data/library.json', { cache: 'no-store' });
    if (libRes.ok) {
      const lib = await libRes.json();
      if (lib.onedriveShareUrl) {
        await hydrateFromOneDrive(lib.onedriveShareUrl, lib);
        return;
      }
    }
  } catch {}

  // 3. Fallback to demo mode
  state.isDemo = true;
  state.photos = structuredClone(DEMO_DATA.photos);
  state.people = structuredClone(DEMO_DATA.people);
  state.pending = structuredClone(DEMO_DATA.pending);
  applyOverrides();
  initCanvasItems();
  renderAll();
}

function mapOneDriveItems(items, lib) {
  return items.map((item) => {
    const indexed = lib.photos?.[item.id] || {};
    const t = item.thumbnails?.[0];
    return {
      id: item.id,
      name: item.name,
      width: item.image?.width || 800,
      height: item.image?.height || 1000,
      addedAt: (item.createdDateTime || '').slice(0, 10),
      people: indexed.people || [],
      tags: indexed.tags || [],
      thumb: t?.large?.url || t?.medium?.url || item['@content.downloadUrl'],
      originalUrl: item['@content.downloadUrl']
    };
  });
}

async function hydrateFromOneDrive(shareUrl, indexData = null) {
  try {
    $('#mode-pill').textContent = '连接 OneDrive…';
    $('#photo-grid').innerHTML = '<div class="empty-state"><p>正在读取 OneDrive 照片…</p></div>';
    let lib = indexData;
    if (!lib) {
      const libRes = await fetch('./data/library.json', { cache: 'no-store' }).catch(() => null);
      lib = libRes && libRes.ok ? await libRes.json() : { people: [], photos: {}, pending: [] };
    }
    state.isDemo = false;
    state.people = lib.people || [];
    state.pending = lib.pending || [];
    let firstRendered = false;
    await fetchOneDriveFolder(shareUrl, (itemsSoFar, hasMore) => {
      $('#mode-pill').textContent = hasMore ? `同步中 (${itemsSoFar.length})…` : `OneDrive · ${itemsSoFar.length} 张`;
      state.photos = mapOneDriveItems(itemsSoFar, lib);
      if (!firstRendered || !hasMore) {
        firstRendered = true;
        applyOverrides();
        initCanvasItems();
        renderAll();
      } else {
        // Update count on Load More button without disrupting scroll
        const moreBtn = $('#view-grid > button.btn-secondary');
        if (moreBtn) {
          moreBtn.textContent = `加载更多（已显示 ${Math.min(state.renderLimit, state.photos.length)} / ${state.photos.length}）`;
        }
      }
    });
  } catch (err) {
    console.warn('OneDrive load failed, falling back to demo:', err);
    state.isDemo = true;
    state.photos = structuredClone(DEMO_DATA.photos);
    state.people = structuredClone(DEMO_DATA.people);
    state.pending = structuredClone(DEMO_DATA.pending);
    applyOverrides();
    initCanvasItems();
    renderAll();
  }
}

function getPersonName(id) {
  return state.people.find((p) => p.id === id)?.name || id;
}

function getFilteredPhotos() {
  const q = state.search.trim().toLowerCase();
  return state.photos.filter((photo) => {
    if (state.filterPersonId && !photo.people.includes(state.filterPersonId)) {
      return false;
    }
    if (!q) return true;
    const starNames = photo.people.map(getPersonName).join(' ').toLowerCase();
    const tags = (photo.tags || []).join(' ').toLowerCase();
    return (
      photo.name.toLowerCase().includes(q) ||
      starNames.includes(q) ||
      tags.includes(q)
    );
  });
}

function renderGrid() {
  const grid = $('#photo-grid');
  grid.dataset.density = state.density;
  const list = getFilteredPhotos();

  if (state.filterPersonId || state.search.trim()) {
    $('#filter-bar').classList.remove('hidden');
    const parts = [];
    if (state.filterPersonId) parts.push(`人物：${getPersonName(state.filterPersonId)}`);
    if (state.search.trim()) parts.push(`搜索：${state.search.trim()}`);
    $('#filter-label').textContent = parts.join(' · ');
    $('#result-count').textContent = `${list.length} 张照片`;
  } else {
    $('#filter-bar').classList.add('hidden');
  }

  $('#grid-empty').classList.toggle('hidden', list.length > 0);
  const visible = list.slice(0, state.renderLimit);
  grid.innerHTML = visible
    .map((photo) => {
      const names = photo.people.map(getPersonName).join(' · ') || '待分类';
      return `
        <article class="photo-card" data-photo-id="${photo.id}">
          <img src="${photo.thumb}" alt="${photo.name}" loading="lazy" />
          <div class="photo-overlay">
            <span class="photo-stars">${names}</span>
          </div>
        </article>
      `;
    })
    .join('');

  if (list.length > visible.length) {
    const moreBtn = document.createElement('button');
    moreBtn.className = 'btn-secondary';
    moreBtn.style.cssText = 'display:block;margin:24px auto 0;';
    moreBtn.textContent = `加载更多（已显示 ${visible.length} / ${list.length}）`;
    moreBtn.onclick = () => {
      state.renderLimit += 120;
      renderGrid();
    };
    grid.after(moreBtn);
  }
  // Remove stale load-more buttons if re-rendered
  $$('#view-grid > button.btn-secondary').forEach((b, idx, arr) => {
    if (list.length <= visible.length || idx < arr.length - 1) b.remove();
  });

  grid.querySelectorAll('.photo-card').forEach((card) => {
    card.addEventListener('click', () => openLightbox(card.dataset.photoId));
  });
}

function renderPeople() {
  const container = $('#people-grid');
  container.innerHTML = state.people
    .map((person) => {
      const photos = state.photos.filter((p) => p.people.includes(person.id));
      const cover = state.photos.find((p) => p.id === person.coverPhotoId) || photos[0];
      return `
        <article class="person-card" data-person-id="${person.id}">
          <img class="person-avatar" src="${cover ? cover.thumb : ''}" alt="${person.name}" />
          <h3 class="person-name">${person.name}</h3>
          <div class="person-count">${photos.length} 张照片</div>
        </article>
      `;
    })
    .join('');

  container.querySelectorAll('.person-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.filterPersonId = card.dataset.personId;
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
      const options = state.people
        .map(
          (p) =>
            `<option value="${p.id}" ${p.id === item.suggestedPersonId ? 'selected' : ''}>${p.name}</option>`
        )
        .join('');
      return `
        <article class="review-card" data-pending-id="${item.id}">
          <div class="review-preview">
            <img class="review-thumb" src="${photo.thumb}" alt="${photo.name}" />
            <div class="review-info">
              <div><strong>${item.label || '未识别人物'}</strong></div>
              <div style="color:var(--text-muted)">${photo.name}</div>
              <div style="color:var(--text-muted)">置信度：${Math.round((item.confidence || 0) * 100)}%</div>
            </div>
          </div>
          <div class="review-controls">
            <select class="review-select">
              ${options}
              <option value="__new__">+ 新建明星人物…</option>
            </select>
            <button class="btn-primary review-confirm-btn">确认归属</button>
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
      const overrides = loadLocalJSON(STORAGE_KEYS.overrides, { renamedPeople: {}, resolvedPending: {}, addedPeople: [] });
      if (targetId === '__new__') {
        const newName = prompt('请输入这位明星的名字：');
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

function initCanvasItems() {
  const saved = loadLocalJSON(STORAGE_KEYS.canvas, null);
  if (saved && saved.length) {
    state.canvasItems = saved;
    return;
  }
  state.canvasItems = state.photos.slice(0, 5).map((photo, idx) => ({
    photoId: photo.id,
    x: 36 + idx * 175,
    y: 40 + (idx % 2) * 90,
    z: idx + 1
  }));
}

function renderCanvas() {
  const board = $('#canvas-board');
  board.innerHTML = '';
  state.canvasItems.forEach((entry) => {
    const photo = state.photos.find((p) => p.id === entry.photoId);
    if (!photo) return;
    const el = document.createElement('div');
    el.className = 'canvas-item';
    el.style.left = `${entry.x}px`;
    el.style.top = `${entry.y}px`;
    el.style.zIndex = String(entry.z || 1);
    const names = photo.people.map(getPersonName).join(' · ') || '未命名';
    el.innerHTML = `<img src="${photo.thumb}" alt="${photo.name}" /><div class="canvas-caption">${names}</div>`;

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origX = entry.x;
    let origY = entry.y;

    el.addEventListener('pointerdown', (e) => {
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      origX = entry.x;
      origY = entry.y;
      el.setPointerCapture(e.pointerId);
    });

    el.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      entry.x = Math.max(0, origX + (e.clientX - startX));
      entry.y = Math.max(0, origY + (e.clientY - startY));
      el.style.left = `${entry.x}px`;
      el.style.top = `${entry.y}px`;
    });

    el.addEventListener('pointerup', () => {
      if (!dragging) return;
      dragging = false;
      saveLocalJSON(STORAGE_KEYS.canvas, state.canvasItems);
    });

    board.appendChild(el);
  });
}

function openLightbox(photoId) {
  const photo = state.photos.find((p) => p.id === photoId);
  if (!photo) return;
  state.activeLightboxPhotoId = photoId;
  $('#lightbox-img').src = photo.originalUrl || photo.thumb;
  $('#lightbox-title').textContent = photo.name;
  $('#lightbox-meta').innerHTML = `上传日期：${photo.addedAt || '未知'}<br>标签：${(photo.tags || []).join(' / ') || '无'}`;
  $('#download-original-btn').href = photo.originalUrl || photo.thumb;

  const peopleBox = $('#lightbox-people');
  peopleBox.innerHTML = photo.people.length
    ? photo.people
        .map((pid) => `<button class="person-pill" data-person-id="${pid}">${getPersonName(pid)}</button>`)
        .join('')
    : '<span style="font-size:12px;color:var(--text-muted)">尚未分配人物</span>';

  peopleBox.querySelectorAll('.person-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      closeLightbox();
      state.filterPersonId = pill.dataset.personId;
      switchView('grid');
    });
  });

  $('#lightbox').classList.remove('hidden');
}

function closeLightbox() {
  $('#lightbox').classList.add('hidden');
  state.activeLightboxPhotoId = null;
}

function switchView(view) {
  state.view = view;
  $$('.nav-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.view === view));
  $$('.view-section').forEach((sec) => sec.classList.toggle('hidden', sec.id !== `view-${view}`));
  $('#density-dock').classList.toggle('hidden', view !== 'grid');
  renderAll();
}

function renderAll() {
  renderGrid();
  renderPeople();
  renderReview();
  if (state.view === 'canvas') renderCanvas();
}

function bindEvents() {
  $$('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  $('#brand-home').addEventListener('click', () => {
    state.filterPersonId = null;
    state.search = '';
    $('#search-input').value = '';
    switchView('grid');
  });

  $('#search-input').addEventListener('input', (e) => {
    state.search = e.target.value;
    if (state.view !== 'grid') switchView('grid');
    else renderGrid();
  });

  $('#clear-filter-btn').addEventListener('click', () => {
    state.filterPersonId = null;
    state.search = '';
    $('#search-input').value = '';
    renderGrid();
  });

  $$('.dock-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.density = btn.dataset.density;
      $$('.dock-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderGrid();
    });
  });

  $('#theme-toggle').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    saveLocalJSON(STORAGE_KEYS.theme, next);
  });

  $('#sync-btn').addEventListener('click', () => tryLoadData());

  $('#add-star-btn').addEventListener('click', () => {
    const name = prompt('输入新明星的名字：');
    if (!name || !name.trim()) return;
    const overrides = loadLocalJSON(STORAGE_KEYS.overrides, { renamedPeople: {}, resolvedPending: {}, addedPeople: [] });
    const person = { id: 'star_' + Date.now(), name: name.trim(), coverPhotoId: null };
    overrides.addedPeople.push(person);
    saveLocalJSON(STORAGE_KEYS.overrides, overrides);
    state.people.push(person);
    renderPeople();
  });

  $('#pin-to-canvas-btn').addEventListener('click', () => {
    if (!state.activeLightboxPhotoId) return;
    if (!state.canvasItems.some((c) => c.photoId === state.activeLightboxPhotoId)) {
      state.canvasItems.push({
        photoId: state.activeLightboxPhotoId,
        x: 60 + state.canvasItems.length * 40,
        y: 60 + state.canvasItems.length * 30,
        z: state.canvasItems.length + 1
      });
      saveLocalJSON(STORAGE_KEYS.canvas, state.canvasItems);
    }
    closeLightbox();
    switchView('canvas');
  });

  $('#canvas-auto-btn').addEventListener('click', () => {
    state.canvasItems.forEach((item, idx) => {
      item.x = 32 + (idx % 4) * 235;
      item.y = 32 + Math.floor(idx / 4) * 290;
    });
    saveLocalJSON(STORAGE_KEYS.canvas, state.canvasItems);
    renderCanvas();
  });

  $('#canvas-reset-btn').addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEYS.canvas);
    initCanvasItems();
    renderCanvas();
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
  tryLoadData();
})();
