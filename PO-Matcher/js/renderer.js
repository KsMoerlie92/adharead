// ── Rendering & filters: renderTable(), updateStats(), applyFilters() ───────
// ── Render ────────────────────────────────────────────────────────────────
let visibleRows = [];

// ── Link naar IFS: Register Arrivals (tbwRegisterArrivals_Cust) ─────────────
// Opent het ontvangstvenster gefilterd op deze PO-regel, zodat je direct kunt
// opboeken. Zelfde opbouw als de link in de Large Item Overview.
const IFS_BASE    = 'https://ihc.ifs.cloud:48080/client/runtime/Ifs.Fnd.Explorer.application';
const IFS_COMPANY = '233';
const IFS_ARR_WIN = 'tbwRegisterArrivals_Cust';
// Sleutel per regel = Order No ^ Line No ^ Release No (zoals IFS hem zelf in zipParam zet)
function ifsArrivalKey(r) {
  const po = String(r.po || '').replace(/^'/, '').trim();
  const m  = String(r.item || '').replace(/^'/, '').trim().match(/^-?(\d+)-(\d+)/);
  return po && m ? `${po}^${m[1]}^${m[2]}` : '';
}
async function _ifsGzipB64(str) {
  const cs = new CompressionStream('gzip');
  const w = cs.writable.getWriter(); w.write(new TextEncoder().encode(str)); w.close();
  const buf = new Uint8Array(await new Response(cs.readable).arrayBuffer());
  let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(bin);
}
// Tot 25 regels als key1…keyN, daarboven gecomprimeerd in zipParam (gescheiden met \x1e)
async function ifsArrivalUrlKeys(keys) {
  let q;
  if (keys.length <= 25) q = keys.map((k, i) => 'key' + (i + 1) + '=' + encodeURIComponent(k)).join('&');
  else if (window.CompressionStream) q = 'zipParam=' + encodeURIComponent(await _ifsGzipB64(keys.join('\x1e')));
  else throw new Error('Deze browser kan de lange IFS-link niet bouwen — gebruik een recente Edge of Chrome.');
  return IFS_BASE + '?url=' + encodeURIComponent('ifsapf:' + IFS_ARR_WIN + '?action=get&' + q + '&COMPANY=' + IFS_COMPANY);
}
function ifsArrivalUrl(r) {
  const k = ifsArrivalKey(r);
  return k ? IFS_BASE + '?url=' + encodeURIComponent('ifsapf:' + IFS_ARR_WIN + '?action=get&key1=' + encodeURIComponent(k) + '&COMPANY=' + IFS_COMPANY) : '';
}
// Knop: alle zichtbare (nog niet afgevinkte) regels in één keer openen in IFS
async function ifsOpenAllVisible() {
  const booked = _bookLoad();
  const rows = visibleRows.filter(r => r.xlookup && !booked[_bookId(r)]);
  const keys = [...new Set(rows.map(ifsArrivalKey).filter(Boolean))];
  if (!keys.length) { alert('Geen (nog niet afgevinkte) regels in beeld om in IFS te openen.'); return; }
  if (keys.length > 500 && !confirm(`${keys.length} PO-regels in één keer openen in IFS? Dat kan even duren. Tip: filter eerst op project of zoek op leverancier/PO.`)) return;
  try { window.location.href = await ifsArrivalUrlKeys(keys); }
  catch (e) { alert(e.message); }
}

// ── Opboeken: vinkje per regel + "waar was ik" ─────────────────────────────
// Bewaard in deze browser (localStorage), dus ook na verversen of opnieuw
// verwerken. Sleutel = IHC PO + Item (zelfde als de eerste kolom).
const BOOK_KEY = 'ihcPoBooked', BOOK_LAST = 'ihcPoBookedLast';
function _bookLoad() { try { return JSON.parse(localStorage.getItem(BOOK_KEY) || '{}'); } catch (e) { return {}; } }
function _bookSave(m) { try { localStorage.setItem(BOOK_KEY, JSON.stringify(m)); } catch (e) {} }
// Eén PO-regel kan veel moederregels hebben (bijv. 35 medicijnen op -1-1): sleutel per
// moederregel = PO+Item | omschrijving | collo | aantal (+ volgnummer bij exacte dubbelen).
function _bookEnsureIds() {
  const src = (typeof allRows !== 'undefined' && allRows.length) ? allRows : visibleRows;
  if (!src.length || src[0]._bid) return;
  const seen = {};
  src.forEach(r => {
    const base = [r.xlookup || r.combined, r.colE, r.colCollo, r.colF].map(v => String(v ?? '').trim().toLowerCase()).join('|');
    seen[base] = (seen[base] || 0) + 1;
    r._bid = seen[base] > 1 ? base + '#' + seen[base] : base;
  });
}
function _bookId(r) { if (!r._bid) _bookEnsureIds(); return r._bid || String(r.xlookup || r.combined || '').trim().toLowerCase(); }
function _bookLast() { try { return localStorage.getItem(BOOK_LAST) || ''; } catch (e) { return ''; } }

function toggleBooked(ev, cb) {
  ev.stopPropagation();                        // niet de detailregel openklappen
  const id = cb.dataset.bid, m = _bookLoad();
  if (cb.checked) { m[id] = new Date().toISOString(); try { localStorage.setItem(BOOK_LAST, id); } catch (e) {} }
  else {
    delete m[id];
    // uitgevinkt: gele markering verplaatsen naar het vorige (meest recente) vinkje, of weghalen
    if (_bookLast() === id) {
      const prev = Object.entries(m).sort((x, y) => String(y[1]).localeCompare(String(x[1])))[0];
      try { prev ? localStorage.setItem(BOOK_LAST, prev[0]) : localStorage.removeItem(BOOK_LAST); } catch (e) {}
    }
  }
  _bookSave(m);
  const tr = cb.closest('tr');
  tr.classList.toggle('booked', cb.checked);
  _bookMarkLast();
  _bookCount();
}

function _bookMarkLast() {
  const last = _bookLast();
  document.querySelectorAll('#result-tbody tr.book-last').forEach(t => t.classList.remove('book-last'));
  if (!last) return;
  const cb = document.querySelector(`#result-tbody input.book-cb[data-bid="${CSS.escape(last)}"]`);
  if (cb) cb.closest('tr').classList.add('book-last');
}

function _bookCount() {
  const el = document.getElementById('book-count');
  if (!el) return;
  const m = _bookLoad();
  const n = visibleRows.filter(r => m[_bookId(r)]).length;
  el.textContent = visibleRows.length ? `✓ ${n} / ${visibleRows.length} opgeboekt` : '';
}

function bookJumpLast() {
  const last = _bookLast();
  const cb = last && document.querySelector(`#result-tbody input.book-cb[data-bid="${CSS.escape(last)}"]`);
  if (!cb) { alert(last ? 'De regel waar je was staat niet in de huidige weergave (filter of zoekterm?).' : 'Nog geen regel afgevinkt.'); return; }
  const tr = cb.closest('tr');
  // volgende nog niet afgevinkte regel tonen, anders de laatste zelf
  let next = tr.nextElementSibling;
  while (next && (next.classList.contains('detail-row') || next.classList.contains('booked'))) next = next.nextElementSibling;
  (next || tr).scrollIntoView({ block: 'center', behavior: 'smooth' });
  (next || tr).classList.add('book-flash');
  setTimeout(() => (next || tr).classList.remove('book-flash'), 1600);
}

function bookClearAll() {
  if (!confirm('Alle opboek-vinkjes wissen?')) return;
  _bookSave({}); try { localStorage.removeItem(BOOK_LAST); } catch (e) {}
  document.querySelectorAll('#result-tbody input.book-cb').forEach(cb => { cb.checked = false; cb.closest('tr').classList.remove('booked', 'book-last'); });
  _bookCount();
}

function renderTable(rows) {
  const tbody = document.getElementById('result-tbody');
  tbody.innerHTML = '';

  document.getElementById('result-table-wrap').classList.add('visible');
  document.getElementById('filter-row').classList.add('visible');
  document.getElementById('stats-bar').classList.add('visible');
  document.getElementById('empty-state').classList.remove('visible');

  if (!rows.length) {
    document.getElementById('empty-state').classList.add('visible');
    document.getElementById('row-count').textContent = '0 rijen';
    return;
  }

  const frag = document.createDocumentFragment();
  const booked = _bookLoad();
  _bookEnsureIds();

  rows.forEach((r, idx) => {
    const tr = document.createElement('tr');
    tr.classList.add('expandable');
    if (!r.noMatch) tr.classList.add('match-row');
    const rowId = 'dr' + idx;
    tr.setAttribute('onclick', `toggleDetail('${rowId}',this)`);

    const badge = r.noMatch
      ? '<span class="badge-warn">✗ ALLEEN MOEDER</span>'
      : '<span class="badge-ok">✓ NOG TE VERWERKEN</span>';

    const bid = _bookId(r), isBooked = !!booked[bid];
    if (isBooked) tr.classList.add('booked');
    tr.innerHTML = `
      <td class="cell-book" onclick="event.stopPropagation()"><input type="checkbox" class="book-cb" data-bid="${esc(bid)}" ${isBooked ? 'checked' : ''}
        onclick="toggleBooked(event,this)" title="${isBooked ? 'Opgeboekt op ' + esc(new Date(booked[bid]).toLocaleString('nl-NL')) : 'Vink aan als deze regel is opgeboekt'}"></td>
      <td class="${r.xlookup ? 'match' : 'no-match'}" style="font-weight:700">
        <span class="expand-arrow">▶</span><span class="col-indicator" style="background:${r.xlookup ? '#70AD47' : '#C0392B'};"></span>${
          r.xlookup ? esc(r.xlookup) : esc(r.combined)
        }${r.lineOpenReleases ? `<span class="line-only" title="In de moederlijst staat alleen regel ${esc(r.itemRaw)} zonder release. Gekoppeld aan de eerste open release${r.lineOpenReleases > 1 ? ` — er staan ${r.lineOpenReleases} releases open, kies in IFS de juiste` : ''}.">${r.lineOpenReleases > 1 ? '⚠' : 'ⓘ'}</span>` : ''}${r.xlookup ? `<a class="ifs-arr" href="${esc(ifsArrivalUrl(r))}" onclick="event.stopPropagation()" title="Open in IFS: Register Arrivals voor PO ${esc(r.po)} regel ${esc(r.item)}">🔗</a>` : ''}</td>
      <td class="cell-supplier" title="${esc(r.colSupplier || '')}">${esc(_capStr(r.colSupplier || '—', 18))}</td>
      <td class="cell-qty">${
        r.colF || r.expColO
          ? (esc(r.colF || '—') + (r.expColO ? ' / ' + esc(r.expColO) : ''))
          : '—'
      }</td>
      <td class="cell-location" title="${esc(r.colE || '')}">${r.subRows ? `<span class="multi-badge" title="${r.subRows.length} moederlijstregels samengevoegd — klap uit voor de details">${r.subRows.length}×</span> ` : ''}${esc(r.colE || '—')}</td>
      <td>${badge}</td>`;

    // Detail dropdown row
    const dv = v => v === 'meerdere regels'
      ? `<span class="detail-value multi">meerdere regels ↓</span>`
      : (v && v.trim() && v !== '—')
      ? `<span class="detail-value">${esc(v)}</span>`
      : `<span class="detail-value empty">—</span>`;
    const dtRow = document.createElement('tr');
    dtRow.className = 'detail-row hidden';
    dtRow.id = rowId;
    const dtCell = document.createElement('td');
    dtCell.colSpan = 6;
    dtCell.innerHTML = `<div class="detail-inner">
      <div class="detail-field"><span class="detail-label">MR ID</span>${dv(r.colMRID)}</div>
      <div class="detail-field"><span class="detail-label">Location (Kol AA)</span>${dv(r.colLocation)}</div>
      <div class="detail-field"><span class="detail-label">Received (Kol AB)</span>${dv(r.colZ)}</div>
      <div class="detail-field"><span class="detail-label">Checked</span>${dv(r.colChecked)}</div>
      <div class="detail-field"><span class="detail-label">Logistic inspection</span>${dv(r.colLogisticInsp)}</div>
      <div class="detail-field"><span class="detail-label">Inspection result</span>${dv(r.colInspResult)}</div>
      <div class="detail-field"><span class="detail-label">Shipment</span>${dv(r.colShipment)}</div>
    </div>${r.subRows ? `<div class="detail-multi"><div class="detail-multi-title">Meerdere regels in de moederlijst (${r.subRows.length}) voor ${esc(r.xlookup || r.combined)}</div>
      <table class="detail-multi-table"><thead><tr><th>Item #</th><th>Omschrijving</th><th>Aantal</th><th>Collo</th><th>MR ID</th><th>Location</th><th>Received</th><th>Shipment</th></tr></thead><tbody>${
        r.subRows.map(x => `<tr><td>${esc(x.itemRaw || x.item || '')}</td><td>${esc(x.colE || '')}</td><td>${esc(x.colF || '')}</td><td>${esc(x.colCollo || '')}</td><td>${esc(x.colMRID || '')}</td><td>${esc(x.colLocation || '')}</td><td>${esc(x.colZ || '')}</td><td>${esc(x.colShipment || '')}</td></tr>`).join('')
      }</tbody></table></div>` : ''}`;
    dtRow.appendChild(dtCell);
    frag.appendChild(tr);
    frag.appendChild(dtRow);
  });

  tbody.appendChild(frag);
  visibleRows = rows;
  document.getElementById('row-count').textContent = rows.length + ' rijen';
  _bookMarkLast();
  _bookCount();
}

function updateStats(rows, expColASize) {
  document.getElementById('st-match').textContent   = rows.filter(r => !r.noMatch).length;
  document.getElementById('st-nomatch').textContent = rows.filter(r =>  r.noMatch).length;
  document.getElementById('st-exp').textContent     = rows.length;
  if (expColASize !== undefined) {
    document.getElementById('st-explist').textContent = expColASize;
  }
}

// ── Filters ───────────────────────────────────────────────────────────────
function toggleDetail(rowId, tr) {
  const detail = document.getElementById(rowId);
  if (!detail) return;
  const open = detail.classList.contains('hidden');
  detail.classList.toggle('hidden', !open);
  tr.classList.toggle('expanded', open);
}

function setFilter(filter, el) {
  currentFilter = filter;
  document.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('active'));
  el.classList.add('active');

  const isVal  = filter === 'validator';
  const isLate = filter === 'lateitems';

  // result-table-wrap uses CSS .visible class — don't fight it with inline style
  const rtw = document.getElementById('result-table-wrap');
  if (rtw) {
    if (isLate || isVal) {
      rtw.classList.remove('visible');   // hide via CSS class
    } else if (allRows.length) {
      rtw.classList.add('visible');      // restore if data exists
    }
  }

  // late-items-wrap is controlled purely by inline style (no .visible dependency)
  const liw = document.getElementById('late-items-wrap');
  if (liw) liw.style.display = isLate ? 'block' : 'none';

  // validator-wrap
  const valWrap = document.getElementById('validator-wrap');
  if (valWrap) valWrap.style.display = isVal ? 'block' : 'none';

  // Controls
  const srch     = document.getElementById('search-box');
  const mrWrap   = document.getElementById('mr-toggle-wrap');
  const lateWrap = document.getElementById('late-sort-wrap');
  if (srch)     srch.style.display     = (isVal || isLate) ? 'none' : '';
  const bookT = document.getElementById('book-tools');
  if (bookT)    bookT.style.display    = (isVal || isLate) ? 'none' : '';
  const locW = document.getElementById('res-loc-wrap');
  if (locW)     locW.style.display     = (isVal || isLate) ? 'none' : '';
  if (mrWrap)   mrWrap.classList.toggle('visible', filter === 'match');
  if (lateWrap) lateWrap.style.display = isLate ? 'flex' : 'none';

  if (isLate) { renderLateItems(); return; }
  if (!isVal)  applyFilters();
}

