// ═══════════════════════════════════════════════════════════════════════════
// Logistic Portal ↔ centrale gecombineerde moederlijst
// ───────────────────────────────────────────────────────────────────────────
// • Laadt shared/moederlijst-data.json (Admin → wekelijkse upload) automatisch
//   als er nog geen eigen moederlijst is geladen. Eigen upload gaat altijd voor.
// • Projectfilter (kolom "Project #"): kies één of meer projecten; geen keuze =
//   alle projecten. Werkt ook op een zelf geüploade lijst met meerdere projecten.
//   Keuze wordt onthouden in deze browser.
// ═══════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  const SEL_KEY = 'ihcLpProjects';
  const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const MF = () => { try { return (typeof moederFile !== 'undefined') ? moederFile : null; } catch (e) { return null; } };

  let projKey = null, selected = new Set(), centralMeta = null;
  try { selected = new Set(JSON.parse(localStorage.getItem(SEL_KEY) || '[]')); } catch (e) {}

  function detectKey(rows) {
    const hs = rows && rows[0] ? Object.keys(rows[0]) : [];
    return (window.MoederData && MoederData.projectKey) ? MoederData.projectKey(hs)
      : hs.find(h => norm(h).startsWith('project')) || null;
  }
  const projOf = r => String(r[projKey] ?? '').trim().toUpperCase();

  // ── Paneel onder de dropzone ────────────────────────────────────────────
  function ensurePanel() {
    let p = document.getElementById('lp-proj');
    if (p) return p;
    const css = document.createElement('style');
    css.textContent = `
#lp-proj{margin-top:.6rem;padding:.55rem .65rem;border:1px solid var(--steel,#1e3a6e);border-radius:3px;background:rgba(0,180,216,.04);display:none}
#lp-proj.on{display:block}
#lp-proj .lpp-head{font-family:var(--mono,monospace);font-size:.6rem;color:var(--teal,#00B4D8);text-transform:uppercase;letter-spacing:.06em;font-weight:600;margin-bottom:.35rem}
#lp-proj .lpp-src{font-family:var(--mono,monospace);font-size:.6rem;color:var(--muted,#8FA3BF);margin-bottom:.4rem;line-height:1.4}
#lp-proj .lpp-list{display:flex;flex-direction:column;gap:.18rem;max-height:210px;overflow:auto}
#lp-proj label{display:flex;align-items:center;gap:.4rem;font-family:var(--mono,monospace);font-size:.68rem;cursor:pointer;white-space:nowrap}
#lp-proj label b{color:var(--teal,#00B4D8)}
#lp-proj label .n{margin-left:auto;opacity:.55;font-size:.6rem}
#lp-proj input{accent-color:var(--teal,#00B4D8)}`;
    document.head.appendChild(css);
    p = document.createElement('div'); p.id = 'lp-proj';
    const dz = document.getElementById('dz-moeder');
    dz.parentNode.insertBefore(p, dz.nextSibling);
    return p;
  }

  function renderPanel() {
    const m = MF(), p = ensurePanel();
    if (!m || !m.allData || !projKey) { p.classList.remove('on'); return; }
    const cnt = new Map();
    m.allData.forEach(r => { const k = projOf(r) || '(leeg)'; cnt.set(k, (cnt.get(k) || 0) + 1); });
    if (cnt.size < 2) { p.classList.remove('on'); return; }       // één project: geen filter nodig
    const list = [...cnt.entries()].sort((a, b) => a[0].localeCompare(b[0], 'nl', { numeric: true }));
    const src = m.central
      ? `📒 Centrale moederlijst${centralMeta && centralMeta.uploaded ? ' · geüpload ' + new Date(centralMeta.uploaded).toLocaleDateString('nl-NL') : ''}<br>Upload hierboven een eigen bestand om te vervangen`
      : `📒 ${esc(m.name)} bevat ${cnt.size} projecten`;
    p.innerHTML = `<div class="lpp-head">Project — filter op Project #</div><div class="lpp-src">${src}</div>
      <div class="lpp-list"><label><input type="checkbox" data-all ${selected.size ? '' : 'checked'}><b>Alle projecten</b><span class="n">${m.allData.length}</span></label>` +
      list.map(([k, n]) => `<label><input type="checkbox" data-p="${esc(k)}" ${selected.has(k) ? 'checked' : ''}>${esc(k)}<span class="n">${n}</span></label>`).join('') + `</div>`;
    p.classList.add('on');
    p.querySelector('[data-all]').onchange = () => { selected = new Set(); apply(); };
    p.querySelectorAll('[data-p]').forEach(cb => cb.onchange = () => {
      cb.checked ? selected.add(cb.dataset.p) : selected.delete(cb.dataset.p); apply();
    });
  }

  // ── Filter toepassen en alle tabbladen bijwerken ────────────────────────
  function apply(silent) {
    const m = MF();
    if (!m || !m.allData) return;
    try { localStorage.setItem(SEL_KEY, JSON.stringify([...selected])); } catch (e) {}
    // alleen projecten die in deze lijst bestaan tellen mee
    const present = new Set(m.allData.map(r => projOf(r) || '(leeg)'));
    const sel = [...selected].filter(s => present.has(s));
    m.data = !projKey || !sel.length ? m.allData : m.allData.filter(r => sel.includes(projOf(r) || '(leeg)'));
    m.ciplData = null;
    allRows = buildAllRows(m.data);
    const fn = document.getElementById('fn-moeder');
    if (fn) { fn.style.display = 'block'; fn.textContent = (m.central ? 'Centrale moederlijst: ' : '') + `${m.name}${m.sheet ? ` — blad: "${m.sheet}"` : ''} · ${m.data.length} van ${m.allData.length} regels`; }
    if (typeof setStatus === 'function') setStatus(`${m.data.length} rijen geladen${sel.length ? ' · project ' + sel.join(', ') : ''}`);
    renderPanel();
    if (silent) return;
    try { if (typeof renderLegplan === 'function') renderLegplan(); } catch (e) { console.error(e); }
    try { if (document.getElementById('cipl-wrap')?.classList.contains('visible') && typeof renderCIPL === 'function') renderCIPL(); } catch (e) { console.error(e); }
    try { if (document.getElementById('track-wrap')?.classList.contains('visible') && window.ShipTrack) ShipTrack.show(); } catch (e) { console.error(e); }
  }

  // Na elke (eigen) upload: volledige lijst bewaren en filter toepassen
  function onLoaded() {
    const m = MF(); if (!m || !Array.isArray(m.data)) return;
    m.allData = m.data;
    projKey = detectKey(m.allData);
    apply();
  }

  // processWorkbook (file-loader.js) uitbreiden zonder het te herschrijven
  if (typeof processWorkbook === 'function') {
    const orig = processWorkbook;
    processWorkbook = function () { orig.apply(this, arguments); try { onLoaded(); } catch (e) { console.error(e); } };
  }

  async function autoload() {
    if (!window.MoederData) return;
    const c = await MoederData.fetchCentral();
    if (!c || !c.data.length || MF()) return;                 // eigen upload gaat voor
    centralMeta = c.meta || {};
    moederFile = { data: c.data, name: centralMeta.filename || 'Centrale moederlijst', sheet: centralMeta.sheet || '',
                   central: true, _ciplWs: null, ciplData: null, ciplMeta: null };
    document.getElementById('dz-moeder')?.classList.add('loaded');
    const tr = document.getElementById('tab-row'); if (tr) tr.style.display = 'flex';
    onLoaded();
  }

  window.LpMoederCentral = { apply, onLoaded, autoload };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoload); else autoload();
})();
