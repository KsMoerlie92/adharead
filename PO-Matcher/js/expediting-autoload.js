// ── PO-Matcher — automatische koppeling van de bedrijfsbrede expeditinglijst ──
// Vervangt de handmatige upload. Leest de centrale lijst via de gedeelde
// datalaag (shared/expediting-data.js): eerst het gecommitte expediting-data.json,
// anders de lokaal (via Admin) opgeslagen lijst. Beheer via /Admin/.

// Verberg de oude bovenbalk meteen (vervangen door de gedeelde nav) — voorkomt flikker
(function () {
  var s = document.createElement('style');
  s.textContent = '.site-header{display:none!important}';
  (document.head || document.documentElement).appendChild(s);
})();

// Ruimt overbodige/dubbele UI-elementen op (draait zodra de DOM klaar is)
function _cleanupUI() {
  // Oude bovenbalk weg (dubbel met de gedeelde nav)
  document.querySelectorAll('.site-header').forEach(function (el) { el.style.display = 'none'; });
  // Moederlijst: dubbele "Moederlijst"-badge + technische regel weg (houd titel + "sleep of klik")
  var m = document.getElementById('dz-moeder');
  if (m) {
    var badge = m.querySelector('.dz-badge'); if (badge) badge.remove();
    var meta = m.querySelector('.dz-meta'); if (meta) meta.remove();
  }
  // Resultaten-kop: XLOOKUP-jargon weg → alleen "Resultaten"
  document.querySelectorAll('.section-head').forEach(function (el) {
    if (el.textContent.indexOf('XLOOKUP') !== -1) {
      var mark = el.querySelector('.red-mark');
      el.textContent = '';
      if (mark) el.appendChild(mark);
      el.appendChild(document.createTextNode(' Resultaten'));
    }
  });
}

// Laadt een script en wacht tot het klaar is
function _loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('kon niet laden: ' + src));
    document.head.appendChild(s);
  });
}
// Zorgt dat de centrale datalaag beschikbaar is, ook als index.html hem niet laadt
async function _ensureDataLayer() {
  if (window.ExpeditingData) return true;
  try {
    if (!window.ExpeditingCore) await _loadScript('../shared/expediting-core.js');
    await _loadScript('../shared/expediting-data.js');
  } catch (e) { console.error('Datalaag laden mislukt:', e); }
  return !!window.ExpeditingData;
}

async function autoloadExpediting() {
  const dz = document.getElementById('dz-expediting');
  const fn = document.getElementById('fn-expediting');

  if (!(await _ensureDataLayer())) {
    if (fn) fn.textContent = '⚠ Centrale datalaag niet geladen';
    return;
  }

  let raw = null, meta = null;
  try { raw = await window.ExpeditingData.loadRaw(); meta = await window.ExpeditingData.meta(); }
  catch (e) { console.error('Centrale expediting-lijst lezen mislukt:', e); }

  if (!raw || !Array.isArray(raw.rows) || !raw.rows.length) {
    if (fn) fn.textContent = '⚠ Geen centrale lijst — stel in via Admin';
    if (typeof setStatus === 'function')
      setStatus('Geen bedrijfsbrede expeditinglijst gevonden — upload deze in Admin.', true);
    return;
  }

  // De rijen zijn al header-gesleuteld → direct bruikbaar voor de matcher
  _poExpAll = raw.rows;
  fileData.expediting = {
    data: raw.rows,
    allData: raw.rows,
    headers: raw.headers,
    name: (meta && meta.filename) || 'Bedrijfsbrede expeditinglijst',
    source: meta && meta.source,
  };

  if (dz) dz.classList.add('loaded');
  const srcLbl = (meta && meta.source === 'repo') ? 'centraal' : 'lokaal';
  if (fn) fn.textContent = `🔗 ${fileData.expediting.name} (${srcLbl}) — ${raw.rows.length} rijen`;
  if (typeof setStatus === 'function')
    setStatus(`Bedrijfsbrede expeditinglijst gekoppeld (${raw.rows.length} rijen).`);
  _buildPOSubProjectSelector(raw.rows);
  if (typeof checkReady === 'function') checkReady();
}

// ── Sub Project ID-selectie ──────────────────────────────────────────────────
// Filtert welke expediting-regels de matcher tegen de moederlijst gebruikt.
let _poSubProjects = new Set();   // meervoudige selectie; leeg = alle projecten
let _poExpAll = [];
let _poSubKey = 'Sub Project ID';