// ── Kolomsorteerder hoofdtabel ("In beide lijsten" / "Alleen moeder") ───────
let _resSortCol = null;     // null = originele volgorde
let _resSortDir = 'asc';    // 'asc' | 'desc'

function setResSort(key) {
  if (_resSortCol === key) _resSortDir = (_resSortDir === 'asc') ? 'desc' : 'asc';
  else { _resSortCol = key; _resSortDir = 'asc'; }
  _updateResArrows();
  applyFilters();
}

function _resKey(r) {
  switch (_resSortCol) {
    case 'ref':      return ((r.xlookup || r.combined) || '').toLowerCase();
    case 'supplier': return (r.colSupplier || '').toLowerCase();
    case 'qty': {
      const v = String(r.colF || r.expColO || '').replace(',', '.').trim();
      const n = parseFloat(v);
      return (v !== '' && !isNaN(n) && /^[\d.\s]+$/.test(v)) ? n : v.toLowerCase();
    }
    case 'colE':     return (r.colE || '').toLowerCase();
    case 'status':   return r.noMatch ? 1 : 0;   // matches eerst bij oplopend
    default:         return null;
  }
}

function _resSortRows(rows) {
  if (!_resSortCol) return rows;
  const dir = (_resSortDir === 'desc') ? -1 : 1;
  return rows.slice().sort((a, b) => {
    const av = _resKey(a), bv = _resKey(b);
    const ab = (av === null || av === undefined || av === '');
    const bb = (bv === null || bv === undefined || bv === '');
    if (ab && bb) return 0;
    if (ab) return 1;            // lege waarden onderaan
    if (bb) return -1;
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
    return String(av).localeCompare(String(bv), 'nl', { numeric: true }) * dir;
  });
}

