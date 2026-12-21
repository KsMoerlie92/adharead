// ═══════════════════════════════════════════════════════════════════════════
// Itemlijst Validator — Pakbon uitlezen met AI (Azure OpenAI)
// ───────────────────────────────────────────────────────────────────────────
// 1. Upload de pakbon van de leverancier (PDF of foto/scan).
// 2. Standaard leest een LOKAAL AI-model (Ollama op de eigen pc, gratis) de pakbon:
//    er gaat niets naar buiten. Alternatief: Azure OpenAI binnen de IHC-tenant.
// 3. Elke pakbonregel wordt gekoppeld aan een itemlijstregel (PO, Line-Release,
//    artikelnummer, omschrijving) en vult daar alleen LEGE velden aan.
// 4. Pakbonregels zonder match kun je toevoegen: ze komen direct onder de regel
//    waar ze bij horen, met dezelfde PO/Unified ref. en een pakbon-markering —
//    daarna kun je er met de rode + een L-Part van maken.
//
// PROTOTYPE: endpoint + sleutel worden per gebruiker ingevoerd en alleen in deze
// browser bewaard. PRODUCTIE: zet window.PAKBON_API = '/api/pakbon' (Azure
// Function met managed identity, zie azure-function-pakbon/) — dan is er geen
// sleutel in de browser nodig.
// ═══════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  const CFG_KEY = 'ihcPakbonAI';
  const MAX_PAGES = 8;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const str = v => String(v ?? '').trim();
  const num = v => { const n = parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? n : null; };
  const digits = v => String(v ?? '').replace(/\D/g, '');

  // ── Instellingen ────────────────────────────────────────────────────────
  function cfg() { try { return JSON.parse(localStorage.getItem(CFG_KEY) || '{}'); } catch (e) { return {}; } }
  function saveCfg(c) { try { localStorage.setItem(CFG_KEY, JSON.stringify(c)); } catch (e) {} }

  // ── Bestand → afbeeldingen (data-URL's) ─────────────────────────────────
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve();
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
      s.onload = () => { try { pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; } catch (e) {} res(); };
      s.onerror = () => rej(new Error('PDF-lezer kon niet geladen worden'));
      document.head.appendChild(s);
    });
  }
  async function pdfToImages(file) {
    await loadPdfJs();
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const out = [];
    for (let p = 1; p <= Math.min(pdf.numPages, MAX_PAGES); p++) {
      const page = await pdf.getPage(p);
      const vp = page.getViewport({ scale: 2 });
      const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      out.push(c.toDataURL('image/jpeg', 0.85));
    }
    return { images: out, pages: pdf.numPages };
  }
  function imageToDataUrl(file) {
    return new Promise((res, rej) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, 2200 / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        res(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => rej(new Error('Afbeelding kon niet gelezen worden: ' + file.name));
      img.src = url;
    });
  }
  async function filesToImages(files) {
    const images = []; let pages = 0;
    for (const f of files) {
      if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) { const r = await pdfToImages(f); images.push(...r.images); pages += r.pages; }
      else if (/^image\//.test(f.type)) { images.push(await imageToDataUrl(f)); pages++; }
      else throw new Error('Onbekend bestandstype: ' + f.name + ' (gebruik PDF, JPG of PNG)');
    }
    return { images: images.slice(0, MAX_PAGES), pages };
  }

  // ── AI-aanroep ──────────────────────────────────────────────────────────
  const PROMPT = `Je leest een pakbon (packing list / delivery note) van een leverancier van Royal IHC.
Geef ALLEEN JSON terug, exact in dit formaat (onbekend = null, verzin niets):
{"supplier": string|null, "packing_slip_no": string|null, "date": "YYYY-MM-DD"|null, "po_numbers": [string],
 "lines": [{"po": string|null, "po_line": string|null, "po_release": string|null, "supplier_code": string|null,
   "description": string|null, "quantity": number|null, "uom": string|null, "collo": string|null,
   "package_type": string|null, "length_cm": number|null, "width_cm": number|null, "height_cm": number|null,
   "gross_kg": number|null, "net_kg": number|null, "hs_code": string|null, "country_of_origin": string|null,
   "serial_no": string|null, "remark": string|null}]}
Regels:
- Eén object per artikelregel op de pakbon. Geen totaalregels.
- "po" is het IHC-inkoopordernummer (meestal 10 cijfers, begint vaak met 315 of 215).
- "po_line"/"po_release": het regel- en releasenummer van die PO als dat er staat (bv. "Pos. 3" of "3-1").
- Maten altijd in cm, gewichten in kg (reken mm/m/g/t om). Bij maten per collo: zet ze op de eerste regel van dat collo.
- "country_of_origin" als ISO-2-code (NL, DE, CN …). "hs_code" alleen cijfers.
- "collo": het collonummer/colli-id zoals op de pakbon (bv. "1", "1/3", "C-01").`;

  // ── Lokale AI (Ollama op de eigen pc) — gratis, er gaat niets naar buiten ──
  // Digitale PDF's: de tekstlaag wordt met pdf.js uitgelezen en als tekst gestuurd
  // (veel sneller). Scans/foto's: de pagina's gaan als afbeelding naar een
  // vision-model (bv. qwen3-vl:8b of qwen2.5vl:7b).
  async function pdfText(file) {
    await loadPdfJs();
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    let out = '';
    for (let p = 1; p <= pdf.numPages; p++) {
      const tc = await (await pdf.getPage(p)).getTextContent();
      // regels opbouwen op basis van de y-positie, zodat tabellen leesbaar blijven
      const lines = new Map();
      tc.items.forEach(it => { const y = Math.round(it.transform[5]); (lines.get(y) || lines.set(y, []).get(y)).push(it); });
      const txt = [...lines.entries()].sort((a, b) => b[0] - a[0])
        .map(([, its]) => its.sort((a, b) => a.transform[4] - b.transform[4]).map(i => i.str).join('  ').trim()).filter(Boolean).join('\n');
      out += `--- pagina ${p} ---\n${txt}\n`;
    }
    return { text: out, pages: pdf.numPages };
  }
  async function callLocal(files, hint, onStep) {
    const c = cfg();
    const base = (c.localUrl || 'http://localhost:11434').replace(/\/+$/, '');
    const model = c.localModel || 'qwen3-vl:8b';
    let text = '', images = [];
    for (const f of files) {
      if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) {
        const t = c.localTextFirst === false ? { text: '', pages: 1 } : await pdfText(f);
        if (t.text.replace(/---.*---|\s/g, '').length > 80 * t.pages) { text += `\n=== ${f.name} ===\n` + t.text; onStep && onStep('tekst'); }
        else { const r = await pdfToImages(f); images.push(...r.images); onStep && onStep('beeld'); }
      } else if (/^image\//.test(f.type)) images.push(await imageToDataUrl(f));
      else throw new Error('Onbekend bestandstype: ' + f.name + ' (gebruik PDF, JPG of PNG)');
    }
    const user = (text ? 'Hieronder de tekst van de pakbon (uit de PDF gelezen):\n' + text + '\n\n' : '') +
      'Lees deze pakbon uit.' + (hint && hint.length ? ' Bekende IHC-PO-nummers in de itemlijst: ' + hint.join(', ') + '.' : '') + ' Antwoord alleen met de JSON.';
    const msg = { role: 'user', content: user };
    if (images.length) msg.images = images.slice(0, MAX_PAGES).map(u => u.split(',')[1]);
    let r;
    try {
      r = await fetch(base + '/api/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, stream: false, format: 'json', options: { temperature: 0, num_ctx: 16384 },
          messages: [{ role: 'system', content: PROMPT }, msg] }),
      });
    } catch (e) {
      throw new Error(`Geen verbinding met de lokale AI op ${base}. Staat Ollama aan? Zet zo nodig OLLAMA_ORIGINS zodat deze site erbij mag (zie de uitleg bij ⚙️ Instellingen).`);
    }
    if (!r.ok) {
      const t = await r.text();
      if (r.status === 404 && /model/i.test(t)) throw new Error(`Model "${model}" staat niet op deze pc. Haal het op met:  ollama pull ${model}`);
      throw new Error('Lokale AI gaf ' + r.status + ': ' + t.slice(0, 300));
    }
    const j = await r.json();
    const txt = (j.message && j.message.content) || '';
    const m = txt.match(/\{[\s\S]*\}/);
    try { return JSON.parse(m ? m[0] : txt); } catch (e) { throw new Error('Het lokale model gaf geen geldige JSON terug. Probeer een groter model of een scherpere scan.'); }
  }

  // ── Zonder AI: herkenning op regels (val-pakbon-rules.js) ────────────────
  async function parseRules(files) {
    if (!window.PakbonRules) throw new Error('Regels-module niet geladen.');
    const all = { supplier: null, packing_slip_no: null, po_numbers: [], lines: [], files: [] };
    for (const f of files) {
      let r;
      if (/\.(xlsx|xlsm|xls)$/i.test(f.name)) {
        const wb = XLSX.read(new Uint8Array(await f.arrayBuffer()), { type: 'array', cellDates: true });
        r = PakbonRules.parseSheets(wb.SheetNames.map(n => ({ name: n, aoa: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '', raw: true }) })), f.name);
      } else if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) {
        await loadPdfJs();
        const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
        const pages = []; let chars = 0;
        for (let p = 1; p <= pdf.numPages; p++) {
          const tc = await (await pdf.getPage(p)).getTextContent();
          pages.push(tc.items.map(i => { chars += (i.str || '').trim().length; return { str: i.str, x: i.transform[4], y: i.transform[5], w: i.width }; }));
        }
        if (chars < 40 * pdf.numPages) throw new Error(f.name + ' is een scan (geen tekst in de PDF). Zonder AI kan die niet gelezen worden: vraag de leverancier om een digitale PDF of Excel, of kies bij ⚙️ de lokale AI.');
        r = PakbonRules.parsePdf(pages, f.name);
      } else throw new Error(f.name + ': zonder AI worden alleen digitale PDF\'s en Excel-bestanden gelezen (geen foto\'s).');
      all.files.push(`${f.name}: ${r.lines.length} regel(s)` + (r._rawLines > r.lines.length ? ` (${r._rawLines} samengevoegd)` : ''));
      if (!all.packing_slip_no && r.packing_slip_no) all.packing_slip_no = r.packing_slip_no;
      if (r.supplier && !all.supplier) { all.supplier = r.supplier; all.files[all.files.length - 1] += ` · leverancier herkend: ${r.supplier}`; }
      all.po_numbers.push(...r.po_numbers);
      all.lines.push(...r.lines);
    }
    all.lines = PakbonRules.mergeLines(all.lines);
    if (!all.supplier) all.supplier = files.map(f => f.name.replace(/\.[^.]+$/, '')).join(', ');
    return all;
  }

  async function callAI(images, hint) {
    const userText = 'Lees deze pakbon uit.' + (hint && hint.length ? ' Bekende IHC-PO-nummers in de itemlijst: ' + hint.join(', ') + '.' : '');
    // Productie: eigen API (Azure Function, managed identity) — geen sleutel in de browser
    if (window.PAKBON_API) {
      const r = await fetch(window.PAKBON_API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ images, hint }) });
      if (!r.ok) throw new Error('Pakbon-API gaf ' + r.status + ': ' + (await r.text()).slice(0, 200));
      return await r.json();
    }
    // Prototype: rechtstreeks naar Azure OpenAI met de eigen sleutel
    const c = cfg();
    if (!c.endpoint || !c.deployment || !c.key) throw new Error('Vul eerst bij ⚙️ Instellingen het Azure OpenAI-endpoint, de deployment en de sleutel in.');
    const url = c.endpoint.replace(/\/+$/, '') + '/openai/deployments/' + encodeURIComponent(c.deployment) +
      '/chat/completions?api-version=' + encodeURIComponent(c.apiVersion || '2024-10-21');
    const body = {
      messages: [{ role: 'system', content: PROMPT },
        { role: 'user', content: [{ type: 'text', text: userText }].concat(images.map(u => ({ type: 'image_url', image_url: { url: u, detail: 'high' } }))) }],
      temperature: 0, max_tokens: 6000, response_format: { type: 'json_object' },
    };
    let r;
    try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'api-key': c.key }, body: JSON.stringify(body) }); }
    catch (e) { throw new Error('Geen verbinding met Azure OpenAI (' + e.message + '). Controleer het endpoint; mogelijk blokkeert het netwerk of CORS dit — dan is de Azure Function-route nodig.'); }
    if (!r.ok) throw new Error('Azure OpenAI gaf ' + r.status + ': ' + (await r.text()).slice(0, 300));
    const j = await r.json();
    const txt = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if (!txt) throw new Error('Leeg antwoord van Azure OpenAI.');
    try { return JSON.parse(txt.replace(/^```(?:json)?\s*|\s*```$/g, '')); }
    catch (e) { throw new Error('Antwoord was geen geldige JSON.'); }
  }

  // ── Koppelen aan itemlijstregels ────────────────────────────────────────
  const tokens = s => new Set(String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(t => t.length > 2));
  function simil(a, b) { const A = tokens(a), B = tokens(b); if (!A.size || !B.size) return 0; let n = 0; A.forEach(t => { if (B.has(t)) n++; }); return n / Math.max(A.size, B.size); }
  function lrOf(cell) { const m = str(cell).replace(/^'/, '').match(/^-?(\d+)-(\d+)/); return m ? { l: m[1], r: m[2] } : null; }

  // Koppeling vraagt méér dan alleen dezelfde PO: gelijke Line-Release, gelijk
  // artikelnummer of een duidelijk gelijke omschrijving. Anders = extra item.
  function score(line, row) {
    let s = 0, strong = false; const c = row.cells;
    const poL = digits(line.po), poR = digits(c[COL.C]);
    if (poL && poR) { if (poL === poR) s += 4; else return -1; }          // andere PO = geen kandidaat
    const lr = lrOf(c[COL.D]);
    if (lr && line.po_line && digits(line.po_line) === lr.l) { s += 3; strong = true; if (!line.po_release || digits(line.po_release) === lr.r) s += 1; }
    const sc = str(line.supplier_code).toLowerCase(), rc = str(c[COL.I]).toLowerCase();
    if (sc && rc && (sc === rc || sc.replace(/\W/g, '') === rc.replace(/\W/g, ''))) { s += 4; strong = true; }
    const cl = str(line.component).toLowerCase(), cr = str(c[COL.H]).toLowerCase();
    if (cl && cr && (cl === cr || cl.startsWith(cr + '.') || cl.startsWith(cr + '-') || cr.startsWith(cl + '.'))) { s += 4; strong = true; }
    const sim = simil(line.description, c[COL.E]);
    s += 3 * sim; if (sim >= 0.6) strong = true;
    if (!strong) return -1;
    const q = num(line.quantity), rq = num(c[COL.F]);
    if (q != null && rq != null && q === rq) s += 0.5;
    return s;
  }

  function match(lines) {
    const rows = _valRows, pairs = [];
    lines.forEach((ln, li) => rows.forEach((row, ri) => { const s = score(ln, row); if (s >= 3) pairs.push({ li, ri, s }); }));
    pairs.sort((a, b) => b.s - a.s);
    const usedL = new Set(), usedR = new Set(), res = lines.map(() => null);
    pairs.forEach(p => { if (usedL.has(p.li) || usedR.has(p.ri)) return; usedL.add(p.li); usedR.add(p.ri); res[p.li] = p.ri; });
    // Tweede ronde: dezelfde component/regel in meerdere collo's → mag op een al gekoppelde regel
    pairs.forEach(p => { if (usedL.has(p.li) || p.s < 6) return; usedL.add(p.li); res[p.li] = p.ri; });
    return res;
  }
  // Beste "hoort bij"-regel voor een extra item: zelfde PO, meest gelijkende omschrijving
  function guessParent(ln) {
    let best = -1, bs = -1;
    _valRows.forEach((row, ri) => {
      if (row._pakbonNew != null) return;
      const poL = digits(ln.po), poR = digits(row.cells[COL.C]);
      let s = (poL && poL === poR) ? 2 : (poL ? -5 : 0);
      s += simil(ln.description, row.cells[COL.E]) * 3;
      if (s > bs) { bs = s; best = ri; }
    });
    return best;
  }

  // Welke kolom krijgt welk pakbonveld
  const FIELDS = [
    ['collo', 'R'], ['package_type', 'S'], ['length_cm', 'T'], ['width_cm', 'U'], ['height_cm', 'V'],
    ['gross_kg', 'X'], ['net_kg', 'Y'], ['hs_code', 'O'], ['country_of_origin', 'N'],
    ['serial_no', 'J'], ['supplier_code', 'I'], ['description', 'E'], ['quantity', 'F'], ['uom', 'G'], ['component', 'H'],
  ];
  const fmtVal = (k, v) => k === 'country_of_origin' ? str(v).toUpperCase().slice(0, 2) : k === 'hs_code' ? digits(v) : v;
  // Collo volgens leveranciersregel: Delivery ref 1320-110 + pallet 23 → 110-023
  function colloByRule(ln, row) {
    if (ln.collo_rule !== 'refPallet' || ln.pallet == null || COL.A == null) return null;
    const m = str(row.cells[COL.A]).match(/-(\d+)\s*$/);
    return m ? `${m[1]}-${String(ln.pallet).padStart(3, '0')}` : null;
  }
  function plannedFills(ln, row) {
    const f = [], diffs = [];
    const rc = colloByRule(ln, row);
    if (rc && COL.R != null) {
      const cur = str(row.cells[COL.R]);
      if (!cur) f.push(['R', rc]); else if (cur !== rc) diffs.push(`collo volgens regel ${rc} ≠ itemlijst ${cur}`);
    } else if (ln.collo_rule === 'refPallet' && ln.pallet != null) diffs.push(`pallet ${ln.pallet}: geen Delivery ref (kolom A) om de collo te maken`);
    FIELDS.forEach(([k, L]) => {
      const v = ln[k]; if (v == null || str(v) === '' || COL[L] == null) return;
      const cur = row.cells[COL[L]];
      if (cur == null || str(cur) === '') f.push([L, fmtVal(k, v)]);
      else if (k === 'quantity' && num(cur) !== num(v)) diffs.push(`aantal pakbon ${v} ≠ itemlijst ${cur}`);
    });
    return { f, diffs };
  }

  // ── Toepassen ───────────────────────────────────────────────────────────
  function apply(R) {
    let filled = 0, added = 0;
    const inserts = [];
    R.lines.forEach((ln, li) => {
      const ri = R.matchIdx[li];
      if (ri != null && R.useMatch[li]) {
        const row = _valRows[ri]; const { f } = plannedFills(ln, row);
        f.forEach(([L, v]) => { row.cells[COL[L]] = v; filled++; });
        if (f.length) row._edited = true;
        row._pakbon = R.slipNo || true;
      } else if (ri == null && R.add[li] && R.parent[li] >= 0) {
        inserts.push({ li, parent: R.parent[li] });
      }
    });
    // Extra items onder hun "hoort bij"-regel invoegen (van onder naar boven, zodat indexen kloppen)
    inserts.sort((a, b) => b.parent - a.parent || b.li - a.li);
    inserts.forEach(({ li, parent }) => {
      const ln = R.lines[li], p = _valRows[parent];
      const cells = new Array(Math.max(p.cells.length, COL.AH + 1)).fill('');
      ['A', 'B', 'C', 'K', 'L'].forEach(L => { if (COL[L] != null) cells[COL[L]] = p.cells[COL[L]] ?? ''; });
      if (COL.H != null) cells[COL.H] = p.cells[COL.H] ?? '';           // zelfde Unified ref. → rode + maakt een L-Part eronder
      FIELDS.forEach(([k, L]) => { if (ln[k] != null && str(ln[k]) !== '' && COL[L] != null) cells[COL[L]] = fmtVal(k, ln[k]); });
      const rc = colloByRule(ln, { cells }); if (rc && COL.R != null) cells[COL.R] = rc;
      // opmerking alleen in een bestaande opmerkingenkolom (niet in een kolom zonder kop)
      if (COL.AG != null && typeof _valHeaders !== 'undefined' && String(_valHeaders[COL.AG] ?? '').trim()) cells[COL.AG] = `Pakbon ${R.slipNo || ''} — extra item bij regel ${parent + 1}${str(p.cells[COL.D]) ? ' (' + str(p.cells[COL.D]) + ')' : ''}`.replace('  ', ' ');
      // dit wordt een L-Part onder de regel waar het bij hoort: geen eigen item
      if (COL.D != null) cells[COL.D] = '';
      _valRows.splice(parent + 1, 0, { cells, errors: {}, warnings: {}, computed: {}, _edited: true, _pakbonNew: parent, _pakbon: R.slipNo || true });
      added++;
    });
    if (added) window._valRowsInserted = true;                         // export herschrijft dan het hele blad
    return { filled, added };
  }

  // ── Venster ─────────────────────────────────────────────────────────────
  let R = null;
  function ensureModal() {
    if (document.getElementById('pb-modal')) return;
    const css = document.createElement('style');
    css.textContent = `
#pb-ov{position:fixed;inset:0;background:rgba(5,12,24,.7);z-index:9000;display:none}
#pb-modal{position:fixed;top:calc(var(--ihc-nav-h,52px) + 2vh);left:4vw;right:4vw;bottom:3vh;z-index:9001;background:var(--navy,#0A1628);border:1px solid var(--steel,#1e3a6e);border-radius:8px;display:none;flex-direction:column;color:#e8edf5}
#pb-ov.on,#pb-modal.on{display:flex}
#pb-modal .pb-head{display:flex;align-items:center;gap:.7rem;padding:.8rem 1rem;border-bottom:1px solid var(--steel,#1e3a6e);flex-wrap:wrap}
#pb-modal h3{margin:0;font-size:1rem;flex:1}
#pb-modal .pb-body{flex:1;overflow:auto;padding:1rem}
#pb-modal .pb-btn{border:1px solid var(--steel,#1e3a6e);background:#0F2040;color:#e8edf5;border-radius:6px;padding:.45rem .8rem;cursor:pointer;font:inherit;font-size:.8rem}
#pb-modal .pb-btn:hover{border-color:#00B4D8}
#pb-modal .pb-btn.pri{background:#D91F2C;border-color:#D91F2C}
#pb-modal .pb-btn:disabled{opacity:.45;cursor:default}
#pb-modal .pb-x{background:none;border:none;color:#8FA3BF;font-size:1.3rem;cursor:pointer}
#pb-modal .pb-dz{border:1.5px dashed #1e3a6e;border-radius:8px;padding:1.4rem;text-align:center;cursor:pointer;color:#8FA3BF}
#pb-modal .pb-dz.drag{border-color:#00B4D8;color:#00B4D8}
#pb-modal .pb-set{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:.6rem;margin:.6rem 0 1rem;padding:.8rem;border:1px solid #1e3a6e;border-radius:6px}
#pb-modal .pb-set label{display:flex;flex-direction:column;gap:.25rem;font-size:.72rem;color:#8FA3BF}
#pb-modal input[type=text],#pb-modal input[type=password],#pb-modal select{padding:.4rem .5rem;border-radius:5px;border:1px solid #1e3a6e;background:#0F2040;color:#e8edf5;font:inherit;font-size:.8rem}
#pb-modal table{width:100%;border-collapse:collapse;font-size:.75rem;margin-top:.6rem}
#pb-modal th{text-align:left;padding:.4rem;border-bottom:2px solid #1e3a6e;color:#8FA3BF;white-space:nowrap}
#pb-modal td{padding:.4rem;border-bottom:1px solid #1e3a6e;vertical-align:top}
#pb-modal .ok{color:#4ade80}.pb-warn{color:#fbbf24}.pb-new{color:#00B4D8}
#pb-modal .pb-fill{font-family:var(--mono,monospace);font-size:.68rem;color:#a0b0c8}
#pb-msg{padding:.5rem 1rem;font-size:.78rem;color:#8FA3BF;border-top:1px solid #1e3a6e;min-height:1.2em}
.val-row-pakbon>td{box-shadow:inset 0 1px 0 rgba(0,180,216,.35)}
.val-row-pakbon>td:first-child{box-shadow:inset 3px 0 0 #00B4D8}`;
    document.head.appendChild(css);
    const ov = document.createElement('div'); ov.id = 'pb-ov';
    const md = document.createElement('div'); md.id = 'pb-modal';
    md.innerHTML = `<div class="pb-head"><h3>📦 Pakbon uitlezen met AI</h3>
        <button class="pb-btn" id="pb-settings-btn">⚙️ Instellingen</button>
        <button class="pb-btn pri" id="pb-apply" disabled>✓ Toepassen in de itemlijst</button>
        <button class="pb-x" id="pb-close" title="Sluiten (Esc)">✕</button></div>
      <div class="pb-body">
        <div class="pb-set" id="pb-set" style="display:none">
          <label style="grid-column:1/-1">AI-engine<select id="pb-provider">
            <option value="rules">Zonder AI — herkenning op regels (digitale PDF + Excel)</option>
            <option value="local">Lokale AI op deze pc (Ollama) — ook voor scans</option>
            <option value="azure">Azure OpenAI (IHC-tenant)</option></select></label>
          <label data-p="local">Adres lokale AI<input type="text" id="pb-localurl" placeholder="http://localhost:11434"></label>
          <label data-p="local">Model (vision)<input type="text" id="pb-localmodel" placeholder="qwen3-vl:8b"></label>
          <label data-p="local" style="flex-direction:row;align-items:center;gap:.4rem"><input type="checkbox" id="pb-localtext" checked> Digitale PDF: alleen de tekst sturen (veel sneller)</label>
          <div data-p="local" style="grid-column:1/-1;font-size:.7rem;color:#8FA3BF;line-height:1.5">
            Eenmalig: installeer Ollama (gratis, ollama.com) → <code>ollama pull qwen3-vl:8b</code> →
            sta deze site toe: Windows-omgevingsvariabele <code>OLLAMA_ORIGINS</code> = <code>${esc(location.origin)}</code> en start Ollama opnieuw.
            Vraagt de browser of de site het lokale netwerk mag gebruiken: kies Toestaan.</div>
          <label data-p="azure">Azure OpenAI-endpoint<input type="text" id="pb-endpoint" placeholder="https://<naam>.openai.azure.com"></label>
          <label data-p="azure">Deployment (vision-model, bv. gpt-4o)<input type="text" id="pb-deployment" placeholder="gpt-4o"></label>
          <label data-p="azure">API-versie<input type="text" id="pb-apiversion" placeholder="2024-10-21"></label>
          <label data-p="azure">Sleutel (alleen in deze browser bewaard)<input type="password" id="pb-key" autocomplete="off"></label>
          <div data-p="azure" style="grid-column:1/-1;font-size:.7rem;color:#8FA3BF">Azure: de sleutel blijft in deze browser; de pakbon blijft binnen de IHC-tenant. Voor productie gaat dit via een Azure Function met managed identity — dan is hier niets in te vullen.</div>
        </div>
        <div class="pb-dz" id="pb-dz">📄 Sleep de pakbon/paklijst hierheen (PDF of Excel; foto's alleen met AI — meerdere bestanden mag) of klik om te kiezen
          <input type="file" id="pb-file" accept=".pdf,.xlsx,.xlsm,.xls,image/*" multiple hidden></div>
        <div id="pb-result"></div>
      </div><div id="pb-msg"></div>`;
    document.body.appendChild(ov); document.body.appendChild(md);
    const close = () => { ov.classList.remove('on'); md.classList.remove('on'); };
    ov.onclick = close; md.querySelector('#pb-close').onclick = close;
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && md.classList.contains('on')) close(); });
    const set = md.querySelector('#pb-set');
    md.querySelector('#pb-settings-btn').onclick = () => { set.style.display = set.style.display === 'none' ? 'grid' : 'none'; };
    if (window.PAKBON_API) md.querySelector('#pb-settings-btn').style.display = 'none';
    const c = cfg();
    [['pb-endpoint', 'endpoint'], ['pb-deployment', 'deployment'], ['pb-apiversion', 'apiVersion'], ['pb-key', 'key'],
     ['pb-localurl', 'localUrl'], ['pb-localmodel', 'localModel']].forEach(([id, k]) => {
      const el = md.querySelector('#' + id); el.value = c[k] || ''; el.onchange = () => { const n = cfg(); n[k] = el.value.trim(); saveCfg(n); };
    });
    const prov = md.querySelector('#pb-provider');
    const showProv = () => md.querySelectorAll('#pb-set [data-p]').forEach(l => { l.style.display = l.dataset.p === prov.value ? '' : 'none'; });
    prov.value = ['azure', 'local'].includes(c.provider) ? c.provider : 'rules'; showProv();
    const lt = md.querySelector('#pb-localtext'); lt.checked = c.localTextFirst !== false;
    lt.onchange = () => { const n = cfg(); n.localTextFirst = lt.checked; saveCfg(n); };
    prov.onchange = () => { const n = cfg(); n.provider = prov.value; saveCfg(n); showProv(); };
    const dz = md.querySelector('#pb-dz'), fi = md.querySelector('#pb-file');
    dz.onclick = e => { if (e.target === dz) fi.click(); };
    fi.onchange = () => { if (fi.files.length) run([...fi.files]); fi.value = ''; };
    ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('drag'); }));
    ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('drag'); }));
    dz.addEventListener('drop', e => { if (e.dataTransfer.files.length) run([...e.dataTransfer.files]); });
    md.querySelector('#pb-apply').onclick = () => {
      if (!R) return;
      const { filled, added } = apply(R);
      close();
      if (typeof runValidation === 'function') runValidation();
      setTimeout(() => alert(`Pakbon ${R.slipNo || ''} verwerkt: ${filled} veld(en) aangevuld${added ? `, ${added} extra item(s) toegevoegd onder de regel waar ze bij horen (blauwe markering) — maak er met de rode + een L-Part van` : ''}.`), 50);
    };

  }
  const msg = t => { const el = document.getElementById('pb-msg'); if (el) el.textContent = t; };

  async function run(files) {
    const res = document.getElementById('pb-result'); res.innerHTML = '';
    document.getElementById('pb-apply').disabled = true;
    try {
      const pos = [...new Set(_valRows.map(r => digits(r.cells[COL.C])).filter(Boolean))].slice(0, 30);
      let data;
      const isXls = f => /\.(xlsx|xlsm|xls)$/i.test(f.name);
      if ((cfg().provider || 'rules') === 'rules' || files.every(isXls)) {
        msg('Pakbon uitlezen zonder AI (herkenning op regels, alles blijft in de browser)…');
        data = await parseRules(files);
      } else if (!window.PAKBON_API && cfg().provider === 'local') {
        const t0 = Date.now();
        msg(`Lokale AI (${cfg().localModel || 'qwen3-vl:8b'}) leest de pakbon op deze pc — dat kan een paar minuten duren…`);
        const tick = setInterval(() => msg(`Lokale AI is bezig… ${Math.round((Date.now() - t0) / 1000)} s (er gaat niets naar buiten)`), 1000);
        try { data = await callLocal(files, pos); } finally { clearInterval(tick); }
      } else {
        msg('Pakbon omzetten naar afbeeldingen…');
        const { images, pages } = await filesToImages(files);
        msg(`${images.length} pagina('s) naar Azure OpenAI gestuurd — uitlezen…${pages > MAX_PAGES ? ` (alleen de eerste ${MAX_PAGES} van ${pages})` : ''}`);
        data = await callAI(images, pos);
      }
      const lines = Array.isArray(data && data.lines) ? data.lines : [];
      if (!lines.length) throw new Error('Er zijn geen regels op de pakbon herkend.');
      const matchIdx = match(lines);
      R = { slipNo: str(data.packing_slip_no), supplier: str(data.supplier), lines, matchIdx,
            useMatch: lines.map(() => true), add: lines.map(() => true), parent: lines.map((ln, i) => matchIdx[i] == null ? guessParent(ln) : -1) };
      renderResult();
      const nMatch = matchIdx.filter(x => x != null).length;
      msg(`${lines.length} pakbonregel(s) gelezen${data.files ? ' (' + data.files.join(' · ') + ')' : ''} · ${nMatch} gekoppeld aan de itemlijst · ${lines.length - nMatch} extra. Controleer en klik op Toepassen.`);
      document.getElementById('pb-apply').disabled = false;
    } catch (e) { msg('⚠️ ' + e.message); }
  }

  const hdrName = L => { const h = typeof _valHeaders !== 'undefined' ? String(_valHeaders[COL[L]] ?? '').replace(/\s+/g, ' ').trim() : ''; return h || L; };
  function rowLabel(ri) {
    const c = _valRows[ri].cells;
    return `${ri + 1}: ${str(c[COL.C])} ${str(c[COL.D])} — ${str(c[COL.E]).slice(0, 45)}`;
  }
  function renderResult() {
    const res = document.getElementById('pb-result');
    const opts = sel => _valRows.map((r, ri) => r._pakbonNew != null ? '' : `<option value="${ri}" ${ri === sel ? 'selected' : ''}>${esc(rowLabel(ri))}</option>`).join('');
    res.innerHTML = `<div style="margin:.9rem 0 .3rem;font-size:.85rem"><b>${esc(R.supplier || 'Leverancier onbekend')}</b> · pakbon <b>${esc(R.slipNo || '—')}</b></div>
      <table><thead><tr><th>#</th><th>Pakbonregel</th><th>Koppeling in de itemlijst</th><th>Wordt aangevuld</th></tr></thead><tbody>` +
      R.lines.map((ln, li) => {
        const ri = R.matchIdx[li];
        const desc = `<div>${esc(ln.description || '—')}</div><div class="pb-fill">PO ${esc(ln.po || '?')}${ln.po_line ? ' · pos ' + esc(ln.po_line) + (ln.po_release ? '-' + esc(ln.po_release) : '') : ''} · ${esc(ln.quantity ?? '?')} ${esc(ln.uom || '')}${ln.supplier_code ? ' · ' + esc(ln.supplier_code) : ''}${ln.collo ? ' · collo ' + esc(ln.collo) : ''}${ln.pallet ? ' · pallet ' + esc(ln.pallet) : ''}</div>`;
        if (ri != null) {
          const { f, diffs } = plannedFills(ln, _valRows[ri]);
          return `<tr><td>${li + 1}</td><td>${desc}</td><td><label><input type="checkbox" data-use="${li}" ${R.useMatch[li] ? 'checked' : ''}> <span class="ok">✓</span> regel ${esc(rowLabel(ri))}</label></td>
            <td class="pb-fill">${f.length ? f.map(([L, v]) => `${esc(hdrName(L))}: ${esc(v)}`).join(' · ') : '<span style="opacity:.6">niets leeg om aan te vullen</span>'}${diffs.length ? `<div class="pb-warn">⚠️ ${esc(diffs.join('; '))}</div>` : ''}</td></tr>`;
        }
        return `<tr><td>${li + 1}</td><td>${desc}</td><td><label class="pb-new"><input type="checkbox" data-add="${li}" ${R.add[li] ? 'checked' : ''}> ➕ Extra item — toevoegen onder:</label>
          <select data-parent="${li}" style="margin-top:.3rem;max-width:420px">${opts(R.parent[li])}</select></td>
          <td class="pb-fill">nieuwe regel met dezelfde PO en Unified ref.; daarna met de rode + een L-Part maken</td></tr>`;
      }).join('') + `</tbody></table>`;
    res.querySelectorAll('[data-use]').forEach(cb => cb.onchange = () => { R.useMatch[+cb.dataset.use] = cb.checked; });
    res.querySelectorAll('[data-add]').forEach(cb => cb.onchange = () => { R.add[+cb.dataset.add] = cb.checked; });
    res.querySelectorAll('[data-parent]').forEach(s => s.onchange = () => { R.parent[+s.dataset.parent] = +s.value; });
  }

  function open() {
    if (typeof _valRows === 'undefined' || !_valRows.length) { alert('Laad eerst een itemlijst.'); return; }
    ensureModal();
    document.getElementById('pb-ov').classList.add('on');
    document.getElementById('pb-modal').classList.add('on');
    const c = cfg();
    msg(window.PAKBON_API ? 'Koppeling via de Pakbon-API.'
      : (c.provider || 'rules') === 'rules' ? 'Zonder AI: herkenning op regels — digitale PDF en Excel, alles blijft in de browser.'
      : c.provider === 'local' ? `Lokale AI op deze pc (${c.localModel || 'qwen3-vl:8b'} via ${c.localUrl || 'http://localhost:11434'}) — er gaat niets naar buiten.`
      : (c.endpoint ? 'Azure OpenAI (IHC-tenant): ' + c.endpoint : 'Vul de Azure OpenAI-instellingen in.'));
  }

  window.ValPakbon = { open, match, score, apply, callAI, _setResult: r => { R = r; } };
})();