// Vindt de juiste kolomnaam, ongeacht spaties/hoofdletters/schrijfwijze
function _detectSubKey(rows, headers) {
  const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const hs = (headers && headers.length) ? headers : (rows[0] ? Object.keys(rows[0]) : []);
  return hs.find(h => norm(h) === 'subprojectid')
      || hs.find(h => norm(h).includes('subproject'))
      || hs.find(h => norm(h).includes('project') && norm(h).includes('id'))
      || 'Sub Project ID';
}

function _poExpRows() {
  if (_poSubProjects.size === 0) return _poExpAll;   // geen selectie = alle projecten
  return _poExpAll.filter(r => _poSubProjects.has(String(r[_poSubKey] ?? '').trim()));
}

// ── Moederlijst: zelfde Sub Project-filter ───────────────────────────────────
// Een moederlijst kan meerdere projecten bevatten (bijv. alle moederlijsten in één
// Excel geplakt voor een totaaloverzicht van AFS). De projectselectie hierboven
// filtert dan óók de moederlijst op kolom "Project #" (kolom B). Geen selectie =
// alle projecten. Regels zonder projectnummer blijven altijd staan.
let _moederProjKey = null;

function _detectMoederProjKey(rows) {
  const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const hs = rows[0] ? Object.keys(rows[0]) : [];
  return hs.find(h => ['project', 'projectnr', 'projectno', 'projectnumber', 'subprojectid'].includes(norm(h)))
      || hs.find(h => norm(h).startsWith('project'))
      || (hs[1] && /project/i.test(hs[1]) ? hs[1] : null);
}

// "YN1320" ↔ "YN1320" / "yn 1320"; ook "1320" of "01320" zonder letters telt als dezelfde
function _projMatches(val, sub) {
  const a = String(val ?? '').toUpperCase().replace(/\s+/g, '');
  const b = String(sub ?? '').toUpperCase().replace(/\s+/g, '');
  if (!a || !b) return false;
  if (a === b) return true;
  // E10000 in de moederlijst = EN10000 in de expeditinglijst
  const split = x => { const m = x.match(/^([A-Z]*)0*(\d+)$/); return m ? { l: m[1] === 'E' ? 'EN' : m[1], n: m[2] } : null; };
  const pa = split(a), pb = split(b);
  return !!(pa && pb && pa.n === pb.n && (!pa.l || !pb.l || pa.l === pb.l));
}

function _onMoederLoaded() {
  const m = fileData.moeder;
  if (!m || !Array.isArray(m.data)) return;
  m.allData = m.data;                                   // volledige lijst bewaren
  _moederProjKey = _detectMoederProjKey(m.allData);
  _applyMoederFilter();
}

function _applyMoederFilter() {
  const m = fileData.moeder;
  const note = document.getElementById('po-ml-note');
  if (!m || !m.allData) { if (note) note.textContent = ''; return; }
  const all = m.allData;
  if (!_moederProjKey) {                                // geen projectkolom: niet filteren
    m.data = all;
    if (note) note.textContent = '';
    return;
  }
  const counts = new Map();
  all.forEach(r => { const p = String(r[_moederProjKey] ?? '').trim().toUpperCase(); if (p) counts.set(p, (counts.get(p) || 0) + 1); });
  m.data = _poSubProjects.size === 0 ? all : all.filter(r => {
    const p = String(r[_moederProjKey] ?? '').trim();
    if (!p) return true;
    for (const s of _poSubProjects) if (_projMatches(p, s)) return true;
    return false;
  });
  if (note) {
    const list = [...counts.entries()].sort((x, y) => y[1] - x[1]).map(([p, n]) => `${p} (${n})`).join(', ');
    note.innerHTML = `📒 Moederlijst: <b>${counts.size}</b> project(en) — ${list || 'geen projectnummer'}<br>` +
      (_poSubProjects.size ? `Gefilterd op selectie: <b>${m.data.length}</b> van ${all.length} regels`
                           : `Geen selectie: alle <b>${all.length}</b> regels`);
  }
  const fn = document.getElementById('fn-moeder');
  if (fn && m.name) fn.textContent = (m.central ? 'Centrale moederlijst: ' : '') +
    `${m.name}${m.sheet ? ` — blad: "${m.sheet}"` : ''} · ${m.data.length} van ${all.length} regels`;
}