function _updateResArrows() {
  document.querySelectorAll('#result-table thead th.res-sortable').forEach(th => {
    const k = th.dataset.sort;
    const on = _resSortCol === k;
    th.classList.toggle('res-sort-active', on);
    const sp = th.querySelector('.res-arrow');
    if (sp) sp.textContent = on ? (_resSortDir === 'asc' ? ' \u25B2' : ' \u25BC') : '';
  });
}

// ── Locatie-filter (zoals in het Legplan) ──────────────────────────────────
// Onthoudt welke locaties UIT staan, zodat nieuwe locaties standaard meedoen.
let _resLocOff = new Set();
let _resLocs = [];
const _resLocOf = r => String(r.colLocation || '').trim() || '(geen locatie)';
function _resBuildLocFilter(baseRows) {
  const list = document.getElementById('res-loc-list');
  if (!list) return;
  const cnt = new Map();
  baseRows.forEach(r => { const l = _resLocOf(r); cnt.set(l, (cnt.get(l) || 0) + 1); });
  _resLocs = [...cnt.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'nl', { numeric: true })).map(e => e[0]);
  const allOn = _resLocs.every(l => !_resLocOff.has(l));
  list.innerHTML = `<label class="res-loc-item res-loc-all"><input type="checkbox" ${allOn ? 'checked' : ''} onchange="resSelectAllLocs(this.checked)"><b>Alle locaties</b></label>` +
    _resLocs.map((l, i) => `<label class="res-loc-item"><input type="checkbox" ${_resLocOff.has(l) ? '' : 'checked'} onchange="resToggleLoc(${i}, this.checked)">${esc(l)} <span class="res-loc-n">${cnt.get(l)}</span></label>`).join('');
}
function resToggleLoc(i, on) { const l = _resLocs[i]; if (l === undefined) return; on ? _resLocOff.delete(l) : _resLocOff.add(l); applyFilters(); }
function resSelectAllLocs(on) { _resLocOff = on ? new Set() : new Set(_resLocs); applyFilters(); }
function resOnlyLoc(loc) { _resLocOff = new Set(_resLocs.filter(l => l !== loc)); applyFilters(); }

