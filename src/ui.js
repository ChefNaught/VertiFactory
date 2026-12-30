// ===== UI: controls, SVG floor cards, popover, highlight =====
(function () {
  var C = CORE, $ = function (s) { return document.querySelector(s); };
  var state = {
    targets: [{ item: '', rate: 10 }], allowAlt: false, recipe: {}, imports: {},
    ie: false, autoSmelter: false, mode: 'tower', tiers: {}, ieLinear: true, clockMode: 'even', groups: {}, overrides: {},
    W: 3, L: 4, H: 12, autoRaise: false, oreTop: false, belt: 3, pipe: 1, walls: true, share: true, compress: true,
    beltClip: true, betweenFloors: true, shapes: false, shape: 'L', rawSupply: {}, miner: 2, purity: 'normal'
  };
  var sol, lay, PX = 12;
  // Alt recipes persist across builds/reloads (localStorage), restored
  // on load, included in export/import (whole state), cleared by reset.
  var ALT_KEY = 'vertifactory-alt-recipes-v1';
  function saveAltRecipes() {
    try { localStorage.setItem(ALT_KEY, JSON.stringify({ recipe: C.cleanSavedRecipes(state.recipe), allowAlt: !!state.allowAlt })); } catch (e) {}
  }
  function loadAltRecipes() {
    try {
      var raw = localStorage.getItem(ALT_KEY);
      if (!raw) return;
      var saved = JSON.parse(raw);
      state.recipe = C.cleanSavedRecipes(saved.recipe);
      if (typeof saved.allowAlt === 'boolean') state.allowAlt = saved.allowAlt;
    } catch (e) {}
  }
  function clearAltRecipes() { try { localStorage.removeItem(ALT_KEY); } catch (e) {} }
  loadAltRecipes();
  var MACH = Object.keys(C.B);
  var prodList = C.producible();

  // ---------- helpers ----------
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) { if (k === 'html') e.innerHTML = attrs[k]; else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]); }
    (kids || []).forEach(function (c) { e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function f1(n) { return (Math.round(n * 10) / 10).toLocaleString(); }
  function f2(n) { return (Math.round(n * 100) / 100).toLocaleString(); }
  function pct(c) { return (Math.round(c * 1000) / 10) + '%'; }
  function hue(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
  function initials(k) { return C.iname(k).split(/[\s-]+/).filter(Boolean).slice(0, 2).map(function (w) { return w[0]; }).join('').toUpperCase(); }
  function glyph(k) {
    var fl = C.isFluid(k);
    return '<span class="gl' + (fl ? ' fl' : '') + '" style="--h:' + hue(k) + '">' + initials(k) + '</span>';
  }
  function cls(k) { return k.replace(/[^A-Za-z0-9]/g, ''); }

  // ---------- controls ----------
  function buildControls() {
    var TRY = [['Desc_IronPlateReinforced_C', 10, 'Reinforced Plates'], ['Desc_Motor_C', 5, 'Motors'], ['Desc_ModularFrameHeavy_C', 4, 'Heavy Modular Frames'], ['Desc_Computer_C', 2, 'Computers'], ['Desc_ModularFrame_C', 5, 'Modular Frames']];
    $('#try').innerHTML = '<span>TRY:</span>';
    TRY.forEach(function (t) { if (!C.I[t[0]]) return; $('#try').appendChild(el('button', { onclick: function () { state.targets = [{ item: t[0], rate: t[1] }]; renderTargets(); run(); } }, [t[2] + ' · ' + t[1] + '/min'])); });
    renderTargets();
    bindNum('#fw', 'W'); bindNum('#fl', 'L');
    $('#belt').value = state.belt; $('#belt').onchange = function () { state.belt = +this.value; run(); };
    $('#pipe').value = state.pipe; $('#pipe').onchange = function () { state.pipe = +this.value; run(); };
    bindChk('#alt', 'allowAlt'); $('#alt').addEventListener('change', saveAltRecipes); bindChk('#ie', 'ie'); bindChk('#autosmelter', 'autoSmelter'); bindChk('#ielin', 'ieLinear');
    bindChk('#oretop', 'oreTop'); bindChk('#walls', 'walls'); bindChk('#share', 'share'); bindChk('#compress', 'compress');
    bindChk('#beltclip', 'beltClip'); bindChk('#betweenfloors', 'betweenFloors');
    bindChk('#shapes', 'shapes');
    $('#shape').value = state.shape; $('#shape').disabled = !state.shapes;
    $('#shape').onchange = function () { state.shape = this.value; run(); };
    $('#shapes').addEventListener('change', function () { $('#shape').disabled = !state.shapes; });
    $('#modeTower').onclick = function () { state.mode = 'tower'; syncMode(); run(); };
    $('#modeSingle').onclick = function () { state.mode = 'single'; syncMode(); run(); };
    syncMode();
    $('#clock').value = state.clockMode; $('#clock').onchange = function () { state.clockMode = this.value; run(); };
    $('#addT').onclick = function () { state.targets.push({ item: '', rate: 10 }); renderTargets(); };
    $('#exp').onclick = exportPlan; $('#imp').onclick = function () { var b = this, t = b.textContent; b.textContent = 'Choose a plan file…'; setTimeout(function () { b.textContent = t; }, 2500); $('#impf').click(); };
    $('#impf').onchange = importPlan; $('#svg').onclick = exportSVG;
    $('#drawer').onclick = function () { document.body.classList.toggle('open'); };
    $('#reset').onclick = function () { state.recipe = {}; state.groups = {}; state.overrides = {}; state.imports = {}; state.rawSupply = {}; clearAltRecipes(); run(); };
  }
  function syncMode() {
    $('#modeTower').classList.toggle('on', state.mode !== 'single');
    $('#modeSingle').classList.toggle('on', state.mode === 'single');
    // Footprint is a Tower input only: Single Floor auto-sizes its platform.
    var fg = $('#footingGrid'); if (fg) fg.style.display = state.mode === 'single' ? 'none' : '';
    var ft = $('#footingTitle'); if (ft) ft.innerHTML = state.mode === 'single'
      ? '<span class="n">1</span>Single platform <small>(auto-sized)</small>'
      : '<span class="n">1</span>Foundation footing <small>(foundations)</small>';
  }
  function bindNum(sel, key) { var e = $(sel); e.value = state[key]; e.onchange = function () { state[key] = Math.max(1, Math.floor(+this.value) || 1); this.value = state[key]; run(); }; }
  function bindChk(sel, key) { var e = $(sel); e.checked = !!state[key]; e.onchange = function () { state[key] = this.checked; run(); }; }
  function byName(n) { n = (n || '').trim().toLowerCase(); return prodList.filter(function (k) { return C.iname(k).toLowerCase() === n; })[0]; }
  function renderTargets() {
    var box = $('#targets'); box.innerHTML = '';
    state.targets.forEach(function (t, i) {
      var inp = el('select', { class: 'tsel' });
      var ph = el('option', { value: '' }, ['Choose a part…']); if (!t.item) ph.selected = true; inp.appendChild(ph);
      prodList.slice().sort(function (a, b) { return C.iname(a).localeCompare(C.iname(b)); }).forEach(function (k) {
        var o = el('option', { value: k }, [C.iname(k)]); if (k === t.item) o.selected = true; inp.appendChild(o); });
      inp.onchange = function () { t.item = this.value; run(); if (t.item && window.innerWidth <= 820) { var w = $('#summary'); if (w) setTimeout(function () { w.scrollIntoView({ behavior: 'smooth' }); }, 50); } };
      var r = el('input', { type: 'number', min: '0', step: 'any', value: t.rate, class: 'rate' });
      r.onchange = function () { t.rate = +this.value || 0; run(); };
      var x = el('button', { class: 'x', title: 'Remove', onclick: function () { state.targets.splice(i, 1); renderTargets(); run(); } }, ['×']);
      box.appendChild(el('div', { class: 'trow' }, [inp, r, el('span', { class: 'u' }, ['/min']), x]));
    });
  }
  function renderRecipes() {
    var box = $('#recipes'); box.innerHTML = '';
    var items = {};
    sol.steps.forEach(function (s) { items[s.item] = s; });
    Object.keys(state.imports).forEach(function (k) { if (state.imports[k]) items[k] = items[k] || null; });
    Object.keys(items).sort(function (a, b) { return C.iname(a).localeCompare(C.iname(b)); }).forEach(function (k) {
      var opts = C.recipesFor(k, true);
      var cur = C.recipeOf(state, k);
      var sel = el('select', {});
      opts.forEach(function (r) {
        var o = el('option', { value: r.id }, [(r.alt ? '★ ' : '') + r.name.replace('Alternate: ', 'Alt: ')]);
        if (cur && r.id === cur.id) o.selected = true; sel.appendChild(o);
      });
      sel.onchange = function () { state.recipe[k] = this.value; delete state.overrides[k]; saveAltRecipes(); run(); };
      var imp = el('input', { type: 'checkbox', title: 'Import from outside instead of producing' });
      imp.checked = !!state.imports[k]; imp.onchange = function () { state.imports[k] = this.checked; run(); };
      box.appendChild(el('div', { class: 'rrow' }, [el('div', { class: 'rn', html: glyph(k) + esc(C.iname(k)) }), sel,
        el('label', { class: 'imp' }, [imp, 'import'])]));
    });
    // tiers
    var tb = $('#tiers'); tb.innerHTML = '';
    tb.style.display = state.ie ? '' : 'none';
    var used = {}; sol.steps.forEach(function (s) { used[s.machine] = 1; });
    Object.keys(used).filter(function (m) { return m !== 'Desc_AutoSmelter_C'; }).forEach(function (m) {
      var sel = el('select', {});
      [[1, 'Mk.1 (vanilla)'], [2, 'IE Mk.2 · 300%'], [3, 'IE Mk.3 · 500%']].forEach(function (t) {
        var o = el('option', { value: t[0] }, [t[1]]); if ((state.tiers[m] || 2) === t[0]) o.selected = true; sel.appendChild(o);
      });
      sel.onchange = function () { state.tiers[m] = +this.value; clearOverridesFor(m); run(); };
      tb.appendChild(el('div', { class: 'rrow' }, [el('div', { class: 'rn' }, [C.B[m].n]), sel]));
    });
  }
  function clearOverridesFor(m) { sol.steps.forEach(function (s) { if (s.machine === m) delete state.overrides[s.item]; }); }


  // ---------- raw inputs & extraction (restored) ----------
  var MINER_RATES = { 1: { impure: 30, normal: 60, pure: 120 }, 2: { impure: 60, normal: 120, pure: 240 }, 3: { impure: 120, normal: 240, pure: 480 } };
  var BELT_CAP = { 1: 60, 2: 120, 3: 270, 4: 480, 5: 780, 6: 1200 }, PIPE_CAP = { 1: 300, 2: 600 };
  function rawDetail(k, amt) {
    var fl = C.isFluid(k);
    if (!C.RAW[k]) return 'imported from outside \u00b7 ' + Math.max(1, Math.ceil(amt / (fl ? PIPE_CAP[state.pipe] : BELT_CAP[state.belt]) - 1e-9)) + (fl ? ' pipe' : ' belt line') + ' in';
    if (C.iname(k) === 'Water') return '\u2248 ' + Math.ceil(amt / 120 - 1e-9) + '\u00d7 Water Extractor (20\u00d719.5 m each, on water) @ 100% \u00b7 ' + Math.max(1, Math.ceil(amt / PIPE_CAP[state.pipe] - 1e-9)) + ' pipe(s) in';
    if (C.iname(k) === 'Nitrogen Gas') return '\u2248 ' + Math.ceil(amt / 120 - 1e-9) + '\u00d7 Resource Well Extractor (4\u00d74 m satellites on a 20\u00d720 m pressurizer, normal well) @ 100% \u00b7 ' + Math.max(1, Math.ceil(amt / PIPE_CAP[state.pipe] - 1e-9)) + ' pipe(s) in';
    if (fl) return '\u2248 ' + Math.ceil(amt / 120 - 1e-9) + '\u00d7 Oil Extractor (8\u00d714 m each, normal node) @ 100% \u00b7 ' + Math.max(1, Math.ceil(amt / PIPE_CAP[state.pipe] - 1e-9)) + ' pipe(s) in';
    var per = MINER_RATES[state.miner][state.purity];
    return '\u2248 ' + Math.ceil(amt / per - 1e-9) + '\u00d7 Miner Mk.' + state.miner + ' (6\u00d714 m each) on ' + state.purity + ' nodes @ 100% \u00b7 ' +
      Math.max(1, Math.ceil(amt / BELT_CAP[state.belt] - 1e-9)) + ' belt line(s) in';
  }
  function renderRaw() {
    var box = $('#rawbox'); if (!box) return;
    if (!sol || !Object.keys(sol.inputs).length && !(sol.rawSupply && sol.rawSupply.rows.length)) { box.innerHTML = ''; return; }
    var rs = sol.rawSupply;
    var rows = rs ? rs.rows : Object.keys(sol.inputs).sort(function (a, b) { return C.iname(a).localeCompare(C.iname(b)); })
      .map(function (k) { return { item: k, need: sol.inputs[k], supply: null, used: sol.inputs[k], surplus: 0, deficit: 0 }; });
    var h = '<div class="rawhead"><h3 id="rawH">Raw inputs &amp; extraction at the tower base</h3>' +
      '<label>Miner tier <select id="rawminer">' + [1, 2, 3].map(function (m) { return '<option value="' + m + '"' + (state.miner === m ? ' selected' : '') + '>Miner Mk.' + m + '</option>'; }).join('') + '</select></label>' +
      '<label>Node purity <select id="rawpurity">' + ['impure', 'normal', 'pure'].map(function (p) { return '<option value="' + p + '"' + (state.purity === p ? ' selected' : '') + '>' + p + '</option>'; }).join('') + '</select></label>' +
      (rs ? '<button class="lnk" id="rawreset">reset supplies</button>' : '') + '</div>';
    h += '<p class="hint">Total base resources coming in. Drag a slider to set what your miners/extraction actually bring in: the plan scales to the scarcest set supply, extra supply shows as surplus.</p>';
    if (rs && rs.scale < 1 - 1e-9)
      h += '<div class="warn">Supply-limited: ' + esc(C.iname(rs.limiting)) + ' caps the plan at ' + Math.round(rs.scale * 1000) / 10 + '% of target \u2014 output ' +
        Object.keys(rs.baseTargets).map(function (k) { return f2((sol.outputs[k] || 0)) + ' of ' + f2(rs.baseTargets[k]) + ' ' + esc(C.iname(k)); }).join(', ') + '/min.</div>';
    h += '<div class="rawgrid">' + rows.map(function (r) {
      var k = r.item, fl = C.isFluid(k), unit = fl ? ' m\u00b3/min' : '/min';
      var val = r.supply === null ? r.need : r.supply;
      var max = Math.max(r.need * 2, val * 1.25, 60);
      var step = r.need >= 500 ? 10 : r.need >= 100 ? 5 : 1;
      var badge = r.supply === null ? '<span class="rawbadge okb">exactly enough</span>'
        : r.deficit > 1e-6 ? '<span class="rawbadge badb">short ' + f2(r.deficit) + unit + ' vs target</span>'
        : r.surplus > 1e-6 ? '<span class="rawbadge surb">surplus +' + f2(r.surplus) + unit + '</span>'
        : '<span class="rawbadge okb">exactly enough</span>';
      return '<div class="rawitem" data-raw="' + k + '">' +
        '<div class="rawtop">' + glyph(k) + '<b>' + esc(C.iname(k)) + '</b><span class="rawneed">needs <b>' + f2(r.need) + unit + '</b>' +
        (Math.abs(r.used - r.need) > 1e-6 ? ' \u00b7 plan uses ' + f2(r.used) + unit : '') + '</span>' + badge + '</div>' +
        '<div class="rawctl"><input type="range" class="rawslider" data-item="' + k + '" min="0" max="' + Math.ceil(max) + '" step="' + step + '" value="' + val + '" aria-label="' + esc(C.iname(k)) + ' supply per minute">' +
        '<input type="number" class="rawnum" data-item="' + k + '" min="0" step="any" value="' + Math.round(val * 100) / 100 + '" aria-label="' + esc(C.iname(k)) + ' supply value"><span class="u">' + unit + ' in</span></div>' +
        '<div class="rawdetail">' + esc(rawDetail(k, val)) + '</div></div>';
    }).join('') + '</div>';
    box.innerHTML = h;
    $('#rawminer').onchange = function () { state.miner = +this.value; renderRaw(); };
    $('#rawpurity').onchange = function () { state.purity = this.value; renderRaw(); };
    var rr = $('#rawreset'); if (rr) rr.onclick = function () { state.rawSupply = {}; run(); };
    box.querySelectorAll('.rawslider').forEach(function (sl) {
      var num = box.querySelector('.rawnum[data-item="' + sl.getAttribute('data-item') + '"]');
      sl.oninput = function () { num.value = this.value; };
      sl.onchange = function () { state.rawSupply[this.getAttribute('data-item')] = +this.value; run(); };
    });
    box.querySelectorAll('.rawnum').forEach(function (num) {
      num.onchange = function () { state.rawSupply[this.getAttribute('data-item')] = Math.max(0, +this.value || 0); run(); };
    });
  }

  // ---------- summary + ratio strip ----------
  function renderSummary() {
    var mach = {};
    sol.steps.forEach(function (s) { var k = C.B[s.machine].n + (s.tier > 1 ? ' Mk.' + s.tier : ''); mach[k] = (mach[k] || 0) + s.count; });
    var issues = 0; lay.floors.forEach(function (f) { issues += f.issues.length; });
    var h = lay.floors.reduce(function (a, f) { return a + f.H; }, 0);
    var html = '<div class="kpis"><div><b>' + f1(sol.power) + '</b><span>MW</span></div><div><b>' +
      sol.steps.reduce(function (a, s) { return a + s.count; }, 0) + '</b><span>machines</span></div><div><b>' + lay.floors.length +
      '</b><span>floors</span></div></div>';
    html += '<div class="sumrow"><h4>In</h4>' + Object.keys(sol.inputs).map(function (k) { return '<span class="chip">' + glyph(k) + f2(sol.inputs[k]) + ' ' + esc(C.iname(k)) + '</span>'; }).join('') + '</div>';
    html += '<div class="sumrow"><h4>Out</h4>' + Object.keys(sol.outputs).map(function (k) { return '<span class="chip">' + glyph(k) + f2(sol.outputs[k]) + ' ' + esc(C.iname(k)) + '</span>'; }).join('') + '</div>';
    html += '<div class="sumrow"><h4>Build</h4>' + Object.keys(mach).map(function (k) { return '<span class="chip">' + mach[k] + '× ' + esc(k) + '</span>'; }).join('') + '</div>';
    var logi = { split: 0, merge: 0, lift: 0, pipeJunc: 0 };
    lay.floors.forEach(function (f) { f.els.forEach(function (e) {
      if ((e.t === 'split' || e.t === 'merge') && e.item && C.isFluid(e.item)) logi.pipeJunc++;
      else if (e.t === 'split') logi.split++; else if (e.t === 'merge') logi.merge++;
      else if (e.t === 'lift' && e.dir !== 'pass') logi.lift++; }); });
    html += '<div class="sumrow"><h4>Logistics</h4><span class="chip">' + logi.split + '× splitters</span><span class="chip">' +
      logi.merge + '× mergers</span><span class="chip">' + logi.lift + '× lifts/risers</span><span class="chip">' +
      Math.round(lay.beltLength || 0) + ' m belts/pipes</span>' +
      (logi.pipeJunc ? '<span class="chip">' + logi.pipeJunc + '× pipeline junctions</span>' : '') + '</div>';
    html += '<div class="sumrow"><h4>Footprint</h4><span class="chip">' + (state.mode === 'single'
      ? Math.round(lay.Wm / 8) + '×' + Math.round(lay.Lm / 8) + ' foundations (' + lay.Wm + '×' + lay.Lm + ' m) · auto-sized platform'
      : state.W + '×' + state.L + ' foundations (' + lay.Wm + '×' + lay.Lm + ' m)') +
      (lay.shape ? ' · ' + lay.shape.name + ' shape' : '') + '</span></div>';
    var w = lay.warn.slice();
    if (issues) w.unshift(issues + ' layout issue(s); see red badges on floor cards');
    sol.steps.forEach(function (s) {
      if (s.over) w.push(C.iname(s.item) + ': custom clocks over-produce');
      if (s.overCap) w.push(C.iname(s.item) + ': a fixed custom clock needs more than one belt/pipe can carry — lower that clock or raise the belt/pipe tier');
    });
    if (w.length) html += '<div class="warn">' + w.map(esc).join('<br>') + '</div>';
    $('#summary').innerHTML = html;
    var tgt = sol.steps.filter(function (s) { return sol.targets[s.item]; });
    $('#title').textContent = Object.keys(sol.targets).map(function (k) { return 'x' + f2(sol.targets[k]) + ' ' + C.iname(k); }).join(' + ') + ' Factory';
    $('#sub1').textContent = sol.steps.some(function (s) { return s.recipe.alt; }) ? 'Alternate Recipes' : 'Base Recipes';
    var stripEl = $('#strip'); if (stripEl) stripEl.innerHTML = '';
  }

  // ---------- floor cards ----------
  function machineSVG(e, s, ghost) {
    var x = e.x * PX, y = e.y * PX, w = e.w * PX, l = e.l * PX;
    var g = '<g class="el mach s' + s.id + ' st-' + cls(s.item) + (e.bad ? ' bad' : '') + '" data-step="' + s.id + '" data-idx="' + e.idx + '" data-el="' + e._fi + ':' + e._ei + '">';
    g += '<rect class="mb" x="' + (x + 1) + '" y="' + (y + 1) + '" width="' + (w - 2) + '" height="' + (l - 2) + '" rx="' + 0.8 * PX + '"/>';
    g += '<rect class="mi" x="' + (x + w * 0.16) + '" y="' + (y + l * 0.14) + '" width="' + w * 0.68 + '" height="' + l * 0.72 + '" rx="' + 0.6 * PX + '"/>';
    // detail lines
    for (var i = 1; i < 4; i++) g += '<line class="md" x1="' + (x + w * 0.22) + '" x2="' + (x + w * 0.78) + '" y1="' + (y + l * (0.2 + i * 0.15)) + '" y2="' + (y + l * (0.2 + i * 0.15)) + '"/>';
    // ports
    function ports(n, top, sym) {
      var out = '';
      for (var k = 0; k < n; k++) {
        var sp = Math.min(3, e.w / Math.max(n, 1)), px = x + (e.w / 2 + (k - (n - 1) / 2) * sp) * PX;
        var py = top ? y - 0.3 * PX : y + l - 1.3 * PX;
        out += '<rect class="port ' + (sym === 'I' ? 'pin' : 'pout') + '" x="' + (px - 0.9 * PX) + '" y="' + py + '" width="' + 1.8 * PX + '" height="' + 1.6 * PX + '" rx="2"/>';
        out += '<text class="psym" x="' + px + '" y="' + (py + 0.8 * PX) + '">' + sym + '</text>';
      }
      return out;
    }
    g += ports(e.nIn, !e.flip, 'I') + ports(e.nOut, !!e.flip, 'O');
    g += '<circle class="led" cx="' + (x + w - 1.2 * PX) + '" cy="' + (y + (e.flip ? l - 1.4 * PX : 1.4 * PX)) + '" r="' + 0.45 * PX + '"/>';
    if (!ghost) {
      var bw = Math.max(44, 4.4 * PX), bh = 1.9 * PX;
      g += '<rect class="badge' + (e.fixed ? ' fx' : '') + '" x="' + (x + w / 2 - bw / 2) + '" y="' + (y + l / 2 - bh / 2) + '" width="' + bw + '" height="' + bh + '" rx="2"/>';
      g += '<text class="bt" x="' + (x + w / 2) + '" y="' + (y + l / 2 + bh * 0.3) + '">' + pct(e.clock) + '</text>';
      g += '<text class="mt" x="' + (x + w / 2) + '" y="' + (y + l * (e.flip ? 0.86 : 0.22)) + '">' + esc(C.SHORT[s.machine] || '') + (s.tier > 1 ? ' Mk.' + s.tier : '') + (s.amp > 1 ? ' ✦' : '') + '</text>';
    }
    return g + '</g>';
  }
  function octo(cx, cy, r) {
    var p = []; for (var i = 0; i < 8; i++) { var a = Math.PI / 8 + i * Math.PI / 4; p.push((cx + r * Math.cos(a)).toFixed(1) + ',' + (cy + r * Math.sin(a)).toFixed(1)); }
    return p.join(' ');
  }
  function elSVG(e, sol, ghost) {
    var s = sol.steps[e.step];
    var it = cls(e.item || '');
    var common = ' s' + e.step + ' it-' + it;
    var fl = e.item && C.isFluid(e.item);
    var dataI = ' data-el="' + e._fi + ':' + e._ei + '" data-step="' + e.step + '" data-item="' + (e.item || '') + '" data-rate="' + (e.rate || 0) + '" data-cap="' + (e.cap || 0) + '"' +
      (e.stacked ? ' data-stack="' + esc((e.stackItems || []).map(function (k) { return C.iname(k); }).join(' + ')) + '"' : '');
    if (e.t === 'machine') return machineSVG(e, s, ghost);
    if (e.t === 'belt') {
      var d = 'M' + e.pts.map(function (p) { return (p[0] * PX).toFixed(1) + ' ' + (p[1] * PX).toFixed(1); }).join(' L');
      var role = e.band === 'in' ? ' in-' + it : e.band === 'out' ? ' out-' + it : (e.out ? ' out-' + it : ' in-' + it);
      var between = state.betweenFloors && (e.layer === 'between' || e.band === 'col' || e.band === 'cross');
      if (between) {
        // Drawn offset (down-right) as the under-plate routing layer,
        // with drop connectors from the real endpoints: unmistakably
        // NOT on the machine floor. Offset is drawing only.
        var OX = 1.6 * PX, OY = 1.6 * PX;
        var od = 'M' + e.pts.map(function (p) { return (p[0] * PX + OX).toFixed(1) + ' ' + (p[1] * PX + OY).toFixed(1); }).join(' L');
        var ends = [e.pts[0], e.pts[e.pts.length - 1]];
        var drops = ends.map(function (p) {
          return '<line class="betweendrop" x1="' + (p[0] * PX) + '" y1="' + (p[1] * PX) + '" x2="' + (p[0] * PX + OX) + '" y2="' + (p[1] * PX + OY) + '"/>' +
            '<circle class="betweendot" cx="' + (p[0] * PX) + '" cy="' + (p[1] * PX) + '" r="' + (0.55 * PX) + '"/>';
        }).join('');
        return '<g class="el betweenwrap' + common + role + '"' + dataI + ' data-lbl="between-floors routing layer: this trunk drops under the floor plate and runs in the 4 m gap between floors (drawn offset, dashed teal)">' +
          drops + '<path class="belt betweenunder" d="' + od + '"/><path class="belt between' + (fl ? ' pipe' : '') + '" d="' + od + '"/></g>';
      }
      return '<path class="el belt' + (fl ? ' pipe' : '') + (e.bridge ? ' bridge' : '') + (e.bad ? ' bad' : '') + (e.stacked ? ' stacked' : '') + common + role + (e.pct > 1 ? ' over' : '') + '"' + dataI + ' d="' + d + '"/>';
    }
    if (e.t === 'split' || e.t === 'merge') {
      var cx = (e.x + e.w / 2) * PX, cy = (e.y + e.l / 2) * PX, jr = Math.min(1.95, e.l / 2 - 0.05);
      if (fl) return '<g class="el junc pipejunc' + common + (e.t === 'merge' ? ' out-' + it : ' in-' + it) + '"' + dataI + '><circle cx="' + cx + '" cy="' + cy + '" r="' + 1.1 * PX + '"/></g>';
      return '<g class="el ' + e.t + common + (e.t === 'merge' ? ' out-' + it : ' in-' + it) + (e.bad ? ' bad' : '') + '"' + dataI + '>' +
        '<polygon class="ring" points="' + octo(cx, cy, jr * PX) + '"/><polygon class="core" points="' + octo(cx, cy, jr * 0.64 * PX) + '"/>' +
        '<circle class="hub" cx="' + cx + '" cy="' + cy + '" r="' + jr * 0.36 * PX + '"/></g>';
    }
    if (e.t === 'crossmark') {
      var ccx = (e.x + 1) * PX, ccy = (e.y + 1) * PX;
      var lbl = e.between ? 'between-floors routing: ' + esc(C.iname(e.item)) + ' passes under the floor plate at ' + esc(C.iname(e.other || ''))
        : e.clip ? 'belt clipping: ' + esc(C.iname(e.item)) + ' clips through ' + esc(C.iname(e.other || '')) + ' (compact puzzle-fit)'
        : 'raised crossing on stacked poles: ' + esc(C.iname(e.item)) + ' over ' + esc(C.iname(e.other || ''));
      return '<g class="el crossmark' + (e.clip ? ' clip' : '') + (e.between ? ' between' : '') + '"' + common + dataI + ' data-lbl="' + lbl + '">' +
        '<circle cx="' + ccx + '" cy="' + ccy + '" r="' + 0.85 * PX + '"/>' +
        '<path d="M' + (ccx - 0.55 * PX) + ' ' + ccy + ' H' + (ccx + 0.55 * PX) +
        ' M' + ccx + ' ' + (ccy - 0.55 * PX) + ' V' + (ccy + 0.55 * PX) + '"/></g>';
    }
    if (e.t === 'lift') {
      var x = e.x * PX, y = e.y * PX, w = e.w * PX;
      var up = !state.oreTop;
      var g = '<g class="el lift' + (e.dir === 'pass' ? ' pass' : '') + common + ' lift-' + it + (fl ? ' pipe' : '') + (e.pct > 1 ? ' over' : '') + (e.bad ? ' bad' : '') + '"' + dataI + ' data-lbl="' + esc(e.lbl || '') + '">';
      g += '<rect class="lb" x="' + x + '" y="' + y + '" width="' + w + '" height="' + w + '" rx="2"/>';
      var cx = x + w / 2, cy = y + w / 2, a = w * 0.28, dir = up ? 1 : -1;
      g += '<path class="chev" d="M' + (cx - a) + ' ' + (cy - dir * a * 0.2 + dir * a * 0.5) + ' L' + cx + ' ' + (cy - dir * a * 0.7) + ' L' + (cx + a) + ' ' + (cy - dir * a * 0.2 + dir * a * 0.5) + '"/>';
      if (!ghost && e.dir !== 'pass') g += '<text class="li" x="' + cx + '" y="' + (y + w * 0.92) + '">' + esc(initials(e.item)) + '</text>';
      return g + '</g>';
    }
    return '';
  }
  function floorSVG(f, fi) {
    var Wm = lay.Wm, Lm = lay.Lm, w = Wm * PX, h = Lm * PX, pad = 14;
    var out = '<svg class="floor" viewBox="' + (-pad) + ' ' + (-pad) + ' ' + (w + 2 * pad) + ' ' + (h + 2 * pad) + '" data-floor="' + fi + '" xmlns="http://www.w3.org/2000/svg">';
    // foundations: one 8 m pattern tile, however big the plate is
    out += '<defs><pattern id="fndpat' + fi + '" width="' + (8 * PX) + '" height="' + (8 * PX) + '" patternUnits="userSpaceOnUse">' +
      '<rect class="fnd" x="1.5" y="1.5" width="' + (8 * PX - 3) + '" height="' + (8 * PX - 3) + '" rx="5"/>' +
      '<rect class="fndi" x="' + (0.9 * PX) + '" y="' + (0.9 * PX) + '" width="' + (6.2 * PX) + '" height="' + (6.2 * PX) + '" rx="3"/></pattern></defs>';
    if (lay.shape) {
      // foundation cells inside the outline only; walls follow it
      lay.shape.cells.forEach(function (row, cy) {
        var cx = 0;
        while (cx < row.length) {
          if (row[cx] !== '#') { cx++; continue; }
          var cx0 = cx; while (cx < row.length && row[cx] === '#') cx++;
          out += '<rect x="' + (cx0 * 8 * PX) + '" y="' + (cy * 8 * PX) + '" width="' + ((cx - cx0) * 8 * PX) + '" height="' + (8 * PX) + '" fill="url(#fndpat' + fi + ')"/>';
        }
      });
      var outline = lay.shape.outline.map(function (p) { return (p[0] * PX) + ',' + (p[1] * PX); }).join(' ');
      out += '<defs><clipPath id="shapeclip' + fi + '"><polygon points="' + outline + '"/></clipPath></defs>';
      if (state.walls) out += '<polygon class="wall" points="' + outline + '"/>';
      out += '<g clip-path="url(#shapeclip' + fi + ')">';
    } else {
      out += '<rect x="0" y="0" width="' + w + '" height="' + h + '" fill="url(#fndpat' + fi + ')"/>';
      if (state.walls) out += '<rect class="wall" x="' + (-0.5 * PX) + '" y="' + (-0.5 * PX) + '" width="' + (w + PX) + '" height="' + (h + PX) + '"/>';
    }
    // ghost of floor below
    var below = lay.floors[fi - 1];
    if (below && below.els.length <= 450) {
      out += '<g class="ghost">';
      below.els.forEach(function (e) { if (e.t === 'lift') out += elSVG(e, sol, true); }); // ghost = lift shafts only; ghosting whole floor below made every floor look full of belts serving nothing
      out += '</g>';
    }
    var order = { belt: 0, split: 1, merge: 1, lift: 2, crossmark: 2, machine: 3 };
    f.els.slice().sort(function (a, b) { return (order[a.t] + (a.bridge ? 0.5 : 0)) - (order[b.t] + (b.bridge ? 0.5 : 0)); }).forEach(function (e) { out += elSVG(e, sol, false); });
    (f.stacked || []).slice(0, 24).forEach(function (sg) {
      var mx = (sg.pts[0][0] + sg.pts[1][0]) / 2 * PX, my = (sg.pts[0][1] + sg.pts[1][1]) / 2 * PX;
      var names = sg.items.map(function (k) { return C.iname(k); }).join(' + ');
      out += '<g class="stackmark"><line x1="' + (sg.pts[0][0] * PX) + '" y1="' + (sg.pts[0][1] * PX) + '" x2="' + (sg.pts[1][0] * PX) + '" y2="' + (sg.pts[1][1] * PX) + '"/>' +
        '<circle cx="' + mx + '" cy="' + my + '" r="' + (1.5 * PX) + '"/>' +
        '<path d="M' + mx + ' ' + (my - PX) + ' V' + (my + PX) + ' M' + (mx - 0.8 * PX) + ' ' + (my - 0.55 * PX) + ' H' + (mx + 0.8 * PX) + ' M' + (mx - 0.8 * PX) + ' ' + my + ' H' + (mx + 0.8 * PX) + ' M' + (mx - 0.8 * PX) + ' ' + (my + 0.55 * PX) + ' H' + (mx + 0.8 * PX) + '"/>' +
        '<text x="' + (mx + 1.9 * PX) + '" y="' + (my + 4) + '">STACKED POLES · ' + esc(names) + '</text></g>';
    });
    if (lay.shape) out += '</g>';
    return out + '</svg>';
  }
  function liftLegend(f) {
    return '<div class="lg">' + f.lifts.map(function (e) {
      var up = !state.oreTop;
      return '<div class="lgr' + (e.pct > 1 ? ' lgover' : '') + (e.dir === 'pass' ? ' pass' : '') + '"><span class="lgk">' + (e.dir === 'in' ? 'IN' : e.dir === 'out' ? 'UP' : 'THRU') + '</span>' + glyph(e.item) + '<b>' + f2(e.rate) + (C.isFluid(e.item) ? ' m³' : '') + '/min</b>&nbsp;' + esc(C.iname(e.item)) + '<span class="lgd">' + (up ? '▲ ' : '▼ ') + esc(e.lbl) + '</span></div>';
    }).join('') + '</div>';
  }
  function renderFloors() {
    var box = $('#floors'); box.innerHTML = '';
    if (lay.fail.length) {
      var rf = lay.routeFail; box.innerHTML = '<div class="nofit"><h2>⚠ Factory will not fit inside these parameters</h2><ul>' + lay.fail.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') +
        '</ul><p>' + (lay.shapeSug ? 'Nearest footing that holds this shape: <b>' + lay.shapeSug.W + ' × ' + lay.shapeSug.L + ' foundations</b>.</p><button class="btn" id="usesug">Use ' + lay.shapeSug.W + ' × ' + lay.shapeSug.L + '</button>' : lay.sug ? 'Nearest footing that fits on one platform: <b>' + lay.sug.W + ' × ' + lay.sug.L + ' foundations</b>.</p><button class="btn" id="usesug">Use ' + lay.sug.W + ' × ' + lay.sug.L + '</button>' : rf ? 'The conveyor lifts need more room: try a wider or deeper footing, or split the build into two towers.' : 'Try at least <b>' + Math.max(state.W, lay.need.W) + ' × ' + Math.max(state.L, lay.need.L) + ' foundations</b>' + '.') + ' Nothing is drawn until every floor fits with walls and no overlaps.</p></div>';
      var sugUse = lay.shapeSug || lay.sug; if (sugUse) $('#usesug').onclick = function () { state.W = sugUse.W; state.L = sugUse.L; syncControls(); run(); };
      return;
    }
    var cols = Math.max(1, Math.floor((box.clientWidth + 16) / 616));
    var n = lay.floors.length;
    var showN = renderFloors.showAll ? n : Math.min(n, 6);
    lay.floors.forEach(function (f, fi) { f.els.forEach(function (e, ei) { e._fi = fi; e._ei = ei; }); });
    lay.floors.slice(0, showN).forEach(function (f, fi) {
      var steps = {}; f.rows.forEach(function (r) { steps[r.step.id] = (steps[r.step.id] || 0) + r.n; });
      var what = Object.keys(steps).map(function (id) { var s = sol.steps[id]; return C.SHORT[s.machine] + ' ×' + steps[id] + ' · ' + C.iname(s.item); }).join('  |  ');
      var ok = !f.issues.length;
      var badge = ok ? '<span class="ok">Fits with walls ✓</span>' : '<span class="no" title="' + esc(f.issues.join('\n')) + '">✕ ' + esc(f.issues[0]) + (f.issues.length > 1 ? ' +' + (f.issues.length - 1) : '') + '</span>';
      var card = el('div', { class: 'card' + (ok ? '' : ' hasbad') });
      var nBetween = f.els.filter(function (e) { return e.t === 'belt' && e.layer === 'between'; }).length;
      var strip = state.betweenFloors
        ? '<div class="routingstrip on">⬇ ROUTING LAYER BETWEEN FLOORS · ' + nBetween + ' trunk belts under this plate (bright dashed teal, offset, ● = drop/rise) · ' + (n > 1 ? '4 m gap below' : 'under the platform') + '</div>'
        : '<div class="routingstrip">Trunk belts on this floor (solid black) · between-floors routing OFF</div>';
      card.innerHTML = '<div class="ch"><b>Floor ' + (fi + 1) + ' of ' + n + '</b><span class="pw">' + badge + ' · ' + f1(f.power) + ' MW · tallest machine ' + f.H + ' m' + (state.betweenFloors ? ' · +4 m routing layer' : '') + '</span></div><div class="cw">' + esc(what) + '</div>' + strip + floorSVG(f, fi);
      // snake order: row r reverses on odd rows
      var r = Math.floor(fi / cols), c = fi % cols;
      card.style.order = r * cols + (r % 2 ? cols - 1 - c : c);
      box.appendChild(card);
      if (fi < n - 1) {
        var lastInRow = c === cols - 1;
        var arr = el('div', { class: 'arrow' + (lastInRow ? ' down' : r % 2 ? ' left' : ''), html: lastInRow ? '⌄' : r % 2 ? '‹' : '›' });
        arr.style.order = card.style.order;
        card.appendChild(arr);
      }
    });
    if (showN < n) {
      var more = el('button', { class: 'btn', onclick: function () { renderFloors.showAll = true; renderFloors(); } },
        ['Show all ' + n + ' floors (' + (n - showN) + ' more)']);
      more.style.order = 9999; box.appendChild(more);
    }
    box.style.setProperty('--cols', cols);
    bindSVG();
  }

  // ---------- interaction ----------
  var tip = null;
  // Tooltip placement: prefer below-right of cursor, flip to the other side
  // near the right/bottom edges, then clamp inside the viewport on all sides.
  function tipPos(cx, cy, w, h, vw, vh) {
    var M = 8, OFF = 14;
    var x = cx + OFF, y = cy + OFF;
    if (x + w > vw - M) x = cx - OFF - w;      // flip left of cursor
    if (y + h > vh - M) y = cy - OFF - h;      // flip above cursor
    x = Math.max(M, Math.min(x, vw - w - M));  // clamp left/right
    y = Math.max(M, Math.min(y, vh - h - M));  // clamp top/bottom
    if (w > vw - 2 * M) x = M;
    if (h > vh - 2 * M) y = M;
    return { x: x, y: y };
  }
  function placeTip(ev) {
    if (!tip) return;
    var p = tipPos(ev.clientX, ev.clientY, tip.offsetWidth, tip.offsetHeight,
      window.innerWidth, window.innerHeight);
    tip.style.left = p.x + 'px'; tip.style.top = p.y + 'px';
  }
  var lockedEl = null; // click-locked route element ("fi:ei"), Esc clears
  function bindSVG() {
    var box = $('#floors');
    box.onmouseover = function (ev) { var t = ev.target.closest('.el'); if (!t || t.closest('.ghost')) return; if (!lockedEl) highlight(t); showTip(t, ev); };
    box.onmousemove = function (ev) { if (tip && tip.style.display === 'block') placeTip(ev); };
    box.onmouseout = function (ev) { var t = ev.target.closest('.el'); if (t && !lockedEl && !(ev.relatedTarget && t.contains(ev.relatedTarget))) clearHL(); };
    box.onclick = function (ev) {
      var t = ev.target.closest('.el');
      if (!t || t.closest('.ghost')) { lockedEl = null; clearHL(); return; }
      if (t.classList.contains('mach')) { lockedEl = null; highlight(t); openPop(+t.getAttribute('data-step'), +t.getAttribute('data-idx')); }
      else if (lockedEl === t.getAttribute('data-el')) { lockedEl = null; clearHL(); }
      else { lockedEl = t.getAttribute('data-el'); highlight(t); showTip(t, ev, true); }
    };
    document.onkeydown = function (ev) { if (ev.key === 'Escape') { lockedEl = null; clearHL(); } };
  }
  // Highlight ONLY the physically connected route through the hovered
  // element (upstream source -> hovered -> downstream destinations),
  // for every item/line. Separate parallel lines of the same item,
  // and sibling branches merging/splitting at the same manifold,
  // stay dark. Never select by item class.
  function highlight(t) {
    clearHL(true);
    var id = (t.getAttribute('data-el') || '').split(':');
    if (id.length !== 2) return;
    var route = {};
    C.connectedRoute(lay, +id[0], +id[1]).forEach(function (k) { route[k] = 1; });
    document.body.classList.add('hl');
    document.querySelectorAll('#floors .floor > .el').forEach(function (n) {
      if (route[n.getAttribute('data-el')]) n.classList.add('on');
    });
  }
  function clearHL(keepTip) {
    document.body.classList.remove('hl');
    document.querySelectorAll('.on').forEach(function (n) { n.classList.remove('on'); });
    if (!keepTip && tip) tip.style.display = 'none';
  }
  function showTip(t, ev, sticky) {
    tip = tip || document.body.appendChild(el('div', { class: 'tip' }));
    var html;
    var s = sol.steps[+t.getAttribute('data-step')];
    if (t.classList.contains('mach')) {
      var c = s.clocks[+t.getAttribute('data-idx')];
      // Per-machine in/out at its actual clock, so ratios read
      // plainly (Caterium Auto Smelter 463.71 ore in -> 154.57
      // ingot out at 3:1; Somersloops double the out side).
      var io = function (list, isOut) {
        return list.map(function (x) {
          var r = s.autoSmelter ? x.per : C.perMin(isOut ? s.recipe.o[list.indexOf(x)][1] : s.recipe.i[list.indexOf(x)][1], s.recipe) * s.speed * c.clock * (isOut ? s.amp : 1);
          return f2(r) + ' ' + esc(C.iname(x.item)) + '/min';
        }).join('<br>');
      };
      html = '<b>' + esc(C.B[s.machine].n) + (s.tier > 1 ? ' Mk.' + s.tier : '') + '</b><br>' + esc(s.recipe.name) +
        (s.amp > 1 ? ' · Somersloops (output ×' + s.amp + ')' : '') +
        '<br>Clock ' + pct(c.clock) + ' · ' + f1(c.power) + ' MW' +
        '<br>In: ' + io(s.ins, false) + '<br>Out: ' + io(s.outs, true) + '<br><i>Click to tune</i>';
    } else {
      var item = t.getAttribute('data-item'), rate = +t.getAttribute('data-rate'), cap = +t.getAttribute('data-cap');
      var kind = t.classList.contains('lift') ? (C.isFluid(item) ? 'Pipe riser' : 'Conveyor lift') : t.classList.contains('pipejunc') ? 'Pipeline junction' : t.classList.contains('split') ? 'Splitter' : t.classList.contains('merge') ? 'Merger' : C.isFluid(item) ? 'Pipe' : 'Belt';
      html = '<b>' + kind + '</b><br>' + esc(C.iname(item)) + (rate ? '<br>' + f2(rate) + (C.isFluid(item) ? ' m³' : '') + '/min' : '') +
        (t.getAttribute('data-stack') ? '<br><b>Stacked conveyor poles</b> — this run is shared by: ' + esc(t.getAttribute('data-stack')) : '') +
        (cap ? ' · ' + Math.round(rate / cap * 100) + '% of ' + (C.isFluid(item) ? 'Mk.' + state.pipe + ' pipe' : 'Mk.' + state.belt + ' belt') : '') +
        (t.getAttribute('data-lbl') ? '<br>' + esc(t.getAttribute('data-lbl')) : '');
    }
    tip.innerHTML = html; tip.style.display = 'block';
    placeTip(ev);
  }

  // ---------- machine popover ----------
  var pop = { step: null, idx: null };
  function openPop(stepId, idx) {
    var s = sol.steps[stepId]; pop.item = s.item; pop.idx = idx;
    if (tip) tip.style.display = 'none';
    renderPop();
    $('#pop').classList.add('show'); $('#scrim').classList.add('show');
  }
  function closePop() { $('#pop').classList.remove('show'); $('#scrim').classList.remove('show'); clearHL(); }
  function curStep() { return sol.steps.filter(function (s) { return s.item === pop.item; })[0]; }
  function renderPop() {
    var s = curStep(); if (!s) { closePop(); return; }
    var idx = Math.min(pop.idx, s.count - 1), c = s.clocks[idx];
    var g = state.groups[s.item] || {};
    var recs = C.recipesFor(s.item, true);
    var slots = C.SLOOP_SLOTS[s.machine] || 1;
    var html = '<div class="ph"><div><b>' + esc(C.B[s.machine].n) + '</b> #' + (idx + 1) + ' of ' + s.count + '<div class="ps">' + glyph(s.item) + esc(C.iname(s.item)) + '</div></div><button class="x" id="pclose">×</button></div>';
    html += '<label>Variant<select id="ptier"' + (state.ie && s.machine !== 'Desc_AutoSmelter_C' ? '' : ' disabled') + '>' + [[1, 'Mk.1 (vanilla) · 100%'], [2, 'IE Mk.2 · 300% speed'], [3, 'IE Mk.3 · 500% speed']].map(function (t) { return '<option value="' + t[0] + '"' + (s.tier === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select>' + (state.ie ? '' : '<small>Turn on Industrial Evolution to unlock Mk.2/Mk.3</small>') + '</label>';
    html += '<label>Overclock <b id="pcv">' + pct(c.clock) + '</b><div class="sl"><input type="range" id="pclock" min="1" max="250" step="0.1" value="' + (c.clock * 100).toFixed(1) + '"><input type="number" id="pclockn" min="1" max="250" step="0.1" value="' + (c.clock * 100).toFixed(1) + '"></div></label>';
    html += '<div class="pr"><label class="ck"><input type="radio" name="pscope" value="one" checked> This machine only</label><label class="ck"><input type="radio" name="pscope" value="all"> Whole group (sets max clock)</label></div>';
    html += '<label class="ck"><input type="checkbox" id="psloop"' + (g.sloop ? ' checked' : '') + '> Somersloops (' + slots + ' per machine, doubles output, 4× power)</label>';
    var r = s.recipe, speed = s.speed * c.clock;
    html += '<div class="rates"><div><h5>In / min</h5>' + r.i.map(function (x) { return '<div>' + glyph(x[0]) + f2(C.perMin(x[1], r) * speed) + ' ' + esc(C.iname(x[0])) + '</div>'; }).join('') + '</div><div><h5>Out / min</h5>' +
      r.o.map(function (x) { return '<div>' + glyph(x[0]) + f2(C.perMin(x[1], r) * speed * s.amp) + ' ' + esc(C.iname(x[0])) + '</div>'; }).join('') + '</div></div>';
    html += '<div class="pf">' + f1(c.power) + ' MW this machine · ' + f1(s.power) + ' MW group' + (c.fixed ? ' · <a href="#" id="preset">reset to auto</a>' : '') + '</div>';
    $('#pop').innerHTML = html;
    $('#pclose').onclick = closePop;
    $('#ptier').onchange = function () { state.tiers[s.machine] = +this.value; clearOverridesFor(s.machine); run(renderPop); };
    function setClock(v) {
      v = Math.max(1, Math.min(250, +v || 100)) / 100;
      var scope = document.querySelector('input[name=pscope]:checked').value;
      if (scope === 'all') { state.groups[s.item] = Object.assign({}, state.groups[s.item], { cap: v }); delete state.overrides[s.item]; }
      else { state.overrides[s.item] = state.overrides[s.item] || {}; state.overrides[s.item][idx] = v; }
      run(renderPop);
    }
    $('#pclock').oninput = function () { $('#pclockn').value = this.value; $('#pcv').textContent = this.value + '%'; };
    $('#pclock').onchange = function () { setClock(this.value); };
    $('#pclockn').onchange = function () { setClock(this.value); };
    $('#psloop').onchange = function () { state.groups[s.item] = Object.assign({}, state.groups[s.item], { sloop: this.checked }); run(renderPop); };
    var rs = $('#preset'); if (rs) rs.onclick = function (ev) { ev.preventDefault(); delete state.overrides[s.item][idx]; run(renderPop); };
  }

  // ---------- export / import ----------
  function download(name, text, type) {
    var a = el('a', { href: URL.createObjectURL(new Blob([text], { type: type })), download: name });
    document.body.appendChild(a); a.click(); setTimeout(function () { a.remove(); }, 100);
  }
  function exportPlan() { download('factory-plan.json', JSON.stringify(state, null, 1), 'application/json'); }
  function importPlan(ev) {
    var f = ev.target.files[0]; if (!f) return;
    var rd = new FileReader();
    rd.onload = function () { try { Object.assign(state, JSON.parse(rd.result)); state.recipe = C.cleanSavedRecipes(state.recipe); saveAltRecipes(); syncControls(); run(); } catch (e) { alert('Not a valid plan file'); } };
    rd.readAsText(f); ev.target.value = '';
  }
  function syncControls() {
    $('#fw').value = state.W; $('#fl').value = state.L; $('#belt').value = state.belt; $('#pipe').value = state.pipe;
    ['alt:allowAlt', 'ie:ie', 'autosmelter:autoSmelter', 'ielin:ieLinear', 'oretop:oreTop', 'walls:walls', 'share:share', 'compress:compress', 'beltclip:beltClip', 'betweenfloors:betweenFloors', 'shapes:shapes'].forEach(function (p) { var a = p.split(':'); $('#' + a[0]).checked = !!state[a[1]]; });
    $('#clock').value = state.clockMode; $('#shape').value = state.shape || 'L'; $('#shape').disabled = !state.shapes; syncMode(); renderTargets();
  }
  function exportSVG() {
    if (lay && !renderFloors.showAll && lay.floors.length > 6) { renderFloors.showAll = true; renderFloors(); }
    var svgs = document.querySelectorAll('#floors svg.floor');
    var css = document.getElementById('svgcss').textContent;
    var cw = lay.Wm * PX + 28, ch = lay.Lm * PX + 28 + 30, cols = Math.min(4, svgs.length);
    var out = '<svg xmlns="http://www.w3.org/2000/svg" width="' + (cols * (cw + 20)) + '" height="' + (Math.ceil(svgs.length / cols) * (ch + 20) + 60) + '"><style>' + css + '</style><rect width="100%" height="100%" fill="#55554a"/><text x="20" y="38" fill="#ddd" font-size="24" font-family="sans-serif">' + esc($('#title').textContent) + '</text>';
    svgs.forEach(function (s, i) {
      var x = (i % cols) * (cw + 20) + 10, y = Math.floor(i / cols) * (ch + 20) + 60;
      out += '<text x="' + x + '" y="' + (y + 16) + '" fill="#ddd" font-size="14" font-family="sans-serif">Floor ' + (i + 1) + '</text><g transform="translate(' + x + ',' + (y + 24) + ')"><svg width="' + cw + '" height="' + (ch - 30) + '" viewBox="' + s.getAttribute('viewBox') + '">' + s.innerHTML + '</svg></g>';
    });
    download('factory-floors.svg', out + '</svg>', 'image/svg+xml');
  }

  // ---------- main ----------
  function hasTarget() { return state.targets.some(function (t) { return t.item && t.rate > 0; }); }
  function sideInfo() {
    $('#plateinfo').textContent = state.mode === 'single'
      ? 'Single Floor: no footprint to set — the platform is sized automatically, however large the build needs, and drawn on one floor. Belts are 2 m wide (4 per foundation) and never run under machines.'
      : 'Floor plate: ' + state.W * 8 + ' m × ' + state.L * 8 + ' m per floor' + (state.shapes ? ', ' + state.shape + ' shape outline' : '') + ', no size limit. Machines fill the footprint reasonably spaced, smelters on the lower floors and output at the top; belts are 2 m wide (4 per foundation) and never run under machines.';
    var ie = state.ie && sol ? Object.keys(sol.steps.reduce(function (a, s) { if ((state.tiers[s.machine] || 2) > 1) a[s.machine] = 1; return a; }, {})).length : 0;
    $('#autostate').textContent = state.autoSmelter ? 'Mod on: Automatic Instant Smelters handle ore to ingots, quartz and concrete. One unit per input belt, vanilla ratios. Footprint about 3 × 6 m.' : 'One unit per input belt, vanilla ratios. Footprint about 3 × 6 m.';
    $('#iestate').textContent = !state.ie ? 'Right now: every step is vanilla.' : ie ? 'Mod on: machines default to IE Mk.2 (300% speed, 3× power). ' + ie + ' machine type' + (ie === 1 ? '' : 's') + ' modded; lower any below or on the machine.' : 'Mod on. Pick Mk.2 / Mk.3 per machine below or on any machine.';
  }
  function welcome() {
    sol = null; lay = null;
    $('#title').innerHTML = '<span class="vw">VERTI</span><span class="vo">FACTORY</span>'; $('#sub1').textContent = 'Vertical factory planner';
    $('#summary').innerHTML = ''; var rb = $('#rawbox'); if (rb) rb.innerHTML = '';
    $('#recipes').innerHTML = '<p class="hint">Pick a product first.</p>';
    $('#floors').innerHTML = '<div class="welcome"><h2><span class="vw">VERTI</span><span class="vo">FACTORY</span></h2><p>Set your foundation footing, choose the part you want and how many per minute, and I\'ll stack it floor by floor: every machine, belt, splitter, merger and conveyor lift, fitted inside your walls.</p><button class="btn" id="wgo">Choose a part</button></div>';
    $('#wgo').onclick = function () { var s = document.querySelector('.tsel'); if (s) { s.scrollIntoView({ behavior: 'smooth', block: 'center' }); s.focus(); } };
  }
  var runCache = {}, runTimer = null;
  function run(after) {
    sideInfo();
    if (!hasTarget()) { welcome(); return; }
    var tok = ++runTok, fl = $('#floors');
    renderFloors.showAll = false;
    if (fl && !fl.querySelector('.routing')) fl.insertAdjacentHTML('afterbegin', '<div class="warn routing">Routing conveyor lifts…</div>');
    clearTimeout(runTimer);
    runTimer = setTimeout(function () {
      if (tok !== runTok) return;
      try {
        var key = JSON.stringify(state);
        if (runCache[key]) { sol = runCache[key].sol; lay = runCache[key].lay; }
        else {
          sol = C.solve(state);
          lay = C.layout(sol, Object.assign({}, state, { single: state.mode === 'single', oneStep: state.mode !== 'single' && state.compress === false }));

          if (Object.keys(runCache).length > 24) runCache = {};
          runCache[key] = { sol: sol, lay: lay };
        }
      } catch (e) { console.error(e); $('#summary').innerHTML = '<div class="warn">Could not solve: ' + esc(e.message) + '</div>'; return; }
      renderRecipes(); renderSummary(); renderRaw(); renderFloors(); sideInfo();
      if (after) after();
    }, 180);
  }
  var runTok = 0;
  $('#scrim').onclick = closePop;
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePop(); });
  var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { if (lay) renderFloors(); }, 150); });
  buildControls(); run();
})();