function _applyPOSubProject() {
  if (fileData.expediting) fileData.expediting.data = _poExpRows();
  _applyMoederFilter();
  const cnt = document.getElementById('po-sp-count');
  if (cnt) cnt.textContent = _poSubProjects.size + ' geselecteerd';
  // Al gematcht? Opnieuw uitvoeren met de nieuwe selectie.
  const sm = document.getElementById('st-match');
  if (sm && sm.textContent && sm.textContent !== '—' && typeof runMatcher === 'function' && fileData.moeder)
    runMatcher();
}

function _injectPOSubStyle() {
  if (document.getElementById('po-sp-style')) return;
  const s = document.createElement('style'); s.id = 'po-sp-style';
  s.textContent =
    `.po-sp-panel{margin:.6rem 0 0;padding:1rem 1.1rem;background:var(--navy-mid,#0F2040);` +
    `border:1px solid var(--steel,#1e3a6e);border-radius:12px;font-family:var(--mono,monospace)}` +
    `.po-sp-head{display:flex;align-items:center;gap:.5rem;font-weight:700;font-size:.8rem;letter-spacing:.03em;color:var(--white,#F0F4FA)}` +
    `.po-sp-sub{display:flex;align-items:center;gap:.4rem;font-size:.72rem;color:var(--grey,#8FA3BF);margin:.35rem 0 .8rem}` +
    `.po-sp-sub b{color:var(--white,#F0F4FA);font-weight:600}` +
    `.po-sp-search{width:100%;box-sizing:border-box;padding:.55rem .8rem;border-radius:8px;border:1px solid var(--steel,#1e3a6e);` +
    `background:var(--navy,#0A1628);color:var(--white,#F0F4FA);font-family:inherit;font-size:.8rem;outline:none}` +
    `.po-sp-search:focus{border-color:var(--teal,#00B4D8)}` +
    `.po-sp-actions{display:flex;align-items:center;gap:.5rem;margin:.7rem 0 .4rem}` +
    `.po-sp-btn{font-family:inherit;font-size:.7rem;font-weight:700;letter-spacing:.05em;text-transform:uppercase;padding:.4rem .8rem;` +
    `border-radius:6px;border:1px solid var(--steel,#1e3a6e);background:transparent;color:var(--white,#F0F4FA);cursor:pointer;transition:border-color .15s,background .15s}` +
    `.po-sp-btn:hover{border-color:var(--teal,#00B4D8);background:rgba(0,180,216,.1)}` +
    `.po-sp-count{margin-left:auto;font-size:.72rem;color:var(--teal,#00B4D8)}` +
    `.po-sp-list{max-height:210px;overflow-y:auto;border:1px solid var(--steel,#1e3a6e);border-radius:8px;background:rgba(10,22,40,.4)}` +
    `.po-sp-list::-webkit-scrollbar{width:10px}.po-sp-list::-webkit-scrollbar-thumb{background:var(--steel,#1e3a6e);border-radius:5px}` +
    `.po-sp-item{display:flex;align-items:center;gap:.6rem;padding:.4rem .8rem;cursor:pointer;font-size:.76rem;color:var(--white,#F0F4FA);border-bottom:1px solid rgba(30,58,110,.25)}` +
    `.po-sp-item:hover{background:rgba(0,180,216,.07)}` +
    `.po-sp-item input{accent-color:var(--teal,#00B4D8);width:14px;height:14px;cursor:pointer}` +
    `.po-sp-item .po-sp-n{margin-left:auto;color:var(--grey,#8FA3BF);font-size:.72rem}` +
    `.po-sp-item.hidden{display:none}` +
    `.po-sp-ml{font-size:.72rem;color:var(--grey,#8FA3BF);margin:0 0 .5rem;line-height:1.45}.po-sp-ml:empty{display:none}.po-sp-ml b{color:var(--teal,#00B4D8)}`;
  document.head.appendChild(s);
}

