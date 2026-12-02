// ── Holland/Smit integration — Cubage → itemlijst ──────────────────────────
// Leest een IHC Smit "Quick Report Project Shipment Cubage" en zet die om naar
// een itemlijst in de standaard template (zelfde writer als de Template-Generator).
//
// Koppeling per cubage-regel:
//   Customer PO no  → Order No in de bedrijfsbrede lijst (IHC PO)
//   Part No         → Part No op die PO
//   URC('s) tussen haakjes in de omschrijving → Unified Reference Code = juiste PO-regel
// Meerdere URC's in één regel → gesplitst (aantal gelijk verdeeld).
// Dezelfde PO-regel in dezelfde collo → samengevoegd (aantal opgeteld).
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const trim = v => String(v == null ? '' : v).trim();
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const intStr = v => { const t = trim(v); if (t === '') return ''; const n = Number(t); return isFinite(n) && Math.round(n) === n ? String(n) : t; };
  const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : null; };

  // ── tabs ──
  document.querySelectorAll('.pv-tab').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.pv-tab').forEach(x => x.classList.toggle('active', x === b));
    $('tab-vergelijker').hidden = b.dataset.tab !== 'vergelijker';
    $('tab-cubage').hidden = b.dataset.tab !== 'cubage';
    try { history.replaceState(null, '', '#' + b.dataset.tab); } catch (e) {}
  }));
  if (location.hash === '#cubage') { const t = document.querySelector('.pv-tab[data-tab="cubage"]'); if (t) t.click(); }

  // ── land: naam → ISO-code (NETHERLANDS → NL) ──
  const COUNTRY = (() => {
    const m = {}; try {
      const dn = new Intl.DisplayNames(['en'], { type: 'region' }); const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      for (const a of A) for (const b of A) { const c = a + b; let n; try { n = dn.of(c); } catch (e) { continue; } if (n && n !== c) m[n.toUpperCase()] = c; }
    } catch (e) {}
    Object.assign(m, { 'UNITED STATES OF AMERICA': 'US', 'USA': 'US', 'UK': 'GB', 'GREAT BRITAIN': 'GB', 'KOREA, REPUBLIC OF': 'KR', 'SOUTH KOREA': 'KR', 'CZECH REPUBLIC': 'CZ', 'HOLLAND': 'NL', 'NEDERLAND': 'NL', 'DUITSLAND': 'DE' });
    return m;
  })();
  const coo = v => { const t = trim(v).toUpperCase(); if (!t) return ''; if (/^[A-Z]{2}$/.test(t)) return t; return COUNTRY[t] || trim(v); };

  // ── verpakking → keuzelijst template (Master!D) ──
  const PACK = { 'BOX': 'Case', 'CASE': 'Case', 'WOODEN BOX': 'Case', 'NON-PACKAGED GOODS': 'Loose', 'LOOSE': 'Loose', 'UNPACKED': 'Loose',
    'PALLET': 'Pallet', 'CRATE': 'Crate', 'CARTON': 'Carton', 'SKID': 'Skid', 'REEL': 'Reel', 'BUNDLE': 'Bundle', 'BAG': 'Bag' };
  const pack = v => { const t = trim(v); return t ? (PACK[t.toUpperCase()] || t) : ''; };

  const URC_RE = /\b\d{4,5}-\d{3}(?:\.\d{2})?\b/g;
  let exp = null, rules = null, out = [], meta = {};

  async function ensureData() {
    if (!exp) {
      const raw = await ExpeditingData.loadRaw({ related: true });
      exp = new Map();   // Order No → regels
      (raw ? raw.rows : []).forEach(r => { const k = intStr(r['Order No']); if (!k) return; (exp.get(k) || exp.set(k, []).get(k)).push(r); });
    }
    if (!rules) { try { rules = await InspectionRules.loadRules(); } catch (e) { rules = []; } }
  }

  // ── cubage inlezen ──
  function readFile(file) {
    $('cb-src').textContent = 'Inlezen…';
    const fr = new FileReader();
    fr.onload = async ev => {
      try {
        await ensureData();
        const wb = XLSX.read(new Uint8Array(ev.target.result), { type: 'array', cellDates: true });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
        const hi = aoa.findIndex(r => (r || []).some(c => trim(c) === 'Handling Unit ID') && (r || []).some(c => trim(c) === 'Part No'));
        if (hi < 0) throw new Error('kolommen "Handling Unit ID" en "Part No" niet gevonden — is dit een cubage-lijst?');
        const H = aoa[hi].map(trim), ix = n => H.indexOf(n);
        const g = (row, n) => { const i = ix(n); return i >= 0 ? row[i] : null; };
        const src = aoa.slice(hi + 1).filter(r => r && trim(g(r, 'Part No')));
        meta = { file: file.name, rows: src.length, shipments: [...new Set(src.map(r => intStr(g(r, 'Shipment ID'))).filter(Boolean))] };
        convert(src, g);
        $('cb-src').textContent = `${file.name} · ${src.length} cubage-regels · zending(en) ${meta.shipments.join(', ')}`;
        $('cb-result').hidden = false;
        render();
      } catch (e) { $('cb-src').textContent = 'Fout: ' + e.message; }
    };
    fr.readAsArrayBuffer(file);
  }

  function convert(src, g) {
    const rowsOut = []; const firstOfHU = new Set();
    src.forEach(r => {
      const po = intStr(g(r, 'Customer PO no')), part = intStr(g(r, 'Part No')), desc = trim(g(r, 'Description'));
      const hu = intStr(g(r, 'Handling Unit ID')), qty = num(g(r, 'Quantity')) || 0;
      const urcs = desc.match(URC_RE) || [];
      const cubItem = trim(g(r, 'Item')).replace(/^'/, '');
      const cands = (exp.get(po) || []).filter(e => intStr(e['Part No']) === part);
      const pieces = urcs.length > 1 ? urcs.map(u => ({ urc: u, qty: qty / urcs.length })) : [{ urc: urcs[0] || '', qty }];
      pieces.forEach(pc => {
        const warn = [];
        let e = null;
        if (!exp.has(po)) warn.push(`PO ${po || '(leeg)'} niet in de bedrijfsbrede lijst (mogelijk volledig ontvangen/gesloten)`);
        else if (!cands.length) warn.push(`Part No ${part} staat niet (meer) als open regel op PO ${po} — mogelijk al ontvangen/gesloten`);
        else {
          const byUrc = pc.urc ? cands.filter(c => trim(c['Unified Reference Code']) === pc.urc) : [];
          if (byUrc.length === 1) e = byUrc[0];
          else if (cands.length === 1) { e = cands[0]; if (pc.urc && trim(e['Unified Reference Code']) && trim(e['Unified Reference Code']) !== pc.urc) warn.push(`URC ${pc.urc} wijkt af van PO-regel (${trim(e['Unified Reference Code'])})`); }
          else warn.push(`${cands.length} PO-regels met Part No ${part}${pc.urc ? '; URC ' + pc.urc + ' niet eenduidig' : '; geen URC in omschrijving'} — kies handmatig`);
        }
        let item = e ? `-${trim(e['Line No'])}-${trim(e['Release No'])}` : '';
        // Geen open PO-regel gevonden: Item uit de cubage-lijst zelf overnemen (indien ingevuld)
        const poRows = exp.get(po) || [];
        if (!e && cubItem) {
          const ci = cubItem.startsWith('-') ? cubItem : '-' + cubItem;
          const other = poRows.find(x => `-${trim(x['Line No'])}-${trim(x['Release No'])}` === ci);
          if (other && intStr(other['Part No']) !== part) warn.push(`Cubage-lijst noemt item ${ci}, maar die PO-regel heeft Part No ${intStr(other['Part No'])} — niet overgenomen`);
          else { item = ci; warn.push(`Item ${ci} overgenomen uit de cubage-lijst — niet te controleren`); }
        }
        if (e && cubItem && cubItem !== item) warn.push(`Cubage-lijst noemt item ${cubItem}; volgens PO/Part No/URC is het ${item}`);
        if (pc.qty !== Math.round(pc.qty)) warn.push(`aantal ${qty} niet gelijk te verdelen over ${urcs.length} URC's`);
        const first = hu && !firstOfHU.has(hu); if (hu) firstOfHU.add(hu);
        const C = r2 => trim(g(r, r2));
        rowsOut.push({
          delivery: intStr(g(r, 'Shipment ID')), project: e ? trim(e['Sub Project ID']) : (poRows[0] ? trim(poRows[0]['Sub Project ID']) : ''), po, item, part,
          desc: e ? trim(e['Description']) : desc.replace(/\s*\([^)]*\)\s*$/, ''), qty: pc.qty,
          uom: TemplateGenerator.normUom(C('UoM')) || 'Piece(s)',
          mark: pc.urc || (e ? trim(e['Unified Reference Code']) : ''),
          supplier: C('Sender') || (e ? trim(e['Supplier Name']) : ''),
          coo: coo(C('Country of Origin')) || (e ? coo(e['Country of Origin']) : ''),
          hs: intStr(g(r, 'HS code')) || (e ? intStr(e['Customs Stat No']) : ''),
          value: num(g(r, 'Value per UoM')) || '', total: num(g(r, 'Amount')) || '',
          hu, packaging: first ? pack(C('Type Description')) : '',
          L: first ? num(g(r, 'Depth')) : null, W: first ? num(g(r, 'Width')) : null, H: first ? num(g(r, 'Height')) : null,
          gross: first ? num(g(r, 'Manual Gross Weight')) : null, net: first ? num(g(r, 'Manual Net Weight')) : null,
          warn,
        });
      });
    });
    // samenvoegen: zelfde PO-regel + zelfde collo
    const merged = [], key = new Map();
    rowsOut.forEach(o => {
      const k = o.item ? [o.po, o.item, o.hu].join('|') : null;
      if (k && key.has(k)) { const m = key.get(k); m.qty += o.qty; m.warn = [...new Set(m.warn.concat(o.warn))]; m.merged = (m.merged || 1) + 1; return; }
      if (k) key.set(k, o); merged.push(o);
    });
    // inspectieniveau uit de risicoprofilering (shared/inspection-rules.json)
    merged.forEach(o => { const hit = InspectionRules.lookup(rules, o.project, o.mark, o.supplier); o.insp = hit ? hit.level : ''; });
    out = merged;
  }

  function render() {
    const onlyW = $('cb-onlywarn').checked;
    const list = out.filter(o => !onlyW || o.warn.length);
    const nW = out.filter(o => o.warn.length).length, colli = new Set(out.map(o => o.hu).filter(Boolean)).size;
    $('cb-sum').innerHTML = `<b>${out.length}</b> itemregels · <b>${colli}</b> colli · <b>${out.filter(o => o.item).length}</b> gekoppeld aan een PO-regel · ` +
      (nW ? `<b style="color:var(--pv-bad)">${nW}</b> met een melding — controleer die eerst` : 'geen meldingen');
    const dims = o => (o.L || o.W || o.H) ? `${o.L ?? '?'}×${o.W ?? '?'}×${o.H ?? '?'}` : '';
    $('cb-tbody').innerHTML = list.map(o => `<tr>
      <td>${esc(o.delivery)}</td><td>${esc(o.project)}</td><td>${esc(o.po)}</td><td class="pv-strong">${esc(o.item) || '<span class="pv-muted">—</span>'}</td>
      <td title="${esc(o.desc)}">${esc(o.desc)}</td><td class="pv-num">${o.qty}</td><td>${esc(o.mark)}</td><td>${esc(o.part)}</td>
      <td>${esc(o.coo)}</td><td>${esc(o.hs)}</td><td>${esc(o.hu)}</td><td>${esc(o.packaging)}</td><td>${dims(o)}</td>
      <td class="pv-num">${o.gross ?? ''}</td><td class="pv-num">${o.net ?? ''}</td><td>${esc(o.insp)}</td>
      <td class="${o.warn.length ? 'cb-warn' : 'cb-ok'}">${o.warn.length ? o.warn.map(esc).join('<br>') : '✓'}${o.merged ? `<br><span class="pv-muted">${o.merged} cubage-regels samengevoegd</span>` : ''}</td></tr>`).join('');
  }

  async function download() {
    const s = v => v == null || v === '' ? '' : String(v);
    const rows = out.map(o => {
      const r = {}; TemplateGenerator.IL_COLS.forEach(h => r[h] = '');
      Object.assign(r, {
        'Delivery ref.': o.delivery, 'Project': o.project, 'IHC PO': o.po, 'Item': o.item ? `'${o.item}` : '', 'Item description': o.desc,
        'Quantity': s(o.qty), 'Unit of measure': o.uom, 'Component (Mark/Label)': o.mark, 'Serial number': /ihc/i.test(o.supplier) ? o.part : '',
        'Supplier': o.supplier, 'Country of origin': o.coo, 'Hs-code': o.hs, 'Value pc (EUR)': s(o.value), 'Value total': s(o.total),
        'Collo': o.hu, 'Type of packaging': o.packaging, 'Length cm': s(o.L), 'Width cm': s(o.W), 'Height cm': s(o.H),
        'Weight gross (collo)': s(o.gross), 'Weight nett (collo)': s(o.net), 'Inspection Level': o.insp,
      });
      return r;
    });
    const b64 = await TemplateXlsxWriter.buildFilledTemplate(TemplateGenerator.IL_COLS, rows);
    const bin = atob(b64), buf = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    const proj = [...new Set(out.map(o => o.project).filter(Boolean))].join('-') || 'project';
    const sup = (out[0] && out[0].supplier || 'leverancier').replace(/\s+(BV|B\.V\.)$/i, '').replace(/[^\w-]+/g, '_');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `${proj}-${sup}_ITEMLIJST_${meta.shipments.join('-')}.xlsx`;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  const dz = $('cb-drop'), fi = $('cb-file');
  dz.onclick = () => fi.click();
  fi.onchange = e => { if (e.target.files[0]) readFile(e.target.files[0]); };
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('drag'); }));
  dz.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) readFile(f); });
  $('cb-onlywarn').onchange = render;
  $('cb-download').onclick = () => download().catch(e => alert('Itemlijst maken mislukt: ' + e.message));
})();
