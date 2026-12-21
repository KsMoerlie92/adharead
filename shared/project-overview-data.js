// ═══════════════════════════════════════════════════════════════════════════
// ProjectOverview — centrale "Total Project Overview" (IFS) van alle projecten
// ───────────────────────────────────────────────────────────────────────────
// Admin: upload één of meer overview-exports → project-overview-data.json
//        (per Sub Project ID vervangt een nieuwe upload de vorige; andere
//        projecten blijven staan) → commit naar shared/.
// KPI-Dashboard (E2E overzicht) leest dit bestand.
// ═══════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  const BASE = (function () {
    try { const s = document.currentScript && document.currentScript.src; if (s) return s.replace(/[^/]*$/, ''); } catch (e) {}
    return '../shared/';
  })();
  const URL_JSON = BASE + 'project-overview-data.json';

  // Alleen de kolommen die het overzicht gebruikt (houdt het bestand klein)
  const KEEP = ['Sub Project ID', 'Design Object ID', 'Design Object Description', 'Design Object Release Status',
    'Purchase Package', 'Unified Reference Code', 'Quantity', 'Requisition Line Status',
    'PO Order No', 'PO Line No', 'PO Release No', 'PO Line Status', 'Supplier Name',
    'Wanted Receipt Date', 'Planned Delivery Date', 'Actual Receipt Date'];
  const DATE_COLS = ['Wanted Receipt Date', 'Planned Delivery Date', 'Actual Receipt Date'];
  const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  function findSheet(wb) {
    for (const name of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', range: 0 });
      for (let r = 0; r < Math.min(5, rows.length); r++)
        if ((rows[r] || []).some(c => norm(c) === 'subprojectid') && (rows[r] || []).some(c => norm(c) === 'designobjectreleasestatus')) return { name, headerRow: r };
    }
    return null;
  }

  function fromWorkbook(wb) {
    const f = findSheet(wb);
    if (!f) throw new Error('Geen Project Overview gevonden: kolommen "Sub Project ID" en "Design Object Release Status" ontbreken.');
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[f.name], { header: 1, defval: '', raw: true, range: f.headerRow });
    const head = (aoa[0] || []).map(h => String(h).trim());
    const idx = KEEP.map(k => head.findIndex(h => norm(h) === norm(k)));
    const missing = KEEP.filter((k, i) => idx[i] < 0 && ['Sub Project ID', 'Design Object Release Status', 'PO Order No'].includes(k));
    if (missing.length) throw new Error('Kolom ontbreekt in de overview: ' + missing.join(', '));
    const rows = [];
    for (let r = 1; r < aoa.length; r++) {
      const src = aoa[r] || [];
      const row = idx.map((i, k) => {
        let v = i < 0 ? '' : src[i];
        if (v instanceof Date) v = iso(v);
        else if (DATE_COLS.includes(KEEP[k]) && typeof v === 'number' && v > 30000 && v < 80000)
          v = iso(new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5));
        return v === null || v === undefined ? '' : String(v).trim();
      });
      if (!row[0]) continue;                                   // geen Sub Project ID
      rows.push(row);
    }
    const perProject = {};
    rows.forEach(r => { const p = r[0].toUpperCase(); perProject[p] = (perProject[p] || 0) + 1; });
    return { sheet: f.name, headers: KEEP, rows, perProject };
  }

  /** Nieuwe upload(s) samenvoegen met de huidige centrale lijst: projecten in de upload vervangen. */
  function merge(existing, uploads) {
    const fresh = new Set(), rows = [], files = {};
    uploads.forEach(u => Object.keys(u.t.perProject).forEach(p => { fresh.add(p); files[p] = u.filename; }));
    const keepOld = existing && Array.isArray(existing.rows) ? existing.rows.filter(r => !fresh.has(String(r[0]).toUpperCase())) : [];
    keepOld.forEach(r => rows.push(r));
    uploads.forEach(u => u.t.rows.forEach(r => rows.push(r)));
    const perProject = {};
    rows.forEach(r => { const p = String(r[0]).toUpperCase(); perProject[p] = (perProject[p] || 0) + 1; });
    const now = new Date().toISOString();
    const projects = Object.assign({}, existing && existing.meta && existing.meta.projects || {});
    Object.keys(projects).forEach(p => { if (!perProject[p]) delete projects[p]; });
    fresh.forEach(p => { projects[p] = { filename: files[p], uploaded: now }; });
    return { meta: { uploaded: now, rows: rows.length, perProject, projects }, headers: KEEP, rows };
  }

  let _cache = null;
  async function fetchCentral() {
    if (_cache) return _cache;
    try {
      const res = await fetch(URL_JSON, { cache: 'no-cache' });
      if (!res.ok) return null;
      const j = await res.json();
      if (!j || !Array.isArray(j.rows)) return null;
      return (_cache = j);
    } catch (e) { return null; }
  }

  window.ProjectOverview = { KEEP, fromWorkbook, merge, fetchCentral, URL_JSON };
})();
