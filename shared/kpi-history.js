// ── KPI-historie: momentopname per expeditingupload ──────────────────────
// De Admin-pagina maakt bij elke upload van de bedrijfsbrede expeditinglijst
// een momentopname per Sub Project ID en biedt kpi-history.json aan om te
// committen. Het E2E-dashboard gebruikt de reeks voor trends en "vs vorige".
//   o  = open PO-regels           l   = waarvan Planned Delivery Date verstreken
//   ar = open documenten           arl = waarvan Date Required verstreken
(function (g) {
  const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const col = (H, n) => H.findIndex(h => norm(h) === norm(n));
  function toDate(v) {
    if (v == null || v === '') return null;
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) { const d = new Date(s.length > 10 ? s : s + 'T00:00:00'); return isNaN(d) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/); if (m) return new Date(+m[3], m[2] - 1, +m[1]);
    return null;
  }
  // Datum van de lijst: uit de bestandsnaam ("… 21-12-2026.xlsx"), anders vandaag
  function listDate(filename) {
    const m = String(filename || '').match(/(\d{1,2})[-_.](\d{1,2})[-_.](\d{4})/);
    const d = m ? new Date(+m[3], m[2] - 1, +m[1]) : new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function snapshot(exp, ar, filename) {
    const date = listDate(filename), ref = new Date(date + 'T00:00:00').getTime();
    const subs = {};
    const get = s => subs[s] || (subs[s] = { o: 0, l: 0, ar: 0, arl: 0 });
    if (exp && exp.headers) {
      const iP = col(exp.headers, 'Sub Project ID'), iD = col(exp.headers, 'Planned Delivery Date');
      exp.rows.forEach(r => { const o = get(String(r[iP] ?? '').trim() || '?'); o.o++; const d = toDate(r[iD]); if (d && d.getTime() < ref) o.l++; });
    }
    if (ar && ar.headers) {
      const iP = col(ar.headers, 'Project ID'), iR = col(ar.headers, 'Date Received'), iQ = col(ar.headers, 'Date Required');
      ar.rows.forEach(r => {
        const rec = r[iR]; if (!(rec === null || rec === '' || String(rec).toLowerCase() === 'none')) return;
        const o = get(String(r[iP] ?? '').trim() || '?'); o.ar++; const d = toDate(r[iQ]); if (d && d.getTime() < ref) o.arl++;
      });
    }
    return { date, file: filename || '', subs };
  }
  function merge(existing, snap) {
    const list = (existing && existing.snapshots ? existing.snapshots : []).filter(s => s.date !== snap.date);
    list.push(snap); list.sort((a, b) => a.date.localeCompare(b.date));
    return { version: 1, updated: new Date().toISOString(), snapshots: list.slice(-260) };
  }
  g.KpiHistory = { snapshot, merge, listDate };
})(typeof window !== 'undefined' ? window : globalThis);