function applyFilters() {
  const q       = document.getElementById('search-box').value.toLowerCase();
  const hideNRY = document.getElementById('toggle-mr-nry')?.checked ?? false;
  let rows = allRows;

  if      (currentFilter === 'match')   rows = rows.filter(r => !r.noMatch);
  else if (currentFilter === 'nomatch') rows = rows.filter(r =>  r.noMatch);

  // MR ID "Not Received Yet" toggle — only active on "In beide lijsten" tab
  if (hideNRY && currentFilter === 'match') {
    rows = rows.filter(r => {
      const mrVal = String(r.colMRID || '').trim().toLowerCase();
      return mrVal !== 'not received yet' && mrVal !== '';
    });
  }

  // Locatie-filter: keuzelijst opbouwen op basis van het huidige tabblad, dan filteren
  _resBuildLocFilter(rows);
  if (_resLocOff.size) rows = rows.filter(r => !_resLocOff.has(_resLocOf(r)));

  if (q) {
    rows = rows.filter(r =>
      r.po.toLowerCase().includes(q)       ||
      r.item.toLowerCase().includes(q)     ||
      r.combined.toLowerCase().includes(q) ||
      (r.xlookup || '').toLowerCase().includes(q) ||
      (r.colE        || '').toLowerCase().includes(q) ||
      (r.colSupplier || '').toLowerCase().includes(q) ||
      (r.colF    || '').toLowerCase().includes(q) ||
      (r.expColO || '').toLowerCase().includes(q)
    );
  }

  if (!rows.length) {
    document.getElementById('result-tbody').innerHTML = '';
    document.getElementById('empty-state').classList.add('visible');
    document.getElementById('row-count').textContent = '0 rijen';
  } else {
    document.getElementById('empty-state').classList.remove('visible');
    renderTable(_resSortRows(rows));
    updateStats(allRows); // stats altijd totaal
  }
}

