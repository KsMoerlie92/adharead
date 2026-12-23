// ═══════════════════════════════════════════════════════════════════════════
// E2E overzicht — los van de expediting-KPI's (meetmomenten)
// ───────────────────────────────────────────────────────────────────────────
// Combineert de vier centrale lijsten in shared/ (Admin-uploads):
//   • project-overview-data.json  Total Project Overview: hele schip = 100%
//   • expediting-data.json        open PO-regels (nog te verwachten)
//   • addreq-list.json            additionele requirements (documenten)
//   • moederlijst-data.json       AFS: ontvangst, shipments, ETD/ETA
// Alles wordt in de browser berekend; niets wordt opgeslagen.
// ═══════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const nl = (n, d = 0) => (n == null || !isFinite(n)) ? '—' : n.toLocaleString('nl-NL', { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (a, b) => b ? Math.round(a / b * 1000) / 10 : null;
  const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  // E10000 (moederlijst) = EN10000 (IFS)
  const canon = p => { const s = String(p ?? '').trim().toUpperCase(); const m = s.match(/^E(\d{4,})$/); return m ? 'EN' + m[1] : s; };

  function toDate(v) {
    if (v == null || v === '') return null;
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})T/); if (m) { const d = new Date(s); return isNaN(d) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (m) return new Date(+m[1], m[2] - 1, +m[3]);
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/);
    if (m) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; const d = new Date(y, m[2] - 1, +m[1]); return (d.getMonth() === m[2] - 1) ? d : null; }
    return null;
  }
  const DAY = 864e5;
  const today = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; })();

  async function getJSON(name) {
    try { const r = await fetch('../shared/' + name, { cache: 'no-cache' }); return r.ok ? await r.json() : null; } catch (e) { return null; }
  }
  const col = (H, ...names) => { for (const n of names) { const i = H.findIndex(h => norm(h) === norm(n)); if (i >= 0) return i; } return -1; };
  const cell = (r, i) => i < 0 ? '' : (r[i] ?? '');

  // ── Per project berekenen ───────────────────────────────────────────────
  function compute(src) {
    const P = {};
    const get = p => P[p] || (P[p] = {
      p, total: 0, besteld: 0, teBestellen: 0, prelim: 0, besteldOntvangen: 0,
      expOpen: 0, expLate: 0,
      arTotal: 0, arOpen: 0, arLate: 0,
      dwellSum: 0, dwellN: 0, dwellList: [], dwellOdd: 0,
      ships: new Map(),
      del: {}, delLate: 0, delNoDate: 0, delSrc: '',
    });
    const mk = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const thisMonth = mk(today);
    // Planned Delivery Date van een besteld, nog niet ontvangen item in een maand-bak zetten
    const addDel = (o, v, srcName) => {
      o.delSrc = srcName;
      const d = toDate(v);
      if (!d) { o.delNoDate++; return; }
      const k = mk(d);
      if (k < thisMonth) o.delLate++; else o.del[k] = (o.del[k] || 0) + 1;
    };

    // 1. Project Overview: hele schip = 100%
    if (src.po) {
      const H = src.po.headers;
      const iP = col(H, 'Sub Project ID'), iS = col(H, 'Design Object Release Status'), iPO = col(H, 'PO Order No'), iAR = col(H, 'Actual Receipt Date'), iPD = col(H, 'Planned Delivery Date');
      src.po.rows.forEach(r => {
        const o = get(canon(cell(r, iP))); o.total++;
        const st = String(cell(r, iS)).toLowerCase();
        if (String(cell(r, iPO)).trim()) { o.besteld++; if (String(cell(r, iAR)).trim()) o.besteldOntvangen++; else if (iPD >= 0) addDel(o, cell(r, iPD), 'po'); }
        else if (st.startsWith('preliminary')) o.prelim++;
        else o.teBestellen++;
      });
    }
    // 2. Expeditinglijst: open PO-regels = nog te verwachten
    if (src.exp) {
      const H = src.exp.headers, iP = col(H, 'Sub Project ID'), iD = col(H, 'Planned Delivery Date');
      src.exp.rows.forEach(r => {
        const o = get(canon(cell(r, iP))); o.expOpen++;
        const d = toDate(cell(r, iD)); if (d && d < today) o.expLate++;
        if (o.delSrc !== 'po') addDel(o, cell(r, iD), 'exp');   // alleen als de overview van dit project er niet is
      });
    }
    // 3. Additionele requirements: nog niet ontvangen = documenten binnen te halen
    if (src.ar) {
      const H = src.ar.headers, iP = col(H, 'Project ID'), iR = col(H, 'Date Received'), iQ = col(H, 'Date Required');
      src.ar.rows.forEach(r => {
        const o = get(canon(cell(r, iP))); o.arTotal++;
        const rec = cell(r, iR);
        if (rec === null || rec === '' || String(rec).toLowerCase() === 'none') {
          o.arOpen++;
          const d = toDate(cell(r, iQ)); if (d && d < today) o.arLate++;
        }
      });
    }
    // 4 + 5. Moederlijst: dagen bij AFS (Received → ETA) en shipments zonder ETD/ETA
    if (src.ml) {
      const H = src.ml.headers;
      const iP = col(H, 'Project #', 'Project'), iRec = col(H, 'Received'), iEta = col(H, 'ETA'), iEtd = col(H, 'ETD'),
            iSh = col(H, 'Shipment'), iRef = col(H, 'Deliveryref'), iCo = col(H, 'Collo');
      const seenCollo = new Set();
      src.ml.rows.forEach(r => {
        const o = get(canon(cell(r, iP)));
        const rec = toDate(cell(r, iRec)), eta = toDate(cell(r, iEta)), etd = toDate(cell(r, iEtd));
        // per collo één keer tellen (regels van hetzelfde collo hebben dezelfde datums)
        const ck = o.p + '|' + cell(r, iRef) + '|' + (cell(r, iCo) || ('r' + Math.random()));
        if (rec && eta && !seenCollo.has(ck)) {
          seenCollo.add(ck);
          const days = Math.round((eta - rec) / DAY);
          if (days < 0) o.dwellOdd++; else { o.dwellSum += days; o.dwellN++; o.dwellList.push(days); }
        }
        const sh = String(cell(r, iSh)).trim();
        if (sh) {
          const s = o.ships.get(sh) || { etd: false, eta: false };
          if (etd) s.etd = true; if (eta) s.eta = true;
          o.ships.set(sh, s);
        }
      });
    }
    Object.values(P).forEach(o => {
      o.shipTotal = o.ships.size;
      o.shipNoInfo = [...o.ships.values()].filter(s => !s.etd || !s.eta).length;
      o.dwellAvg = o.dwellN ? o.dwellSum / o.dwellN : null;
      const l = o.dwellList.sort((a, b) => a - b); o.dwellMed = l.length ? l[Math.floor(l.length / 2)] : null;
    });
    return P;
  }

  // Projecten die echt bij een schip horen: in de overview, moederlijst of expediting
  const relevant = o => o.p && (o.total || o.expOpen || o.shipTotal || o.dwellN);

  function sumOf(list) {
    const t = { p: 'Alle projecten', total: 0, besteld: 0, teBestellen: 0, prelim: 0, besteldOntvangen: 0, expOpen: 0, expLate: 0,
      arTotal: 0, arOpen: 0, arLate: 0, dwellSum: 0, dwellN: 0, dwellList: [], dwellOdd: 0, shipTotal: 0, shipNoInfo: 0 };
    t.del = {}; t.delLate = 0; t.delNoDate = 0; t.delSrcs = new Set();
    list.forEach(o => { Object.keys(t).forEach(k => { if (typeof t[k] === 'number') t[k] += o[k] || 0; }); t.dwellList.push(...o.dwellList);
      Object.entries(o.del || {}).forEach(([k, n]) => { t.del[k] = (t.del[k] || 0) + n; }); if (o.delSrc) t.delSrcs.add(o.delSrc); });
    t.dwellAvg = t.dwellN ? t.dwellSum / t.dwellN : null;
    const l = t.dwellList.sort((a, b) => a - b); t.dwellMed = l.length ? l[Math.floor(l.length / 2)] : null;
    return t;
  }

  // ── Weergave ────────────────────────────────────────────────────────────
  let STATE = null, chart = null;

  function card(id, title, big, sub, cls) {
    return `<div class="e2e-card ${cls || ''}" id="${id}"><div class="e2e-card-t">${title}</div><div class="e2e-card-n">${big}</div><div class="e2e-card-s">${sub}</div></div>`;
  }

  function render() {
    const { P, src } = STATE;
    const sel = $('e2eProject').value;
    const list = Object.values(P).filter(relevant).sort((a, b) => a.p.localeCompare(b.p, 'nl', { numeric: true }));
    const o = sel === '__all' ? sumOf(list) : (P[sel] || sumOf([]));
    const hasPO = o.total > 0;

    $('e2eCards').innerHTML = [
      card('e2e-besteld', 'Besteld — in de pijplijn', hasPO ? nl(pct(o.besteld, o.total), 1) + '%' : '—',
        hasPO ? `${nl(o.besteld)} van ${nl(o.total)} items · ${nl(o.besteld - o.besteldOntvangen)} nog niet ontvangen` : 'Upload de Project Overview (Admin)', 'c0'),
      card('e2e-tebestellen', 'Vrijgegeven — nog te bestellen', hasPO ? nl(pct(o.teBestellen, o.total), 1) + '%' : '—',
        hasPO ? `${nl(o.teBestellen)} items zonder PO` : '—', 'c1'),
      card('e2e-prelim', 'Preliminary — nog vrij te geven', hasPO ? nl(pct(o.prelim, o.total), 1) + '%' : '—',
        hasPO ? `${nl(o.prelim)} items bij engineering` : '—', 'c2'),
      card('e2e-verwacht', 'Nog te verwachten (expediting)', nl(o.expOpen),
        `open PO-regels · <b class="${o.expLate ? 'bad' : ''}">${nl(o.expLate)}</b> met verstreken leverdatum`),
      card('e2e-ar', 'Documenten binnen te halen', nl(o.arOpen),
        `open additionele requirements van ${nl(o.arTotal)} · <b class="${o.arLate ? 'bad' : ''}">${nl(o.arLate)}</b> over datum`),
      card('e2e-afs', 'Gem. dagen bij AFS', o.dwellAvg == null ? '—' : nl(o.dwellAvg, 1),
        o.dwellN ? `ontvangst → ETA · mediaan ${nl(o.dwellMed)} d · ${nl(o.dwellN)} collo's` + (o.dwellOdd ? ` · ${nl(o.dwellOdd)} met ETA vóór ontvangst` : '') : 'geen collo met ontvangst én ETA'),
      card('e2e-ship', 'Shipments zonder ETD/ETA', o.shipTotal ? nl(pct(o.shipNoInfo, o.shipTotal), 1) + '%' : '—',
        o.shipTotal ? `${nl(o.shipNoInfo)} van ${nl(o.shipTotal)} shipments` : 'geen shipments', o.shipNoInfo ? 'warn' : ''),
    ].join('');

    // Tabel per project
    const rows = list.map(x => `<tr class="${x.p === sel ? 'sel' : ''}">
      <td><b>${esc(x.p)}</b></td>
      <td class="n">${x.total ? nl(x.total) : '<span class="muted">—</span>'}</td>
      <td class="n">${x.total ? nl(pct(x.besteld, x.total), 1) + '%' : '—'}</td>
      <td class="n">${x.total ? nl(x.teBestellen) : '—'}</td>
      <td class="n">${x.total ? nl(x.prelim) : '—'}</td>
      <td class="n">${nl(x.expOpen)}</td><td class="n ${x.expLate ? 'bad' : ''}">${nl(x.expLate)}</td>
      <td class="n">${nl(x.arOpen)}</td><td class="n ${x.arLate ? 'bad' : ''}">${nl(x.arLate)}</td>
      <td class="n">${x.dwellAvg == null ? '—' : nl(x.dwellAvg, 1)}</td>
      <td class="n">${x.shipTotal ? nl(x.shipNoInfo) + ' / ' + nl(x.shipTotal) : '—'}</td>
      <td class="n ${x.shipNoInfo ? 'warn' : ''}">${x.shipTotal ? nl(pct(x.shipNoInfo, x.shipTotal), 1) + '%' : '—'}</td></tr>`).join('');
    const t = sumOf(list);
    $('e2eTable').innerHTML = `<thead><tr><th>Project</th><th>Items schip</th><th>Besteld</th><th>Te bestellen</th><th>Preliminary</th>
      <th>Open PO-regels</th><th>…te laat</th><th>Open docs</th><th>…over datum</th><th>Dagen AFS</th><th>Shipments z. ETD/ETA</th><th>%</th></tr></thead>
      <tbody>${rows}</tbody><tfoot><tr><td>Totaal</td><td class="n">${nl(t.total)}</td><td class="n">${t.total ? nl(pct(t.besteld, t.total), 1) + '%' : '—'}</td>
      <td class="n">${nl(t.teBestellen)}</td><td class="n">${nl(t.prelim)}</td><td class="n">${nl(t.expOpen)}</td><td class="n">${nl(t.expLate)}</td>
      <td class="n">${nl(t.arOpen)}</td><td class="n">${nl(t.arLate)}</td><td class="n">${t.dwellAvg == null ? '—' : nl(t.dwellAvg, 1)}</td>
      <td class="n">${nl(t.shipNoInfo)} / ${nl(t.shipTotal)}</td><td class="n">${t.shipTotal ? nl(pct(t.shipNoInfo, t.shipTotal), 1) + '%' : '—'}</td></tr></tfoot>`;

    // Grafiek: hele schip = 100% per project
    const withPO = list.filter(x => x.total);
    $('e2eChartWrap').style.display = withPO.length ? '' : 'none';
    $('e2eChartEmpty').style.display = withPO.length ? 'none' : '';
    // Alleen de hoofdprojecten (shared/project-relations.js) in de grafiek
    const MAIN = new Set([...(window.PROJECT_RELATIONS || []).map(x => canon(x.parent)), 'YN1318']);   // + YN1318 (moederlijstproject)
    const chartRows = MAIN.size ? withPO.filter(x => MAIN.has(canon(x.p))) : withPO;
    if (window.Chart && chartRows.length) {
      const css = getComputedStyle(document.documentElement);
      const txt = css.getPropertyValue('--text').trim() || '#e8edf5', grid = css.getPropertyValue('--border').trim() || '#1e3a6e';
      const data = {
        labels: chartRows.map(x => x.p),
        datasets: [
          { label: 'Besteld', data: chartRows.map(x => pct(x.besteld, x.total)), backgroundColor: '#4A90C2', raw: chartRows.map(x => x.besteld) },
          { label: 'Te bestellen', data: chartRows.map(x => pct(x.teBestellen, x.total)), backgroundColor: '#E8B923', raw: chartRows.map(x => x.teBestellen) },
          { label: 'Preliminary', data: chartRows.map(x => pct(x.prelim, x.total)), backgroundColor: '#D91F2C', raw: chartRows.map(x => x.prelim) },
        ],
      };
      if (chart) chart.destroy();
      $('e2eChart').parentNode.style.height = Math.max(110, 24 * chartRows.length + 56) + 'px';
      chart = new Chart($('e2eChart'), {
        type: 'bar', data,
        options: {
          indexAxis: 'y', responsive: true, maintainAspectRatio: false,
          datasets: { bar: { maxBarThickness: 16 } },
          scales: { x: { stacked: true, max: 100, ticks: { color: txt, callback: v => v + '%' }, grid: { color: grid } }, y: { stacked: true, ticks: { color: txt }, grid: { display: false } } },
          plugins: { legend: { labels: { color: txt } },
            tooltip: { callbacks: { label: c => `${c.dataset.label}: ${nl(c.raw, 1)}% (${nl(c.dataset.raw[c.dataIndex])} items)` } } },
        },
      });
    }

    // Grafiek: wanneer komt het bestelde binnen (per maand Planned Delivery Date)
    drawDelivery(o);

    /* Bronnen en definities: op verzoek niet meer getoond
    const fmt = m => m && m.uploaded ? new Date(m.uploaded).toLocaleDateString('nl-NL') : '—';
    const poProj = src.po && src.po.meta && src.po.meta.projects ? Object.entries(src.po.meta.projects).map(([p, m]) => `${esc(p)} ${fmt(m)}`).join(', ') : '';
    $('e2eSources').innerHTML =
      `<b>Bronnen</b> (Admin-uploads): Project Overview ${src.po ? '— ' + (poProj || fmt(src.po.meta)) : '<span class="bad">ontbreekt — upload op de Admin-pagina</span>'} · ` +
      `Bedrijfsbrede expeditinglijst ${fmt(src.exp && src.exp.meta)} · Additional requirements ${fmt(src.ar && src.ar.meta)} · Moederlijsten ${fmt(src.ml && src.ml.meta)}<br>` +
      `<b>Definities</b>: besteld = er is een PO (PO Order No); te bestellen = vrijgegeven zonder PO; preliminary = nog niet vrijgegeven door engineering. ` +
      `Open documenten = additionele requirements zonder Date Received. Dagen bij AFS = ETA (AFS → bestemming) min ontvangstdatum bij AFS, per collo. ` +
      `Shipment zonder ETD/ETA = shipmentnummer in de moederlijst waarbij op geen enkele regel een geldige ETD of ETA staat.`;
    */
  }

  let delChart = null;
  const MND = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
  function drawDelivery(o) {
    const months = Object.keys(o.del || {}).sort();
    const labels = [], vals = [], colors = [];
    if (o.delLate) { labels.push('te laat'); vals.push(o.delLate); colors.push('#D91F2C'); }
    months.forEach(k => { const [y, m] = k.split('-'); labels.push(`${MND[+m - 1]} '${y.slice(2)}`); vals.push(o.del[k]); colors.push('#4A90C2'); });
    const total = vals.reduce((a, b) => a + b, 0);
    const srcs = o.delSrcs ? [...o.delSrcs] : [o.delSrc].filter(Boolean);
    const srcTxt = srcs.length === 2 ? 'Project Overview en expeditinglijst' : srcs[0] === 'po' ? 'Project Overview' : 'expeditinglijst (open PO-regels)';
    $('e2eDelSub').innerHTML = total || o.delNoDate
      ? `Bestelde items per maand van de Planned Delivery Date. ${nl(total)} items nog niet ontvangen` +
        (o.delLate ? ` · <b class="bad">${nl(o.delLate)}</b> met een leverdatum vóór deze maand (te laat)` : '') +
        (o.delNoDate ? ` · ${nl(o.delNoDate)} zonder datum` : '') + ` · bron: ${srcTxt}.`
      : 'Bestelde items per maand van de Planned Delivery Date. Geen open bestelde items voor deze selectie.';
    if (!window.Chart) return;
    const css = getComputedStyle(document.documentElement);
    const txt = css.getPropertyValue('--text').trim() || '#e8edf5', grid = css.getPropertyValue('--border').trim() || '#1e3a6e';
    if (delChart) delChart.destroy();
    delChart = new Chart($('e2eDelChart'), {
      type: 'bar',
      data: { labels, datasets: [{ label: 'Bestelde items', data: vals, backgroundColor: colors, borderRadius: 3, maxBarThickness: 48 }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        scales: { x: { ticks: { color: txt }, grid: { display: false } }, y: { beginAtZero: true, ticks: { color: txt, precision: 0 }, grid: { color: grid } } },
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: c => `${nl(c.raw)} items` + (c.label === 'te laat' ? ' met verstreken leverdatum' : '') } } },
      },
    });
  }

  async function init() {
    const [po, exp, ar, ml] = await Promise.all([getJSON('project-overview-data.json'), getJSON('expediting-data.json'), getJSON('addreq-list.json'), getJSON('moederlijst-data.json')]);
    const src = { po, exp, ar, ml };
    STATE = { src, P: compute(src) };
    const sel = $('e2eProject');
    const list = Object.values(STATE.P).filter(relevant).map(o => o.p).sort((a, b) => a.localeCompare(b, 'nl', { numeric: true }));
    let saved = ''; try { saved = localStorage.getItem('ihcE2eProject') || ''; } catch (e) {}
    sel.innerHTML = `<option value="__all">Alle projecten</option>` + list.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
    if (saved && (saved === '__all' || list.includes(saved))) sel.value = saved;
    sel.onchange = () => { try { localStorage.setItem('ihcE2eProject', sel.value); } catch (e) {} render(); };
    render();
  }

  // ── Tabbladen KPI's / E2E ───────────────────────────────────────────────
  let started = false;
  function showTab(t) {
    const e2e = t === 'e2e';
    $('kpiView').hidden = e2e; $('e2eView').hidden = !e2e;
    document.querySelectorAll('.kpi-tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    try { localStorage.setItem('ihcKpiTab', t); } catch (e) {}
    if (e2e && !started) { started = true; init(); }
    else if (e2e && STATE) render();          // grafiek opnieuw tekenen op de juiste breedte
  }
  document.querySelectorAll('.kpi-tab').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
  let first = 'kpi'; try { first = location.hash === '#e2e' ? 'e2e' : (localStorage.getItem('ihcKpiTab') || 'kpi'); } catch (e) {}
  showTab(first);

  window.E2E = { compute, toDate, canon };
})();
