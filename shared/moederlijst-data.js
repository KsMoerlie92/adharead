// ═══════════════════════════════════════════════════════════════════════════
// MoederData — centrale, gecombineerde moederlijst (alle projecten bij AFS)
// ───────────────────────────────────────────────────────────────────────────
// Admin: wekelijks de gecombineerde moederlijst uploaden → moederlijst-data.json
//        wordt gedownload → commit naar shared/ en deploy.
// Pagina's (Expediting Tool): laden shared/moederlijst-data.json automatisch;
//        een eigen upload op de pagina gaat altijd vóór.
// De rijen worden opgeslagen zoals de Expediting Tool ze zelf inleest
// (SheetJS sheet_to_json, raw:false), zodat alles identiek werkt.
// ═══════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';

  const BASE = (function () {
    try { const s = document.currentScript && document.currentScript.src; if (s) return s.replace(/[^/]*$/, ''); } catch (e) {}
    return '../shared/';
  })();
  const URL_JSON = BASE + 'moederlijst-data.json';

  const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

  /** Werkblad met "IHC PO" in de bovenste 5 rijen (zelfde regel als de Expediting Tool). */
  function findSheet(wb) {
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name];
      if (!ws || !ws['!ref']) continue;
      const rng = XLSX.utils.decode_range(ws['!ref']);
      for (let R = rng.s.r; R <= Math.min(rng.s.r + 4, rng.e.r); R++) {
        for (let C = rng.s.c; C <= Math.min(rng.s.c + 10, rng.e.c); C++) {
          const c = ws[XLSX.utils.encode_cell({ r: R, c: C })];
          if (c && String(c.v || '').trim().toLowerCase() === 'ihc po') return name;
        }
      }
    }
    return null;
  }

  /** Kolom met het projectnummer ("Project #", kolom B). */
  function projectKey(headers) {
    return headers.find(h => ['project', 'projectnr', 'projectno', 'projectnumber', 'subprojectid'].includes(norm(h)))
        || headers.find(h => norm(h).startsWith('project'))
        || (headers[1] && /project/i.test(headers[1]) ? headers[1] : null);
  }

  /** Versleuteld Office-bestand (gevoeligheidslabel / wachtwoord)? → OLE-container i.p.v. zip */
  function isEncrypted(u8) {
    return u8 && u8.length > 8 && u8[0] === 0xD0 && u8[1] === 0xCF && u8[2] === 0x11 && u8[3] === 0xE0;
  }

  /** Workbook → compacte tabel { sheet, headers, rows, projKey, perProject } */
  function fromWorkbook(wb) {
    const sheet = findSheet(wb);
    if (!sheet) throw new Error('Geen werkblad met kolom "IHC PO" gevonden. Bladen: ' + wb.SheetNames.join(', '));
    const objs = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { defval: '', raw: false });
    if (!objs.length) throw new Error('Werkblad "' + sheet + '" bevat geen regels.');
    let headers = Object.keys(objs[0]);
    // Lege naamloze kolommen (__EMPTY…) zonder inhoud weglaten; kolom A t/m E altijd houden (positie-afhankelijk)
    headers = headers.filter((h, i) => i < 5 || !/^__EMPTY/.test(h) || objs.some(o => String(o[h]).trim()));
    const poKey = headers[2];
    const rows = [];
    for (const o of objs) {
      if (!String(o[poKey] ?? '').trim()) continue;              // regels zonder IHC PO tellen niet mee
      const r = headers.map(h => { const v = o[h]; return v === undefined || v === null ? '' : String(v); });
      while (r.length && r[r.length - 1] === '') r.pop();        // lege staart weg (kleiner bestand)
      rows.push(r);
    }
    const projKey = projectKey(headers);
    const perProject = {};
    if (projKey) {
      const pi = headers.indexOf(projKey);
      rows.forEach(r => { const p = String(r[pi] ?? '').trim().toUpperCase() || '(leeg)'; perProject[p] = (perProject[p] || 0) + 1; });
    }
    return { sheet, headers, rows, projKey, perProject };
  }

  function buildCommitJSON(t, meta) {
    return JSON.stringify({
      meta: {
        filename: (meta && meta.filename) || '',
        uploaded: new Date().toISOString(),
        sheet: t.sheet, rows: t.rows.length, projKey: t.projKey, perProject: t.perProject,
      },
      headers: t.headers,
      rows: t.rows,
    });
  }

  /** Rijen terug naar objecten zoals de Expediting Tool ze gebruikt */
  function toObjects(json) {
    const H = json.headers || [];
    return (json.rows || []).map(r => { const o = {}; H.forEach((h, i) => { o[h] = r[i] ?? ''; }); return o; });
  }

  let _cache = null;
  /** Centrale lijst ophalen; null als er (nog) geen moederlijst-data.json is. */
  async function fetchCentral() {
    if (_cache) return _cache;
    try {
      const res = await fetch(URL_JSON, { cache: 'no-cache' });
      if (!res.ok) return null;
      const json = await res.json();
      if (!json || !Array.isArray(json.rows)) return null;
      _cache = { meta: json.meta || {}, headers: json.headers || [], data: toObjects(json) };
      return _cache;
    } catch (e) { return null; }
  }

  window.MoederData = { findSheet, projectKey, isEncrypted, fromWorkbook, buildCommitJSON, toObjects, fetchCentral, URL_JSON };
})();