// ── Export naar Excel ─────────────────────────────────────────────────────

// ── Late Items tab ─────────────────────────────────────────────────────────
// Column map for YN1320 expediting file (headers in row 3):
//  A(0)  Purchase Order No       → main key
//  E(4)  PO Line Status          → Released/Confirmed coloring
//  F(5)  Sub Project ID          → detail
//  G(6)  Sub Project Description → detail
//  H(7)  Technical Coordinator   → detail
//  I(8)  Buyer Name              → detail
//  J(9)  Supplier Name           → visible
//  K(10) Part No                 → detail
//  L(11) Description             → detail
//  M(12) Unified Reference Code  → visible (status column per user request)
//  T(19) Latest Wanted Receipt Date → offset numerator
//  U(20) Planned Delivery Date   → delivery date display + filter
//  W(22) Last Expedited          → detail
//  X(23) PO Header Note          → detail if filled
//  Y(24) PO Line Note            → detail if filled
//  Z(25) Logistieke Instructie   → detail
//  AG(32) FAT                    → detail if filled
//  AH(33) FAT Datum              → detail if filled

// Kolomsorteerder Late Items — klik op een kolomkop sorteert beide secties (verstreken + komende)
let _lateSortCol = 'offset';   // 'colA' | 'colM' | 'colJ' | 'wanted' | 'confirmed' | 'offset'
let _lateSortDir = 'asc';      // 'asc' | 'desc'

function setLateSortCol(key) {
  if (_lateSortCol === key) _lateSortDir = (_lateSortDir === 'asc') ? 'desc' : 'asc';
  else { _lateSortCol = key; _lateSortDir = 'asc'; }
  renderLateItems();
}

// Knoppen boven de Late Items-tabel (index.html: setLateSort('asc'|'desc'|'date')).
// Werden nog aangeroepen maar bestonden niet meer na de overstap naar sorteerbare kolommen.
function setLateSort(mode) {
  if (mode === 'date') { _lateSortCol = 'confirmed'; _lateSortDir = 'asc'; }
  else { _lateSortCol = 'offset'; _lateSortDir = (mode === 'desc') ? 'desc' : 'asc'; }
  ['asc', 'desc', 'date'].forEach(m => {
    const b = document.getElementById('late-sort-' + m);
    if (b) b.classList.toggle('active', m === mode);
  });
  renderLateItems();
}

