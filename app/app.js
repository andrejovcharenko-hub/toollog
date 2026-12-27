/* ToolLog v1.0 — Offline Tool & Equipment Tracker */
'use strict';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./service-worker.js').catch(() => {});
  });
}

// 1. OFFLINE QR GENERATOR (V1-V6, ECC L)
const MiniQR = (() => {
  const VERSIONS = [
    { v: 1, size: 21, cap: 17,  dataCw: 19,  eccCw: 7,  blocks: 1, align: [] },
    { v: 2, size: 25, cap: 32,  dataCw: 34,  eccCw: 10, blocks: 1, align: [6, 18] },
    { v: 3, size: 29, cap: 53,  dataCw: 55,  eccCw: 15, blocks: 1, align: [6, 22] },
    { v: 4, size: 33, cap: 78,  dataCw: 80,  eccCw: 20, blocks: 1, align: [6, 26] },
    { v: 5, size: 37, cap: 106, dataCw: 108, eccCw: 26, blocks: 1, align: [6, 30] },
    { v: 6, size: 41, cap: 134, dataCw: 136, eccCw: 18, blocks: 2, align: [6, 34] }
  ];
  const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  for (let x = 1, i = 0; i < 255; i++) {
    EXP[i] = x; LOG[x] = i;
    x <<= 1; if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const gfMul = (a, b) => (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];

  function rsEncode(data, eccLen) {
    let gen = [1];
    for (let i = 0; i < eccLen; i++) {
      const next = new Array(gen.length + 1).fill(0);
      for (let j = 0; j < gen.length; j++) {
        next[j] ^= gen[j];
        next[j + 1] ^= gfMul(gen[j], EXP[i]);
      }
      gen = next;
    }
    const res = data.concat(new Array(eccLen).fill(0));
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) for (let j = 0; j < gen.length; j++) res[i + j] ^= gfMul(gen[j], coef);
    }
    return res.slice(data.length);
  }

  function encodeMatrix(text) {
    let raw = Array.from(new TextEncoder().encode(String(text || '')));
    let ver = VERSIONS.find(v => raw.length <= v.cap);
    if (!ver) { raw = raw.slice(0, 134); ver = VERSIONS[VERSIONS.length - 1]; }
    const bits = [];
    const pushBits = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1); };
    pushBits(0b0100, 4); pushBits(raw.length, 8);
    raw.forEach(b => pushBits(b, 8));
    pushBits(0, Math.min(4, ver.dataCw * 8 - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);
    const cw = [];
    for (let i = 0; i < bits.length; i += 8) {
      let val = 0;
      for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
      cw.push(val);
    }
    const pad = [0xEC, 0x11];
    for (let pi = 0; cw.length < ver.dataCw; pi++) cw.push(pad[pi % 2]);
    const bLen = ver.dataCw / ver.blocks;
    const dBlocks = [], eBlocks = [];
    for (let i = 0; i < ver.blocks; i++) {
      const db = cw.slice(i * bLen, (i + 1) * bLen);
      dBlocks.push(db); eBlocks.push(rsEncode(db, ver.eccCw));
    }
    const finalCw = [];
    for (let i = 0; i < bLen; i++) dBlocks.forEach(b => finalCw.push(b[i]));
    for (let i = 0; i < ver.eccCw; i++) eBlocks.forEach(b => finalCw.push(b[i]));

    const size = ver.size;
    const mat = Array.from({ length: size }, () => new Array(size).fill(false));
    const isFunc = Array.from({ length: size }, () => new Array(size).fill(false));
    const setFunc = (r, c, val) => { if (r >= 0 && r < size && c >= 0 && c < size) { mat[r][c] = val; isFunc[r][c] = true; } };
    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) for (let dc = -1; dc <= 7; dc++) {
        const val = (dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6) &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r0 + dr, c0 + dc, val);
      }
    };
    drawFinder(0, 0); drawFinder(0, size - 7); drawFinder(size - 7, 0);
    ver.align.forEach(r0 => ver.align.forEach(c0 => {
      if (isFunc[r0][c0]) return;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++)
        setFunc(r0 + dr, c0 + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
    }));
    for (let i = 8; i < size - 8; i++) {
      if (!isFunc[6][i]) setFunc(6, i, i % 2 === 0);
      if (!isFunc[i][6]) setFunc(i, 6, i % 2 === 0);
    }
    setFunc(size - 8, 8, true);
    for (let i = 0; i < 9; i++) { if (!isFunc[8][i]) setFunc(8, i, false); if (!isFunc[i][8]) setFunc(i, 8, false); }
    for (let i = 0; i < 8; i++) { if (!isFunc[8][size - 1 - i]) setFunc(8, size - 1 - i, false); if (!isFunc[size - 1 - i][8]) setFunc(size - 1 - i, 8, false); }
    const dataBits = [];
    finalCw.forEach(b => { for (let i = 7; i >= 0; i--) dataBits.push((b >> i) & 1); });
    let idx = 0, up = true;
    for (let c = size - 1; c > 0; c -= 2) {
      if (c === 6) c--;
      for (let step = 0; step < size; step++) {
        const r = up ? (size - 1 - step) : step;
        for (const dc of [0, -1]) {
          const col = c + dc;
          if (!isFunc[r][col]) { mat[r][col] = idx < dataBits.length ? Boolean(dataBits[idx]) : false; idx++; }
        }
      }
      up = !up;
    }
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (!isFunc[r][c] && ((r + c) % 2 === 0)) mat[r][c] = !mat[r][c];
    const fmt = 0x77c4;
    const c1 = [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],[7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]];
    const c2 = [[size-1,8],[size-2,8],[size-3,8],[size-4,8],[size-5,8],[size-6,8],[size-7,8],[8,size-8],[8,size-7],[8,size-6],[8,size-5],[8,size-4],[8,size-3],[8,size-2],[8,size-1]];
    for (let i = 0; i < 15; i++) {
      const bit = Boolean((fmt >> (14 - i)) & 1);
      mat[c1[i][0]][c1[i][1]] = bit; mat[c2[i][0]][c2[i][1]] = bit;
    }
    return mat;
  }

  function toSVG(text) {
    const m = encodeMatrix(text);
    const n = m.length, b = 2, full = n + b * 2;
    let rects = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m[r][c]) rects += `<rect x="${c + b}" y="${r + b}" width="1" height="1"/>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${rects}</g></svg>`;
  }

  return { encodeMatrix, toSVG };
})();

