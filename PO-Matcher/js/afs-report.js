// ═══════════════════════════════════════════════════════════════════════════
// Dagrapport "Onderweg naar AFS"
// ───────────────────────────────────────────────────────────────────────────
// Bron: de (gecombineerde) moederlijst → alle regels met MR ID = "Not Received
// Yet": aangemeld via de itemlijst maar nog niet ontvangen bij AFS. Aangevuld met
// de open PO-regel uit de bedrijfsbrede expeditinglijst (Planned Delivery Date,
// Latest Wanted Receipt Date, Delivery Terms, Delivery Status).
// De Sub Project-selectie geldt ook hier (geen selectie = alle projecten).
// Uitvoer: voorbeeld in een venster + .eml voor Outlook / Excel / kopiëren.
// ═══════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';

  const MAIL_KEY = 'ihcAfsReportMail';
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const num = v => { const n = parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? n : 0; };

  function key(o, ...names) {
    const ks = Object.keys(o || {});
    for (const n of names) { const k = ks.find(x => norm(x) === norm(n)); if (k) return k; }
    for (const n of names) { const k = ks.find(x => norm(x).startsWith(norm(n))); if (k) return k; }
    return null;
  }

  function toDate(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) return isNaN(v) ? null : v;
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return new Date(+m[1], m[2] - 1, +m[3]);
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
    if (m) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return new Date(y, m[2] - 1, +m[1]); }
    const d = new Date(s); return isNaN(d) ? null : d;
  }
  const dmy = d => d ? `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}` : '';

  // ── Rapport opbouwen ────────────────────────────────────────────────────
  function build() {
    const m = typeof fileData !== 'undefined' ? fileData.moeder : null;
    if (!m || !Array.isArray(m.data) || !m.data.length) return { error: 'Geen moederlijst geladen. Upload de gecombineerde moederlijst op de Admin-pagina of laad er hier een.' };
    const rows = m.data, s = rows[0];
    const K = {
      mr: key(s, 'MR ID'), proj: key(s, 'Project #', 'Project'), ref: key(s, 'Deliveryref', 'Delivery ref'),
      po: key(s, 'IHC PO'), item: key(s, 'Item #', 'Item'), desc: key(s, 'Item description'),
      qty: key(s, 'Quantity'), uom: key(s, 'UoM', 'Unit of measure'), sup: key(s, 'Name of Supplier', 'Supplier'),
      collo: key(s, 'Collo'), w: key(s, 'Gross Weight (kg)', 'Gross Weight', 'Weight gross'), v: key(s, 'Volume M3', 'Volume'),
      rem: key(s, 'Remarks'),
      pack: key(s, 'Type of packaging'), l: key(s, 'Length cm', 'Length'), wd: key(s, 'Width cm', 'Width'),
      h: key(s, 'Height cm', 'Height'), nw: key(s, 'Nett Weight (kg)', 'Nett Weight', 'Net Weight'),
    };
    if (!K.mr) return { error: 'Kolom "MR ID" niet gevonden in de moederlijst.' };

    // Expediting-index op PO-Item (alle projecten, ongeacht selectie)
    const exp = (typeof _poExpAll !== 'undefined' && _poExpAll.length) ? _poExpAll
              : (fileData.expediting && fileData.expediting.data) || [];
    const e0 = exp[0] || {};
    const EK = { a: key(e0, 'Purchase Order No'), plan: key(e0, 'Planned Delivery Date'), lwr: key(e0, 'Latest Wanted Receipt Date'),
                 terms: key(e0, 'Delivery Terms'), dstat: key(e0, 'Delivery Status'), stat: key(e0, 'PO Line Status') };
    const idx = new Map();
    if (EK.a) exp.forEach(r => idx.set(String(r[EK.a] ?? '').trim().toLowerCase(), r));

    const out = [];
    rows.forEach(r => {
      if (String(r[K.mr] ?? '').trim().toLowerCase() !== 'not received yet') return;
      const po = String(r[K.po] ?? '').replace(/^'/, '').trim();
      const item = String(r[K.item] ?? '').replace(/^'/, '').trim().replace(/^-/, '');
      // "13-1 / -2" of "1-1, 1-2": eerste Line-Release die in de expeditinglijst staat
      const lrs = (item.match(/\d+-\d+/g) || [item]);
      let e = null; for (const lr of lrs) { e = idx.get(`${po}-${lr}`.toLowerCase()); if (e) break; }
      out.push({
        proj: String(r[K.proj] ?? '').trim(), ref: String(r[K.ref] ?? '').trim(), po, item,
        desc: String(r[K.desc] ?? '').split('\n')[0].trim(), qty: String(r[K.qty] ?? '').trim(), uom: String(r[K.uom] ?? '').trim(),
        sup: String(r[K.sup] ?? '').trim(), collo: String(r[K.collo] ?? '').trim(),
        w: num(r[K.w]), v: num(r[K.v]), rem: K.rem ? String(r[K.rem] ?? '').trim() : '',
        nw: K.nw ? num(r[K.nw]) : 0, pack: K.pack ? String(r[K.pack] ?? '').trim() : '',
        l: K.l ? num(r[K.l]) : 0, wd: K.wd ? num(r[K.wd]) : 0, h: K.h ? num(r[K.h]) : 0,
        plan: e && EK.plan ? toDate(e[EK.plan]) : null, lwr: e && EK.lwr ? toDate(e[EK.lwr]) : null,
        terms: e && EK.terms ? String(e[EK.terms] ?? '').trim() : '',
        status: e ? String((EK.dstat && e[EK.dstat]) || (EK.stat && e[EK.stat]) || '').trim() : '',
        inExp: !!e,
      });
    });
    // Sorteren: eerst geplande leverdatum (zonder datum achteraan), dan project, leverancier, PO
    out.sort((a, b) => ((a.plan ? +a.plan : 9e15) - (b.plan ? +b.plan : 9e15)) ||
      a.proj.localeCompare(b.proj) || a.sup.localeCompare(b.sup) || a.po.localeCompare(b.po) || a.item.localeCompare(b.item, 'nl', { numeric: true }));

    const today = new Date(); today.setHours(0, 0, 0, 0);
    const collos = new Set(out.filter(o => o.collo).map(o => o.ref + '|' + o.collo));
    const perProj = {};
    out.forEach(o => { perProj[o.proj || '(leeg)'] = (perProj[o.proj || '(leeg)'] || 0) + 1; });
    return {
      lines: out, today,
      tot: { n: out.length, collo: collos.size, w: out.reduce((s, o) => s + o.w, 0), v: out.reduce((s, o) => s + o.v, 0),
             pos: new Set(out.map(o => o.po)).size, sups: new Set(out.map(o => o.sup).filter(Boolean)).size,
             late: out.filter(o => o.plan && o.plan < today).length, week: out.filter(o => o.plan && o.plan >= today && o.plan - today <= 7 * 864e5).length },
      perProj,
      sel: (typeof _poSubProjects !== 'undefined' && _poSubProjects.size) ? [..._poSubProjects].join(', ') : 'alle projecten',
      src: m.name || 'moederlijst',
    };
  }

  // ── HTML (voor mail én voorbeeld) ───────────────────────────────────────
  function html(R) {
    const T = R.tot, f1 = n => n.toLocaleString('nl-NL', { maximumFractionDigits: 1 });
    const td = 'style="border:1px solid #c9d3e3;padding:4px 7px;font-size:10pt;vertical-align:top"';
    const th = 'style="border:1px solid #c9d3e3;padding:5px 7px;font-size:10pt;background:#0A1628;color:#fff;text-align:left;white-space:nowrap"';
    const kpi = (l, v, c) => `<td style="padding:6px 26px 6px 0"><div style="font-size:16pt;font-weight:700;color:${c || '#0A1628'}">${v}</div><div style="font-size:9pt;color:#5A6B85">${l}</div></td>`;
    const proj = Object.entries(R.perProj).sort().map(([p, n]) => `${esc(p)}: <b>${n}</b>`).join(' · ');
    const row = o => {
      const late = o.plan && o.plan < R.today, soon = o.plan && !late && o.plan - R.today <= 7 * 864e5;
      const dc = late ? 'color:#D91F2C;font-weight:700' : soon ? 'color:#B26A00;font-weight:700' : '';
      return `<tr><td ${td}>${esc(o.proj)}</td><td ${td} nowrap>${esc(o.ref)}</td><td ${td} nowrap>${esc(o.po)}-${esc(o.item)}</td>` +
        `<td ${td}>${esc(o.desc)}</td><td ${td} nowrap>${esc(o.qty)} ${esc(o.uom)}</td><td ${td}>${esc(o.sup)}</td>` +
        `<td ${td}>${esc(o.collo)}</td><td ${td} align="right">${o.w ? f1(o.w) : ''}</td><td ${td} align="right">${o.v ? f1(o.v) : ''}</td>` +
        `<td ${td} nowrap><span style="${dc}">${o.plan ? dmy(o.plan) : (o.inExp ? '—' : 'niet in expediting')}</span></td>` +
        `<td ${td}>${esc(o.terms)}</td><td ${td}>${esc(o.status)}</td></tr>`;
    };
    return `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt;color:#222">
<p>Goedemorgen,</p>
<p>Hieronder het overzicht van de goederen die zijn aangemeld in de moederlijst maar nog <b>niet ontvangen</b> zijn bij AFS (MR ID = Not Received Yet), stand ${dmy(new Date())}.</p>
<table style="border-collapse:collapse;margin:6px 0 10px"><tr>
${kpi('regels', T.n)}${kpi("collo's", T.collo)}${kpi('PO\'s', T.pos)}${kpi('leveranciers', T.sups)}${kpi('kg bruto', f1(T.w))}${kpi('m³', f1(T.v))}${kpi('leverdatum verstreken', T.late, '#D91F2C')}${kpi('binnen 7 dagen', T.week, '#B26A00')}
</tr></table>
<p style="font-size:9.5pt;color:#5A6B85">Per project: ${proj || '—'} · Selectie: ${esc(R.sel)} · Bron: ${esc(R.src)}<br>
Gesorteerd op geplande leverdatum (Planned Delivery Date uit de bedrijfsbrede expeditinglijst). <span style="color:#D91F2C;font-weight:700">Rood</span> = verstreken, <span style="color:#B26A00;font-weight:700">oranje</span> = binnen 7 dagen.</p>
<table style="border-collapse:collapse;width:100%"><thead><tr>
<th ${th}>Project</th><th ${th}>Deliveryref</th><th ${th}>PO-Item</th><th ${th}>Omschrijving</th><th ${th}>Aantal</th><th ${th}>Leverancier</th>
<th ${th}>Collo</th><th ${th}>Kg</th><th ${th}>m³</th><th ${th}>Gepland</th><th ${th}>Incoterm</th><th ${th}>Status</th></tr></thead>
<tbody>${R.lines.map(row).join('') || `<tr><td ${td} colspan="12"><i>Geen goederen onderweg.</i></td></tr>`}</tbody></table>
<p style="font-size:9pt;color:#9fb0c8;margin-top:10px">Automatisch gegenereerd met IHC Expedite 2.0 — Expediting Tool.</p></div>`;
  }

  // ── Uitvoer ─────────────────────────────────────────────────────────────
  // geen lang streepje in de onderwerpregel (Outlook)
  function subject() { return `Dagrapport goederen onderweg naar AFS - ${dmy(new Date())}`; }

  function downloadEml(R) {
    const to = document.getElementById('afs-to').value.trim();
    try { localStorage.setItem(MAIL_KEY, to); } catch (e) {}
    const eml = ['X-Unsent: 1', 'To: ' + to, 'Subject: ' + subject(), 'MIME-Version: 1.0',
      'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '',
      '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>' + html(R) + '</body></html>'].join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([eml], { type: 'message/rfc822' }));
    a.download = `Dagrapport_AFS_onderweg_${dmy(new Date())}.eml`; document.body.appendChild(a); a.click(); a.remove();
    msg('✓ .eml gedownload — open het bestand: Outlook opent de mail klaar om te versturen.');
  }

  // Lichte kleur per project (rij-achtergrond in de Excel-export)
  const PROJ_FILLS = ['DDEBF7', 'E2EFDA', 'FFF2CC', 'FCE4D6', 'EDE1F5', 'D9F2F2', 'F8E1E7', 'E7E6E6', 'DFF0D8', 'FFE9C7'];

  function loadExcelJS() {
    if (window.ExcelJS) return Promise.resolve();
    return new Promise((res, rej) => {
      const sc = document.createElement('script');
      sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';
      sc.onload = () => res(); sc.onerror = () => rej(new Error('ExcelJS kon niet geladen worden'));
      document.head.appendChild(sc);
    });
  }

  // ExcelJS schrijft datums als UTC: lokale datum → UTC-middernacht, anders toont Excel een dag eerder
  const utc = d => d ? new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) : null;

  async function downloadXlsx(R) {
    msg('Excel maken…');
    try { await loadExcelJS(); } catch (e) { msg('Excel maken lukt niet: ' + e.message); return; }
    const H = ['Project', 'Deliveryref', 'IHC PO', 'Item', 'Omschrijving', 'Aantal', 'UoM', 'Leverancier', 'Collo', 'Type of packaging',
      'Length cm', 'Width cm', 'Height cm', 'Gross Weight (kg)', 'Nett Weight (kg)', 'Volume M3',
      'Planned Delivery Date', 'Latest Wanted Receipt Date', 'Incoterm', 'Status', 'In expeditinglijst'];
    const W = [9, 13, 12, 8, 42, 8, 7, 28, 7, 12, 8, 8, 8, 10, 10, 9, 13, 13, 10, 14, 10];
    const C_DATE = [17, 18], C_DIM = [11, 12, 13], C_KG = [14, 15], C_M3 = 16, C_PLAN = 17;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Onderweg naar AFS', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = H.map((h, i) => ({ header: h, width: W[i] }));
    const hr = ws.getRow(1);
    hr.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Arial', size: 10 };
    hr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0A1628' } };
    hr.alignment = { vertical: 'middle', wrapText: true }; hr.height = 30;

    // Projectkleuren in vaste volgorde (alfabetisch), zodat een project altijd dezelfde kleur houdt
    const projs = [...new Set(R.lines.map(o => o.proj || '(leeg)'))].sort((a, b) => a.localeCompare(b, 'nl', { numeric: true }));
    const fillOf = {}; projs.forEach((p, i) => { fillOf[p] = 'FF' + PROJ_FILLS[i % PROJ_FILLS.length]; });
    const thin = { style: 'thin', color: { argb: 'FFD0D7E2' } };

    R.lines.forEach(o => {
      // volume: uit de moederlijst, anders berekend uit L × B × H (cm → m³)
      const vol = o.v || (o.l && o.wd && o.h ? o.l * o.wd * o.h / 1e6 : 0);
      const row = ws.addRow([o.proj, o.ref, o.po, o.item, o.desc, o.qty, o.uom, o.sup, o.collo, o.pack,
        o.l || null, o.wd || null, o.h || null, o.w || null, o.nw || null, vol ? Math.round(vol * 1000) / 1000 : null,
        utc(o.plan), utc(o.lwr), o.terms, o.status, o.inExp ? 'ja' : 'nee']);
      const fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillOf[o.proj || '(leeg)'] } };
      row.eachCell({ includeEmpty: true }, (c, col) => {
        c.fill = fill; c.font = { name: 'Arial', size: 10 }; c.border = { top: thin, bottom: thin, left: thin, right: thin };
        if (C_DATE.includes(col)) c.numFmt = 'dd-mm-yyyy';
        if (C_DIM.includes(col)) c.numFmt = '#,##0';
        if (C_KG.includes(col)) c.numFmt = '#,##0.0';
        if (col === C_M3) c.numFmt = '0.000';
      });
      // verstreken = rood, binnen 7 dagen = oranje (zoals in de mail)
      if (o.plan) {
        const late = o.plan < R.today, soon = !late && o.plan - R.today <= 7 * 864e5;
        if (late || soon) row.getCell(C_PLAN).font = { name: 'Arial', size: 10, bold: true, color: { argb: late ? 'FFD91F2C' : 'FFB26A00' } };
      }
    });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, R.lines.length + 1), column: H.length } };

    // Legenda: kleur per project
    const lg = wb.addWorksheet('Legenda');
    lg.columns = [{ header: 'Project', width: 14 }, { header: 'Regels', width: 10 }];
    lg.getRow(1).font = { bold: true, name: 'Arial' };
    projs.forEach(p => {
      const r = lg.addRow([p, R.lines.filter(o => (o.proj || '(leeg)') === p).length]);
      r.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillOf[p] } };
      r.font = { name: 'Arial', size: 10 };
    });

    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `Dagrapport_AFS_onderweg_${dmy(new Date())}.xlsx`; document.body.appendChild(a); a.click(); a.remove();
    msg('✓ Excel gedownload — elke kleur is een project (zie blad Legenda).');
  }

  async function copyHtml(R) {
    const h = html(R);
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([h], { type: 'text/html' }), 'text/plain': new Blob([document.getElementById('afs-prev').contentDocument.body.innerText], { type: 'text/plain' }) })]);
      msg('✓ Gekopieerd — plak het in een nieuwe Outlook-mail (Ctrl+V).');
    } catch (e) { msg('Kopiëren lukt niet in deze browser — gebruik de .eml-knop.'); }
  }

  function msg(t) { const el = document.getElementById('afs-msg'); if (el) el.textContent = t; }

  // ── Venster ─────────────────────────────────────────────────────────────
  function ensureModal() {
    if (document.getElementById('afs-modal')) return;
    const css = document.createElement('style');
    css.textContent = `
#afs-ov{position:fixed;inset:0;background:rgba(5,12,24,.65);z-index:9000;display:none}
#afs-modal{position:fixed;top:calc(var(--ihc-nav-h,56px) + 2vh);left:3vw;right:3vw;bottom:3vh;z-index:9001;background:var(--navy,#0A1628);border:1px solid var(--steel,#1e3a6e);border-radius:8px;display:none;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,.5)}
#afs-ov.on,#afs-modal.on{display:flex}
#afs-modal .afs-head{display:flex;align-items:center;gap:.8rem;padding:.8rem 1rem;border-bottom:1px solid var(--steel,#1e3a6e);flex-wrap:wrap}
#afs-modal .afs-head h3{margin:0;font-size:1rem;color:#e8edf5;flex:1;min-width:220px}
#afs-modal .afs-head input{padding:.4rem .6rem;border-radius:5px;border:1px solid var(--steel,#1e3a6e);background:#0F2040;color:#e8edf5;min-width:260px;font-family:inherit}
#afs-modal .afs-btn{border:1px solid var(--steel,#1e3a6e);background:#0F2040;color:#e8edf5;border-radius:6px;padding:.45rem .8rem;cursor:pointer;font-family:inherit;font-size:.8rem}
#afs-modal .afs-btn:hover{border-color:#00B4D8}
#afs-modal .afs-btn.pri{background:#D91F2C;border-color:#D91F2C}
#afs-modal .afs-x{background:none;border:none;color:#8FA3BF;font-size:1.3rem;cursor:pointer}
#afs-prev{flex:1;width:calc(100% - 1.6rem);border:none;background:#fff;margin:.8rem;border-radius:5px}
#afs-msg{padding:0 1rem .7rem;font-size:.78rem;color:#8FA3BF;min-height:1.1em}
.btn-afs{width:100%;margin-top:.5rem;padding:.6rem;border-radius:6px;border:1px solid #00B4D8;background:rgba(0,180,216,.08);color:#00B4D8;cursor:pointer;font-family:inherit;font-weight:600;font-size:.8rem}
.btn-afs:hover{background:rgba(0,180,216,.18)}`;
    document.head.appendChild(css);
    const ov = document.createElement('div'); ov.id = 'afs-ov';
    const md = document.createElement('div'); md.id = 'afs-modal';
    md.innerHTML = `<div class="afs-head"><h3>📬 Dagrapport — onderweg naar AFS</h3>
      <input id="afs-to" type="email" placeholder="Aan: bijv. DLPSWarehousing@royalihc.com; …" title="Ontvangers (wordt onthouden)">
      <button class="afs-btn pri" id="afs-eml">✉️ Mail (.eml)</button>
      <button class="afs-btn" id="afs-copy">📋 Kopieer</button>
      <button class="afs-btn" id="afs-xlsx">⬇ Excel</button>
      <button class="afs-x" id="afs-close" title="Sluiten (Esc)">✕</button></div>
      <iframe id="afs-prev" title="Voorbeeld van de mail"></iframe><div id="afs-msg"></div>`;
    document.body.appendChild(ov); document.body.appendChild(md);
    const close = () => { ov.classList.remove('on'); md.classList.remove('on'); };
    ov.onclick = close; md.querySelector('#afs-close').onclick = close;
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && md.classList.contains('on')) close(); });
  }

  function open() {
    const R = build();
    if (R.error) { alert(R.error); return; }
    ensureModal();
    // Voorbeeld in een iframe: geen stijl van de pagina erin, ziet eruit zoals de mail
    document.getElementById('afs-prev').srcdoc = '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:14px;background:#fff">' + html(R) + '</body></html>';
    const to = document.getElementById('afs-to');
    try { to.value = localStorage.getItem(MAIL_KEY) || ''; } catch (e) {}
    document.getElementById('afs-eml').onclick = () => downloadEml(R);
    document.getElementById('afs-copy').onclick = () => copyHtml(R);
    document.getElementById('afs-xlsx').onclick = () => downloadXlsx(R);
    msg(`${R.tot.n} regel(s) onderweg · ${R.tot.late} met verstreken leverdatum · ${R.tot.week} binnen 7 dagen`);
    document.getElementById('afs-ov').classList.add('on');
    document.getElementById('afs-modal').classList.add('on');
  }

  window.AfsReport = { open, build, html };
})();