// Robust date converter: handles JS Date objects, Excel serials, ISO strings,
// European DD-MM-YYYY, and MM/DD/YYYY. Returns local-midnight Date or null.
function _toDate(v) {
  if (v === null || v === undefined) return null;
  // Already a JS Date object (from SheetJS raw:true + cellDates:true)
  if (v instanceof Date) {
    return isNaN(v.getTime()) ? null : new Date(v.getFullYear(), v.getMonth(), v.getDate());
  }
  const s = String(v).trim();
  if (!s) return null;
  // Excel serial number — ALLEEN bij een puur numerieke waarde.
  // (Niet bij ISO-strings als "2026-07-18": parseFloat zou daar 2026 van maken!)
  if (typeof v === 'number' || /^\d+([.,]\d+)?$/.test(s)) {
    const n = parseFloat(s.replace(',', '.'));
    if (!isNaN(n) && n > 1000) {
      const d = new Date(Math.round((n - 25569 + 0.5) * 86400 * 1000));
      return isNaN(d.getTime()) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }
  }
  // ISO YYYY-MM-DD; bij een volledig tijdstempel (bevat 'T', bv. centrale JSON
  // als 2026-06-15T22:00:00.000Z = 16/06 lokaal) de datum in LOKALE tijd nemen,
  // zodat een als UTC weggeschreven lokale middernacht niet één dag terugvalt.
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    if (s.indexOf('T') > -1) { const dt = new Date(s); if (!isNaN(dt.getTime())) return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()); }
    return new Date(+iso[1], +iso[2]-1, +iso[3]);
  }
  // European DD-MM-YYYY or DD/MM/YYYY
  const eu = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/);
  if (eu) return new Date(+eu[3], +eu[2]-1, +eu[1]);
  // American MM/DD/YYYY
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) return new Date(+us[3], +us[1]-1, +us[2]);
  // JS Date string fallback (e.g. "Fri Nov 22 2024 …")
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function _fmtDate(d) {
  if (!d) return '—';
  return `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;
}

// Short format: "23 May" — day + abbreviated month name, no year/time/timezone
const _MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function _fmtShort(v) {
  const d = (v instanceof Date) ? v : _toDate(v);
  if (!d) return v ? String(v).split(' ')[0].split('T')[0] : '—';
  return `${d.getDate()} ${_MONTHS[d.getMonth()]}`;
}

let _lateOpenRows = new Set();

function toggleLateDetail(idx) {
  const det = document.getElementById(`late-det-${idx}`);
  if (!det) return;
  const open = _lateOpenRows.has(idx);
  if (open) { _lateOpenRows.delete(idx); det.style.display = 'none'; }
  else       { _lateOpenRows.add(idx);    det.style.display = ''; }
  const btn = document.getElementById(`late-tog-${idx}`);
  if (btn) btn.textContent = _lateOpenRows.has(idx) ? '▲' : '▼';
}

function renderLateItems() {
  const expData = fileData?.expediting?.data;
  const empty = `<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:1.5rem">
    Selecteer links één of meer Sub Projecten uit de centrale Expediting-lijst.<br>
    Geen centrale lijst geladen? Upload de bedrijfsbrede Expediten op de <a href="../Admin/" style="color:var(--teal)">Admin-pagina</a>.</td></tr>`;
  if (!expData || !expData.length) {
    const lt = document.getElementById('late-items-table');
    if (lt) lt.innerHTML = empty;
    return;
  }

  const headers = fileData.expediting.headers || Object.keys(expData[0]);
  const g  = (vals, idx) => idx >= 0 && idx < vals.length
    ? (vals[idx] !== null && vals[idx] !== undefined ? vals[idx] : '') : '';
  const gs = (vals, idx) => String(g(vals, idx)).trim();
  const hn = (idx) => idx >= 0 && headers[idx] ? String(headers[idx]).trim() : `Kol ${idx+1}`;

  // ── Kolommen op NAAM opzoeken (robuust; posities als fallback) ────────────
  // Voorkomt dat een verschoven kolomvolgorde de verkeerde data oplevert.
  const _hmap = {};
  headers.forEach((h, i) => { const k = String(h == null ? '' : h).trim(); if (k && !(k in _hmap)) _hmap[k] = i; });
  const col  = (name, fb) => (name in _hmap) ? _hmap[name] : fb;   // met positionele fallback
  const colN = (name)     => (name in _hmap) ? _hmap[name] : -1;   // alleen op naam (−1 = afwezig)

  const iA  = col('Purchase Order No', 0);
  const iE  = col('PO Line Status', 4);
  const iF  = col('Sub Project ID', 5);
  const iG  = col('Sub Project Description', 6);
  const iH  = col('Technical Coordinator Name', 7);
  const iI  = col('Buyer Name', 8);
  const iJ  = col('Supplier Name', 9);
  const iK  = col('Part No', 10);
  const iL  = col('Description', 11);
  const iM  = col('Unified Reference Code', 12);
  const iLwr     = col('Latest Wanted Receipt Date', 19);  // Wanted
  const iPlanned = col('Planned Delivery Date', 20);        // tijdlijn-anker (verleden/toekomst)
  const iConf    = col('Planned Delivery Date', 20);        // Confirmed = geplande (bevestigde) leverdatum
  // optionele detailvelden — alleen tonen als de kolom écht bestaat
  const iLastExp = colN('Last Expedited');
  const iHdrNote = colN('PO Header Note');
  const iLineNote= colN('PO Line Note');
  const iFatProt = colN('FAT Supplier Protocol Date');
  const iFatReq  = colN('FAT Date Required');

  const today    = new Date(); today.setHours(0,0,0,0);
  const soonMax  = new Date(today); soonMax.setDate(today.getDate() + 30); // grens "binnen 30 dagen" (kleurband)

  const rows = expData.map((row, ri) => {
    const vals = Object.values(row);
    const colA = gs(vals, iA);
    if (!colA) return null;
    if (!String(gs(vals, iM) || '').trim()) return null;   // blanco Unified Reference Code overslaan

    const wantedDate  = _toDate(g(vals, iLwr));                 // Latest Wanted Receipt Date
    const confDate    = iConf >= 0 ? _toDate(g(vals, iConf)) : null; // Last Confirmed
    const plannedDate = _toDate(g(vals, iPlanned));             // Planned Delivery Date

    // Tijdlijn-anker = geplande leverdatum (valt terug op confirmed/wanted als planned ontbreekt)
    const delivDate = plannedDate || confDate || wantedDate;
    if (!delivDate) return null;                  // geen datum → overslaan

    // Offset = Wanted − Confirmed (negatief = bevestigd ná gewenst = te laat); leeg zonder confirmed
    const offset = (wantedDate && confDate)
      ? Math.round((wantedDate.getTime() - confDate.getTime()) / 86400000) : null;

    const statusVal   = gs(vals, iE);
    const isReleased  = /released/i.test(statusVal);
    const isConfirmed = /confirmed/i.test(statusVal);

    // Alleen nog-open items (Released of Confirmed); overige statussen overslaan.
    if (!isReleased && !isConfirmed) return null;

    const isPast = delivDate < today;
    const band   = isPast ? 'past' : (delivDate <= soonMax ? 'soon' : 'far');

    return {
      colA, statusVal, isReleased, isConfirmed, isPast, band,
      colM:  gs(vals, iM),   // Unified Reference Code
      colJ:  gs(vals, iJ),   // Supplier Name
      colL:  gs(vals, iL),   // Description
      colH:  gs(vals, iH),   colI:  gs(vals, iI),
      lastExp:  iLastExp  >= 0 ? gs(vals, iLastExp)  : '',
      lastExpDate: iLastExp >= 0 ? _toDate(g(vals, iLastExp)) : null,
      hdrNote:  iHdrNote  >= 0 ? gs(vals, iHdrNote)  : '',
      lineNote: iLineNote >= 0 ? gs(vals, iLineNote) : '',
      fatProt:  iFatProt  >= 0 ? gs(vals, iFatProt)  : '',
      fatReq:   iFatReq   >= 0 ? gs(vals, iFatReq)   : '',
      wantedDate, confDate, plannedDate, delivDate, offset,
    };
  }).filter(Boolean);

  const _lateKey = (r) => {
    switch (_lateSortCol) {
      case 'colA':      return (r.colA || '').toLowerCase();
      case 'colM':      return (r.colM || '').toLowerCase();
      case 'colJ':      return (r.colJ || '').toLowerCase();
      case 'colL':      return (r.colL || '').toLowerCase();
      case 'lastExp':   return r.lastExpDate ? r.lastExpDate.getTime() : null;
      case 'wanted':    return r.wantedDate ? r.wantedDate.getTime() : null;
      case 'confirmed': return r.confDate   ? r.confDate.getTime()   : null;
      case 'offset':    return (r.offset === null || r.offset === undefined) ? null : r.offset;
      default:          return null;
    }
  };
  const sortFn = (a, b) => {
    const dir = (_lateSortDir === 'desc') ? -1 : 1;
    const av = _lateKey(a), bv = _lateKey(b);
    const aBlank = (av === null || av === undefined || av === '');
    const bBlank = (bv === null || bv === undefined || bv === '');
    if (aBlank && bBlank) return 0;
    if (aBlank) return 1;            // lege/ontbrekende waarden altijd onderaan
    if (bBlank) return -1;
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
    return String(av).localeCompare(String(bv), 'nl', { numeric: true }) * dir;
  };

  const allRows = rows.slice().sort(sortFn);   // één doorlopende lijst, globaal gesorteerd

  const _sortTh = (key, label) => {
    const active = _lateSortCol === key;
    const arrow  = active ? (_lateSortDir === 'asc' ? ' \u25B2' : ' \u25BC') : '';
    return `<th class="late-sortable${active ? ' late-sort-active' : ''}" onclick="setLateSortCol('${key}')" style="cursor:pointer;user-select:none" title="Sorteer op ${esc(String(label))}">${esc(String(label))}${arrow}</th>`;
  };
  const thead = `<thead><tr>
    <th style="width:22px"></th>
    <th class="ob-th">OB ophalen</th>
    ${_sortTh('colA', hn(iA))}
    ${_sortTh('colM', hn(iM))}
    ${_sortTh('colJ', hn(iJ))}
    ${_sortTh('colL', 'Description')}
    ${_sortTh('lastExp', 'Last Expedited')}
    ${_sortTh('wanted', 'Wanted')}
    ${_sortTh('confirmed', 'Confirmed')}
    ${_sortTh('offset', 'Offset (W\u2212C)')}
  </tr></thead>`;

  function buildRow(r, i) {
    let offDisp = '—', offCls = '';
    if (r.offset !== null) {
      offDisp = (r.offset > 0 ? '+' : '') + r.offset + 'd';
      offCls  = r.offset < 0 ? 'late-neg' : r.offset === 0 ? 'late-zero' : 'late-pos';
    }
    // Rij-kleur op datumband: verleden (rood) / binnen 30 dagen (amber) / later (neutraal).
    // Released items krijgen daarbovenop een amber accent-rand (OB-actie nodig).
    const rowCls = `late-${r.band}${r.isReleased ? ' late-released' : ''}`;

    const relBtn = r.isReleased
      ? `<button class="ob-btn ob-icon" onclick="event.stopPropagation(); if (window.ExpeditingMailer && ExpeditingMailer.openForPO) { ExpeditingMailer.openForPO('${esc(r.colA)}'); }" title="OB ophalen / open mailtemplate" aria-label="OB ophalen">\u2709</button>`
      : '';

    // Detail: H and I always; others if filled
    const detFields = [
      [hn(iH), r.colH],
      [hn(iI), r.colI],
    ];

    if (r.lastExp)  detFields.push(['Last Expedited', (() => { const d = _toDate(r.lastExp); return d ? _fmtDate(d) : r.lastExp; })()]);
    if (r.hdrNote)  detFields.push(['PO Header Note', r.hdrNote]);
    if (r.lineNote) detFields.push(['PO Line Note',   r.lineNote]);
    if (r.fatProt)  detFields.push(['FAT Supplier Protocol Date', (() => { const d = _toDate(r.fatProt); return d ? _fmtDate(d) : r.fatProt; })()]);
    if (r.fatReq)   detFields.push(['FAT Date Required',          (() => { const d = _toDate(r.fatReq);  return d ? _fmtDate(d) : r.fatReq;  })()]);
    if (r.plannedDate) detFields.push(['Planned Delivery Date', _fmtDate(r.plannedDate)]);

    const mainRow = `<tr class="late-row ${rowCls} ${offCls}" onclick="toggleLateDetail(${i})" style="cursor:pointer">
      <td class="late-tog-cell"><button class="late-tog-btn" id="late-tog-${i}" tabindex="-1">▼</button></td>
      <td class="ob-cell">${relBtn}</td>
      <td>${esc(r.colA)}</td>
      <td class="status-cell">${esc(r.colM)}</td>
      <td title="${esc(r.colJ || '')}">${esc(_capStr(r.colJ, 18))}</td>
      <td class="late-desc-cell" title="${esc(r.colL || '')}">${esc(r.colL || '—')}</td>
      <td class="date-cell">${_fmtDate(r.lastExpDate)}</td>
      <td class="date-cell">${_fmtDate(r.wantedDate)}</td>
      <td class="date-cell date-${r.band}">${_fmtDate(r.confDate)}</td>
      <td class="offset-cell ${offCls}">${offDisp}</td>
    </tr>`;

    const detRow = `<tr id="late-det-${i}" class="late-detail-row" style="display:none">
      <td colspan="10"><div class="late-detail-inner">
        ${detFields.map(([lbl, val]) =>
          `<div class="late-det-field">
            <span class="late-det-lbl">${esc(String(lbl))}</span>
            <span class="late-det-val">${esc(String(val||'—'))}</span>
          </div>`).join('')}
      </div></td>
    </tr>`;

    return mainRow + detRow;
  }

  let rowNum = 0;
  let tbody = allRows.map(r => buildRow(r, rowNum++)).join('');
  if (!tbody) tbody = `<tr><td colspan="10" style="text-align:center;color:var(--muted);padding:1.5rem">
    Geen items om te tonen.</td></tr>`;

  _lateOpenRows.clear();
  const ltTable = document.getElementById('late-items-table');
  if (ltTable) ltTable.innerHTML = thead + '<tbody>' + tbody + '</tbody>';

  const relCount  = rows.filter(r => r.isReleased).length;
  const pastCount = rows.filter(r => r.band === 'past').length;
  const soonCount = rows.filter(r => r.band === 'soon').length;
  const farCount  = rows.filter(r => r.band === 'far').length;
  setStatus(`Expediting list: ${rows.length} items · ${pastCount} verstreken · ${soonCount} binnen 30d · ${farCount} later${relCount ? ` · \u26A0 ${relCount} Released` : ''}`);
}
// Helper: kort tekst af op n tekens met ellipsis (hoisted, overal bruikbaar)
function _capStr(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '\u2026' : s; }