// 2. INDEXEDDB STORAGE
const IDBStore = (() => {
  const DB_NAME = 'toollog_db_v1';
  const STORE = 'kv';
  let dbPromise = null;

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }

  async function get(key) {
    const d = await open();
    return new Promise((res, rej) => {
      const r = d.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }

  async function set(key, val) {
    const d = await open();
    return new Promise((res, rej) => {
      const r = d.transaction(STORE, 'readwrite').objectStore(STORE).put(val, key);
      r.onsuccess = () => res(); r.onerror = () => rej(r.error);
    });
  }

  return { get, set };
})();

// 3. STATE & SAMPLE DATA
const CATEGORIES = ["Power Tools", "Testing & Meters", "Ladders & Access", "Safety & PPE", "Consumables", "Other"];

function makeDefaultDB() {
  const now = Date.now();
  return {
    version: 1,
    updatedAt: now,
    lastBackupAt: null,
    items: [
      { id: 101, type: 'serial', name: "Makita DHP486 Hammer Drill", cat: "Power Tools", sn: "MK-486-019", qty: 1, minQty: 1, status: 'stock', holder: null, checkedOutAt: null, serviceDue: "2027-06-01", serviceInfo: "", note: "With 2x 5Ah batteries", kit: ["2x 5Ah Battery", "Charger", "Hard Case"], kitMissing: [], photo: null, archived: false },
      { id: 102, type: 'serial', name: "Fluke 117 Multimeter", cat: "Testing & Meters", sn: "FLK-117-882", qty: 1, minQty: 1, status: 'out', holder: "Mike R.", checkedOutAt: now - 2 * 86400000, serviceDue: "2027-03-15", serviceInfo: "", note: "Oak St. jobsite", kit: ["Test Leads", "Soft Case"], kitMissing: [], photo: null, archived: false },
      { id: 103, type: 'serial', name: "Bosch GLL 3-80 Laser Level", cat: "Testing & Meters", sn: "BSH-380-405", qty: 1, minQty: 1, status: 'stock', holder: null, checkedOutAt: null, serviceDue: "", serviceInfo: "", note: "Calibrated", kit: ["Tripod Mount", "Target Plate", "Case"], kitMissing: [], photo: null, archived: false },
      { id: 104, type: 'consumable', name: "Wago 221 Lever Nuts (Box 50)", cat: "Consumables", sn: "", qty: 12, minQty: 4, status: 'stock', holder: null, checkedOutAt: null, serviceDue: "", serviceInfo: "", note: "3-port", kit: [], kitMissing: [], photo: null, archived: false }
    ],
    crew: [
      { name: "Mike R.", archived: false },
      { name: "Dave K.", archived: false },
      { name: "Sarah L.", archived: false },
      { name: "Tom B.", archived: false }
    ],
    logs: [
      { id: 1, ts: now - 2 * 86400000, time: new Date(now - 2 * 86400000).toLocaleString('en-US'), type: 'out', text: "Checked out: Fluke 117 Multimeter -> Mike R. (Oak St. jobsite)" }
    ],
    settings: {
      theme: 'light',
      companyName: 'Field Crew',
      overdueDays: 7
    }
  };
}

let db = null;
let currentTab = 'stock';
let statusFilter = 'all';
let catFilter = 'all';
let logTypeFilter = 'all';

let editingItemId = null;
let formItemType = 'serial';
let tempItemPhoto = null;
let activeItemId = null;
let selectedCrew = null;
let stickerItemId = null;
let activeCrewName = null;

let html5QrCode = null;
let scanTarget = 'search';
let torchOn = false;
let auditActive = false;
let auditScannedIds = new Set();
let lastScanCode = '';
let lastScanTs = 0;

let pendingImportObj = null;
let undoSnapshot = null;
let undoTimer = null;

async function initApp() {
  const stored = await IDBStore.get('db');
  db = stored ? normalizeDB(stored) : makeDefaultDB();
  if (!stored) await saveDB();

  initModalGuards();
  applyTheme(db.settings.theme || 'light');
  renderAll();
}

function normalizeDB(raw) {
  const base = makeDefaultDB();
  return {
    version: 1,
    updatedAt: raw.updatedAt || Date.now(),
    lastBackupAt: raw.lastBackupAt || null,
    items: Array.isArray(raw.items) ? raw.items : [],
    crew: Array.isArray(raw.crew) ? raw.crew : [],
    logs: Array.isArray(raw.logs) ? raw.logs : [],
    settings: Object.assign({}, base.settings, raw.settings || {})
  };
}

async function saveDB() {
  if (!db) return;
  db.updatedAt = Date.now();
  await IDBStore.set('db', db);
  updateBackupDot();
}

function updateBackupDot() {
  const dot = document.getElementById('navBackupDot');
  if (!dot) return;
  if (!db.lastBackupAt) { dot.classList.remove('hidden'); return; }
  const days = Math.floor((Date.now() - db.lastBackupAt) / 86400000);
  dot.classList.toggle('hidden', days <= 7);
}

// 4. THEME
function applyTheme(t) {
  const isDark = (t === 'dark');
  document.body.classList.toggle('theme-dark', isDark);
  document.getElementById('themeLabel').textContent = isDark ? 'Dark' : 'Light';
  document.getElementById('metaThemeColor').setAttribute('content', isDark ? '#121214' : '#18181B');
}

function toggleTheme() {
  db.settings.theme = (db.settings.theme === 'dark') ? 'light' : 'dark';
  applyTheme(db.settings.theme);
  saveDB();
}

// 5. UTILS & UNDO
function escHtml(str) {
  return String(str || '').replace(/[&<>"']/g, s => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[s]));
}

function addLog(type, text) {
  db.logs.unshift({ id: Date.now() + Math.floor(Math.random()*999), ts: Date.now(), time: new Date().toLocaleString('en-US'), type, text });
}

function isOverdue(it) {
  if (it.status !== 'out' || !it.checkedOutAt) return false;
  return ((Date.now() - it.checkedOutAt) / 86400000) > (db.settings.overdueDays || 7);
}

function isServiceDueSoon(it) {
  if (!it.serviceDue) return false;
  const due = new Date(it.serviceDue).getTime();
  return !isNaN(due) && (due - Date.now()) < 14 * 86400000;
}

function daysOut(it) {
  if (!it.checkedOutAt) return 0;
  return Math.floor((Date.now() - it.checkedOutAt) / 86400000);
}

function ensureSn(it) {
  if (!it.sn) { it.sn = 'TL-' + String(it.id).slice(-6); saveDB(); }
  return it.sn;
}

function getCatSvg(cat) {
  const map = {
    "Power Tools": '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    "Testing & Meters": '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
    "Ladders & Access": '<line x1="8" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="16" y2="21"/><line x1="8" y1="8" x2="16" y2="8"/><line x1="8" y1="14" x2="16" y2="14"/>',
    "Safety & PPE": '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    "Consumables": '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>'
  };
  return `<svg class="ico ico-sm" viewBox="0 0 24 24">${map[cat] || map["Consumables"]}</svg>`;
}

function pushUndo(label) {
  undoSnapshot = JSON.stringify(db);
  document.getElementById('undoText').textContent = label;
  document.getElementById('undoToast').classList.remove('hidden');
  document.getElementById('fabAdd').classList.add('hidden');
  if (undoTimer) clearTimeout(undoTimer);
  undoTimer = setTimeout(() => {
    document.getElementById('undoToast').classList.add('hidden');
    undoSnapshot = null;
    if (currentTab === 'stock') document.getElementById('fabAdd').classList.remove('hidden');
  }, 5000);
}

async function executeUndo() {
  if (!undoSnapshot) return;
  db = JSON.parse(undoSnapshot);
  undoSnapshot = null;
  document.getElementById('undoToast').classList.add('hidden');
  if (currentTab === 'stock') document.getElementById('fabAdd').classList.remove('hidden');
  await saveDB();
  renderAll();
}

function initModalGuards() {
  document.querySelectorAll('.modal').forEach(m => {
    m.addEventListener('click', (e) => {
      if (e.target !== m) return;
      if (m.dataset.guard === 'true') return;
      if (m.id === 'scanModal') { stopScanner(); return; }
      closeModals(true);
    });
  });
}

function closeModals(force = false) {
  if (!force) return;
  document.querySelectorAll('.modal').forEach(m => m.classList.remove('open'));
}

// 6. TABS & RENDER
function openTab(tab) {
  currentTab = tab;
  ['stock', 'crew', 'logs', 'settings'].forEach(t => document.getElementById('tab-' + t).classList.toggle('hidden', t !== tab));
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.getElementById('fabAdd').classList.toggle('hidden', tab !== 'stock');
  renderAll();
}

function renderAll() {
  if (!db) return;
  updateBackupDot();
  renderStock();
  renderCrew();
  renderLogs();
  renderSettings();
}

function setStatusFilter(st) { statusFilter = (statusFilter === st && st !== 'all') ? 'all' : st; renderStock(); }
function setCatFilter(c) { catFilter = (catFilter === c && c !== 'all') ? 'all' : c; renderStock(); }
function clearSearch() { document.getElementById('searchInput').value = ''; renderStock(); }

function renderStock() {
  const active = db.items.filter(i => !i.archived);
  const cAll = active.length;
  const cStock = active.filter(i => i.status === 'stock').length;
  const cOut = active.filter(i => i.status === 'out').length;
  const cServ = active.filter(i => i.status === 'service').length;

  document.getElementById('summaryGrid').innerHTML = `
    <div class="sum-card ${statusFilter === 'all' ? 'active' : ''}" onclick="setStatusFilter('all')"><div class="sum-val">${cAll}</div><div class="sum-lbl">Total</div></div>
    <div class="sum-card s-stock ${statusFilter === 'stock' ? 'active' : ''}" onclick="setStatusFilter('stock')"><div class="sum-val">${cStock}</div><div class="sum-lbl">In Shop</div></div>
    <div class="sum-card s-out ${statusFilter === 'out' ? 'active' : ''}" onclick="setStatusFilter('out')"><div class="sum-val">${cOut}</div><div class="sum-lbl">Checked Out</div></div>
    <div class="sum-card s-service ${statusFilter === 'service' ? 'active' : ''}" onclick="setStatusFilter('service')"><div class="sum-val">${cServ}</div><div class="sum-lbl">Service</div></div>
  `;

  document.getElementById('catChips').innerHTML =
    `<button class="chip ${catFilter === 'all' ? 'active' : ''}" onclick="setCatFilter('all')">All</button>` +
    CATEGORIES.map(c => `<button class="chip ${catFilter === c ? 'active' : ''}" onclick="setCatFilter('${escHtml(c).replace(/'/g,"\\'")}')">${escHtml(c)}</button>`).join('');

  const rawQ = document.getElementById('searchInput').value.trim();
  const q = rawQ.toLowerCase();
  document.getElementById('clearSearchBtn').classList.toggle('hidden', !rawQ);

  const filtered = active.filter(i => {
    if (statusFilter !== 'all' && i.status !== statusFilter) return false;
    if (catFilter !== 'all' && i.cat !== catFilter) return false;
    if (q) {
      return i.name.toLowerCase().includes(q) || (i.sn && i.sn.toLowerCase().includes(q)) ||
        (i.holder && i.holder.toLowerCase().includes(q)) || (i.note && i.note.toLowerCase().includes(q));
    }
    return true;
  });

  const list = document.getElementById('stockList');
  if (!filtered.length && rawQ) {
    list.innerHTML = `<div class="card" style="text-align:center;padding:18px;">
      <div class="card-title">No match for <span class="mono">${escHtml(rawQ)}</span></div>
      <div class="card-meta" style="margin-bottom:12px;">Not in inventory yet</div>
      <button class="btn btn-primary" style="width:100%" onclick="openItemModalWithSn()">+ Add Tool with this S/N</button>
    </div>`;
    return;
  }

  list.innerHTML = filtered.map(i => {
    const overdue = isOverdue(i);
    const dueSoon = isServiceDueSoon(i);
    const stripe = overdue ? 'stripe-overdue' : `stripe-${i.status}`;
    let badge = '';
    if (i.type === 'consumable') {
      const low = i.qty <= i.minQty;
      badge = `<span class="badge ${low ? 'service' : 'stock'} mono">${i.qty} pcs${low ? ' (LOW)' : ''}</span>`;
    } else if (i.status === 'stock') {
      badge = `<span class="badge stock">In Shop</span>`;
    } else if (i.status === 'out') {
      badge = `<span class="badge ${overdue ? 'service' : 'out'}">${escHtml(i.holder)} · ${daysOut(i)}d</span>`;
    } else {
      badge = `<span class="badge service">In Service</span>`;
    }

    let extraBadges = '';
    if (i.kitMissing && i.kitMissing.length) extraBadges += `<span class="badge service">Missing: ${escHtml(i.kitMissing.join(', '))}</span>`;
    if (dueSoon) extraBadges += `<span class="badge service">Inspection due: ${escHtml(i.serviceDue)}</span>`;

    let actionBtn = '';
    if (i.type === 'consumable') {
      actionBtn = `<button class="btn btn-primary" onclick="openCheckoutModal(${i.id})">Take Qty</button>
                   <button class="btn btn-secondary" onclick="restockConsumable(${i.id})">+ Restock</button>`;
    } else if (i.status === 'stock') {
      actionBtn = `<button class="btn btn-primary" onclick="openCheckoutModal(${i.id})">Check Out</button>`;
    } else if (i.status === 'out') {
      actionBtn = `<button class="btn btn-secondary" onclick="openReturnModal(${i.id})">Return</button>`;
    } else {
      actionBtn = `<button class="btn btn-primary" onclick="returnFromService(${i.id})">Back from Service</button>`;
    }

    return `
      <div class="card ${stripe}">
        <div class="card-top card-clickable" onclick="openItemModal(${i.id})">
          <div class="card-head">
            <div class="cat-icon">${getCatSvg(i.cat)}</div>
            <div>
              <div class="card-title">${escHtml(i.name)}</div>
              <div class="card-meta">${i.sn ? `<span class="mono">${escHtml(i.sn)}</span>` : escHtml(i.cat)}${i.note ? ' · ' + escHtml(i.note) : ''}</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            ${i.photo ? `<img src="${i.photo}" class="thumb-mini" onclick="event.stopPropagation();viewPhoto(${i.id})" alt="Photo">` : ''}
            ${badge}
          </div>
        </div>
        ${i.status === 'service' && i.serviceInfo ? `<div class="card-meta" style="color:var(--danger)">Service: ${escHtml(i.serviceInfo)}</div>` : ''}
        ${extraBadges ? `<div class="badges-row">${extraBadges}</div>` : ''}
        <div class="card-actions">
          ${actionBtn}
          ${i.type === 'serial' ? `<button class="btn btn-secondary btn-sq" onclick="openStickerModal(${i.id})" title="QR Label"><svg class="ico ico-sm" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM18 18h3v3h-3z"/></svg></button>` : ''}
        </div>
      </div>`;
  }).join('') || '<div class="card-meta" style="text-align:center;padding:24px;">No tools yet. Tap "+ Add Tool" to start.</div>';
}

// 7. CRUD
function setFormItemType(type) {
  formItemType = type;
  document.getElementById('segSerial').classList.toggle('active', type === 'serial');
  document.getElementById('segConsumable').classList.toggle('active', type === 'consumable');
  document.getElementById('serialFields').classList.toggle('hidden', type !== 'serial');
  document.getElementById('consumableFields').classList.toggle('hidden', type !== 'consumable');
  document.getElementById('kitFieldWrap').classList.toggle('hidden', type !== 'serial');
  document.getElementById('serviceDueWrap').classList.toggle('hidden', type !== 'serial');
}

function openItemModal(editId = null) {
  editingItemId = editId;
  tempItemPhoto = null;
  if (editId) {
    const it = db.items.find(i => i.id === editId);
    if (!it) return;
    document.getElementById('itemModalTitle').textContent = 'Edit Tool';
    setFormItemType(it.type);
    document.getElementById('fItemName').value = it.name;
    document.getElementById('fItemCat').value = it.cat;
    document.getElementById('fItemSn').value = it.sn || '';
    document.getElementById('fItemKit').value = (it.kit || []).join(', ');
    document.getElementById('fItemServiceDue').value = it.serviceDue || '';
    document.getElementById('fItemQty').value = it.qty;
    document.getElementById('fItemMinQty').value = it.minQty;
    document.getElementById('fItemNote').value = it.note || '';
    tempItemPhoto = it.photo || null;
    const prev = document.getElementById('fItemPhotoPrev');
    if (tempItemPhoto) { prev.src = tempItemPhoto; prev.classList.remove('hidden'); document.getElementById('fItemPhotoClear').classList.remove('hidden'); }
    else { prev.classList.add('hidden'); document.getElementById('fItemPhotoClear').classList.add('hidden'); }
    document.getElementById('editDangerZone').classList.remove('hidden');
    document.getElementById('btnToggleService').classList.toggle('hidden', it.type !== 'serial' || it.status === 'service');
  } else {
    document.getElementById('itemModalTitle').textContent = 'Add Tool';
    setFormItemType('serial');
    document.getElementById('fItemName').value = '';
    document.getElementById('fItemCat').value = 'Power Tools';
    document.getElementById('fItemSn').value = '';
    document.getElementById('fItemKit').value = '';
    document.getElementById('fItemServiceDue').value = '';
    document.getElementById('fItemQty').value = 10;
    document.getElementById('fItemMinQty').value = 3;
    document.getElementById('fItemNote').value = '';
    document.getElementById('fItemPhotoPrev').classList.add('hidden');
    document.getElementById('fItemPhotoClear').classList.add('hidden');
    document.getElementById('editDangerZone').classList.add('hidden');
  }
  document.getElementById('itemMoreBox').open = Boolean(editId && (tempItemPhoto || document.getElementById('fItemNote').value || document.getElementById('fItemServiceDue').value));
  document.getElementById('itemModal').classList.add('open');
}

function openItemModalWithSn() {
  const sn = document.getElementById('searchInput').value.trim();
  clearSearch();
  openItemModal(null);
  document.getElementById('fItemSn').value = sn;
}

async function saveItemForm() {
  const name = document.getElementById('fItemName').value.trim();
  if (!name) { alert('Enter a tool name.'); return; }
  const cat = document.getElementById('fItemCat').value;
  const note = document.getElementById('fItemNote').value.trim();
  const kitRaw = document.getElementById('fItemKit').value.trim();
  const kit = kitRaw ? kitRaw.split(',').map(s => s.trim()).filter(Boolean) : [];
  const serviceDue = document.getElementById('fItemServiceDue').value || '';

  if (formItemType === 'serial') {
    const snInput = document.getElementById('fItemSn').value.trim();
    if (snInput) {
      const dup = db.items.find(i => !i.archived && i.id !== editingItemId && i.sn && i.sn.toLowerCase() === snInput.toLowerCase());
      if (dup) { alert(`Serial number ${snInput} already exists (${dup.name}).`); return; }
    }
    if (editingItemId) {
      const it = db.items.find(i => i.id === editingItemId);
      it.name = name; it.cat = cat; it.type = 'serial';
      it.sn = snInput || it.sn || ('TL-' + String(it.id).slice(-6));
      it.kit = kit; it.serviceDue = serviceDue; it.note = note; it.photo = tempItemPhoto;
      addLog('other', `Updated: ${name} (${it.sn})`);
    } else {
      const id = Date.now();
      const sn = snInput || ('TL-' + String(id).slice(-6));
      db.items.unshift({ id, type: 'serial', name, cat, sn, qty: 1, minQty: 1, status: 'stock', holder: null, checkedOutAt: null, serviceDue, serviceInfo: '', note, kit, kitMissing: [], photo: tempItemPhoto, archived: false });
      addLog('other', `Added: ${name} (${sn})`);
    }
  } else {
    const qty = Math.max(0, parseInt(document.getElementById('fItemQty').value, 10) || 0);
    const minQty = Math.max(0, parseInt(document.getElementById('fItemMinQty').value, 10) || 0);
    if (editingItemId) {
      const it = db.items.find(i => i.id === editingItemId);
      it.name = name; it.cat = cat; it.type = 'consumable'; it.qty = qty; it.minQty = minQty; it.note = note; it.photo = tempItemPhoto;
      addLog('other', `Updated consumable: ${name} (${qty} pcs)`);
    } else {
      const id = Date.now();
      db.items.unshift({ id, type: 'consumable', name, cat, sn: '', qty, minQty, status: 'stock', holder: null, checkedOutAt: null, serviceDue: '', serviceInfo: '', note, kit: [], kitMissing: [], photo: tempItemPhoto, archived: false });
      addLog('other', `Added consumable: ${name} (${qty} pcs)`);
    }
  }
  await saveDB(); closeModals(true); renderAll();
}

function handlePhotoUpload(ev, target) {
  const file = ev.target.files && ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  const r = new FileReader();
  r.onload = () => {
    const img = new Image();
    img.onload = () => {
      const MAX = 640; let w = img.width, h = img.height;
      if (w > MAX || h > MAX) { if (w >= h) { h = Math.round(h * MAX / w); w = MAX; } else { w = Math.round(w * MAX / h); h = MAX; } }
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      tempItemPhoto = c.toDataURL('image/jpeg', 0.65);
      const p = document.getElementById('fItemPhotoPrev'); p.src = tempItemPhoto; p.classList.remove('hidden');
      document.getElementById('fItemPhotoClear').classList.remove('hidden');
    };
    img.src = r.result;
  };
  r.readAsDataURL(file);
}

function clearFormPhoto() {
  tempItemPhoto = null;
  document.getElementById('fItemPhotoPrev').classList.add('hidden');
  document.getElementById('fItemPhotoClear').classList.add('hidden');
}

function viewPhoto(id) {
  const it = db.items.find(i => i.id === id);
  if (!it || !it.photo) return;
  document.getElementById('photoViewImg').src = it.photo;
  document.getElementById('photoViewModal').classList.add('open');
}

async function restockConsumable(id) {
  const it = db.items.find(i => i.id === id);
  if (!it) return;
  const add = parseInt(prompt(`Add quantity to "${it.name}" (current: ${it.qty}):`, '5'), 10);
  if (!add || add <= 0) return;
  pushUndo(`Restocked ${it.name} (+${add})`);
  it.qty += add;
  addLog('other', `Restocked: ${it.name} (+${add}, now ${it.qty})`);
  await saveDB(); renderAll();
}

function openServiceModalFromEdit() {
  activeItemId = editingItemId;
  const it = db.items.find(i => i.id === activeItemId);
  document.getElementById('serviceTitle').textContent = `Service: ${it.name}`;
  document.getElementById('serviceInfoInput').value = it.serviceInfo || '';
  closeModals(true);
  document.getElementById('serviceModal').classList.add('open');
}

async function confirmService() {
  const it = db.items.find(i => i.id === activeItemId);
  if (!it) return;
  const info = document.getElementById('serviceInfoInput').value.trim();
  pushUndo(`In Service: ${it.name}`);
  it.status = 'service'; it.holder = null; it.checkedOutAt = null; it.serviceInfo = info;
  addLog('service', `Sent to service: ${it.name}${info ? ' (' + info + ')' : ''}`);
  await saveDB(); closeModals(true); renderAll();
}

async function returnFromService(id) {
  const it = db.items.find(i => i.id === id);
  if (!it) return;
  pushUndo(`Returned from service: ${it.name}`);
  it.status = 'stock'; it.serviceInfo = '';
  addLog('return', `Back from service: ${it.name}`);
  await saveDB(); renderAll();
}

async function archiveItemFromEdit() {
  const it = db.items.find(i => i.id === editingItemId);
  if (!it) return;
  if (it.status === 'out') { alert(`Cannot archive — currently checked out to ${it.holder}. Return it first.`); return; }
  pushUndo(`Archived: ${it.name}`);
  it.archived = true;
  addLog('other', `Archived: ${it.name}`);
  await saveDB(); closeModals(true); renderAll();
}

function openArchiveModal() {
  const arr = db.items.filter(i => i.archived);
  document.getElementById('archiveList').innerHTML = arr.length ? arr.map(i => `
    <div class="person-item-row">
      <div class="card-title">${escHtml(i.name)}</div>
      <div class="card-meta mono">${escHtml(i.sn || i.cat)}</div>
      <div class="person-item-actions">
        <button class="btn btn-primary" onclick="restoreArchived(${i.id})">Restore</button>
        <button class="btn btn-danger" onclick="deleteArchived(${i.id})">Delete</button>
      </div>
    </div>`).join('') : '<div class="card-meta" style="text-align:center;padding:16px;">Archive is empty.</div>';
  document.getElementById('archiveModal').classList.add('open');
}

async function restoreArchived(id) {
  const it = db.items.find(i => i.id === id);
  if (it) it.archived = false;
  await saveDB(); openArchiveModal(); renderAll();
}

async function deleteArchived(id) {
  db.items = db.items.filter(i => i.id !== id);
  await saveDB(); openArchiveModal(); renderAll();
}

// 8. CHECK OUT & RETURN
function appendNote(id, tag) {
  const el = document.getElementById(id);
  const cur = el.value.trim();
  if (!cur) el.value = tag; else if (!cur.includes(tag)) el.value = cur + ', ' + tag;
}

function openCheckoutModal(id) {
  activeItemId = id;
  const it = db.items.find(i => i.id === id);
  if (!it) return;
  const crew = db.crew.filter(c => !c.archived);
  if (!crew.length) { alert('Add a crew member first.'); openTab('crew'); return; }
  selectedCrew = crew[0].name;
  document.getElementById('checkoutTitle').textContent = `Check Out: ${it.name}`;
  document.getElementById('checkoutNote').value = '';
  const isCons = it.type === 'consumable';
  document.getElementById('checkoutQtyBox').classList.toggle('hidden', !isCons);
  if (isCons) { document.getElementById('checkoutQtyInput').value = 1; document.getElementById('checkoutQtyInput').max = it.qty; }
  const hasKit = !isCons && it.kit && it.kit.length > 0;
  document.getElementById('checkoutKitBox').classList.toggle('hidden', !hasKit);
  if (hasKit) {
    document.getElementById('checkoutKitList').innerHTML = it.kit.map((k, idx) =>
      `<label class="kit-row"><input type="checkbox" data-kidx="${idx}" ${!(it.kitMissing||[]).includes(k) ? 'checked' : ''}><span>${escHtml(k)}</span></label>`
    ).join('');
  }
  renderCrewPicker();
  document.getElementById('checkoutModal').classList.add('open');
}

function renderCrewPicker() {
  document.getElementById('crewPicker').innerHTML = db.crew.filter(c => !c.archived).map(c => {
    const safe = escHtml(c.name).replace(/'/g, "\\'");
    return `<button class="crew-btn ${c.name === selectedCrew ? 'selected' : ''}" onclick="selectedCrew='${safe}';renderCrewPicker()">${escHtml(c.name)}</button>`;
  }).join('');
}

async function confirmCheckout() {
  const it = db.items.find(i => i.id === activeItemId);
  if (!it || !selectedCrew) return;
  const note = document.getElementById('checkoutNote').value.trim();
  if (it.type === 'consumable') {
    const qty = Math.max(1, parseInt(document.getElementById('checkoutQtyInput').value, 10) || 1);
    if (qty > it.qty) { alert(`Only ${it.qty} left in shop.`); return; }
    pushUndo(`Took ${qty}x ${it.name}`);
    it.qty -= qty;
    addLog('out', `Taken: ${qty}x ${it.name} -> ${selectedCrew}${note ? ' (' + note + ')' : ''}`);
  } else {
    pushUndo(`Checked out ${it.name} to ${selectedCrew}`);
    it.holder = selectedCrew; it.status = 'out'; it.checkedOutAt = Date.now();
    if (note) it.note = note;
    if (it.kit && it.kit.length) {
      const miss = [];
      document.querySelectorAll('#checkoutKitList input[type="checkbox"]').forEach(cb => { if (!cb.checked) miss.push(it.kit[Number(cb.dataset.kidx)]); });
      it.kitMissing = miss;
    }
    addLog('out', `Checked out: ${it.name} -> ${selectedCrew}${note ? ' (' + note + ')' : ''}`);
  }
  await saveDB(); closeModals(true); renderAll();
}

function openReturnModal(id) {
  activeItemId = id;
  const it = db.items.find(i => i.id === id);
  if (!it) return;
  document.getElementById('returnTitle').textContent = `Return: ${it.name}`;
  document.getElementById('returnNote').value = '';
  const hasKit = it.kit && it.kit.length > 0;
  document.getElementById('returnKitBox').classList.toggle('hidden', !hasKit);
  if (hasKit) {
    document.getElementById('returnKitList').innerHTML = it.kit.map((k, idx) =>
      `<label class="kit-row"><input type="checkbox" data-rkidx="${idx}" ${!(it.kitMissing||[]).includes(k) ? 'checked' : ''}><span>${escHtml(k)}</span></label>`
    ).join('');
  }
  document.getElementById('returnModal').classList.add('open');
}

async function confirmReturn() {
  const it = db.items.find(i => i.id === activeItemId);
  if (!it) return;
  const prev = it.holder;
  const note = document.getElementById('returnNote').value.trim();
  pushUndo(`Returned ${it.name}`);
  if (it.kit && it.kit.length) {
    const miss = [];
    document.querySelectorAll('#returnKitList input[type="checkbox"]').forEach(cb => { if (!cb.checked) miss.push(it.kit[Number(cb.dataset.rkidx)]); });
    it.kitMissing = miss;
  }
  it.holder = null; it.status = 'stock'; it.checkedOutAt = null;
  if (note) it.note = note;
  addLog('return', `Returned: ${it.name} (from ${prev})${note ? ' (' + note + ')' : ''}`);
  await saveDB(); closeModals(true); renderAll();
}

// 9. CREW & HANDOVER SHEET
function renderCrew() {
  const crew = db.crew.filter(c => !c.archived);
  document.getElementById('crewList').innerHTML = crew.map(c => {
    const held = db.items.filter(i => !i.archived && i.status === 'out' && i.holder === c.name);
    const overdue = held.some(isOverdue);
    const safe = escHtml(c.name).replace(/'/g, "\\'");
    return `
      <div class="card card-clickable ${held.length ? (overdue ? 'stripe-overdue' : 'stripe-out') : 'stripe-stock'}" onclick="openCrewModal('${safe}')">
        <div class="card-top">
          <div class="card-title">${escHtml(c.name)}</div>
          <span class="badge ${held.length ? (overdue ? 'service' : 'out') : 'stock'} mono">Tools: ${held.length}</span>
        </div>
        <div class="card-meta">${held.length ? held.map(h => escHtml(h.name)).join(' · ') : 'No tools assigned'}</div>
      </div>`;
  }).join('') || '<div class="card-meta" style="text-align:center;padding:24px;">No crew members yet.</div>';
}

async function addCrewMember() {
  const inp = document.getElementById('newCrewName');
  const name = inp.value.trim();
  if (!name) return;
  const ex = db.crew.find(c => c.name.toLowerCase() === name.toLowerCase());
  if (ex) { ex.archived = false; inp.value = ''; await saveDB(); renderCrew(); return; }
  db.crew.push({ name, archived: false });
  inp.value = '';
  await saveDB(); renderCrew();
}

function openCrewModal(name) {
  activeCrewName = name;
  const held = db.items.filter(i => !i.archived && i.status === 'out' && i.holder === name);
  document.getElementById('crewModalTitle').textContent = name;
  document.getElementById('crewModalCount').textContent = `Tools: ${held.length}`;
  document.getElementById('crewModalItems').innerHTML = held.length ? held.map(i => `
    <div class="person-item-row">
      <div class="card-title" style="font-size:14px;">${escHtml(i.name)}</div>
      <div class="card-meta mono">${escHtml(i.sn || i.cat)} · ${daysOut(i)}d</div>
      <div class="person-item-actions">
        <button class="btn btn-primary" onclick="closeModals(true);openReturnModal(${i.id})">Return</button>
        <button class="btn btn-secondary" onclick="closeModals(true);openCheckoutModal(${i.id})">Reassign</button>
      </div>
    </div>`).join('') : '<div class="card-meta" style="text-align:center;padding:16px 0;">No tools assigned.</div>';

  const safe = escHtml(name).replace(/'/g, "\\'");
  document.getElementById('crewModalFooter').innerHTML = `
    ${held.length ? `<button class="btn btn-warn" style="width:100%;margin-bottom:8px;" onclick="returnAllFromCrew('${safe}')">Return All (${held.length})</button>` : `<button class="btn btn-danger" style="width:100%;margin-bottom:8px;" onclick="deleteCrew('${safe}')">Remove Crew Member</button>`}
    <button class="btn btn-secondary" style="width:100%;" onclick="closeModals(true)">Close</button>
  `;
  document.getElementById('crewModal').classList.add('open');
}

async function returnAllFromCrew(name) {
  const held = db.items.filter(i => !i.archived && i.status === 'out' && i.holder === name);
  if (!held.length) return;
  pushUndo(`Returned all from ${name}`);
  held.forEach(it => { it.holder = null; it.status = 'stock'; it.checkedOutAt = null; addLog('return', `Bulk return: ${it.name} (from ${name})`); });
  await saveDB(); renderAll(); openCrewModal(name);
}

async function deleteCrew(name) {
  const c = db.crew.find(x => x.name === name);
  if (c) c.archived = true;
  await saveDB(); closeModals(true); renderCrew();
}

function openBulkCheckout() {
  const avail = db.items.filter(i => !i.archived && i.type === 'serial' && i.status === 'stock');
  document.getElementById('bulkTitle').textContent = `Assign to ${activeCrewName}`;
  document.getElementById('bulkList').innerHTML = avail.length ? avail.map(i => `
    <div class="person-item-row" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
      <div><div class="card-title" style="font-size:14px;">${escHtml(i.name)}</div><div class="card-meta mono">${escHtml(i.sn)}</div></div>
      <button class="btn btn-primary" style="flex:0 0 auto;min-height:36px;padding:7px 12px;" onclick="bulkAssignOne(${i.id})">+ Assign</button>
    </div>`).join('') : '<div class="card-meta" style="text-align:center;padding:16px;">No available tools in shop.</div>';
  closeModals(true);
  document.getElementById('bulkModal').classList.add('open');
}

async function bulkAssignOne(id) {
  const it = db.items.find(i => i.id === id);
  if (!it || !activeCrewName) return;
  it.holder = activeCrewName; it.status = 'out'; it.checkedOutAt = Date.now();
  addLog('out', `Checked out: ${it.name} -> ${activeCrewName}`);
  await saveDB(); renderAll(); openBulkCheckout();
}

function printHandoverSheet() {
  const held = db.items.filter(i => !i.archived && i.status === 'out' && i.holder === activeCrewName);
  const rows = held.map((it, idx) => `<tr><td>${idx+1}</td><td><strong>${escHtml(it.name)}</strong><br><small>${escHtml(it.cat)}</small></td><td style="font-family:monospace">${escHtml(it.sn || '—')}</td><td>${escHtml(it.note || 'Good')}</td></tr>`).join('') || '<tr><td colspan="4" style="text-align:center;">No tools</td></tr>';
  document.getElementById('printArea').innerHTML = `
    <div class="act-doc">
      <h1>Equipment Handover Sheet — ${escHtml(db.settings.companyName || 'ToolLog')}</h1>
      <div class="act-meta"><div><strong>Crew Member:</strong> ${escHtml(activeCrewName)}</div><div><strong>Date:</strong> ${new Date().toLocaleDateString('en-US')}</div></div>
      <table class="act-table"><thead><tr><th>#</th><th>Equipment</th><th>Serial / Tag</th><th>Notes</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="act-signs">
        <div class="act-sign-col"><div><strong>Issued by:</strong></div><div class="act-line"></div></div>
        <div class="act-sign-col"><div><strong>Received by (${escHtml(activeCrewName)}):</strong></div><div class="act-line"></div></div>
      </div>
    </div>`;
  window.print();
}

// 10. LOGS & SETTINGS
function setLogTypeFilter(t) { logTypeFilter = t; renderLogs(); }

function renderLogs() {
  const types = [{ id: 'all', lbl: 'All' }, { id: 'out', lbl: 'Check Out' }, { id: 'return', lbl: 'Returns' }, { id: 'service', lbl: 'Service' }, { id: 'audit', lbl: 'Audits' }];
  document.getElementById('logTypeChips').innerHTML = types.map(t => `<button class="chip ${logTypeFilter === t.id ? 'active' : ''}" onclick="setLogTypeFilter('${t.id}')">${t.lbl}</button>`).join('');
  const q = (document.getElementById('logSearchInput').value || '').trim().toLowerCase();
  const filtered = db.logs.filter(l => (logTypeFilter === 'all' || l.type === logTypeFilter) && (!q || l.text.toLowerCase().includes(q)));
  document.getElementById('logsList').innerHTML = filtered.slice(0, 200).map(l => `
    <div class="card ${l.type === 'out' ? 'stripe-out' : l.type === 'return' ? 'stripe-stock' : l.type === 'service' ? 'stripe-service' : ''}">
      <div class="card-meta mono" style="margin-top:0">${escHtml(l.time)}</div>
      <div style="margin-top:3px;font-size:13px;font-weight:600;">${escHtml(l.text)}</div>
    </div>`).join('') || '<div class="card-meta" style="text-align:center;padding:24px;">No log entries.</div>';
}

async function renderSettings() {
  document.getElementById('companyNameInput').value = db.settings.companyName || '';
  document.getElementById('overdueDaysInput').value = db.settings.overdueDays || 7;
  document.getElementById('archiveCount').textContent = db.items.filter(i => i.archived).length;
  const rb = await IDBStore.get('rollback');
  document.getElementById('rollbackRow').classList.toggle('hidden', !rb);
}

async function updateSettings() {
  db.settings.companyName = document.getElementById('companyNameInput').value.trim() || 'Field Crew';
  db.settings.overdueDays = Math.max(1, parseInt(document.getElementById('overdueDaysInput').value, 10) || 7);
  await saveDB(); renderStock();
}

// 11. SCANNER & AUDIT
function startScanner(target) {
  if (typeof Html5Qrcode === 'undefined') { alert('html5-qrcode.min.js not found.'); return; }
  scanTarget = target; torchOn = false; auditActive = (target === 'audit');
  document.getElementById('scanModalTitle').textContent = auditActive ? 'Inventory Audit' : 'Scan QR / Barcode';
  document.getElementById('auditLiveBox').classList.toggle('hidden', !auditActive);
  document.getElementById('finishAuditBtn').classList.toggle('hidden', !auditActive);
  if (auditActive) updateAuditLiveBox();
  document.getElementById('scanModal').classList.add('open');
  html5QrCode = new Html5Qrcode('reader');
  html5QrCode.start({ facingMode: 'environment' }, { fps: 12, qrbox: { width: 250, height: 170 } }, onScanSuccess, () => {})
    .catch(() => { alert('Camera access denied or HTTPS required.'); stopScanner(); });
}

function onScanSuccess(code) {
  const now = Date.now();
  if (code === lastScanCode && now - lastScanTs < 1400) return;
  lastScanCode = code; lastScanTs = now;
  if (scanTarget === 'audit') {
    const it = db.items.find(i => !i.archived && i.sn && i.sn.toLowerCase() === code.trim().toLowerCase());
    if (it) { auditScannedIds.add(it.id); updateAuditLiveBox(`Verified: ${it.name}`); }
    else updateAuditLiveBox(`Unknown code: ${code}`);
    return;
  }
  if (scanTarget === 'search') { openTab('stock'); document.getElementById('searchInput').value = code.trim(); renderStock(); }
  else if (scanTarget === 'sn') { document.getElementById('fItemSn').value = code.trim(); }
  stopScanner();
}

async function toggleTorch() {
  if (!html5QrCode || !html5QrCode.isScanning) return;
  try { torchOn = !torchOn; await html5QrCode.applyVideoConstraints({ advanced: [{ torch: torchOn }] }); } catch (_) { torchOn = false; }
}

function stopScanner() {
  auditActive = false;
  if (html5QrCode && html5QrCode.isScanning) html5QrCode.stop().then(() => { html5QrCode.clear(); document.getElementById('scanModal').classList.remove('open'); }).catch(() => document.getElementById('scanModal').classList.remove('open'));
  else document.getElementById('scanModal').classList.remove('open');
}

function startAuditMode() { auditScannedIds = new Set(); startScanner('audit'); }

function updateAuditLiveBox(msg = '') {
  const expected = db.items.filter(i => !i.archived && i.type === 'serial' && i.status === 'stock');
  document.getElementById('auditLiveBox').innerHTML = `<div class="mono" style="font-weight:800;">Verified: ${auditScannedIds.size} / ${expected.length} in shop</div>${msg ? `<div class="card-meta">${escHtml(msg)}</div>` : ''}`;
}

async function finishAuditMode() {
  stopScanner();
  const expected = db.items.filter(i => !i.archived && i.type === 'serial' && i.status === 'stock');
  const found = expected.filter(i => auditScannedIds.has(i.id));
  const missing = expected.filter(i => !auditScannedIds.has(i.id));
  addLog('audit', `Audit: verified ${found.length}/${expected.length}. Missing: ${missing.length}`);
  await saveDB(); renderLogs();
  document.getElementById('auditReportBody').innerHTML = `
    <div class="card stripe-stock"><div class="card-title">Verified (${found.length})</div><div class="card-meta">${found.length ? found.map(i => escHtml(i.name)).join(', ') : '—'}</div></div>
    <div class="card ${missing.length ? 'stripe-service' : 'stripe-stock'}"><div class="card-title">Missing (${missing.length})</div><div class="card-meta">${missing.length ? missing.map(i => `${escHtml(i.name)} (${escHtml(i.sn)})`).join('<br>') : 'All shop tools accounted for.'}</div></div>`;
  document.getElementById('auditReportModal').classList.add('open');
}

// 12. QR LABELS & BACKUP
function openStickerModal(id) {
  stickerItemId = id;
  const it = db.items.find(i => i.id === id);
  if (!it) return;
  const sn = ensureSn(it);
  document.getElementById('stickerQrBox').innerHTML = MiniQR.toSVG(sn);
  document.getElementById('stickerName').textContent = it.name;
  document.getElementById('stickerSn').textContent = sn;
  document.getElementById('stickerCat').textContent = it.cat;
  document.getElementById('stickerModal').classList.add('open');
}

function buildStickersHtml(items) {
  return '<div class="print-grid">' + items.filter(i => !i.archived && i.type === 'serial').map(it => {
    const sn = ensureSn(it);
    return `<div class="print-sticker"><div class="p-qr">${MiniQR.toSVG(sn)}</div><div><div class="p-name">${escHtml(it.name)}</div><div class="p-sn">${escHtml(sn)}</div><div class="p-cat">${escHtml(it.cat)}</div></div></div>`;
  }).join('') + '</div>';
}

function printSingleSticker() {
  const it = db.items.find(i => i.id === stickerItemId);
  if (!it) return;
  document.getElementById('printArea').innerHTML = buildStickersHtml([it]);
  window.print();
}

function printAllStickers() {
  const items = db.items.filter(i => !i.archived && i.type === 'serial');
  if (!items.length) { alert('No serialized tools to print.'); return; }
  document.getElementById('printArea').innerHTML = buildStickersHtml(items);
  window.print();
}

function downloadStickerPng() {
  const it = db.items.find(i => i.id === stickerItemId);
  if (!it) return;
  const sn = ensureSn(it);
  const m = MiniQR.encodeMatrix(sn);
  const c = document.createElement('canvas'); c.width = 640; c.height = 260;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#000'; ctx.lineWidth = 3; ctx.strokeRect(6, 6, c.width - 12, c.height - 12);
  const n = m.length, cell = Math.floor(200 / n), off = 30;
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (m[r][col]) ctx.fillRect(off + col * cell, off + r * cell, cell, cell);
  const tx = off + n * cell + 24;
  ctx.font = 'bold 26px sans-serif'; ctx.fillText(it.name.slice(0, 24), tx, 95);
  ctx.font = 'bold 22px monospace'; ctx.fillText(sn, tx, 150);
  ctx.font = '18px sans-serif'; ctx.fillStyle = '#555'; ctx.fillText(it.cat.toUpperCase(), tx, 195);
  const a = document.createElement('a'); a.href = c.toDataURL('image/png'); a.download = `label_${sn}.png`; a.click();
}

async function exportBackup() {
  db.lastBackupAt = Date.now();
  await saveDB();
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `toollog_backup_${new Date().toISOString().slice(0,10)}.json`; a.click();
}

function triggerImportFile() { document.getElementById('importFileInput').click(); }

function handleImportFile(ev) {
  const file = ev.target.files && ev.target.files[0]; ev.target.value = '';
  if (!file) return;
  const r = new FileReader();
  r.onload = () => {
    try {
      pendingImportObj = normalizeDB(JSON.parse(r.result));
      document.getElementById('importCompareStats').innerHTML = `
        <div style="margin-bottom:6px;"><strong>Current:</strong> ${db.items.length} tools, ${db.crew.length} crew</div>
        <div><strong>Backup file:</strong> ${pendingImportObj.items.length} tools, ${pendingImportObj.crew.length} crew</div>`;
      document.getElementById('importPreviewModal').classList.add('open');
    } catch (_) { alert('Invalid backup file.'); }
  };
  r.readAsText(file);
}

async function applyPendingImport(mode) {
  if (!pendingImportObj) return;
  await IDBStore.set('rollback', JSON.parse(JSON.stringify(db)));
  if (mode === 'replace') db = pendingImportObj;
  else {
    const bySn = new Map();
    db.items.forEach(i => { if (i.sn) bySn.set(i.sn.toLowerCase(), i); });
    pendingImportObj.items.forEach(inc => {
      const ex = (inc.sn && bySn.get(inc.sn.toLowerCase())) || db.items.find(x => x.id === inc.id);
      if (ex) Object.assign(ex, inc); else db.items.unshift(inc);
    });
    const cSet = new Set(db.crew.map(c => c.name.toLowerCase()));
    pendingImportObj.crew.forEach(c => { if (!cSet.has(c.name.toLowerCase())) db.crew.push(c); });
  }
  pendingImportObj = null;
  await saveDB(); closeModals(true); renderAll();
}

async function rollbackLastImport() {
  const rb = await IDBStore.get('rollback');
  if (!rb) return;
  db = normalizeDB(rb);
  await IDBStore.set('rollback', null);
  await saveDB(); renderAll();
}

function exportCSV() {
  const rows = [["Tool", "Type", "Category", "S/N", "Qty", "Status", "Assigned To", "Inspection Due", "Notes"],
    ...db.items.filter(i => !i.archived).map(i => [i.name, i.type, i.cat, i.sn || '', i.qty, i.status, i.holder || '', i.serviceDue || '', i.note || ''])];
  const csv = '\uFEFF' + rows.map(r => r.map(v => `"${String(v).replace(/"/g,'""')}"`).join(',')).join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'toollog_inventory.csv'; a.click();
}

initApp();
