// ===== UI: controls, SVG floor cards, popover, highlight =====
(function () {
  var C = CORE, $ = function (s) { return document.querySelector(s); };
  var state = {
    targets: [{ item: '', rate: 10 }], allowAlt: false, recipe: {}, imports: {},
    ie: false, tiers: {}, ieLinear: true, clockMode: 'even', groups: {}, overrides: {},
    W: 3, L: 4, maxF: 0, H: 12, autoRaise: false, oreTop: false, belt: 3, pipe: 1, walls: true, share: true
  };
  var sol, lay, PX = 12;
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
    var fm = $('#fmax'); fm.value = state.maxF || ''; fm.onchange = function () { state.maxF = Math.max(0, Math.min(99, Math.floor(+this.value) || 0)); this.value = state.maxF || ''; run(); };
    $('#belt').value = state.belt; $('#belt').onchange = function () { state.belt = +this.value; run(); };
    $('#pipe').value = state.pipe; $('#pipe').onchange = function () { state.pipe = +this.value; run(); };
    bindChk('#alt', 'allowAlt'); bindChk('#ie', 'ie'); bindChk('#ielin', 'ieLinear');
    bindChk('#oretop', 'oreTop'); bindChk('#walls', 'walls'); bindChk('#share', 'share');
    $('#clock').value = state.clockMode; $('#clock').onchange = function () { state.clockMode = this.value; run(); };
    $('#addT').onclick = function () { state.targets.push({ item: '', rate: 10 }); renderTargets(); };
    $('#exp').onclick = exportPlan; $('#imp').onclick = function () { var b = this, t = b.textContent; b.textContent = 'Choose a plan file…'; setTimeout(function () { b.textContent = t; }, 2500); $('#impf').click(); };
    $('#impf').onchange = importPlan; $('#svg').onclick = exportSVG;
    $('#drawer').onclick = function () { document.body.classList.toggle('open'); };
    $('#reset').onclick = function () { state.recipe = {}; state.groups = {}; state.overrides = {}; state.imports = {}; run(); };
  }
  function bindNum(sel, key) { var e = $(sel); e.value = state[key]; e.onchange = function () { state[key] = Math.max(1, Math.min(20, +this.value || 1)); this.value = state[key]; run(); }; }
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
      sel.onchange = function () { state.recipe[k] = this.value; delete state.overrides[k]; run(); };
      var imp = el('input', { type: 'checkbox', title: 'Import from outside instead of producing' });
      imp.checked = !!state.imports[k]; imp.onchange = function () { state.imports[k] = this.checked; run(); };
      box.appendChild(el('div', { class: 'rrow' }, [el('div', { class: 'rn', html: glyph(k) + esc(C.iname(k)) }), sel,
        el('label', { class: 'imp' }, [imp, 'import'])]));
    });
    // tiers
    var tb = $('#tiers'); tb.innerHTML = '';
    tb.style.display = state.ie ? '' : 'none';
    var used = {}; sol.steps.forEach(function (s) { used[s.machine] = 1; });
    Object.keys(used).forEach(function (m) {
      var sel = el('select', {});
      [[1, 'Mk.1 (vanilla)'], [2, 'IE Mk.2 · 300%'], [3, 'IE Mk.3 · 500%']].forEach(function (t) {
        var o = el('option', { value: t[0] }, [t[1]]); if ((state.tiers[m] || 2) === t[0]) o.selected = true; sel.appendChild(o);
      });
      sel.onchange = function () { state.tiers[m] = +this.value; clearOverridesFor(m); run(); };
      tb.appendChild(el('div', { class: 'rrow' }, [el('div', { class: 'rn' }, [C.B[m].n]), sel]));
    });
  }
  function clearOverridesFor(m) { sol.steps.forEach(function (s) { if (s.machine === m) delete state.overrides[s.item]; }); }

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
    html += '<div class="sumrow"><h4>Footprint</h4><span class="chip">' + state.W + '×' + state.L + ' foundations (' + lay.Wm + '×' + lay.Lm + ' m)</span></div>';
    var w = lay.warn.slice();
    if (issues) w.unshift(issues + ' layout issue(s); see red badges on floor cards');
    sol.steps.forEach(function (s) { if (s.over) w.push(C.iname(s.item) + ': custom clocks over-produce'); });
    if (w.length) html += '<div class="warn">' + w.map(esc).join('<br>') + '</div>';
    $('#summary').innerHTML = html;
    var tgt = sol.steps.filter(function (s) { return sol.targets[s.item]; });
    $('#title').textContent = Object.keys(sol.targets).map(function (k) { return 'x' + f2(sol.targets[k]) + ' ' + C.iname(k); }).join(' + ') + ' Factory';
    $('#sub1').textContent = sol.steps.some(function (s) { return s.recipe.alt; }) ? 'Alternate Recipes' : 'Base Recipes';
    // ratio strip
    var strip = sol.steps.map(function (s) {
      var r = s.recipe;
      var ins = r.i.map(function (x) { return '<span class="rc">x' + f2(x[1]) + ' ' + glyph(x[0]) + '</span>'; }).join('');
      var outs = r.o.map(function (x) { return '<span class="rc">x' + f2(x[1] * s.amp) + ' ' + glyph(x[0]) + '</span>'; }).join('');
      return '<div class="ratio" data-step="' + s.id + '" title="' + esc(r.name + ' in ' + C.B[s.machine].n) + '"><div class="io">' + ins + '</div><span class="tp">' + f2(r.t / s.speed) + 's</span><div class="io">' + outs + '</div><span class="cnt">×' + s.count + '</span></div>';
    }).join('');
    $('#strip').innerHTML = strip;
  }

  // ---------- floor cards ----------
  function machineSVG(e, s, ghost) {
    var x = e.x * PX, y = e.y * PX, w = e.w * PX, l = e.l * PX;
    var g = '<g class="el mach s' + s.id + ' st-' + cls(s.item) + (e.bad ? ' bad' : '') + '" data-step="' + s.id + '" data-idx="' + e.idx + '">';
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
    var dataI = ' data-step="' + e.step + '" data-item="' + (e.item || '') + '" data-rate="' + (e.rate || 0) + '" data-cap="' + (e.cap || 0) + '"';
    if (e.t === 'machine') return machineSVG(e, s, ghost);
    if (e.t === 'belt') {
      var d = 'M' + e.pts.map(function (p) { return (p[0] * PX).toFixed(1) + ' ' + (p[1] * PX).toFixed(1); }).join(' L');
      var role = e.band === 'in' ? ' in-' + it : e.band === 'out' ? ' out-' + it : (e.out ? ' out-' + it : ' in-' + it);
      return '<path class="el belt' + (fl ? ' pipe' : '') + (e.bridge ? ' bridge' : '') + (e.bad ? ' bad' : '') + common + role + (e.pct > 1 ? ' over' : '') + '"' + dataI + ' d="' + d + '"/>';
    }
    if (e.t === 'split' || e.t === 'merge') {
      var cx = (e.x + 2) * PX, cy = (e.y + 2) * PX;
      if (fl) return '<g class="el junc' + common + (e.t === 'merge' ? ' out-' + it : ' in-' + it) + '"' + dataI + '><circle cx="' + cx + '" cy="' + cy + '" r="' + 1.1 * PX + '"/></g>';
      return '<g class="el ' + e.t + common + (e.t === 'merge' ? ' out-' + it : ' in-' + it) + (e.bad ? ' bad' : '') + '"' + dataI + '>' +
        '<polygon class="ring" points="' + octo(cx, cy, 1.95 * PX) + '"/><polygon class="core" points="' + octo(cx, cy, 1.25 * PX) + '"/>' +
        '<circle class="hub" cx="' + cx + '" cy="' + cy + '" r="' + 0.7 * PX + '"/></g>';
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
    // foundations
    for (var i = 0; i < state.W; i++) for (var j = 0; j < state.L; j++) {
      out += '<rect class="fnd" x="' + (i * 8 * PX + 1.5) + '" y="' + (j * 8 * PX + 1.5) + '" width="' + (8 * PX - 3) + '" height="' + (8 * PX - 3) + '" rx="5"/>';
      out += '<rect class="fndi" x="' + (i * 8 * PX + 0.9 * PX) + '" y="' + (j * 8 * PX + 0.9 * PX) + '" width="' + (6.2 * PX) + '" height="' + (6.2 * PX) + '" rx="3"/>';
    }
    if (state.walls) out += '<rect class="wall" x="' + (-0.5 * PX) + '" y="' + (-0.5 * PX) + '" width="' + (w + PX) + '" height="' + (h + PX) + '"/>';
    // ghost of floor below
    var below = lay.floors[fi - 1];
    if (below) {
      out += '<g class="ghost">';
      below.els.forEach(function (e) { if (e.t !== 'belt' || e.band !== 'stub') out += elSVG(e, sol, true); });
      out += '</g>';
    }
    var order = { belt: 0, split: 1, merge: 1, lift: 2, machine: 3 };
    f.els.slice().sort(function (a, b) { return (order[a.t] + (a.bridge ? 0.5 : 0)) - (order[b.t] + (b.bridge ? 0.5 : 0)); }).forEach(function (e) { out += elSVG(e, sol, false); });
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
        '</ul><p>' + (rf ? 'The conveyor lifts need more room: try a wider or deeper footing, or split the build into two towers.' : 'Try at least <b>' + Math.max(state.W, lay.need.W) + ' × ' + Math.max(state.L, lay.need.L) + ' foundations</b>' + '.') + ' Nothing is drawn until every floor fits with walls and no overlaps.</p></div>';
      return;
    }
    if (lay.over) {
      var sg = lay.over.sug;
      box.insertAdjacentHTML('beforeend', '<div class="nofit overf"><h2>⚠ Factory needs more floors or a larger footing</h2><p>This build stacks into <b>' + lay.over.n + ' floors</b> on ' + state.W + ' × ' + state.L + ' foundations, over your limit of ' + state.maxF + '. ' +
        (sg ? 'A <b>' + sg.W + ' × ' + sg.L + '</b> footing fits it in ' + sg.floors + ' floor' + (sg.floors === 1 ? '' : 's') + '.</p><button class="btn" id="usesug">Use ' + sg.W + ' × ' + sg.L + '</button>' : 'No footing up to 20 × 20 fits it in ' + state.maxF + ' floors. Raise the floor limit or split the build into two towers.</p>') + '</div>');
      if (sg) $('#usesug').onclick = function () { state.W = sg.W; state.L = sg.L; syncControls(); run(); };
    }
    var cols = Math.max(1, Math.floor((box.clientWidth + 40) / 430));
    var n = lay.floors.length;
    lay.floors.forEach(function (f, fi) {
      var steps = {}; f.rows.forEach(function (r) { steps[r.step.id] = (steps[r.step.id] || 0) + r.n; });
      var what = Object.keys(steps).map(function (id) { var s = sol.steps[id]; return C.SHORT[s.machine] + ' ×' + steps[id] + ' · ' + C.iname(s.item); }).join('  |  ');
      var ok = !f.issues.length;
      var badge = ok ? '<span class="ok">Fits with walls ✓</span>' : '<span class="no" title="' + esc(f.issues.join('\n')) + '">✕ ' + esc(f.issues[0]) + (f.issues.length > 1 ? ' +' + (f.issues.length - 1) : '') + '</span>';
      var card = el('div', { class: 'card' + (ok ? '' : ' hasbad') });
      card.innerHTML = '<div class="ch"><b>Floor ' + (fi + 1) + ' of ' + n + '</b><span class="pw">' + f1(f.power) + ' MW · tallest machine ' + f.H + ' m</span></div><div class="cw">' + esc(what) + '</div>' + floorSVG(f, fi) + '<div class="cf">' + badge + '</div>';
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
    box.style.setProperty('--cols', cols);
    bindSVG();
  }

  // ---------- interaction ----------
  var tip = null;
  function bindSVG() {
    var box = $('#floors');
    box.onmouseover = function (ev) { var t = ev.target.closest('.el'); if (!t || t.closest('.ghost')) return; highlight(t); showTip(t, ev); };
    box.onmousemove = function (ev) { if (tip && tip.style.display === 'block') { tip.style.left = (ev.clientX + 14) + 'px'; tip.style.top = (ev.clientY + 14) + 'px'; } };
    box.onmouseout = function (ev) { var t = ev.target.closest('.el'); if (t && !(ev.relatedTarget && t.contains(ev.relatedTarget))) clearHL(); };
    box.onclick = function (ev) {
      var t = ev.target.closest('.el'); if (!t || t.closest('.ghost')) { clearHL(); return; }
      highlight(t);
      if (t.classList.contains('mach')) openPop(+t.getAttribute('data-step'), +t.getAttribute('data-idx'));
      else showTip(t, ev, true);
    };
  }
  function highlight(t) {
    clearHL(true);
    var s = sol.steps[+t.getAttribute('data-step')];
    var sel = [];
    if (t.classList.contains('mach') || t.classList.contains('split') || t.classList.contains('merge')) {
      sel.push('.s' + s.id);
      s.ins.forEach(function (x) { sel.push('.lift-' + cls(x.item) + '.s' + s.id, '.out-' + cls(x.item)); });
      s.outs.forEach(function (x) { sel.push('.lift-' + cls(x.item), '.in-' + cls(x.item)); });
    } else {
      var it = cls(t.getAttribute('data-item'));
      sel.push('.it-' + it, '.s' + s.id + '.mach');
      sol.steps.forEach(function (o) {
        if (o.ins.some(function (x) { return cls(x.item) === it; }) || o.outs.some(function (x) { return cls(x.item) === it; })) sel.push('.s' + o.id + '.mach');
      });
    }
    document.body.classList.add('hl');
    document.querySelectorAll('#floors ' + sel.map(function (q) { return '.floor > ' + q; }).join(',#floors ')).forEach(function (n) { n.classList.add('on'); });
    document.querySelectorAll('.ratio[data-step="' + s.id + '"]').forEach(function (n) { n.classList.add('on'); });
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
      html = '<b>' + esc(C.B[s.machine].n) + (s.tier > 1 ? ' Mk.' + s.tier : '') + '</b><br>' + esc(s.recipe.name) + '<br>Clock ' + pct(c.clock) + ' · ' + f1(c.power) + ' MW<br><i>Click to tune</i>';
    } else {
      var item = t.getAttribute('data-item'), rate = +t.getAttribute('data-rate'), cap = +t.getAttribute('data-cap');
      var kind = t.classList.contains('lift') ? (C.isFluid(item) ? 'Pipe riser' : 'Conveyor lift') : t.classList.contains('split') ? 'Splitter' : t.classList.contains('merge') ? 'Merger' : C.isFluid(item) ? 'Pipe' : 'Belt';
      html = '<b>' + kind + '</b><br>' + esc(C.iname(item)) + (rate ? '<br>' + f2(rate) + (C.isFluid(item) ? ' m³' : '') + '/min' : '') +
        (cap ? ' · ' + Math.round(rate / cap * 100) + '% of ' + (C.isFluid(item) ? 'Mk.' + state.pipe + ' pipe' : 'Mk.' + state.belt + ' belt') : '') +
        (t.getAttribute('data-lbl') ? '<br>' + esc(t.getAttribute('data-lbl')) : '');
    }
    tip.innerHTML = html; tip.style.display = 'block';
    tip.style.left = Math.min(window.innerWidth - 240, ev.clientX + 14) + 'px'; tip.style.top = (ev.clientY + 14) + 'px';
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
    html += '<label>Recipe<select id="precipe">' + recs.map(function (r) { return '<option value="' + r.id + '"' + (r.id === s.recipe.id ? ' selected' : '') + '>' + (r.alt ? '★ ' : '') + esc(r.name.replace('Alternate: ', 'Alt: ')) + '</option>'; }).join('') + '</select></label>';
    html += '<label>Variant<select id="ptier"' + (state.ie ? '' : ' disabled') + '>' + [[1, 'Mk.1 (vanilla) · 100%'], [2, 'IE Mk.2 · 300% speed'], [3, 'IE Mk.3 · 500% speed']].map(function (t) { return '<option value="' + t[0] + '"' + (s.tier === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select>' + (state.ie ? '' : '<small>Turn on Industrial Evolution to unlock Mk.2/Mk.3</small>') + '</label>';
    html += '<label>Overclock <b id="pcv">' + pct(c.clock) + '</b><div class="sl"><input type="range" id="pclock" min="1" max="250" step="0.1" value="' + (c.clock * 100).toFixed(1) + '"><input type="number" id="pclockn" min="1" max="250" step="0.1" value="' + (c.clock * 100).toFixed(1) + '"></div></label>';
    html += '<div class="pr"><label class="ck"><input type="radio" name="pscope" value="one" checked> This machine only</label><label class="ck"><input type="radio" name="pscope" value="all"> Whole group (sets max clock)</label></div>';
    html += '<label class="ck"><input type="checkbox" id="psloop"' + (g.sloop ? ' checked' : '') + '> Somersloops (' + slots + ' per machine, doubles output, 4× power)</label>';
    var r = s.recipe, speed = s.speed * c.clock;
    html += '<div class="rates"><div><h5>In / min</h5>' + r.i.map(function (x) { return '<div>' + glyph(x[0]) + f2(C.perMin(x[1], r) * speed) + ' ' + esc(C.iname(x[0])) + '</div>'; }).join('') + '</div><div><h5>Out / min</h5>' +
      r.o.map(function (x) { return '<div>' + glyph(x[0]) + f2(C.perMin(x[1], r) * speed * s.amp) + ' ' + esc(C.iname(x[0])) + '</div>'; }).join('') + '</div></div>';
    html += '<div class="pf">' + f1(c.power) + ' MW this machine · ' + f1(s.power) + ' MW group' + (c.fixed ? ' · <a href="#" id="preset">reset to auto</a>' : '') + '</div>';
    $('#pop').innerHTML = html;
    $('#pclose').onclick = closePop;
    $('#precipe').onchange = function () { state.recipe[s.item] = this.value; if (C.BY_ID[this.value].alt) state.allowAlt = state.allowAlt; delete state.overrides[s.item]; run(renderPop); };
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
    rd.onload = function () { try { Object.assign(state, JSON.parse(rd.result)); syncControls(); run(); } catch (e) { alert('Not a valid plan file'); } };
    rd.readAsText(f); ev.target.value = '';
  }
  function syncControls() {
    $('#fw').value = state.W; $('#fl').value = state.L; $('#fmax').value = state.maxF || ''; $('#belt').value = state.belt; $('#pipe').value = state.pipe;
    ['alt:allowAlt', 'ie:ie', 'ielin:ieLinear', 'oretop:oreTop', 'walls:walls', 'share:share'].forEach(function (p) { var a = p.split(':'); $('#' + a[0]).checked = !!state[a[1]]; });
    $('#clock').value = state.clockMode; renderTargets();
  }
  function exportSVG() {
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
    $('#plateinfo').textContent = 'Floor plate: ' + state.W * 8 + ' m × ' + state.L * 8 + ' m per floor. Walls sit on the edge, and conveyor lifts run up 2 m columns along both long sides, lined up floor to floor, before machines are placed.';
    var ie = state.ie && sol ? Object.keys(sol.steps.reduce(function (a, s) { if ((state.tiers[s.machine] || 2) > 1) a[s.machine] = 1; return a; }, {})).length : 0;
    $('#iestate').textContent = !state.ie ? 'Right now: every step is vanilla.' : ie ? 'Mod on: machines default to IE Mk.2 (300% speed, 3× power). ' + ie + ' machine type' + (ie === 1 ? '' : 's') + ' modded; lower any below or on the machine.' : 'Mod on. Pick Mk.2 / Mk.3 per machine below or on any machine.';
  }
  function welcome() {
    sol = null; lay = null;
    $('#title').innerHTML = '<span class="vw">VERTI</span><span class="vo">FACTORY</span>'; $('#sub1').textContent = 'Vertical factory planner';
    $('#summary').innerHTML = ''; $('#strip').innerHTML = '';
    $('#recipes').innerHTML = '<p class="hint">Pick a product first.</p>';
    $('#floors').innerHTML = '<div class="welcome"><h2><span class="vw">VERTI</span><span class="vo">FACTORY</span></h2><p>Set your foundation footing, choose the part you want and how many per minute, and I\'ll stack it floor by floor: every machine, belt, splitter, merger and conveyor lift, fitted inside your walls.</p><button class="btn" id="wgo">Choose a part</button></div>';
    $('#wgo').onclick = function () { var s = document.querySelector('.tsel'); if (s) { s.scrollIntoView({ behavior: 'smooth', block: 'center' }); s.focus(); } };
  }
  function run(after) {
    sideInfo();
    if (!hasTarget()) { welcome(); return; }
    var tok = ++runTok, fl = $('#floors');
    if (fl) fl.insertAdjacentHTML('afterbegin', '<div class="warn routing">Routing conveyor lifts…</div>');
    setTimeout(function () {
      if (tok !== runTok) return;
      try {
        sol = C.solve(state);
        lay = C.layout(sol, state);
        if (state.maxF > 0 && !lay.fail.length && lay.floors.length > state.maxF)
          lay.over = { n: lay.floors.length, sug: C.suggestFootprint(sol, state, state.maxF) };
      } catch (e) { console.error(e); $('#summary').innerHTML = '<div class="warn">Could not solve: ' + esc(e.message) + '</div>'; return; }
      renderRecipes(); renderSummary(); renderFloors(); sideInfo();
      if (after) after();
    }, 20);
  }
  var runTok = 0;
  $('#scrim').onclick = closePop;
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePop(); });
  var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { if (lay) renderFloors(); }, 150); });
  buildControls(); run();
})();
