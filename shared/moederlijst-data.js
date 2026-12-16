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

  // Datumkolommen: altijd als dd-mm-jjjj opslaan (ook als Excel/Power Query er een getal van maakte)
  const DATE_COLS = ['received', 'dateload', 'etd', 'eta', 'deliveredtoproductiondate', 'actualarrivalvietnamyard'];
  const pad = n => String(n).padStart(2, '0');
  function asDmy(raw, txt) {
    if (raw instanceof Date && !isNaN(raw)) return `${pad(raw.getDate())}-${pad(raw.getMonth() + 1)}-${raw.getFullYear()}`;
    const s = String(raw ?? '').trim();
    if (/^\d{5}(\.\d+)?$/.test(s)) {                              // Excel-serienummer (bijv. 46012)
      const n = Math.floor(parseFloat(s));
      if (n > 30000 && n < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + n * 864e5); return `${pad(d.getUTCDate())}-${pad(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`; }
    }
    return txt;
  }
  // Kopnaam opschonen: regeleinden/spaties weg; vergelijken zonder spaties/tekens
  // ("Shipment " = "Shipment", "HSCode" = "HS Code", "\nItem description" = "Item description")
  const cleanHead = h => String(h ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();

  /** Workbook → compacte tabel { sheet, headers, rows, projKey, perProject, merged } */
  function fromWorkbook(wb) {
    const sheet = findSheet(wb);
    if (!sheet) throw new Error('Geen werkblad met kolom "IHC PO" gevonden. Bladen: ' + wb.SheetNames.join(', '));
    const ws = wb.Sheets[sheet];
    const objs = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false });
    const raws = XLSX.utils.sheet_to_json(ws, { defval: '', raw: true });
    if (!objs.length) throw new Error('Werkblad "' + sheet + '" bevat geen regels.');
    const srcHeads = Object.keys(objs[0]);
    // Kolommen met dezelfde (opgeschoonde) naam samenvoegen tot één kolom
    const groups = [], byKey = {};
    srcHeads.forEach((h, i) => {
      const nm = cleanHead(h), k = norm(nm);
      const empty = !objs.some(o => String(o[h]).trim());
      if (i >= 5 && empty && (/^__EMPTY/.test(h) || /^column\d+$/i.test(nm) || !k)) return;   // lege naamloze kolom
      if (k && byKey[k]) { byKey[k].src.push(h); return; }
      const g = { name: nm || h, key: k, src: [h] };
      groups.push(g); if (k) byKey[k] = g;
    });
    const headers = groups.map(g => g.name);
    const merged = groups.filter(g => g.src.length > 1).map(g => g.src.map(x => JSON.stringify(x)).join(' + ') + ' → ' + g.name);
    const poIdx = 2;
    const rows = [];
    objs.forEach((o, ri) => {
      const raw = raws[ri] || {};
      const r = groups.map(g => {
        let v = '', rv = '';
        for (const h of g.src) { const t = o[h]; if (t !== undefined && t !== null && String(t).trim() !== '') { v = String(t); rv = raw[h]; break; } }
        return v && DATE_COLS.includes(g.key) ? asDmy(rv, v) : v;
      });
      if (!String(r[poIdx] ?? '').trim()) return;                 // regels zonder IHC PO tellen niet mee
      while (r.length && r[r.length - 1] === '') r.pop();        // lege staart weg (kleiner bestand)
      rows.push(r);
    });
    const projKey = projectKey(headers);
    const perProject = {};
    if (projKey) {
      const pi = headers.indexOf(projKey);
      rows.forEach(r => { const p = String(r[pi] ?? '').trim().toUpperCase() || '(leeg)'; perProject[p] = (perProject[p] || 0) + 1; });
    }
    return { sheet, headers, rows, projKey, perProject, merged };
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
