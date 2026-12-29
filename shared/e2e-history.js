// ── E2E-historie: meetmoment per upload ───────────────────────────────────
// Twee aparte bestanden in shared/, elk met hun eigen meetmomenten:
//   e2e-history-expediting.json   bij elke upload van de bedrijfsbrede expeditinglijst
//   e2e-history-moederlijst.json  bij elke upload van de gecombineerde moederlijst
// De Admin-pagina biedt het juiste bestand aan om te committen. Het E2E-dashboard gebruikt de reeks voor trends en "vs vorige".
//   o  = open PO-regels           l   = waarvan Planned Delivery Date verstreken
//   ar = open documenten           arl = waarvan Date Required verstreken
// Bij elke upload van de gecombineerde moederlijst komt er per project bij (ml):
//   sh = shipments  shn = waarvan zonder ETD of ETA  afs = collo's bij AFS zonder ETA
//   dw = som dagen bij AFS (ETA − ontvangst) en dn = aantal collo's daarvoor
// Een tweede upload op dezelfde dag vervangt het meetmoment van die dag.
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
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  // Moederlijst: datum uit de bestandsnaam als die erin staat, anders de uploaddag
  function snapshotMl(ml, filename) {
    const date = /(\d{1,2})[-_.](\d{1,2})[-_.](\d{4})/.test(String(filename || '')) ? listDate(filename) : todayISO();
    const ref = new Date(date + 'T00:00:00').getTime();
    const H = ml.headers, c = n => col(H, n);
    const iP = c('Project #') >= 0 ? c('Project #') : c('Project'), iR = c('Received'), iE = c('ETA'), iD = c('ETD'), iS = c('Shipment'),
          iF = c('Deliveryref'), iC = c('Collo'), iL = c('Location');
    const out = {}, ships = {}, seen = new Set();
    const get = p => out[p] || (out[p] = { sh: 0, shn: 0, afs: 0, dw: 0, dn: 0 });
    ml.rows.forEach((r, i) => {
      const p0 = String(r[iP] ?? '').trim().toUpperCase(), mE = p0.match(/^E(\d{4,})$/), p = (mE ? 'EN' + mE[1] : p0) || '?', o = get(p);
      const rec = toDate(r[iR]), eta = toDate(r[iE]), etd = toDate(r[iD]);
      const sh = String(r[iS] ?? '').trim();
      if (sh) { const k = p + '|' + sh, s = ships[k] || (ships[k] = { p, e: false, a: false }); if (etd) s.e = true; if (eta) s.a = true; }
      const ck = p + '|' + (r[iF] ?? '') + '|' + (String(r[iC] ?? '').trim() || '#' + i);
      if (seen.has(ck)) return; seen.add(ck);
      if (rec && eta) { const d = Math.round((eta - rec) / 864e5); if (d >= 0) { o.dw += d; o.dn++; } }
      else if (rec && !eta && /afs/i.test(String(r[iL] ?? '')) && rec.getTime() <= ref) o.afs++;
    });
    Object.values(ships).forEach(s => { const o = get(s.p); o.sh++; if (!s.e || !s.a) o.shn++; });
    return { date, mlFile: filename || '', ml: out };
  }
  // Samenvoegen: dezelfde dag aanvullen (expediting en moederlijst los van elkaar)
  function merge(existing, snap, source) {
    const list = (existing && existing.snapshots ? existing.snapshots : []).slice();
    const i = list.findIndex(s => s.date === snap.date);
    if (i >= 0) list[i] = Object.assign({}, list[i], snap); else list.push(snap);
    list.sort((a, b) => a.date.localeCompare(b.date));
    return { version: 1, source: source || '', updated: new Date().toISOString(), snapshots: list.slice(-260) };
  }
  g.KpiHistory = { snapshot, snapshotMl, merge, listDate };
})(typeof window !== 'undefined' ? window : globalThis);