function _buildPOSubProjectSelector(rows) {
  const dz = document.getElementById('dz-expediting');
  if (!dz || document.getElementById('po-sp-panel')) return;
  _poSubKey = _detectSubKey(rows, fileData.expediting && fileData.expediting.headers);

  const counts = new Map();
  rows.forEach(r => { const id = String(r[_poSubKey] ?? '').trim(); if (id) counts.set(id, (counts.get(id) || 0) + 1); });
  const MIN_ROWS = 11;   // projecten met 10 of minder regels weglaten uit de lijst
  const ids = [...counts.keys()]
    .filter(id => counts.get(id) >= MIN_ROWS)
    .sort((a, b) => a.localeCompare(b, 'nl', { numeric: true }));

  _injectPOSubStyle();

  const panel = document.createElement('div');
  panel.className = 'po-sp-panel';
  panel.id = 'po-sp-panel';
  panel.innerHTML =
    `<div class="po-sp-head">📋 Selecteer Sub Project ID — filtert expeditinglijst én moederlijst</div>` +
    `<input class="po-sp-search" id="po-sp-search" placeholder="🔍 Zoek Sub Project ID…" autocomplete="off">` +
    `<div class="po-sp-actions">` +
    `<button class="po-sp-btn" id="po-sp-all" type="button">Alles</button>` +
    `<button class="po-sp-btn" id="po-sp-none" type="button">Wis</button>` +
    `<span class="po-sp-count" id="po-sp-count">0 geselecteerd</span>` +
    `</div>` +
    `<div class="po-sp-ml" id="po-ml-note"></div>` +
    `<div class="po-sp-list" id="po-sp-list">` +
    ids.map(id => `<label class="po-sp-item" data-id="${id}"><input type="checkbox" value="${id}"><span class="po-sp-id">${id}</span><span class="po-sp-n">${counts.get(id)}</span></label>`).join('') +
    `</div>`;
  dz.parentNode.insertBefore(panel, dz.nextSibling);
  _applyMoederFilter();

  panel.querySelector('#po-sp-list').addEventListener('change', e => {
    if (e.target.type !== 'checkbox') return;
    if (e.target.checked) _poSubProjects.add(e.target.value); else _poSubProjects.delete(e.target.value);
    _applyPOSubProject();
  });
  panel.querySelector('#po-sp-search').addEventListener('input', function () {
    const q = this.value.trim().toLowerCase();
    panel.querySelectorAll('.po-sp-item').forEach(it =>
      it.classList.toggle('hidden', !!q && !it.dataset.id.toLowerCase().includes(q)));
  });
  panel.querySelector('#po-sp-all').addEventListener('click', () => {
    panel.querySelectorAll('.po-sp-item:not(.hidden) input').forEach(cb => { cb.checked = true; _poSubProjects.add(cb.value); });
    _applyPOSubProject();
  });
  panel.querySelector('#po-sp-none').addEventListener('click', () => {
    panel.querySelectorAll('.po-sp-item input').forEach(cb => cb.checked = false);
    _poSubProjects.clear();
    _applyPOSubProject();
  });
}

// Verbergt het (overbodige) expediting-vak; de projectkeuze bevestigt de koppeling
function _setupExpeditingAutoConnect() {
  _cleanupUI();
  const dz = document.getElementById('dz-expediting');
  if (dz) dz.style.display = 'none';
  const spWrap = document.getElementById('sp-wrap-expediting');
  if (spWrap) spWrap.style.display = 'none';
  const spToggle = document.getElementById('sp-toggle-expediting');
  if (spToggle && spToggle.closest('label')) spToggle.closest('label').style.display = 'none';
  autoloadExpediting();
  _autoloadCentralMoeder();
}

// Centrale gecombineerde moederlijst (Admin → shared/moederlijst-data.json).
// Alleen als er nog geen eigen moederlijst is geüpload; een eigen upload vervangt hem.
async function _autoloadCentralMoeder() {
  if (!window.MoederData) return;
  const c = await window.MoederData.fetchCentral();
  if (!c || !c.data.length || fileData.moeder) return;
  const m = c.meta || {};
  fileData.moeder = { data: c.data, name: m.filename || 'Centrale moederlijst', sheet: m.sheet || '', central: true };
  _lastMoederName = fileData.moeder.name;
  const dz = document.getElementById('dz-moeder');
  if (dz) dz.classList.add('loaded');
  _onMoederLoaded();
  const fn = document.getElementById('fn-moeder');
  if (fn) fn.textContent = `Centrale moederlijst: ${fileData.moeder.name}` +
    (m.uploaded ? ` (geüpload ${new Date(m.uploaded).toLocaleDateString('nl-NL')})` : '') +
    ` · ${fileData.moeder.data.length} van ${c.data.length} regels — upload een eigen bestand om te vervangen`;
  if (typeof checkReady === 'function') checkReady();
}

if (document.readyState === 'loading')
  document.addEventListener('DOMContentLoaded', _setupExpeditingAutoConnect);
else
  _setupExpeditingAutoConnect();
