// ═══════════════════════════════════════════════════════════════════════════
// E2E dashboard — supply chain van bestelling tot shipment
// ───────────────────────────────────────────────────────────────────────────
// Bronnen (centrale Admin-uploads in shared/):
//   • project-overview-data.json  Total Project Overview: hele schip = 100%,
//                                 Wanted / Planned / Actual Receipt Date → OTD
//   • expediting-data.json        open PO-regels (nog te verwachten)
//   • related-data.json           (alleen voor buyer / coördinator per PO)
//   • addreq-list.json            additionele requirements (documenten)
//   • moederlijst-data.json       AFS: ontvangst, inspectie, shipments, ETD/ETA
//   • e2e-history.json            momentopname per expeditingupload (trends)
//
// Alles wordt in de browser berekend. Elke grafiek volgt de filters bovenaan;
// klikken op een leverancier, project of heatmapcel zet dat filter.
// ═══════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nl = (n, d = 0) => (n == null || !isFinite(n)) ? '—' : n.toLocaleString('nl-NL', { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (a, b) => b ? Math.round(a / b * 1000) / 10 : null;
  const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  // E10000 (moederlijst) = EN10000 (IFS)
  const canon = p => { const s = String(p ?? '').trim().toUpperCase(); const m = s.match(/^E(\d{4,})$/); return m ? 'EN' + m[1] : s; };
  // Leveranciersnaam vergelijkbaar maken tussen IFS en moederlijst ("Eriks BV" = "ERIKS B.V.")
  const supKey = s => String(s ?? '').toLowerCase().replace(/\b(b\.?v\.?|n\.?v\.?|gmbh|ltd|limited|inc|a\/s|as|s\.?a\.?|s\.?r\.?l\.?|s\.?p\.?a\.?|co|kg|ag|oy|ab|bv)\b\.?/g, '').replace(/[^a-z0-9]/g, '');

  function toDate(v) {
    if (v == null || v === '') return null;
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})T/); if (m) { const d = new Date(s); return isNaN(d) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (m) return new Date(+m[1], m[2] - 1, +m[3]);
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/);
    if (m) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; const d = new Date(y, m[2] - 1, +m[1]); return (d.getMonth() === m[2] - 1) ? d : null; }
    return null;
  }
  const ts = v => { const d = toDate(v); return d ? d.getTime() : 0; };
  const DAY = 864e5;
  const today = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; })();
  const T0 = today.getTime();
  const MND = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
  const mk = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const mLabel = k => { const [y, m] = k.split('-'); return `${MND[+m - 1]} '${y.slice(2)}`; };
  const qk = t => { const d = new Date(t); return `${d.getFullYear()} Q${Math.floor(d.getMonth() / 3) + 1}`; };

  async function getJSON(name) {
    try { const r = await fetch('../shared/' + name, { cache: 'no-cache' }); return r.ok ? await r.json() : null; } catch (e) { return null; }
  }
  const col = (H, ...names) => { for (const n of names) { const i = H.findIndex(h => norm(h) === norm(n)); if (i >= 0) return i; } return -1; };
  const cell = (r, i) => i < 0 ? '' : (r[i] ?? '');
  const str = (r, i) => String(cell(r, i)).trim();
  const js = v => esc(JSON.stringify(v));     // veilige waarde in een onclick-attribuut

  // ── Hoofdprojecten (shared/project-relations.js) + YN1318 ───────────────
  const SUB2MAIN = {}, MAINS = [];
  function buildMains() {
    (window.PROJECT_RELATIONS || []).forEach(x => {
      const p = canon(x.parent); MAINS.push(p); SUB2MAIN[p] = p;
      (x.projects || []).forEach(s => { SUB2MAIN[canon(s.id)] = p; });
    });
    if (!MAINS.includes('YN1318')) { MAINS.push('YN1318'); SUB2MAIN.YN1318 = 'YN1318'; }
    MAINS.sort((a, b) => a.localeCompare(b, 'nl', { numeric: true }));
  }
  const mainOf = s => SUB2MAIN[s] || 'Overig';

  // ═══════════════════════════════════════════════════════════════════════
  // 1. Feitentabellen (één keer opbouwen)
  // ═══════════════════════════════════════════════════════════════════════
  let F = null, HIST = [];
  const SUPNAME = {};          // supKey → kortste naam
  const nameSup = (k, n) => { if (k && n && (!SUPNAME[k] || n.length < SUPNAME[k].length)) SUPNAME[k] = n; };

  // ── Land van herkomst / bestemming ──────────────────────────────────────
  const COO_ALIAS = { UK: 'GB', TU: 'TR', LIT: 'LT', IRL: 'IE', NETHERLANDS: 'NL', NEDERLAND: 'NL', DUITSLAND: 'DE', GERMANY: 'DE', INDIA: 'IN', 'VIET NAM': 'VN', VIETNAM: 'VN', CHINA: 'CN', POLAND: 'PL', ITALY: 'IT' };
  const ISO = { NL: [528, 'Nederland'], DE: [276, 'Duitsland'], CN: [156, 'China'], PL: [616, 'Polen'], IT: [380, 'Italië'], IN: [356, 'India'], TR: [792, 'Turkije'],
    FI: [246, 'Finland'], DK: [208, 'Denemarken'], VN: [704, 'Vietnam'], KR: [410, 'Zuid-Korea'], CH: [756, 'Zwitserland'], TW: [158, 'Taiwan'], NO: [578, 'Noorwegen'],
    US: [840, 'Verenigde Staten'], GB: [826, 'Verenigd Koninkrijk'], RO: [642, 'Roemenië'], JP: [392, 'Japan'], FR: [250, 'Frankrijk'], BE: [56, 'België'], SE: [752, 'Zweden'],
    ES: [724, 'Spanje'], MY: [458, 'Maleisië'], AT: [40, 'Oostenrijk'], EE: [233, 'Estland'], PT: [620, 'Portugal'], CZ: [203, 'Tsjechië'], SK: [703, 'Slowakije'],
    HU: [348, 'Hongarije'], LU: [442, 'Luxemburg'], TH: [764, 'Thailand'], LV: [428, 'Letland'], SI: [705, 'Slovenië'], MT: [470, 'Malta'], SG: [702, 'Singapore'],
    HR: [191, 'Kroatië'], LT: [440, 'Litouwen'], MX: [484, 'Mexico'], BR: [76, 'Brazilië'], GE: [268, 'Georgië'], MA: [504, 'Marokko'], IE: [372, 'Ierland'], GR: [300, 'Griekenland'],
    RS: [688, 'Servië'], ZA: [710, 'Zuid-Afrika'], CA: [124, 'Canada'], AU: [36, 'Australië'], IL: [376, 'Israël'], AE: [784, 'Ver. Arabische Emiraten'], SA: [682, 'Saoedi-Arabië'],
    ID: [360, 'Indonesië'], PH: [608, 'Filipijnen'], UA: [804, 'Oekraïne'], BG: [100, 'Bulgarije'], IS: [352, 'IJsland'], CY: [196, 'Cyprus'], EG: [818, 'Egypte'], AR: [32, 'Argentinië'] };
  function cooKey(v) { const s = String(v || '').trim().toUpperCase(); if (!s) return ''; const a = COO_ALIAS[s] || s; return ISO[a] ? a : (a === 'EU' ? 'EU' : '?' + a); }
  // Bestemmingen in de moederlijst → plaats met coördinaten
  const DEST = { haiphong: ['Haiphong', 20.86, 106.68], hanoi: ['Hanoi', 21.03, 105.85], namtrieu: ['Haiphong', 20.86, 106.68], charleston: ['Charleston SC', 32.78, -79.93],
    atlanta: ['Atlanta GA', 33.75, -84.39], mobile: ['Mobile AL', 30.69, -88.04], brunswick: ['Brunswick GA', 31.15, -81.49], philadelphia: ['Philadelphia', 39.95, -75.17] };
  function dstKey(v) { const s = String(v || '').toLowerCase().replace(/[^a-z]/g, '');
    if (!s) return ''; if (s.includes('haiphong') || s.includes('namtrieu')) return 'haiphong'; if (s.includes('hanoi')) return 'hanoi';
    if (s.includes('atalanta') || s.includes('atlanta')) return 'atlanta'; for (const k of Object.keys(DEST)) if (s.includes(k)) return k; return ''; }

  function buildFacts(src) {
    const F = { po: [], exp: [], ar: [], ml: [] };
    // Buyer / technisch coördinator per PO (uit de expediting- en related-lijst)
    const poInfo = {};
    [src.exp, src.rel].forEach(t => {
      if (!t) return;
      const H = t.headers, iO = col(H, 'Order No'), iB = col(H, 'Buyer Name'), iT = col(H, 'Technical Coordinator Name');
      t.rows.forEach(r => { const o = str(r, iO); if (o && !poInfo[o]) poInfo[o] = { b: str(r, iB), tc: str(r, iT) }; });
    });
    const pi = o => poInfo[String(o || '').trim()] || { b: '', tc: '' };

    if (src.po) {
      const H = src.po.headers;
      const iP = col(H, 'Sub Project ID'), iS = col(H, 'Design Object Release Status'), iPO = col(H, 'PO Order No'), iSu = col(H, 'Supplier Name'),
            iW = col(H, 'Wanted Receipt Date'), iPD = col(H, 'Planned Delivery Date'), iA = col(H, 'Actual Receipt Date');
      src.po.rows.forEach(r => {
        const s = canon(cell(r, iP)), po = str(r, iPO), n = str(r, iSu), k = supKey(n); nameSup(k, n);
        const st = po ? 'b' : String(cell(r, iS)).toLowerCase().startsWith('preliminary') ? 'p' : 't';
        const x = pi(po);
        F.po.push({ s, m: mainOf(s), k, b: x.b, tc: x.tc, st, po, w: ts(cell(r, iW)), pl: ts(cell(r, iPD)), a: ts(cell(r, iA)) });
      });
    }
    if (src.exp) {
      const H = src.exp.headers;
      const iP = col(H, 'Sub Project ID'), iD = col(H, 'Planned Delivery Date'), iSu = col(H, 'Supplier Name'), iB = col(H, 'Buyer Name'),
            iT = col(H, 'Technical Coordinator Name');
      src.exp.rows.forEach(r => {
        const s = canon(cell(r, iP)), n = str(r, iSu), k = supKey(n); nameSup(k, n);
        const pl = ts(cell(r, iD));
        F.exp.push({ s, m: mainOf(s), k, b: str(r, iB), tc: str(r, iT), pl, late: !!pl && pl < T0 });
      });
    }
    if (src.ar) {
      const H = src.ar.headers;
      const iP = col(H, 'Project ID'), iR = col(H, 'Date Received'), iQ = col(H, 'Date Required'), iV = col(H, 'Vendor Name'), iO = col(H, 'Order No');
      src.ar.rows.forEach(r => {
        const s = canon(cell(r, iP)), n = str(r, iV), k = supKey(n); nameSup(k, n);
        const rec = cell(r, iR), open = rec === null || rec === '' || String(rec).toLowerCase() === 'none';
        const q = ts(cell(r, iQ)), x = pi(str(r, iO));
        F.ar.push({ s, m: mainOf(s), k, b: x.b, tc: x.tc, open, late: open && !!q && q < T0 });
      });
    }
    if (src.ml) {
      const H = src.ml.headers;
      const iP = col(H, 'Project #', 'Project'), iRec = col(H, 'Received'), iEta = col(H, 'ETA'), iEtd = col(H, 'ETD'), iSh = col(H, 'Shipment'),
            iRef = col(H, 'Deliveryref'), iCo = col(H, 'Collo'), iSu = col(H, 'Name of Supplier'), iPO = col(H, 'IHC PO'), iIt = col(H, 'Item #'),
            iLi = col(H, 'Logistic inspection'), iIr = col(H, 'Inspection result'), iDp = col(H, 'Delivery performance'), iLo = col(H, 'Location'),
            iDe = col(H, 'Item description'), iCoo = col(H, 'Country of Origin'), iDst = col(H, 'Destination'), iGw = col(H, 'Gross Weight (kg)');
      src.ml.rows.forEach((r, i) => {
        const s = canon(cell(r, iP)), n = str(r, iSu), k = supKey(n); nameSup(k, n);
        const x = pi(str(r, iPO));
        F.ml.push({ s, m: mainOf(s), k, b: x.b, tc: x.tc, rec: ts(cell(r, iRec)), eta: ts(cell(r, iEta)), etd: ts(cell(r, iEtd)),
          sh: str(r, iSh), ref: str(r, iRef), co: str(r, iCo) || ('#' + i), po: str(r, iPO), it: str(r, iIt),
          li: str(r, iLi), ir: str(r, iIr), dp: str(r, iDp), loc: str(r, iLo), desc: str(r, iDe),
          coo: cooKey(str(r, iCoo)), dst: dstKey(str(r, iDst)), gw: parseFloat(String(cell(r, iGw)).replace(',', '.')) || 0 });
      });
    }
    return F;
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 2. Filters
  // ═══════════════════════════════════════════════════════════════════════
  const FILTER = { main: '', sub: '', sup: '', b: '', tc: '', per: '24m', ref: 'pl' };
  const FKEY = 'ihcE2eFilters';
  try { Object.assign(FILTER, JSON.parse(localStorage.getItem(FKEY) || '{}')); } catch (e) {}
  const saveF = () => { try { localStorage.setItem(FKEY, JSON.stringify(FILTER)); } catch (e) {} };
  const pass = f => (!FILTER.main || f.m === FILTER.main) && (!FILTER.sub || f.s === FILTER.sub) && (!FILTER.sup || f.k === FILTER.sup)
    && (!FILTER.b || f.b === FILTER.b) && (!FILTER.tc || f.tc === FILTER.tc);
  const passNoProj = f => (!FILTER.sup || f.k === FILTER.sup) && (!FILTER.b || f.b === FILTER.b) && (!FILTER.tc || f.tc === FILTER.tc);
  // Periode voor historische metingen (ontvangen regels, ontvangst bij AFS)
  function period() {
    const y = today.getFullYear(), m = today.getMonth();
    switch (FILTER.per) {
      case '12m': return [new Date(y, m - 11, 1).getTime(), T0 + DAY];
      case 'ytd': return [new Date(y, 0, 1).getTime(), T0 + DAY];
      case 'py': return [new Date(y - 1, 0, 1).getTime(), new Date(y, 0, 1).getTime()];
      case 'all': return [0, T0 + DAY];
      default: return [new Date(y, m - 23, 1).getTime(), T0 + DAY];
    }
  }
  // Maatstaf voor op tijd: geplande leverdatum (toezegging leverancier) of gewenste ontvangstdatum (IHC)
  const rf = f => FILTER.ref === 'w' ? f.w : f.pl;
  const refTxt = () => FILTER.ref === 'w' ? 'gewenste datum' : 'geplande leverdatum';
  const PER_LABEL = { '24m': 'laatste 24 maanden', '12m': 'laatste 12 maanden', ytd: 'dit jaar', py: 'vorig jaar', all: 'alle jaren' };
  function setFilter(k, v) { FILTER[k] = FILTER[k] === v ? '' : v; if (k === 'main') FILTER.sub = ''; saveF(); syncSelects(); render(); }
  window.E2EFilter = setFilter;

  function fillSelect(id, opts, cur, allLabel) {
    const el = $(id);
    el.innerHTML = `<option value="">${allLabel}</option>` + opts.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
    el.value = opts.some(o => o[0] === cur) ? cur : '';
  }
  function syncSelects() {
    const subs = new Set(), sups = new Set(), bs = new Set(), tcs = new Set();
    const fm = f => (!FILTER.main || f.m === FILTER.main);
    [F.po, F.exp, F.ar, F.ml].forEach(list => list.forEach(f => {
      if (!fm(f)) return;
      if (f.s) subs.add(f.s); if (f.k) sups.add(f.k); if (f.b) bs.add(f.b); if (f.tc) tcs.add(f.tc);
    }));
    fillSelect('fMain', MAINS.map(p => [p, p]).concat([['Overig', 'Overige projecten']]), FILTER.main, 'Alle projecten');
    fillSelect('fSub', [...subs].sort((a, b) => a.localeCompare(b, 'nl', { numeric: true })).map(s => [s, s]), FILTER.sub, 'Alle subprojecten');
    fillSelect('fSup', [...sups].sort((a, b) => (SUPNAME[a] || a).localeCompare(SUPNAME[b] || b, 'nl')).map(k => [k, SUPNAME[k] || k]), FILTER.sup, 'Alle leveranciers');
    fillSelect('fBuyer', [...bs].sort().map(b => [b, b]), FILTER.b, 'Alle buyers');
    fillSelect('fTc', [...tcs].sort().map(b => [b, b]), FILTER.tc, 'Alle coördinatoren');
    $('fPer').value = FILTER.per; $('fRef').value = FILTER.ref;
    const chips = [['main', FILTER.main], ['sub', FILTER.sub], ['sup', SUPNAME[FILTER.sup] || FILTER.sup], ['b', FILTER.b], ['tc', FILTER.tc]]
      .filter(c => c[1]).map(([k, v]) => `<button class="dz-chip" title="Filter verwijderen" onclick="E2EFilter('${k}', ${js(FILTER[k])})">${esc(v)} ✕</button>`);
    $('fChips').innerHTML = chips.join('');
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 3. Rekenen op de gefilterde feiten
  // ═══════════════════════════════════════════════════════════════════════
  function calc() {
    const [p0, p1] = period();
    const po = F.po.filter(pass), exp = F.exp.filter(pass), ar = F.ar.filter(pass), ml = F.ml.filter(pass);
    const R = { po, exp, ar, ml, p0, p1 };
    R.total = po.length; R.besteld = 0; R.teB = 0; R.prelim = 0;
    po.forEach(f => { if (f.st === 'b') R.besteld++; else if (f.st === 't') R.teB++; else R.prelim++; });
    // ontvangen regels met gewenste datum → OTD en vertraging
    const recv = po.filter(f => f.a && rf(f));
    R.recv = recv;
    const inP = recv.filter(f => f.a >= p0 && f.a < p1);
    R.otdN = inP.length; R.otdOk = inP.filter(f => f.a <= rf(f)).length; R.otd = pct(R.otdOk, R.otdN);
    const len = p1 - p0, prev = FILTER.per === 'all' ? [] : recv.filter(f => f.a >= p0 - len && f.a < p0);
    R.otdPrev = prev.length ? pct(prev.filter(f => f.a <= rf(f)).length, prev.length) : null;
    const byM = {};
    recv.forEach(f => { const k = mk(f.a); const o = byM[k] || (byM[k] = { n: 0, ok: 0, delay: 0 }); o.n++; if (f.a <= rf(f)) o.ok++; o.delay += (f.a - rf(f)) / DAY; });
    R.byM = byM;
    R.months = Object.keys(byM).sort().filter(k => { const t = new Date(+k.slice(0, 4), +k.slice(5) - 1, 1).getTime(); return t >= p0 && t < p1; });
    R.delays = inP.map(f => Math.round((f.a - rf(f)) / DAY));
    // open regels
    R.expOpen = exp.length; R.expLate = exp.filter(f => f.late).length; R.expNoDate = exp.filter(f => !f.pl).length;
    // documenten
    R.arTotal = ar.length; R.arOpen = ar.filter(f => f.open).length; R.arLate = ar.filter(f => f.late).length;
    // AFS: dagen per collo (ETA − ontvangst); zonder ETA en nog bij AFS → dagen tot vandaag
    const seen = new Set(); R.dwell = [];
    ml.forEach(f => {
      const ck = f.s + '|' + f.ref + '|' + f.co;
      if (seen.has(ck)) return; seen.add(ck);
      if (f.rec && f.eta) { const d = Math.round((f.eta - f.rec) / DAY); if (d >= 0) R.dwell.push({ t: f.rec, d, f }); }
      else if (f.rec && !f.eta && /afs/i.test(f.loc)) R.dwell.push({ t: f.rec, d: Math.round((T0 - f.rec) / DAY), f, open: true });
    });
    const avg = a => a.length ? a.reduce((x, y) => x + y.d, 0) / a.length : null;
    const dwP = R.dwell.filter(x => !x.open && x.t >= p0 && x.t < p1);
    R.dwellAvg = avg(dwP); R.dwellN = dwP.length;
    R.dwellPrev = FILTER.per === 'all' ? null : avg(R.dwell.filter(x => !x.open && x.t >= p0 - len && x.t < p0));
    R.atAfs = R.dwell.filter(x => x.open);
    const ships = new Map();
    ml.forEach(f => { if (!f.sh) return; const k = f.s + ' · ' + f.sh, s = ships.get(k) || { etd: false, eta: false, last: 0 }; if (f.etd) s.etd = true; if (f.eta) s.eta = true; s.last = Math.max(s.last, f.rec || 0); ships.set(k, s); });
    R.ships = ships; R.shipNoInfo = [...ships.entries()].filter(([, s]) => !s.etd || !s.eta);
    return R;
  }

  // Momentopnames (e2e-history.json) voor de huidige project-selectie
  function histSeries() {
    if (FILTER.sup || FILTER.b || FILTER.tc || !HIST.length) return null;      // momentopnames kennen alleen projecten
    return HIST.map(h => {
      const t = { d: h.date, o: 0, l: 0, ar: 0, arl: 0, exp: !!h.subs, ml: !!h.ml, sh: 0, shn: 0, afs: 0 };
      const ok = s => { const S = canon(s); return (!FILTER.main || mainOf(S) === FILTER.main) && (!FILTER.sub || S === FILTER.sub); };
      Object.entries(h.subs || {}).forEach(([s, v]) => { if (!ok(s)) return; t.o += v.o || 0; t.l += v.l || 0; t.ar += v.ar || 0; t.arl += v.arl || 0; });
      Object.entries(h.ml || {}).forEach(([s, v]) => { if (!ok(s)) return; t.sh += v.sh || 0; t.shn += v.shn || 0; t.afs += v.afs || 0; });
      return t;
    }).sort((a, b) => a.d.localeCompare(b.d));
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 4. Weergave
  // ═══════════════════════════════════════════════════════════════════════
  const charts = {};
  const css = () => { const c = getComputedStyle(document.documentElement); return { txt: c.getPropertyValue('--text').trim() || '#e8edf5', grid: c.getPropertyValue('--border').trim() || '#1e3a6e' }; };
  const light = () => document.documentElement.getAttribute('data-theme') === 'light';
  const FG = () => light() ? '#1f2937' : '#e8edf5';          // hulplijnen (CL, cumulatief) op elk thema zichtbaar
  const CLC = () => light() ? '#475569' : '#c9d3e3';
  function mkChart(id, cfg) { if (charts[id]) charts[id].destroy(); if (!window.Chart) return null; cfg.options = cfg.options || {}; if (cfg.options.animation === undefined) cfg.options.animation = { duration: 250 }; charts[id] = new Chart($(id), cfg); return charts[id]; }
  const C = { blue: '#4A90C2', gold: '#E8B923', red: '#D91F2C', green: '#3FB950', orange: '#F0883E', grey: '#8b98b0' };
  const otdCol = v => v == null ? 'transparent' : v >= 90 ? '#2e7d32' : v >= 80 ? '#689f38' : v >= 70 ? '#b8901a' : v >= 50 ? '#c26a1f' : '#b3261e';
  const fmtD = t => new Date(t).toLocaleDateString('nl-NL');

  function spark(vals, color) {
    const v = vals.filter(x => x != null);
    if (v.length < 2) return '<div class="tile-spark-empty"></div>';
    const mn = Math.min(...v), mx = Math.max(...v), r = mx - mn || 1;
    const pts = vals.map((x, i) => x == null ? null : `${(i / (vals.length - 1) * 100).toFixed(1)},${(22 - (x - mn) / r * 20).toFixed(1)}`).filter(Boolean).join(' ');
    return `<svg class="tile-spark" viewBox="0 0 100 24" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
  }
  function delta(cur, prev, unit, goodUp, digits = 1) {
    if (cur == null || prev == null) return '<span class="tile-d na">geen vergelijking</span>';
    const d = cur - prev, up = d > 0, good = Math.abs(d) < 1e-9 ? null : (up === goodUp);
    return `<span class="tile-d ${good == null ? '' : good ? 'good' : 'bad'}">${up ? '▲' : d < 0 ? '▼' : '■'} ${nl(Math.abs(d), digits)}${unit}</span>`;
  }
  function tile(icon, title, big, d, sub, sp, cls) {
    return `<div class="tile ${cls || ''}"><div class="tile-t">${title}</div><div class="tile-row"><span class="tile-i">${icon}</span><span class="tile-n">${big}</span></div>
      <div class="tile-ds">${d}</div><div class="tile-s">${sub}</div>${sp || ''}</div>`;
  }

  // Meter (gauge) met naald en zones: rood < 50%, geel 50–80%, groen ≥ 80%
  const GZ = [50, 80];
  function gauge(v) {
    const cx = 100, cy = 82, r = 72, P = (deg, rr) => { const a = (deg - 90) * Math.PI / 180; return [cx + rr * Math.cos(a), cy + rr * Math.sin(a)]; };
    const arc = (a0, a1, rr) => { const [x0, y0] = P(a0, rr), [x1, y1] = P(a1, rr); return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${rr} ${rr} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`; };
    const A = x => -90 + Math.max(0, Math.min(100, x)) * 1.8;
    const zones = [[0, GZ[0], '#D91F2C'], [GZ[0], GZ[1], '#E8B923'], [GZ[1], 100, '#3FB950']].map(([f, t, c]) => `<path d="${arc(A(f) + .6, A(t) - .6, r)}" stroke="${c}" stroke-width="11" fill="none"/>`).join('');
    const ticks = [0, 25, 50, 75, 100].map(t => { const [x0, y0] = P(A(t), r - 13), [x1, y1] = P(A(t), r - 7); return `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" class="g-tick"/>`; }).join('');
    const [nx, ny] = P(A(v ?? 0), r - 16);
    return ` <svg class="tile-gauge" viewBox="0 0 200 118" role="img" aria-label="Meter: ${nl(v, 1)}% besteld">${zones}${ticks}
      ${v == null ? '' : `<line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" class="g-needle"/><circle cx="${cx}" cy="${cy}" r="5" class="g-hub"/>`}
      <text x="${cx}" y="${cy + 31}" text-anchor="middle" class="g-val">${v == null ? '—' : nl(v, 1) + '%'}</text>
      <text x="${cx - r}" y="${cy + 14}" text-anchor="middle" class="g-lab">0</text><text x="${cx + r}" y="${cy + 14}" text-anchor="middle" class="g-lab">100</text></svg>`;
  }
  function gaugeTile(R) {
    const v = R.total ? pct(R.besteld, R.total) : null;
    return `<div class="tile gauge-t"><div class="tile-t">Hele schip besteld</div>${gauge(v)}
      <div class="tile-s">${R.total ? `${nl(R.besteld)} besteld · ${nl(R.teB)} te bestellen · ${nl(R.prelim)} preliminary` : 'geen Project Overview in de selectie'}</div></div>`;
  }

  function renderTiles(R) {
    const Hall = histSeries();
    // meetmomenten van de expeditinglijst en van de moederlijst apart: elk vergelijkt met zijn eigen vorige upload
    const H = Hall ? Hall.filter(h => h.exp) : null, HM = Hall ? Hall.filter(h => h.ml) : null;
    const prevH = H && H.length > 1 ? H[H.length - 2] : null, prevM = HM && HM.length > 1 ? HM[HM.length - 2] : null;
    const otdM = R.months.map(k => pct(R.byM[k].ok, R.byM[k].n));
    const lateP = pct(R.expLate, R.expOpen);
    const dwM = {}; R.dwell.filter(x => !x.open && x.t >= R.p0 && x.t < R.p1).forEach(x => { const k = mk(x.t); (dwM[k] || (dwM[k] = [])).push(x.d); });
    const dwSeries = Object.keys(dwM).sort().map(k => dwM[k].reduce((a, b) => a + b, 0) / dwM[k].length);
    const nShip = R.ships.size, nNo = R.shipNoInfo.length;
    const noTrend = '<span class="tile-d na">trend bouwt op per upload</span>';
    const vsH = prevH ? ` <small>vs ${fmtD(new Date(prevH.d).getTime())}</small>` : '';
    $('e2eTiles').innerHTML = [
      tile('🎯', 'Leverbetrouwbaarheid (OTD)', R.otd == null ? '—' : nl(R.otd, 1) + '%', (R.otdPrev == null ? '<span class="tile-d na">geen eerdere periode</span>' : delta(R.otd, R.otdPrev, ' pt', true) + ' <small>vs periode ervoor</small>'),
        `${nl(R.otdOk)} van ${nl(R.otdN)} regels op of vóór de ${refTxt()} ontvangen`, spark(otdM, C.blue)),
      tile('⏰', 'Open regels te laat', lateP == null ? '—' : nl(lateP, 1) + '%', prevH ? delta(lateP, pct(prevH.l, prevH.o), ' pt', false) + vsH : noTrend,
        `${nl(R.expLate)} van ${nl(R.expOpen)} open PO-regels met verstreken leverdatum`, spark(H ? H.map(h => pct(h.l, h.o)) : [], C.red)),
      tile('📄', 'Open documenten', nl(R.arOpen), prevH ? delta(R.arOpen, prevH.ar, '', false, 0) + vsH : noTrend,
        `<b class="${R.arLate ? 'bad' : ''}">${nl(R.arLate)}</b> over Date Required · van ${nl(R.arTotal)} requirements`, spark(H ? H.map(h => h.ar) : [], C.gold)),
      tile('🏭', 'Gem. dagen bij AFS', R.dwellAvg == null ? '—' : nl(R.dwellAvg, 1), (R.dwellPrev == null ? '<span class="tile-d na">geen eerdere periode</span>' : delta(R.dwellAvg, R.dwellPrev, ' d', false) + ' <small>vs periode ervoor</small>'),
        `ontvangst → ETA · ${nl(R.dwellN)} collo's · ${nl(R.atAfs.length)} nog bij AFS zonder ETA` + (prevM ? ` (${R.atAfs.length >= prevM.afs ? '+' : ''}${nl(R.atAfs.length - prevM.afs)})` : ''), spark(dwSeries, C.orange)),
      tile('🚢', 'Shipments zonder ETD/ETA', nShip ? nl(pct(nNo, nShip), 1) + '%' : '—',
        prevM ? delta(pct(nNo, nShip), pct(prevM.shn, prevM.sh), ' pt', false) + ` <small>vs ${fmtD(new Date(prevM.d).getTime())}</small>` : noTrend,
        nShip ? `${nl(nNo)} van ${nl(nShip)} shipments` : 'geen shipments in de selectie', spark(HM ? HM.map(h => pct(h.shn, h.sh)) : [], C.gold), nNo ? 'warn' : ''),
      gaugeTile(R),
    ].join('');
  }

  const baseScales = (txt, grid, y) => ({ x: { ticks: { color: txt, maxRotation: 0, autoSkip: true, font: { size: 10 } }, grid: { display: false } }, y: Object.assign({ ticks: { color: txt, font: { size: 10 } }, grid: { color: grid } }, y || {}) });

  // OTD-trend per maand
  function renderOtdTrend(R) {
    const { txt, grid } = css();
    const vals = R.months.map(k => pct(R.byM[k].ok, R.byM[k].n));
    const v = vals.filter(x => x != null), a = v.length ? v.reduce((x, y) => x + y, 0) / v.length : null;
    $('otdSub').textContent = a == null ? `Geen ontvangen regels met een ${refTxt()} in deze selectie.` : `t.o.v. ${refTxt()} · gemiddeld ${nl(a, 1)}% per maand · ${nl(R.otdN)} ontvangen regels`;
    mkChart('cOtd', {
      type: 'line',
      data: { labels: R.months.map(mLabel), datasets: [
        { data: vals, borderColor: C.blue, backgroundColor: 'rgba(74,144,194,.15)', fill: true, tension: .3, pointRadius: 2.5, pointBackgroundColor: C.blue },
        { data: vals.map(() => a), borderColor: C.grey, borderDash: [4, 4], pointRadius: 0, fill: false } ] },
      options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        scales: baseScales(txt, grid, { min: 0, max: 100, ticks: { color: txt, font: { size: 10 }, callback: x => x + '%' } }),
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => c.datasetIndex ? `gemiddelde ${nl(c.raw, 1)}%` : `${nl(c.raw, 1)}% op tijd (${nl(R.byM[R.months[c.dataIndex]].n)} regels)` } } } },
    });
  }

  // Controlekaart (XmR) gemiddelde vertraging per maand — individuals chart
  function renderXmr(R) {
    const { txt, grid } = css();
    const ks = R.months, X = ks.map(k => R.byM[k].delay / R.byM[k].n);
    const MR = X.map((x, i) => i ? Math.abs(x - X[i - 1]) : null);
    const mrv = MR.filter(v => v != null), mrBar = mrv.length ? mrv.reduce((a, b) => a + b, 0) / mrv.length : 0;
    const cl = X.length ? X.reduce((a, b) => a + b, 0) / X.length : 0;
    const ucl = cl + 2.66 * mrBar, lcl = cl - 2.66 * mrBar, mrUcl = 3.267 * mrBar;
    const out = X.filter(x => x > ucl || x < lcl).length;
    $('xmrSub').innerHTML = X.length ? `X̄ ${nl(cl, 1)} d · <span class="bad">UCL ${nl(ucl, 1)}</span> · <span class="good">LCL ${nl(lcl, 1)}</span> · <b class="${out ? 'bad' : ''}">${out} maand(en) buiten de grenzen</b>` : 'Geen ontvangen regels in deze selectie.';
    const line = (v, c, dash) => ({ data: ks.map(() => v), borderColor: c, borderDash: dash, pointRadius: 0, borderWidth: 1.2, fill: false });
    const opt = (y) => ({ responsive: true, maintainAspectRatio: false, animation: false, scales: baseScales(txt, grid, y),
      plugins: { legend: { display: false }, tooltip: { filter: c => c.datasetIndex === 0, callbacks: { label: c => `${nl(c.raw, 1)} dagen` } } } });
    mkChart('cXbar', { type: 'line', data: { labels: ks.map(mLabel), datasets: [
      { data: X, borderColor: C.blue, pointBackgroundColor: X.map(x => x > ucl || x < lcl ? C.red : C.blue), pointRadius: 3, tension: 0, fill: false },
      line(cl, CLC(), [3, 3]), line(ucl, C.red, [6, 3]), line(lcl, light() ? '#2e7d32' : C.green, [6, 3]) ] }, options: opt() });
    mkChart('cMr', { type: 'line', data: { labels: ks.map(mLabel), datasets: [
      { data: MR, borderColor: light() ? '#B07D00' : C.gold, pointBackgroundColor: light() ? '#B07D00' : C.gold, pointRadius: 2.2, fill: false, spanGaps: true },
      line(mrBar, CLC(), [3, 3]), line(mrUcl, C.red, [6, 3]) ] }, options: opt({ min: 0 }) });
  }

  // Leveringskalender: 6 maanden terug t/m 5 maanden vooruit
  let calSel = null;
  function renderCalendar(R) {
    const days = {};
    R.recv.forEach(f => { const d = days[f.a] || (days[f.a] = { n: 0, ok: 0, open: 0 }); d.n++; if (f.a <= rf(f)) d.ok++; });
    R.exp.forEach(f => { if (!f.pl) return; const d = days[f.pl] || (days[f.pl] = { n: 0, ok: 0, open: 0 }); d.open++; });
    const start = new Date(today.getFullYear(), today.getMonth() - 6, 1);
    const fut = Object.entries(days).filter(([t, d]) => +t >= T0 && d.open).map(([, d]) => d.open);
    const maxOpen = Math.max(1, ...fut);
    let html = '';
    for (let i = 0; i < 12; i++) {
      const m0 = new Date(start.getFullYear(), start.getMonth() + i, 1), nd = new Date(m0.getFullYear(), m0.getMonth() + 1, 0).getDate();
      let cells = '<i class="cal-pad"></i>'.repeat((m0.getDay() + 6) % 7);
      for (let d = 1; d <= nd; d++) {
        const t = new Date(m0.getFullYear(), m0.getMonth(), d).getTime(), x = days[t];
        let bg = '', tip = 'geen leveringen';
        if (t < T0 && x && x.n) { const p = pct(x.ok, x.n); bg = otdCol(p); tip = `${nl(x.n)} ontvangen · ${nl(p, 0)}% op tijd` + (x.open ? ` · ${nl(x.open)} open (verstreken)` : ''); }
        else if (t < T0 && x && x.open) { bg = '#b3261e'; tip = `${nl(x.open)} open regels gepland, nog niet ontvangen`; }
        else if (t >= T0 && x && x.open) { bg = `rgba(74,144,194,${(.3 + .7 * Math.sqrt(x.open / maxOpen)).toFixed(2)})`; tip = `${nl(x.open)} open regels gepland`; }
        cells += `<i class="cal-d${t === T0 ? ' today' : ''}${calSel === t ? ' sel' : ''}"${bg ? ` style="background:${bg}"` : ''} title="${fmtD(t)}: ${tip}" onclick="E2ECal(${t})"></i>`;
      }
      html += `<div class="cal-m"><div class="cal-mt">${MND[m0.getMonth()]} '${String(m0.getFullYear()).slice(2)}</div><div class="cal-g">${cells}</div></div>`;
    }
    $('calGrid').innerHTML = html;
    if (calSel == null) { $('calDay').innerHTML = '<span class="muted">Klik op een dag voor de leveringen van die dag.</span>'; return; }
    const bySup = {};
    R.recv.filter(f => f.a === calSel).forEach(f => { const o = bySup[f.k] || (bySup[f.k] = { r: 0, ok: 0, o: 0 }); o.r++; if (f.a <= rf(f)) o.ok++; });
    R.exp.filter(f => f.pl === calSel).forEach(f => { const o = bySup[f.k] || (bySup[f.k] = { r: 0, ok: 0, o: 0 }); o.o++; });
    const rows = Object.entries(bySup).sort((a, b) => (b[1].r + b[1].o) - (a[1].r + a[1].o)).slice(0, 8)
      .map(([k, o]) => `<tr><td><a href="#" onclick="E2EFilter('sup',${js(k)});return false">${esc(SUPNAME[k] || k || '—')}</a></td><td class="n">${o.r ? nl(o.r) + ' (' + nl(pct(o.ok, o.r), 0) + '%)' : ''}</td><td class="n">${o.o ? nl(o.o) : ''}</td></tr>`).join('');
    $('calDay').innerHTML = `<b>${new Date(calSel).toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</b> <a href="#" class="muted" onclick="E2ECal(${calSel});return false">✕</a>
      <table class="mini-t"><thead><tr><th>Leverancier</th><th class="n">Ontvangen (op tijd)</th><th class="n">Open gepland</th></tr></thead><tbody>${rows || '<tr><td colspan="3" class="muted">geen leveringen</td></tr>'}</tbody></table>`;
  }
  window.E2ECal = t => { calSel = calSel === t ? null : t; if (LAST) renderCalendar(LAST); };

  // Pareto: te late open regels per leverancier
  function renderPareto(R) {
    const { txt, grid } = css();
    const by = {}; R.exp.filter(f => f.late).forEach(f => { by[f.k] = (by[f.k] || 0) + 1; });
    const arr = Object.entries(by).sort((a, b) => b[1] - a[1]);
    const top = arr.slice(0, 12), rest = arr.slice(12).reduce((a, x) => a + x[1], 0);
    if (rest) top.push(['__rest', rest]);
    const tot = arr.reduce((a, x) => a + x[1], 0); let cum = 0;
    const cumP = top.map(x => (cum += x[1], pct(cum, tot)));
    let c80 = 0, n80 = 0; for (const x of arr) { c80 += x[1]; n80++; if (c80 / tot >= .8) break; }
    $('parSub').innerHTML = tot ? `${nl(tot)} te late open regels bij ${nl(arr.length)} leveranciers · <b>${n80}</b> leverancier(s) veroorzaken 80% · klik een staaf om te filteren` : 'Geen te late open regels in deze selectie.';
    mkChart('cPareto', {
      data: { labels: top.map(x => x[0] === '__rest' ? `Overige ${arr.length - 12}` : (SUPNAME[x[0]] || x[0] || '—')), datasets: [
        { type: 'bar', data: top.map(x => x[1]), backgroundColor: top.map(x => x[0] === FILTER.sup ? C.gold : x[0] === '__rest' ? C.grey : C.blue), yAxisID: 'y', order: 2 },
        { type: 'line', data: cumP, borderColor: FG(), pointBackgroundColor: FG(), pointRadius: 2.2, borderWidth: 1.5, yAxisID: 'y1', order: 1 } ] },
      options: { responsive: true, maintainAspectRatio: false,
        onClick: (e, el) => { const i = el && el.length ? el[0].index : -1; if (i >= 0 && top[i][0] !== '__rest') setFilter('sup', top[i][0]); },
        onHover: (e, el) => { e.native.target.style.cursor = el.length ? 'pointer' : 'default'; },
        scales: { x: { ticks: { color: txt, maxRotation: 55, minRotation: 35, font: { size: 9 }, callback: function (v) { const l = this.getLabelForValue(v); return l.length > 16 ? l.slice(0, 15) + '…' : l; } }, grid: { display: false } },
          y: { beginAtZero: true, ticks: { color: txt, precision: 0, font: { size: 10 } }, grid: { color: grid } }, y1: { position: 'right', min: 0, max: 100, ticks: { color: txt, font: { size: 10 }, callback: v => v + '%' }, grid: { display: false } } },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => c.datasetIndex ? `cumulatief ${nl(c.raw, 1)}%` : `${nl(c.raw)} te late regels` } } } },
    });
  }

  // Bestelstatus per hoofdproject (hele schip = 100%)
  function renderStatus() {
    const { txt, grid } = css();
    const by = {}; F.po.forEach(f => { if (f.m === 'Overig' || !passNoProj(f)) return; const o = by[f.m] || (by[f.m] = { n: 0, b: 0, t: 0, p: 0 }); o.n++; o[f.st]++; });
    const ps = MAINS.filter(p => by[p]);
    $('cStatus').parentNode.style.height = Math.max(120, 21 * ps.length + 48) + 'px';
    const fade = (c, p) => FILTER.main && p !== FILTER.main ? c + '55' : c;
    mkChart('cStatus', {
      type: 'bar',
      data: { labels: ps, datasets: [
        { label: 'Besteld', data: ps.map(p => pct(by[p].b, by[p].n)), raw: ps.map(p => by[p].b), backgroundColor: ps.map(p => fade(C.blue, p)) },
        { label: 'Te bestellen', data: ps.map(p => pct(by[p].t, by[p].n)), raw: ps.map(p => by[p].t), backgroundColor: ps.map(p => fade(C.gold, p)) },
        { label: 'Preliminary', data: ps.map(p => pct(by[p].p, by[p].n)), raw: ps.map(p => by[p].p), backgroundColor: ps.map(p => fade(C.red, p)) } ] },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, datasets: { bar: { maxBarThickness: 14 } },
        onClick: (e, el) => { if (el && el.length) setFilter('main', ps[el[0].index]); },
        onHover: (e, el) => { e.native.target.style.cursor = el.length ? 'pointer' : 'default'; },
        scales: { x: { stacked: true, max: 100, ticks: { color: txt, font: { size: 10 }, callback: v => v + '%' }, grid: { color: grid } }, y: { stacked: true, ticks: { color: txt, font: { size: 10 } }, grid: { display: false } } },
        plugins: { legend: { labels: { color: txt, boxWidth: 10, font: { size: 10 } } }, tooltip: { callbacks: { label: c => `${c.dataset.label}: ${nl(c.raw, 1)}% (${nl(c.dataset.raw[c.dataIndex])} items)` } } } },
    });
  }

  // Heatmap hoofdproject × kwartaal (OTD %)
  function renderHeat() {
    const qs = []; for (let i = 5; i >= 0; i--) qs.push(qk(new Date(today.getFullYear(), today.getMonth() - 3 * i, 1).getTime()));
    const g = {};
    F.po.forEach(f => { if (!f.a || !rf(f) || f.m === 'Overig' || !passNoProj(f)) return; const q = qk(f.a); if (!qs.includes(q)) return;
      const k = f.m + '|' + q; const o = g[k] || (g[k] = { n: 0, ok: 0 }); o.n++; if (f.a <= rf(f)) o.ok++; });
    const ps = MAINS.filter(p => qs.some(q => g[p + '|' + q]));
    const tot = q => { let n = 0, ok = 0; ps.forEach(p => { const o = g[p + '|' + q]; if (o) { n += o.n; ok += o.ok; } }); return { n, ok }; };
    const td = o => o && o.n ? `<td style="background:${otdCol(pct(o.ok, o.n))}" title="${nl(o.n)} ontvangen regels">${nl(pct(o.ok, o.n), 0)}%</td>` : '<td class="na">—</td>';
    $('heat').innerHTML = ps.length ? `<thead><tr><th>Project</th>${qs.map(q => `<th>${q.slice(5)} '${q.slice(2, 4)}</th>`).join('')}</tr></thead><tbody>${ps.map(p =>
      `<tr class="${p === FILTER.main ? 'sel' : ''}"><th><a href="#" onclick="E2EFilter('main',${js(p)});return false">${p}</a></th>${qs.map(q => td(g[p + '|' + q])).join('')}</tr>`).join('')}</tbody>
      <tfoot><tr><th>Totaal</th>${qs.map(q => td(tot(q))).join('')}</tr></tfoot>`
      : '<tbody><tr><td class="muted">Geen ontvangen regels.</td></tr></tbody>';
  }

  // Verdeling vertraging (capability-histogram) met levervenster
  const WIN = [-14, 0];   // levervenster: max 14 dagen te vroeg, niet te laat
  function renderHist(R) {
    const { txt, grid } = css();
    const d = R.delays, n = d.length;
    const bins = []; for (let b = -56; b <= 140; b += 7) bins.push(b);
    const cnt = bins.map(() => 0);
    d.forEach(x => { cnt[Math.min(bins.length - 1, Math.floor((Math.max(-56, x) + 56) / 7))]++; });
    const mean = n ? d.reduce((a, b) => a + b, 0) / n : null;
    const sd = n > 1 ? Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : null;
    const s = d.slice().sort((a, b) => a - b), med = n ? s[Math.floor(n / 2)] : null;
    const cnt2 = fn => pct(d.filter(fn).length, n);
    const st = [[`Binnen venster (${WIN[0]} t/m ${WIN[1]} d)`, `<b class="good">${nl(cnt2(x => x >= WIN[0] && x <= WIN[1]), 1)}%</b>`],
      ['Meer dan 14 d te vroeg', nl(cnt2(x => x < WIN[0]), 1) + '%'], ['Te laat', nl(cnt2(x => x > WIN[1]), 1) + '%'],
      ['Meer dan 30 d te laat', `<b class="bad">${nl(cnt2(x => x > 30), 1)}%</b>`], ['Gemiddelde', nl(mean, 1) + ' d'], ['Mediaan', nl(med) + ' d'],
      ['Spreiding σ', nl(sd, 1) + ' d'], ['Regels', nl(n)]];
    $('histStats').innerHTML = `<div class="kv">${st.map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('')}</div>`;
    mkChart('cHist', {
      type: 'bar',
      data: { labels: bins.map((b, i) => i === 0 ? '≤−50' : i === bins.length - 1 ? '≥140' : String(b)), datasets: [{ data: cnt,
        backgroundColor: bins.map(b => b + 7 <= WIN[0] ? C.gold : b > WIN[1] ? C.red : C.green), barPercentage: 1, categoryPercentage: .96 }] },
      options: { responsive: true, maintainAspectRatio: false,
        scales: { x: { title: { display: true, text: `dagen ontvangen t.o.v. ${refTxt()} (negatief = vroeg)`, color: txt, font: { size: 10 } }, ticks: { color: txt, maxRotation: 0, autoSkip: true, font: { size: 9 } }, grid: { display: false } },
          y: { beginAtZero: true, ticks: { color: txt, precision: 0, font: { size: 10 } }, grid: { color: grid } } },
        plugins: { legend: { display: false }, tooltip: { callbacks: { title: c => `${bins[c[0].dataIndex]} t/m ${bins[c[0].dataIndex] + 6} dagen`, label: c => `${nl(c.raw)} regels` } } } },
    });
  }

  // Dagen bij AFS per collo over de tijd (stabiliteit)
  function renderDwell(R) {
    const { txt, grid } = css();
    const pts = R.dwell.filter(x => x.t >= R.p0 && x.t < R.p1);
    const colr = x => x.open ? '#9aa7bd' : x.d <= 30 ? C.green : x.d <= 60 ? C.gold : C.red;
    const g = n => pts.filter(x => !x.open && (n === 0 ? x.d <= 30 : n === 1 ? x.d > 30 && x.d <= 60 : x.d > 60)).length;
    $('dwSub').innerHTML = `<span class="dot" style="background:${C.green}"></span>≤ 30 d ${nl(g(0))} <span class="dot" style="background:${C.gold}"></span>31–60 d ${nl(g(1))} <span class="dot" style="background:${C.red}"></span>&gt; 60 d ${nl(g(2))} <span class="dot" style="background:#9aa7bd"></span>nog bij AFS ${nl(pts.filter(x => x.open).length)}`;
    mkChart('cDwell', {
      type: 'scatter',
      data: { datasets: [{ data: pts.map(x => ({ x: x.t, y: x.d, f: x.f, o: x.open })), pointBackgroundColor: pts.map(colr), pointBorderWidth: 0, pointRadius: 2.4, pointHoverRadius: 5 }] },
      options: { responsive: true, maintainAspectRatio: false, animation: false,
        scales: { x: { type: 'linear', ticks: { color: txt, font: { size: 10 }, callback: v => { const d = new Date(v); return MND[d.getMonth()] + " '" + String(d.getFullYear()).slice(2); }, maxTicksLimit: 8 }, grid: { display: false } },
          y: { beginAtZero: true, title: { display: true, text: 'dagen bij AFS', color: txt, font: { size: 10 } }, ticks: { color: txt, font: { size: 10 } }, grid: { color: grid } } },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => { const r = c.raw; return `${r.f.s} · ${r.f.ref} · collo ${r.f.co} · ${SUPNAME[r.f.k] || ''} · ${r.y} d${r.o ? ' (nog bij AFS)' : ''}`; } } } } },
    });
  }

  // Leveranciersmatrix: OTD per maand, laatste 4 maanden, top 8 op volume
  function renderMatrix(R) {
    const ms = []; for (let i = 3; i >= 0; i--) ms.push(mk(new Date(today.getFullYear(), today.getMonth() - i, 1).getTime()));
    const g = {}, vol = {};
    R.recv.forEach(f => { const m = mk(f.a); if (!ms.includes(m) || !f.k) return; vol[f.k] = (vol[f.k] || 0) + 1;
      const o = (g[f.k] || (g[f.k] = {}))[m] || (g[f.k][m] = { n: 0, ok: 0 }); o.n++; if (f.a <= rf(f)) o.ok++; });
    const sups = Object.keys(vol).sort((a, b) => vol[b] - vol[a]).slice(0, 8);
    const cellv = (k, m) => { const o = g[k][m]; return o ? pct(o.ok, o.n) : null; };
    $('matrix').innerHTML = sups.length ? `<thead><tr><th>Leverancier</th>${ms.map(m => `<th>${mLabel(m)}</th>`).join('')}<th>Trend</th></tr></thead><tbody>${sups.map(k => {
      const v = ms.map(m => cellv(k, m)), have = v.filter(x => x != null), f0 = have[0], l0 = have[have.length - 1];
      const tr = have.length < 2 ? '' : l0 - f0 > 5 ? '<span class="good">↗</span>' : f0 - l0 > 5 ? '<span class="bad">↘</span>' : '<span>→</span>';
      return `<tr class="${k === FILTER.sup ? 'sel' : ''}"><th><a href="#" title="${esc(SUPNAME[k] || k)} · ${nl(vol[k])} regels ontvangen" onclick="E2EFilter('sup',${js(k)});return false">${esc(SUPNAME[k] || k)}</a></th>${v.map((x, i) => x == null ? '<td class="na">—</td>' : `<td style="background:${otdCol(x)}" title="${nl(g[k][ms[i]].n)} regels">${nl(x, 0)}</td>`).join('')}<td class="trend">${tr}</td></tr>`;
    }).join('')}</tbody>` : '<tbody><tr><td class="muted">Geen ontvangsten in de laatste 4 maanden.</td></tr></tbody>';
  }

  // Kaart: land van herkomst (blauwtinten) en bestemming (rode stippen) — moederlijst
  let WORLD = null, worldLoading = null, mapView = 'world', mapSel = null;
  function loadWorld() {
    if (WORLD) return Promise.resolve(WORLD);
    if (worldLoading) return worldLoading;
    const js = src => new Promise((ok, no) => { const e = document.createElement('script'); e.src = src; e.onload = ok; e.onerror = no; document.head.appendChild(e); });
    worldLoading = (async () => {
      if (!window.d3 || !window.d3.geoPath) { await js('https://cdn.jsdelivr.net/npm/d3-array@3/dist/d3-array.min.js'); await js('https://cdn.jsdelivr.net/npm/d3-geo@3/dist/d3-geo.min.js'); }
      if (!window.topojson) await js('https://cdn.jsdelivr.net/npm/topojson-client@3/dist/topojson-client.min.js');
      const topo = await (await fetch('https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json')).json();
      WORLD = topojson.feature(topo, topo.objects.countries).features.filter(f => f.id !== '010');   // zonder Antarctica
      return WORLD;
    })();
    return worldLoading;
  }
  window.E2EMap = v => { if (v === 'world' || v === 'europe' || v === 'asia') mapView = v; else mapSel = mapSel === v ? null : v; if (LAST) renderMap(LAST); };
  function renderMap(R) {
    const wrap = $('mapSvg'); if (!wrap) return;
    const by = {}, dst = {}; let none = 0, other = 0, noDst = 0;
    R.ml.forEach(f => {
      if (!f.coo) none++; else if (f.coo === 'EU' || f.coo[0] === '?') other++;
      else { const o = by[f.coo] || (by[f.coo] = { n: 0, kg: 0, sup: {} }); o.n++; o.kg += f.gw; o.sup[f.k] = (o.sup[f.k] || 0) + 1; }
      if (f.dst) { const d = dst[f.dst] || (dst[f.dst] = { n: 0, coo: {} }); d.n++; if (f.coo) d.coo[f.coo] = (d.coo[f.coo] || 0) + 1; } else noDst++;
    });
    const tot = Object.values(by).reduce((a, o) => a + o.n, 0);
    $('mapSub').innerHTML = `${nl(tot)} regels met een land van herkomst · ${nl(Object.keys(by).length)} landen` + (none || other ? ` · ${nl(none + other)} zonder (geldig) land` : '') +
      ` · <span class="dot" style="background:#D91F2C"></span>bestemming (${nl(R.ml.length - noDst)} regels)`;
    // lijst top-landen
    const top = Object.entries(by).sort((a, b) => b[1].n - a[1].n);
    const max = top.length ? top[0][1].n : 1;
    $('mapList').innerHTML = `<table class="mini-t"><thead><tr><th>Land van herkomst</th><th class="n">Regels</th><th class="n">%</th></tr></thead><tbody>${top.slice(0, 12).map(([c, o]) =>
      `<tr class="${c === mapSel ? 'sel' : ''}"><td><a href="#" onclick="E2EMap(${js(c)});return false">${esc(ISO[c][1])}</a></td><td class="n">${nl(o.n)}</td><td class="n">${nl(pct(o.n, tot), 1)}</td></tr>`).join('')}</tbody></table>
      <table class="mini-t" style="margin-top:.5rem"><thead><tr><th>Bestemming</th><th class="n">Regels</th></tr></thead><tbody>${Object.entries(dst).sort((a, b) => b[1].n - a[1].n).map(([k, d]) =>
      `<tr><td><span class="dot" style="background:#D91F2C;margin-left:0"></span>${esc(DEST[k][0])}</td><td class="n">${nl(d.n)}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">geen bestemming ingevuld</td></tr>'}</tbody></table>
      ${mapSel && by[mapSel] ? `<div class="map-sel"><b>${esc(ISO[mapSel][1])}</b> · top leveranciers<br>${Object.entries(by[mapSel].sup).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) =>
        `<a href="#" onclick="E2EFilter('sup',${js(k)});return false">${esc(SUPNAME[k] || k)}</a> (${nl(n)})`).join('<br>')}</div>` : ''}`;
    document.querySelectorAll('.map-v').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === mapView)));
    loadWorld().then(world => {
      const W = wrap.clientWidth || 700, Hh = Math.round(W * (mapView === 'world' ? .5 : .62));
      const light = document.documentElement.getAttribute('data-theme') === 'light';
      const proj = d3.geoNaturalEarth1();
      const ext = mapView === 'europe' ? { type: 'MultiPoint', coordinates: [[-12, 35], [33, 71]] } : mapView === 'asia' ? { type: 'MultiPoint', coordinates: [[60, -8], [150, 50]] } : null;
      if (ext) proj.fitExtent([[6, 6], [W - 6, Hh - 6]], ext); else proj.fitExtent([[4, 4], [W - 4, Hh - 4]], { type: 'FeatureCollection', features: world });
      const path = d3.geoPath(proj);
      const byNum = {}; Object.entries(by).forEach(([c, o]) => { byNum[String(ISO[c][0]).padStart(3, '0')] = [c, o]; });
      // blauwtinten op log-schaal: veel regels = donker/verzadigd blauw
      const shade = n => { const t = Math.log(1 + n) / Math.log(1 + max); return light ? `rgba(0,51,102,${(.15 + .85 * t).toFixed(2)})` : `rgba(127,179,232,${(.18 + .82 * t).toFixed(2)})`; };
      const empty = light ? '#e6ebf1' : '#16294a', stroke = light ? '#ffffff' : '#0A1628';
      let svg = `<svg viewBox="0 0 ${W} ${Hh}" width="100%" role="img" aria-label="Kaart van herkomstlanden en bestemmingen">`;
      world.forEach(f => {
        const hit = byNum[f.id], d = path(f); if (!d) return;
        const tip = hit ? `${ISO[hit[0]][1]}: ${nl(hit[1].n)} regels (${nl(pct(hit[1].n, tot), 1)}%)` : (f.properties && f.properties.name) || '';
        svg += `<path d="${d}" fill="${hit ? shade(hit[1].n) : empty}" stroke="${hit && hit[0] === mapSel ? (light ? '#D91F2C' : '#E8B923') : stroke}" stroke-width="${hit && hit[0] === mapSel ? 1.6 : .5}"${hit ? ` class="map-c" onclick="E2EMap(${js(hit[0])})"` : ''}><title>${esc(tip)}</title></path>`;
      });
      const dmax = Math.max(1, ...Object.values(dst).map(d => d.n));
      Object.entries(dst).sort((a, b) => b[1].n - a[1].n).forEach(([k, d]) => {
        const p = proj([DEST[k][2], DEST[k][1]]); if (!p) return;
        const r = 3 + 9 * Math.sqrt(d.n / dmax);
        svg += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${r.toFixed(1)}" fill="#D91F2C" fill-opacity=".75" stroke="${light ? '#fff' : '#0A1628'}" stroke-width="1"><title>${esc(DEST[k][0])}: ${nl(d.n)} regels</title></circle>`;
      });
      wrap.innerHTML = svg + '</svg>';
    }).catch(() => { wrap.innerHTML = '<p class="muted">De wereldkaart kon niet geladen worden (geen verbinding met de kaartbron).</p>'; });
  }

  // Automatische meldingen
  function renderAlerts(R) {
    const A = [];
    const by = {}; R.exp.filter(f => f.late).forEach(f => { by[f.k] = (by[f.k] || 0) + 1; });
    Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 2).forEach(([k, n]) => A.push(['bad', '⏰', `${SUPNAME[k] || k}: ${nl(n)} open regels te laat`, `${nl(pct(n, R.expLate), 0)}% van alle te late regels in de selectie`, `E2EFilter('sup',${js(k)})`]));
    if (R.arLate) {
      const ab = {}; R.ar.filter(f => f.late).forEach(f => { ab[f.k] = (ab[f.k] || 0) + 1; });
      const [k, n] = Object.entries(ab).sort((a, b) => b[1] - a[1])[0];
      A.push(['warn', '📄', `${nl(R.arLate)} documenten over Date Required`, `meeste bij ${SUPNAME[k] || k} (${nl(n)})`, `E2EFilter('sup',${js(k)})`]);
    }
    if (R.shipNoInfo.length) {
      const newest = R.shipNoInfo.slice().sort((a, b) => b[1].last - a[1].last).slice(0, 3).map(x => x[0]).join(', ');
      A.push(['warn', '🚢', `${nl(R.shipNoInfo.length)} shipment(s) zonder ETD of ETA`, `meest recent: ${newest}`, '']);
    }
    const old = R.atAfs.filter(x => x.d > 60);
    if (old.length) A.push(['bad', '🏭', `${nl(old.length)} collo's > 60 dagen bij AFS zonder ETA`, `oudste ontvangen ${fmtD(Math.min(...old.map(x => x.t)))}`, '']);
    const ms = R.months;
    if (ms.length >= 2) {
      const a = pct(R.byM[ms[ms.length - 1]].ok, R.byM[ms[ms.length - 1]].n), b = pct(R.byM[ms[ms.length - 2]].ok, R.byM[ms[ms.length - 2]].n);
      if (a != null && b != null && b - a >= 10) A.push(['bad', '📉', `OTD gedaald naar ${nl(a, 0)}% in ${mLabel(ms[ms.length - 1])}`, `was ${nl(b, 0)}% in ${mLabel(ms[ms.length - 2])}`, '']);
    }
    if (R.expNoDate) A.push(['info', 'ℹ️', `${nl(R.expNoDate)} open regels zonder Planned Delivery Date`, 'vallen buiten planning en kalender', '']);
    $('alerts').innerHTML = A.length ? A.map(([c, i, t, s, on]) => `<div class="alert ${c}${on ? ' click' : ''}"${on ? ` onclick="${on}"` : ''}><span class="alert-i">${i}</span><div><b>${esc(t)}</b><small>${esc(s)}</small></div></div>`).join('')
      : '<div class="muted">Geen meldingen voor deze selectie.</div>';
  }

  // Wanneer komt het bestelde binnen?
  function renderDelivery(R) {
    const { txt, grid } = css();
    const hasPO = R.po.some(f => f.st === 'b');
    const list = hasPO ? R.po.filter(f => f.st === 'b' && !f.a) : R.exp;
    const thisM = mk(T0), by = {}; let late = 0, none = 0;
    list.forEach(f => { if (!f.pl) { none++; return; } const k = mk(f.pl); if (k < thisM) late++; else by[k] = (by[k] || 0) + 1; });
    const ks = Object.keys(by).sort();
    const labels = (late ? ['te laat'] : []).concat(ks.map(mLabel)), vals = (late ? [late] : []).concat(ks.map(k => by[k]));
    const tot = vals.reduce((a, b) => a + b, 0);
    $('delSub').innerHTML = tot || none ? `${nl(tot)} bestelde items nog niet ontvangen${late ? ` · <b class="bad">${nl(late)}</b> met leverdatum vóór deze maand` : ''}${none ? ` · ${nl(none)} zonder datum` : ''} · bron: ${hasPO ? 'Project Overview' : 'expeditinglijst'}` : 'Geen open bestelde items in deze selectie.';
    mkChart('cDel', { type: 'bar', data: { labels, datasets: [{ data: vals, backgroundColor: labels.map(l => l === 'te laat' ? C.red : C.blue), borderRadius: 3, maxBarThickness: 40 }] },
      options: { responsive: true, maintainAspectRatio: false, scales: baseScales(txt, grid, { beginAtZero: true, ticks: { color: txt, precision: 0, font: { size: 10 } } }),
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `${nl(c.raw)} items` } } } } });
  }

  // Recente ontvangsten bij AFS
  function renderRecent(R) {
    const seen = new Set(), rows = [];
    R.ml.filter(f => f.rec && f.rec <= T0).sort((a, b) => b.rec - a.rec).some(f => {
      const k = f.s + '|' + f.ref + '|' + f.co; if (!seen.has(k)) { seen.add(k); rows.push(f); } return rows.length >= 10;
    });
    const badge = f => { const v = f.dp || f.ir; if (!v) return '<span class="bdg na">—</span>'; return /^good$|complete|conform/i.test(v) ? `<span class="bdg ok">${esc(v)}</span>` : `<span class="bdg warn" title="${esc(v)}">${esc(v.length > 24 ? v.slice(0, 23) + '…' : v)}</span>`; };
    $('recent').innerHTML = `<thead><tr><th>Ontvangen</th><th>Project</th><th>Deliveryref</th><th>Collo</th><th>IHC PO / item</th><th>Leverancier</th><th>Omschrijving</th><th>Inspectie</th><th>Resultaat / performance</th></tr></thead><tbody>${rows.map(f =>
      `<tr><td>${fmtD(f.rec)}</td><td>${esc(f.s)}</td><td>${esc(f.ref)}</td><td>${esc(f.co.startsWith('#') ? '' : f.co)}</td><td>${esc(f.po)}${f.it ? ' ' + esc(f.it) : ''}</td>
       <td title="${esc(SUPNAME[f.k] || '')}">${esc((SUPNAME[f.k] || '').slice(0, 26))}</td><td title="${esc(f.desc)}">${esc(f.desc.slice(0, 38))}</td><td>${esc(f.li)}</td><td>${badge(f)}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">Geen ontvangsten.</td></tr>'}</tbody>`;
  }

  // Tabel per (sub)project — de metingen van de vorige E2E-rapportage
  function renderTable(R) {
    const P = {};
    const g = s => P[s] || (P[s] = { s, total: 0, b: 0, t: 0, p: 0, eo: 0, el: 0, ao: 0, al: 0, dw: 0, dn: 0, sh: new Map() });
    R.po.forEach(f => { const o = g(f.s); o.total++; o[f.st]++; });
    R.exp.forEach(f => { const o = g(f.s); o.eo++; if (f.late) o.el++; });
    R.ar.forEach(f => { const o = g(f.s); if (f.open) o.ao++; if (f.late) o.al++; });
    R.dwell.filter(x => !x.open).forEach(x => { const o = g(x.f.s); o.dw += x.d; o.dn++; });
    R.ml.forEach(f => { if (!f.sh) return; const o = g(f.s), s = o.sh.get(f.sh) || { e: false, a: false }; if (f.etd) s.e = true; if (f.eta) s.a = true; o.sh.set(f.sh, s); });
    const isMain = s => MAINS.includes(s);
    const active = o => isMain(o.s) || o.eo || o.ao || o.sh.size || o.dn || o.s === FILTER.sub;
    const all = Object.values(P).filter(o => o.total || o.eo || o.sh.size || o.dn), hidden = all.filter(o => !active(o)).length;
    $('ptMore').innerHTML = hidden ? `<a href="#" onclick="E2EAll();return false">${SHOWALL ? 'Alleen actieve projecten tonen' : `Toon ook ${hidden} subprojecten zonder open regels, documenten of AFS-collo's`}</a>` : '';
    const list = all.filter(o => SHOWALL || active(o))
      .sort((a, b) => (isMain(a.s) ? 0 : 1) - (isMain(b.s) ? 0 : 1) || a.s.localeCompare(b.s, 'nl', { numeric: true }));
    $('heatSub').textContent = `% regels op of vóór de ${refTxt()} ontvangen`;
    $('xmrT').textContent = `gem. dagen ontvangen t.o.v. ${refTxt()}`;
    $('ptable').innerHTML = `<thead><tr><th>Project</th><th>Items schip</th><th>Besteld</th><th>Te bestellen</th><th>Preliminary</th><th>Open PO-regels</th><th>…te laat</th><th>Open docs</th><th>…over datum</th><th>Dagen AFS</th><th>Shipments z. ETD/ETA</th></tr></thead>
      <tbody>${list.map(o => { const ns = [...o.sh.values()].filter(x => !x.e || !x.a).length;
        return `<tr${isMain(o.s) ? ' class="main"' : ''}><td><a href="#" onclick="E2EFilter('${isMain(o.s) ? 'main' : 'sub'}',${js(o.s)});return false"><b>${esc(o.s)}</b></a></td>
        <td class="n">${o.total ? nl(o.total) : '—'}</td><td class="n">${o.total ? nl(pct(o.b, o.total), 1) + '%' : '—'}</td><td class="n">${o.total ? nl(o.t) : '—'}</td><td class="n">${o.total ? nl(o.p) : '—'}</td>
        <td class="n">${nl(o.eo)}</td><td class="n ${o.el ? 'bad' : ''}">${nl(o.el)}</td><td class="n">${nl(o.ao)}</td><td class="n ${o.al ? 'bad' : ''}">${nl(o.al)}</td>
        <td class="n">${o.dn ? nl(o.dw / o.dn, 1) : '—'}</td><td class="n ${ns ? 'warn' : ''}">${o.sh.size ? nl(ns) + ' / ' + nl(o.sh.size) : '—'}</td></tr>`; }).join('')}</tbody>`;
  }

  let LAST = null, SHOWALL = false;
  window.E2EAll = () => { SHOWALL = !SHOWALL; if (LAST) renderTable(LAST); };
  function render() {
    if (!F) return;
    const R = calc(); LAST = R;
    $('e2eScope').textContent = [FILTER.main || 'alle projecten', FILTER.sub, SUPNAME[FILTER.sup] || '', FILTER.b, FILTER.tc].filter(Boolean).join(' · ') + ' · ' + PER_LABEL[FILTER.per];
    [renderTiles, renderOtdTrend, renderXmr, renderCalendar, renderPareto, renderStatus, renderHeat, renderHist, renderDwell, renderMatrix, renderAlerts, renderMap, renderDelivery, renderRecent, renderTable]
      .forEach(fn => { try { fn(R); } catch (e) { console.error('E2E ' + fn.name, e); } });
  }

  async function init() {
    buildMains();
    const [po, exp, rel, ar, ml, hist] = await Promise.all(['project-overview-data.json', 'expediting-data.json', 'related-data.json', 'addreq-list.json', 'moederlijst-data.json', 'e2e-history.json'].map(getJSON));
    HIST = (hist && hist.snapshots) || [];
    F = buildFacts({ po, exp, rel, ar, ml });
    const fmt = m => m && m.uploaded ? fmtD(new Date(m.uploaded).getTime()) : '—';
    $('e2eAsOf').innerHTML = `Data van: expediting ${fmt(exp && exp.meta)} · Project Overview ${fmt(po && po.meta)} · moederlijst ${fmt(ml && ml.meta)}`;
    [['fMain', 'main'], ['fSub', 'sub'], ['fSup', 'sup'], ['fBuyer', 'b'], ['fTc', 'tc']].forEach(([id, k]) => {
      $(id).onchange = e => { FILTER[k] = e.target.value; if (k === 'main') FILTER.sub = ''; saveF(); syncSelects(); render(); };
    });
    $('fPer').onchange = e => { FILTER.per = e.target.value; saveF(); render(); };
    $('fRef').onchange = e => { FILTER.ref = e.target.value; saveF(); render(); };
    $('fReset').onclick = () => { Object.assign(FILTER, { main: '', sub: '', sup: '', b: '', tc: '', per: '24m', ref: 'pl' }); calSel = null; saveF(); syncSelects(); render(); };
    syncSelects();
    render();
  }

  // Bij wisselen van licht/donker alle grafieken opnieuw tekenen
  new MutationObserver(() => { if (F && !$('e2eView').hidden) render(); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  // ── Tabbladen KPI's / E2E ───────────────────────────────────────────────
  let started = false;
  function showTab(t) {
    const e2e = t === 'e2e';
    $('kpiView').hidden = e2e; $('e2eView').hidden = !e2e;
    document.querySelectorAll('.kpi-tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    try { localStorage.setItem('ihcKpiTab', t); } catch (e) {}
    if (e2e && !started) { started = true; init(); }
    else if (e2e && F) render();
  }
  document.querySelectorAll('.kpi-tab').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
  let first = 'kpi'; try { first = location.hash === '#e2e' ? 'e2e' : (localStorage.getItem('ihcKpiTab') || 'kpi'); } catch (e) {}
  showTab(first);

  window.E2E = { toDate, canon, supKey, get facts() { return F; }, get last() { return LAST; }, filter: FILTER };
})();
