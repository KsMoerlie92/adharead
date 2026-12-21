// ═══════════════════════════════════════════════════════════════════════════
// Pakbon uitlezen ZONDER AI — herkenning op regels
// ───────────────────────────────────────────────────────────────────────────
// Werkt op digitale PDF's (tekstlaag met posities, via pdf.js) en Excel-
// paklijsten. Niets verlaat de browser.
//   1. Tabelkop zoeken: een regel met ≥3 bekende kopwoorden (NL/EN/DE/PL).
//   2. Kolommen toewijzen op positie (PDF: overlap met de kop; Excel: kolom).
//   3. Itemblok = startregel (positienummer/aantal) + vervolgregels; losse
//      regels als "Tariefcode : …", "Uw pos 5-1", "Gewicht artikel: 135 KG"
//      worden uit het blok gelezen.
//   4. Verpakkings-/collotabellen (collo + maten/gewicht, geen omschrijving)
//      worden op collonummer aan de items gekoppeld.
//   5. Excel met één werkblad per collo (label/waarde bovenin) → collo-gegevens
//      gaan op de items van dat blad.
// Uitvoer: hetzelfde JSON-formaat als de AI-route, zodat koppelen en
// aanvullen in val-pakbon.js gelijk blijven.
// ═══════════════════════════════════════════════════════════════════════════
(function (root) {
  'use strict';
  const S = v => String(v ?? '').replace(/\s+/g, ' ').trim();
  const N = s => S(s).toLowerCase();
  const digits = v => String(v ?? '').replace(/\D/g, '');
  function num(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    let s = S(v).replace(/[^\d.,\-]/g, '');
    if (!s || !/\d/.test(s)) return null;
    if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (s.includes(',')) s = /,\d{3}$/.test(s) && !/^0,/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
    const n = parseFloat(s); return isFinite(n) ? n : null;
  }
  const unitOf = s => { const m = N(s).match(/\b(mm|cm|m|kg|g|t)\b/); return m ? m[1] : null; };
  const toCm = (v, u) => v == null ? null : u === 'mm' ? Math.round(v / 10 * 10) / 10 : u === 'm' ? Math.round(v * 1000) / 10 : v;
  const toKg = (v, u) => v == null ? null : u === 'g' ? v / 1000 : u === 't' ? v * 1000 : v;

  // ── Kopwoorden per veld (volgorde = voorrang) ───────────────────────────
  const IGNORE = /(price|prijs|value|waarde|bedrag|amount|total|totaal|besteld|ordered|reeds geleverd|already|backorder|restant|summe)/;
  const HEAD = [
    ['po_line', /^item$|^item\s*(no|nr)?$|^po[- ]?line|^line[- ]?release/],
    ['pos', /^(pos|poz|position|lp|line|regel|nr\.?|no\.?)\b|^poz\.?\s*\/?\s*item/],
    ['po', /ihc po|po client|^po$|^po[ .:]|order ?no|bestelnummer|client reference|your order|customer order|uw order|purchase order/],
    ['description', /description|omschrijving|bezeichnung|nazwa|benaming|artikelbeschr|designation/],
    ['supplier_code', /article|artikel|art\.? ?nr|hh code|code supplier|part ?no|material ?no|item code|supplier code|sachnummer/],
    ['quantity', /^qty|q-ty|quantity|aantal|ilo|menge|deze levering|delivered|geleverd|hoeveelheid|anzahl/],
    ['uom', /^unit$|^uom|eenheid|unit of measure|^me$|einheit/],
    ['collo', /^col$|^collo|colli|collonr|package ?(no|number|nr)|box no|kollo|numer opakowania|package no/],
    ['pallet', /pallet ?(no|nr|number)/],
    ['package_type', /type of packag|^soort$|packaging|kind of package|verpakkingssoort|rodzaj/],
    ['length_cm', /length|lengte|l[äa]nge|d[lł]ugo/],
    ['width_cm', /width|breedte|breite|szeroko/],
    ['height_cm', /height|hoogte|h[öo]he|wysoko/],
    ['net_kg', /net|netto/],
    ['gross_kg', /gross|bruto|brutto|waga|weight|gewicht/],
    ['hs_code', /hs[- ]?code|^hs$|cn[- ]?code|tarief|customs|zolltarif|tariff|hs-code/],
    ['country_of_origin', /country of origin|origin|herkomst|oorsprong|ursprung|^coo$|kraj/],
    ['component', /mark\/label|component|area\/position|^tag|yard ref|ifs no/],
    ['serial_no', /serial|serie/],
    ['remark', /remark|opmerking|notes|uwagi|bemerkung|^used in/],
  ];
  function headField(txt) {
    const t = N(txt).replace(/[\[\(].*?[\]\)]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t || t.length > 40) return null;
    if (IGNORE.test(t)) return 'ignore';
    for (const [f, re] of HEAD) if (re.test(t)) return f;
    return null;
  }

  // ── Losse "label : waarde"-regels in een itemblok of document ────────────
  const KV = [
    ['country_of_origin', /(?:land\/?regio van oorsprong|country of origin|land van herkomst|herkomst|origin|ursprungsland|ursprung)\s*[:\-]\s*([A-Z]{2})\b/i],
    ['hs_code', /(?:tariefcode|cn[- ]?code|hs[- ]?code|goederencode|douanecode|zolltarifnummer|tariff code|statistical code)\s*[:\-]?\s*([\d][\d .]{5,14}\d)/i],
    ['gross_kg', /(?:gewicht artikel|bruto ?gewicht|gross weight|weight)\s*[:\-]?\s*([\d.,]+)\s*kg/i],
    ['po_lr', /(?:uw pos|your pos|ihc pos|po[- ]?line|pos\.? ihc)\s*[:.\-]?\s*(\d+)\s*[-\/.]\s*(\d+)/i],
    ['serial_no', /(?:serial ?(?:no|number|nr)?|serienummer)\s*[:\-]\s*([A-Z0-9][A-Z0-9\-\/.]{2,})/i],
  ];
  const URC = /\b(\d{4}-\d{3}(?:[.\-]\d{1,3})?|\d{4}-[A-Z]{1,3}-\d{2,3}(?:[.\-]\d{1,3})?)\b/;
  function applyKV(line, text) {
    KV.forEach(([f, re]) => {
      const m = text.match(re); if (!m) return;
      if (f === 'po_lr') { if (!line.po_line) { line.po_line = m[1]; line.po_release = m[2]; } }
      else if (f === 'gross_kg') { if (line.gross_kg == null) line.gross_kg = num(m[1]); }
      else if (f === 'hs_code') { if (!line.hs_code) line.hs_code = digits(m[1]); }
      else if (!line[f]) line[f] = S(m[1]).toUpperCase();
    });
  }
  const isKVText = t => KV.some(([, re]) => re.test(t)) || /^(merk|brand|referenties|references|uw nummer|your number|our ref)\b/i.test(t);

  // ── Waarde van een kolom in de regel zetten ─────────────────────────────
  function setField(line, f, raw, headTxt) {
    const v = S(raw); if (!v || f === 'ignore' || f === 'pos') return;
    if (/^(-|#|n|x+|n\/?a|na|tbd|tba|nvt|n\.v\.t\.?|not applicable|none|geen)$/i.test(v)) return;   // opvulwaarden
    if (f === 'pallet') { if (!line.pallet) line.pallet = v; return; }
    const hu = unitOf(headTxt), vu = unitOf(v);
    switch (f) {
      case 'quantity': { const n = num(v); if (n != null && line.quantity == null) line.quantity = n; const u = v.replace(/^[\d.,\s]+/, '').trim(); if (u && !line.uom) line.uom = u; break; }
      case 'length_cm': case 'width_cm': case 'height_cm': { const n = num(v); if (line[f] == null && n) line[f] = toCm(n, vu || hu || 'cm'); break; }
      case 'gross_kg': case 'net_kg': { const n = num(v); if (line[f] == null && n) line[f] = toKg(n, vu || hu || 'kg'); break; }
      case 'hs_code': if (!line.hs_code && digits(v).length >= 6) line.hs_code = digits(v); break;
      case 'country_of_origin': if (!line.country_of_origin && /^[A-Za-z]{2}$/.test(v)) line.country_of_origin = v.toUpperCase(); break;
      case 'po': { const d = digits(v); if (d.length >= 8 && !line.po) line.po = d; break; }
      case 'po_line': { const m = v.replace(/^'/, '').match(/^-?(\d+)-(\d+)/); if (m) { line.po_line = m[1]; line.po_release = m[2]; } break; }
      case 'component': case 'remark': {
        const m = v.match(URC);
        if (m && !line.component) line.component = m[1].replace(/^`/, '');
        if (f === 'remark') line.remark = line.remark ? line.remark + ' ' + v : v;
        break;
      }
      case 'description': if (isKVText(v) || /^(uw|your)\s+(pos|nummer|number)\b/i.test(v)) { applyKV(line, v); break; }
        line.description = line.description ? line.description + ' ' + v : v; break;
      case 'serial_no': line.serial_no = line.serial_no ? (line.serial_no.endsWith('-') ? line.serial_no + v : line.serial_no + ' ' + v) : v; break;
      default: if (!line[f]) line[f] = v;
    }
  }

  // ════════════════════════════════════════════════════════════════════════
  // PDF: pagina's met items {str, x, y, w}
  // ════════════════════════════════════════════════════════════════════════
  function pdfLines(pages) {
    const out = [];
    pages.forEach((items, pi) => {
      const map = new Map();
      items.filter(i => S(i.str)).forEach(i => { const y = Math.round(i.y / 2) * 2; (map.get(y) || map.set(y, []).get(y)).push(i); });
      [...map.entries()].sort((a, b) => b[0] - a[0]).forEach(([y, its]) => out.push({ page: pi, y, cells: its.sort((a, b) => a.x - b.x).map(i => ({ x: i.x, w: i.w || S(i.str).length * 5, t: S(i.str) })) }));
    });
    return out;
  }

  function findHeaders(lines) {
    const res = [];
    lines.forEach((ln, i) => {
      const f = ln.cells.map(c => headField(c.t));
      const known = f.filter(x => x && x !== 'ignore');
      if (new Set(known).size >= 3) res.push(i);
    });
    return res;
  }

  function buildCols(lines, hi) {
    const h = lines[hi];
    const cols = h.cells.map(c => ({ x: c.x, w: c.w, t: c.t }));
    // kopteksten die over 2 regels lopen ("Country of" / "origin") samenvoegen
    lines.forEach((ln, i) => {
      if (i === hi || ln.page !== h.page || Math.abs(ln.y - h.y) > 9) return;
      ln.cells.forEach(c => {
        const near = cols.find(k => Math.abs(k.x - c.x) <= 25);
        if (near) near.t = near.t + ' ' + c.t, near.w = Math.max(near.w, c.x + c.w - near.x);
        else cols.push({ x: c.x, w: c.w, t: c.t, _extra: true });
      });
    });
    // extra kopregels erbij geplaatst: samenvoegen als ze dicht bij elkaar liggen
    cols.sort((a, b) => a.x - b.x);
    const merged = [];
    cols.forEach(c => { const p = merged[merged.length - 1]; if (p && p._extra && c._extra && Math.abs(c.x - p.x) <= 25) { p.t += ' ' + c.t; } else merged.push(c); });
    merged.forEach(c => { c.f = headField(c.t); });
    // gewicht: "netto" boven "gewicht"; dubbele velden → tweede negeren
    const seen = new Set();
    merged.forEach(c => { if (c.f && c.f !== 'ignore') { if (seen.has(c.f)) c.f = 'ignore'; else seen.add(c.f); } });
    return merged;
  }
  function colFor(cols, c) {
    let best = null, bo = 0;
    cols.forEach(k => { const o = Math.min(c.x + c.w, k.x + Math.max(k.w, 12)) - Math.max(c.x, k.x); if (o > bo) { bo = o; best = k; } });
    if (best) return best;
    let bd = 1e9; cols.forEach(k => { const d = Math.abs((k.x + k.w / 2) - (c.x + c.w / 2)); if (d < bd) { bd = d; best = k; } });
    return best;
  }

  function parsePdf(pages, fileName) {
    const lines = pdfLines(pages);
    const docText = lines.map(l => l.cells.map(c => c.t).join(' ')).join('\n');
    const heads = findHeaders(lines);
    const items = [], colloTable = {};
    // dubbele kop (vervolgpagina) overslaan: zelfde kopteksten als vorige
    const sig = i => lines[i].cells.map(c => N(c.t)).join('|');
    heads.forEach((hi, k) => {
      const end = k + 1 < heads.length ? heads[k + 1] : lines.length;
      const cols = buildCols(lines, hi);
      const fset = new Set(cols.map(c => c.f));
      const isCollo = fset.has('collo') && !fset.has('description') && (fset.has('length_cm') || fset.has('gross_kg') || fset.has('width_cm'));
      const first = cols[0];
      let cur = null, pending = [];
      const flushPending = toNext => { pending.forEach(pl => { if (cur) absorb(cur, pl); }); pending = []; };
      const absorb = (line, ln) => {
        const txt = ln.cells.map(c => c.t).join(' ');
        if (isKVText(txt)) { applyKV(line, txt); return; }
        ln.cells.forEach(c => { const col = colFor(cols, c); if (!col || !col.f) return;
          if (['description', 'serial_no', 'remark', 'component'].includes(col.f)) setField(line, col.f, c.t, col.t); });
        // collonummer + aantal in een mini-tabel binnen het blok (bv. ERIKS "Collonr. Hoeveelheid")
        const cm = txt.match(/^(\d{6,})\s+\d+\s*[A-Za-z]{1,4}$/); if (cm && !line.collo) line.collo = cm[1];
      };
      for (let i = hi + 1; i < end; i++) {
        const ln = lines[i];
        if (ln.page === lines[hi].page && Math.abs(ln.y - lines[hi].y) <= 9) continue;      // kopvervolg
        const txt = ln.cells.map(c => c.t).join(' ');
        if (/^(totaal|total|summe|sheet \d|page \d|pagina \d|signature|handtekening)/i.test(txt) || /\bpage\s*\d+\s*\/\s*\d+/i.test(txt)) { if (cur) { flushPending(); } continue; }
        if (heads.some(h2 => h2 !== hi && sig(h2) === sig(hi) && h2 === i)) continue;
        const c0 = ln.cells[0], col0 = colFor(cols, c0);
        const startByPos = col0 === first && /^\d{1,5}[a-z]?$/i.test(c0.t) && ln.cells.length >= 3;
        const startByQty = !startByPos && ln.cells.length >= 3 && ln.cells.some(c => { const k = colFor(cols, c); return k && k.f === 'quantity' && num(c.t) != null; })
                           && ln.cells.some(c => { const k = colFor(cols, c); return k && (k.f === 'description' || k.f === 'supplier_code'); }) && !fset.has('pos');
        if (isCollo) {
          const row = {}; ln.cells.forEach(c => { const k = colFor(cols, c); if (k && k.f) setField(row, k.f, c.t, k.t); });
          if (row.collo && !/^tot/i.test(txt)) colloTable[S(row.collo)] = row;
          continue;
        }
        if (startByPos || startByQty) {
          // regels vlak boven de startregel (afgebroken omschrijving) horen bij dit nieuwe item
          const toNew = [], toOld = [];
          pending.forEach(pl => { (pl.y - ln.y <= 12 && pl.page === ln.page && pl.cells[0].x > first.x + 30 ? toNew : toOld).push(pl); });
          pending = toOld; if (cur) flushPending(); else pending = [];
          cur = { _src: fileName };
          toNew.forEach(pl => absorb(cur, pl));
          ln.cells.forEach(c => { const k = colFor(cols, c); if (k && k.f) setField(cur, k.f, c.t, k.t); });
          applyKV(cur, txt);
          items.push(cur);
          continue;
        }
        // groepslabel ("101A - Sea Radar") alleen in de eerste kolom: overslaan
        if (ln.cells.length === 1 && colFor(cols, ln.cells[0]) === first && !isKVText(txt)) continue;
        if (cur) {
          if (isKVText(txt)) { flushPending(); applyKV(cur, txt); } else pending.push(ln);
        } else pending.push(ln);                                         // kan de afgebroken omschrijving van het eerste item zijn
      }
      flushPending();
    });
    // collogegevens koppelen
    items.forEach(it => { const c = it.collo && colloTable[S(it.collo)]; if (c) ['package_type', 'length_cm', 'width_cm', 'height_cm', 'gross_kg', 'net_kg'].forEach(f => { if (c[f] != null && c[f] !== '' && (it[f] == null || it[f] === '' || f === 'gross_kg')) it[f] = c[f]; }); });
    if (Object.keys(colloTable).length === 1 && items.length) {         // één collo op de pakbon: geldt voor alle items
      const [k, c] = Object.entries(colloTable)[0];
      items.forEach(it => { if (!it.collo) it.collo = k; });
      ['package_type', 'length_cm', 'width_cm', 'height_cm'].forEach(f => { if (c[f] != null && items[0][f] == null) items[0][f] = c[f]; });
      if (c.gross_kg != null) items[0].gross_kg = c.gross_kg; if (c.net_kg != null && items[0].net_kg == null) items[0].net_kg = c.net_kg;
    }
    return finish({ items, docText, fileName });
  }

  // ════════════════════════════════════════════════════════════════════════
  // Excel: werkbladen als array-of-arrays
  // ════════════════════════════════════════════════════════════════════════
  const SHEET_KV = [
    ['collo', /(package number|numer opakowania|collo ?(nr|no)?|colli ?nr|kollo|box no)/i],
    ['gross_kg', /(weight|waga|gewicht|bruto|gross)/i],
    ['length_cm', /(length|lengte|d[lł]ugo|l[äa]nge)/i],
    ['width_cm', /(width|breedte|szeroko|breite)/i],
    ['height_cm', /(height|hoogte|wysoko|h[öo]he)/i],
  ];
  function parseSheets(sheets, fileName) {
    const items = [], colloTables = {};
    let docText = '';
    // Is er een blad in IHC-itemlijstformaat? Dan alleen dat (en collo-lijsten) gebruiken.
    const ihcLike = sheets.filter(s => s.aoa.slice(0, 15).some(r => (r || []).filter(c => /^(ihc po|item description|component \(mark\/label\)|mark\/label|code supplier|hs-code|delivery ref)/i.test(S(c))).length >= 4));
    sheets.forEach(sh => {
      const aoa = sh.aoa;
      const sheetText = aoa.map(r => (r || []).map(S).filter(Boolean).join(' ')).join('\n');
      docText += '\n' + sheetText;
      // kopregel zoeken
      let hi = -1, best = 0;
      for (let r = 0; r < Math.min(aoa.length, 40); r++) {
        const f = (aoa[r] || []).map(headField).filter(x => x && x !== 'ignore');
        const n = new Set(f).size; if (n >= 3 && n > best) { best = n; hi = r; }
      }
      if (hi < 0) return;
      const head = (aoa[hi] || []).map(S);
      const fields = head.map(headField);
      // dubbele kop ("Width cm" 2×): tweede wordt hoogte als die ontbreekt
      const seen = {};
      fields.forEach((f, i) => { if (!f || f === 'ignore') return; if (seen[f] != null) { fields[i] = (f === 'width_cm' && !fields.includes('height_cm')) ? 'height_cm' : 'ignore'; } else seen[f] = i; });
      const fset = new Set(fields);
      const isCollo = fset.has('collo') && !fset.has('description') && (fset.has('length_cm') || fset.has('gross_kg'));
      // blad-eigenschappen (label/waarde boven de kop): collo, gewicht, maten, PO
      const sheetProps = {};
      for (let r = 0; r < hi; r++) {
        const row = aoa[r] || [];
        row.forEach((c, ci) => {
          const lab = S(c); if (!lab || lab.length > 60) return;
          const val = row.slice(ci + 1).find(v => S(v) !== '');
          SHEET_KV.forEach(([f, re]) => { if (re.test(lab) && /[:\]]\s*$|\[(mm|cm|kg)\]/i.test(lab) && val != null && sheetProps[f] == null) {
            const u = unitOf(lab); sheetProps[f] = f === 'collo' ? S(val) : f === 'gross_kg' ? toKg(num(val), u || 'kg') : toCm(num(val), u || 'cm'); } });
          if (/(kind of package|rodzaj opakowania|type of packag)/i.test(lab)) {
            // aangevinkte soort: regel daaronder met een 'X' ernaast
            for (let k = r + 1; k < Math.min(hi, r + 6); k++) { const rr = aoa[k] || []; if (rr.slice(1).some(v => /^x$/i.test(S(v)))) { const t = S(rr[0]); sheetProps.package_type = (t.split('/').pop() || t).trim(); break; } }
          }
        });
      }
      const poM = sheetText.match(/\b(3[01]\d{8}|21\d{8})\b/);
      const sheetPO = poM ? poM[1] : null;
      let firstOfSheet = true, blank = 0;
      for (let r = hi + 1; r < aoa.length; r++) {
        const row = aoa[r] || [];
        if (!row.some(c => S(c) !== '')) { if (++blank >= 3) break; continue; }
        blank = 0;
        const line = { _src: fileName + ' · ' + sh.name };
        row.forEach((c, ci) => { const f = fields[ci]; if (f) setField(line, f, c, head[ci]); });
        const t = row.map(S).join(' ');
        if (/^(total|totaal|suma|summe)\b/i.test(t) || /^\+/.test(S(row[0]))) continue;
        if ((S(line.description).match(/;/g) || []).length >= 2 || (S(line.remark).match(/;/g) || []).length >= 2) continue;   // samenvattingsblad
        if (isCollo) { if (line.collo) colloTables[S(line.collo)] = line; continue; }
        if (!line.description && !line.supplier_code && !line.component) continue;
        if (fset.has('quantity') && line.quantity == null && !line.supplier_code && !line.component) continue;   // voetnoot/tekstregel
        applyKV(line, t);
        if (!line.po && sheetPO) line.po = sheetPO;
        if (sheetProps.collo && !line.collo) line.collo = sheetProps.collo;
        if (sheetProps.package_type && !line.package_type) line.package_type = sheetProps.package_type;
        if (firstOfSheet) ['gross_kg', 'length_cm', 'width_cm', 'height_cm'].forEach(f => { if (sheetProps[f] != null && line[f] == null) line[f] = sheetProps[f]; });
        line._ihc = ihcLike.includes(sh);
        line._sheetHasPO = !!sheetPO;
        firstOfSheet = false;
        items.push(line);
      }
    });
    // Alleen IHC-formaat bladen als die er zijn; bladen zonder PO laten vallen als andere er wel een hebben
    let out = ihcLike.length ? items.filter(i => i._ihc) : items;
    if (!ihcLike.length && out.some(i => i._sheetHasPO)) out = out.filter(i => i._sheetHasPO || i.po);
    out.forEach(it => { const c = it.collo && colloTables[S(it.collo)]; if (c) ['package_type', 'length_cm', 'width_cm', 'height_cm', 'gross_kg', 'net_kg'].forEach(f => { if (c[f] != null && it[f] == null) it[f] = c[f]; }); });
    return finish({ items: out, docText, fileName, colloOnly: !out.some(i => i.collo) ? colloTables : null });
  }

  // ── Leveranciersregels ──────────────────────────────────────────────────
  // Per leverancier: hoe herkennen we hem en welke afwijkende regels gelden.
  // colloRule 'refPallet': collo = volgnummer uit Delivery ref (1320-110 → 110)
  //   + palletnummer van de pakbon met 3 cijfers (pallet 23 → 110-023).
  const PROFILES = [
    { id: 'alphatron', name: 'Alphatron Marine', detect: /alphatron|delivery package list|\bNL1J\d{6}\b/i, colloRule: 'refPallet' },
    { id: 'hh', name: 'Heinen & Hopman', detect: /heinen\s*&\s*hopman|\bHH CODE\b/i },
    { id: 'eriks', name: 'ERIKS', detect: /\beriks\b/i },
    { id: 'tri', name: 'TRI', detect: /\bTRIO\d{3,}|\bTRI\.\d{4,}/i },
    { id: 'jci', name: 'Johnson Controls (HVAC)', detect: /johnson controls|jci (number|no)/i },
  ];
  const detectProfile = (docText, fileName) => PROFILES.find(p => p.detect.test(docText) || p.detect.test(fileName || '')) || null;

  // Regels uit meerdere bestanden van dezelfde levering samenvoegen (bv. Alphatron Excel + PDF)
  function mergeLines(lines) {
    const agg = new Map(), merged = [];
    lines.forEach(o => {
      const k = [o.po, o.po_line, o.po_release, o.supplier_code, o.component, o.description, o.collo, o.serial_no].map(v => N(v)).join('|');
      const e = agg.get(k);
      if (!e) { agg.set(k, o); merged.push(o); return; }
      if (o._file === e._file) { if (o.quantity != null) e.quantity = (e.quantity || 0) + o.quantity; }
      Object.keys(o).forEach(f => { if ((e[f] == null || e[f] === '') && o[f] != null) e[f] = o[f]; });
    });
    return merged;
  }

  // ── Afronden: documentgegevens en schoonmaken ───────────────────────────
  function finish({ items, docText, fileName, colloOnly }) {
    const prof = detectProfile(docText, fileName);
    const g = {};
    const slip = docText.match(/(?:pakbonnummer|pakbon ?nr|packing ?list ?(?:no|nr|number)?|delivery note ?(?:no)?|lieferschein(?:nr)?|shipment no\.?)\s*[:.]?\s*([A-Z0-9\-\/.]*\d[A-Z0-9\-\/.]{2,})/i);
    g.packing_slip_no = slip ? slip[1] : null;
    const pos = [...new Set((docText.match(/\b(3[01]\d{8,9}|21\d{8})\b/g) || []))];
    g.po_numbers = pos;
    const docKV = {}; applyKV(docKV, docText);
    const lines = items.map(it => {
      if (!it.collo && it.pallet) it.collo = it.pallet;
      const o = {};
      ['po', 'po_line', 'po_release', 'supplier_code', 'description', 'quantity', 'uom', 'collo', 'package_type', 'length_cm', 'width_cm', 'height_cm',
       'gross_kg', 'net_kg', 'hs_code', 'country_of_origin', 'serial_no', 'component', 'remark', 'pallet'].forEach(k => { o[k] = it[k] == null || it[k] === '' ? null : it[k]; });
      if (prof && prof.colloRule === 'refPallet') {        // eigen collo/boxnummer van de leverancier niet gebruiken
        o.collo = null; o.collo_rule = 'refPallet';
        if (o.pallet != null) o.pallet = String(o.pallet).replace(/\D/g, '') || null;
      }
      o._file = fileName;
      if (!o.po && pos.length === 1) o.po = pos[0];
      if (o.description) o.description = S(o.description);
      o._src = it._src;
      return o;
    }).filter(o => o.description || o.supplier_code || o.component);
    // Identieke regels (zelfde PO/regel/artikel/component/omschrijving/collo) samenvoegen en aantallen optellen
    const merged = mergeLines(lines);
    return { supplier: prof ? prof.name : null, profile: prof ? prof.id : null, packing_slip_no: g.packing_slip_no, po_numbers: pos, lines: merged, _file: fileName, _rawLines: lines.length, _colloOnly: colloOnly || null };
  }

  root.PakbonRules = { parsePdf, parseSheets, headField, num, mergeLines, PROFILES };
})(typeof window !== 'undefined' ? window : globalThis);
