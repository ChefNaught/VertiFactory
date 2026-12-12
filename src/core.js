// ===== Core: data helpers, solver, layout (DOM-free) =====
var CORE = (function () {
  var D = (typeof window !== 'undefined' ? window : global).DATA;
  var R = D.recipes, I = D.items, B = D.buildings;
  var RAW = {}; D.resources.forEach(function (k) { RAW[k] = 1; });
  var BY_ID = {}; R.forEach(function (r) { BY_ID[r.id] = r; });
  var PRODUCERS = {};
  R.forEach(function (r) { r.o.forEach(function (o) { (PRODUCERS[o[0]] = PRODUCERS[o[0]] || []).push(r); }); });

  var SLOOP_SLOTS = { Desc_SmelterMk1_C: 1, Desc_ConstructorMk1_C: 1, Desc_AssemblerMk1_C: 2, Desc_FoundryMk1_C: 2,
    Desc_OilRefinery_C: 2, Desc_Packager_C: 2, Desc_ManufacturerMk1_C: 4, Desc_Blender_C: 4,
    Desc_HadronCollider_C: 4, Desc_Converter_C: 2, Desc_QuantumEncoder_C: 4 };
  var SHORT = { Desc_SmelterMk1_C: 'Smelter', Desc_ConstructorMk1_C: 'Constructor', Desc_AssemblerMk1_C: 'Assembler',
    Desc_FoundryMk1_C: 'Foundry', Desc_ManufacturerMk1_C: 'Manufacturer', Desc_OilRefinery_C: 'Refinery',
    Desc_Packager_C: 'Packager', Desc_Blender_C: 'Blender', Desc_HadronCollider_C: 'Particle Acc.',
    Desc_Converter_C: 'Converter', Desc_QuantumEncoder_C: 'Quantum Enc.' };
  var TIER_SPEED = { 1: 1, 2: 3, 3: 5 }, TIER_POWER = { 1: 1, 2: 3, 3: 5 };
  var BELTS = { 1: 60, 2: 120, 3: 270, 4: 480, 5: 780, 6: 1200 }, PIPES = { 1: 300, 2: 600 };

  function iname(k) { return I[k] ? I[k].n : k; }
  function isFluid(k) { return !!(I[k] && I[k].f); }
  function producible() {
    return Object.keys(PRODUCERS).filter(function (k) { return !RAW[k] || PRODUCERS[k].some(function (r) { return r.o[0][0] === k && r.m !== 'Desc_Packager_C'; }); })
      .sort(function (a, b) { return iname(a).localeCompare(iname(b)); });
  }
  function recipesFor(item, allowAlt) {
    return (PRODUCERS[item] || []).filter(function (r) { return allowAlt || !r.alt; });
  }
  function score(r, item) {
    var s = 0;
    if (r.alt) s += 100;
    if (r.o[0][0] !== item) s += 20;
    if (r.m === 'Desc_Packager_C' || /^Unpackage/.test(r.name)) s += 50;
    if (r.m === 'Desc_Converter_C') s += 40;
    return s;
  }
  function defaultRecipe(item, allowAlt) {
    var c = recipesFor(item, allowAlt);
    if (!c.length) c = recipesFor(item, true);
    if (!c.length) return null;
    return c.slice().sort(function (a, b) { return score(a, item) - score(b, item); })[0];
  }
  function basePower(r) {
    var b = B[r.m];
    if (typeof b.p === 'number' && b.p > 0) return b.p;
    if (r.vp) return (r.vp[0] + r.vp[1]) / 2;
    return 0;
  }
  function perMin(amt, r) { return amt * 60 / r.t; }

  // ---- Solver ----
  // state: {targets:[{item,rate}], allowAlt, recipe:{item:id}, imports:{item:1}, ie, tiers:{bKey:1|2|3},
  //         ieLinear, clockMode:'even'|'max', groups:{item:{cap,sloop}}, overrides:{item:{idx:clock}}}
  function recipeOf(state, item) {
    var id = state.recipe[item];
    var r = id && BY_ID[id];
    if (r && r.o.some(function (o) { return o[0] === item; })) return r;
    return defaultRecipe(item, state.allowAlt);
  }
  function isInput(state, item) { return RAW[item] || state.imports[item] || !recipeOf(state, item); }

  function solve(state) {
    var prod = {}; // item -> rate produced by its own step
    var tgt = {};
    state.targets.forEach(function (t) { if (t.item && t.rate > 0) tgt[t.item] = (tgt[t.item] || 0) + +t.rate; });
    var flows;
    for (var it = 0; it < 80; it++) {
      var cons = {}, supply = {};
      Object.keys(prod).forEach(function (item) {
        var r = recipeOf(state, item), amp = ampOf(state, item, r);
        var mainOut = r.o.filter(function (o) { return o[0] === item; })[0];
        var me = prod[item] / (perMin(mainOut[1], r) * amp); // Mk1-100% machine equivalents
        r.i.forEach(function (x) { cons[x[0]] = (cons[x[0]] || 0) + me * perMin(x[1], r); });
        r.o.forEach(function (x) { if (x[0] !== item) supply[x[0]] = (supply[x[0]] || 0) + me * perMin(x[1], r) * amp; });
      });
      var np = {}, changed = false;
      var keys = {}; Object.keys(tgt).concat(Object.keys(cons)).forEach(function (k) { keys[k] = 1; });
      Object.keys(keys).forEach(function (k) {
        if (isInput(state, k)) return;
        var need = (tgt[k] || 0) + (cons[k] || 0) - (supply[k] || 0);
        if (need > 1e-9) np[k] = need;
      });
      Object.keys(np).concat(Object.keys(prod)).forEach(function (k) {
        if (Math.abs((np[k] || 0) - (prod[k] || 0)) > 1e-7) changed = true;
      });
      prod = np; flows = { cons: cons, supply: supply };
      if (!changed) break;
    }
    // build steps
    var steps = [], inputs = {}, outputs = {};
    Object.keys(prod).forEach(function (item) {
      var r = recipeOf(state, item), amp = ampOf(state, item, r);
      var mainOut = r.o.filter(function (o) { return o[0] === item; })[0];
      var me = prod[item] / (perMin(mainOut[1], r) * amp);
      steps.push(buildStep(state, item, r, me, amp));
    });
    // net external inputs / outputs
    var net = {};
    steps.forEach(function (s) {
      s.ins.forEach(function (x) { net[x.item] = (net[x.item] || 0) - x.rate; });
      s.outs.forEach(function (x) { net[x.item] = (net[x.item] || 0) + x.rate; });
    });
    Object.keys(net).forEach(function (k) {
      if (net[k] < -1e-6) inputs[k] = -net[k];
      else if (net[k] > 1e-6) outputs[k] = net[k];
    });
    // depth from targets (for floor order)
    var depth = {};
    function dfs(item, d, seen) {
      if (seen[item] || isInput(state, item)) return;
      if ((depth[item] || 0) >= d && depth[item] !== undefined) return;
      depth[item] = d; seen[item] = 1;
      recipeOf(state, item).i.forEach(function (x) { dfs(x[0], d + 1, seen); });
      delete seen[item];
    }
    Object.keys(tgt).forEach(function (k) { dfs(k, 0, {}); });
    steps.forEach(function (s) { s.depth = depth[s.item] || 0; });
    steps.sort(function (a, b) { return b.depth - a.depth || a.item.localeCompare(b.item); });
    steps.forEach(function (s, i) { s.id = i; });
    var power = steps.reduce(function (a, s) { return a + s.power; }, 0);
    return { steps: steps, inputs: inputs, outputs: outputs, power: power, targets: tgt };
  }

  function ampOf(state, item, r) { var g = state.groups[item]; return g && g.sloop ? 2 : 1; }

  function buildStep(state, item, r, me, amp) {
    var tier = state.ie ? (state.tiers[r.m] || 2) : 1; // IE on: every machine defaults to Mk.2 (first IE step, Mateo), lower it per machine
    var speed = TIER_SPEED[tier];
    var g = state.groups[item] || {};
    var cap = Math.min(2.5, Math.max(0.01, g.cap || 1));
    var ov = state.overrides[item] || {};
    var need = me / speed; // in machine-at-100% units of this tier
    var clocks = [];
    var fixedIdx = Object.keys(ov).map(Number).sort(function (a, b) { return a - b; });
    var covered = 0;
    fixedIdx.forEach(function (i) { covered += ov[i]; });
    var rem = Math.max(0, need - covered);
    var nOther = rem > 1e-9 ? Math.ceil(rem / cap - 1e-9) : 0;
    var total = fixedIdx.length + nOther;
    var others = [];
    if (nOther) {
      if (state.clockMode === 'max') {
        for (var k = 0; k < nOther; k++) others.push(k < nOther - 1 ? cap : rem - cap * (nOther - 1));
      } else for (var j = 0; j < nOther; j++) others.push(rem / nOther);
    }
    var oi = 0;
    for (var m = 0; m < total; m++) {
      if (ov[m] !== undefined) clocks.push({ clock: ov[m], fixed: true });
      else clocks.push({ clock: others[oi++] || 0, fixed: false });
    }
    // overrides beyond total index
    fixedIdx.forEach(function (i) { if (i >= total) clocks.push({ clock: ov[i], fixed: true }); });
    var bp = basePower(r), pm = TIER_POWER[tier];
    var power = 0;
    clocks.forEach(function (c) {
      var f = state.ieLinear && tier > 1 ? c.clock : Math.pow(c.clock, 1.321928);
      c.power = bp * pm * f * (amp > 1 ? 4 : 1);
      power += c.power;
    });
    var actualMe = clocks.reduce(function (a, c) { return a + c.clock; }, 0) * speed;
    var ins = r.i.map(function (x) { return { item: x[0], rate: actualMe * perMin(x[1], r), per: perMin(x[1], r) * speed }; });
    var outs = r.o.map(function (x) { return { item: x[0], rate: actualMe * perMin(x[1], r) * amp, per: perMin(x[1], r) * speed * amp }; });
    return { item: item, recipe: r, machine: r.m, tier: tier, speed: speed, amp: amp, cap: cap,
      clocks: clocks, count: clocks.length, power: power, ins: ins, outs: outs, need: need,
      over: actualMe / speed - need > 1e-6 };
  }

  // ---- Layout ----
  // opts: {W, L (foundations), H (floor height m), autoRaise, oreTop, belt, pipe}
  var WALL = 0.5, LANE = 4, LIFT = 2, SP = 3, BELT = 2;
  // Floor model: a 2 m lift column runs down each long side (x 0.5-2.5 and W-2.5..W-0.5).
  // Lifts (active and pass-through) and vertical belts live only in those columns, so they line up floor to floor.
  // Machines, splitters, mergers and lane belts live between the columns. Each row has one lane per input and per output.
  function portOff(w, n, k) { return w / 2 + (k - (n - 1) / 2) * SP; }
  function innerX(Wm, K) { K = K || 1; return [WALL + K * LIFT, Wm - WALL - K * LIFT]; }
  function perRowFor(w, nI, nO, Wm, K) {
    var ix = innerX(Wm, K), span = ix[1] - ix[0], n = Math.floor((span + 1e-9) / w);
    while (n > 0) {
      var x0 = ix[0] + (span - n * w) / 2, ok = true;
      [nI, nO].forEach(function (np) { if (!np) return;
        if (x0 + portOff(w, np, 0) - 2 < ix[0] - 1e-6) ok = false;
        if (x0 + (n - 1) * w + portOff(w, np, np - 1) + 2 > ix[1] + 1e-6) ok = false; });
      if (ok) return n; n--;
    }
    return 0;
  }
  function layout(sol, opts) {
    // Extra lift columns are free when they don't cost machine rows, so start at the widest K that keeps the row count.
    function rowsAt(K) {
      return sol.steps.reduce(function (a, s) { var b = B[s.machine].s, pr = perRowFor(b.w, s.ins.length, s.outs.length, opts.W * 8, K); return a + (pr ? Math.ceil(s.count / pr) : 1e6); }, 0);
    }
    var r1 = rowsAt(1), Ks = 1;
    var KM = opts.W >= 8 ? 5 : 3;
    for (var k = 2; k <= KM; k++) if (rowsAt(k) <= r1) Ks = k;
    var order = []; for (k = Ks; k <= KM; k++) order.push(k); for (k = Ks - 1; k >= 1; k--) order.push(k);
    if (opts.Kfirst) order = [opts.Kfirst];
    if (opts.packOnly) { // quick floor-count estimate: densest packing, no lift routing
      var o3 = {}; for (var k3 in opts) o3[k3] = opts[k3]; o3.pack = 2;
      return layoutK(sol, o3, Ks, 0);
    }
    if (opts.pack === undefined) { // densest packing that routes; fall back to looser packing
      var rr, gdl;
      for (var pk = 2; pk >= -1; pk--) { // -1: plain packing, at most two rows a floor (fewer lifts to weave on big floors)
        var o2 = {}; for (var kk in opts) o2[kk] = opts[kk]; o2.pack = Math.max(0, pk); if (pk < 0) o2.maxBands = 2;
        if (pk === 2) gdl = Date.now() + (opts.totalMs || 5000);
        o2.gdl = pk <= 0 ? Math.max(gdl, Date.now() + 3000) : gdl; // plain packing always gets a fair try
        rr = layout(sol, o2);
        if (!rr.fail.length) return rr;
      }
      return rr;
    }
    var res, first;
    for (var oi = 0; oi < order.length; oi++) {
      if (opts.gdl && Date.now() > opts.gdl && first) break;
      var t0 = Date.now(); res = layoutK(sol, opts, order[oi], oi === order.length - 1 ? (opts.timeMs || 3000) : 700);
      if (opts.dbg) console.log('K', order[oi], Date.now() - t0, res.routeFail ? 'fail' : 'ok');
      if (!res.routeFail) return res;
      if (!first) first = res;
    }
    return first;
  }
  function layoutK(sol, opts, K, timeMs) {
    var Wm = opts.W * 8, Lm = opts.L * 8, innerL = Lm - 2 * WALL, ix = innerX(Wm, K), NC = 2 * K;
    function sideOf(c) { return c < K ? 0 : 1; }
    function colsOf(sd) { var a = []; for (var j = 0; j < K; j++) a.push(sd === 0 ? K - 1 - j : K + j); return a; } // inner first
    function innerOf(c) { var a = []; if (c < K) for (var j = c + 1; j < K; j++) a.push(j); else for (j = K; j < c; j++) a.push(j); return a; }
    function colX(c) { return c < K ? WALL + LIFT * (c + 0.5) : Wm - WALL - LIFT * (2 * K - 1 - c + 0.5); }
    var rows = [], fail = [], need = { W: 1, L: 1 };
    sol.steps.forEach(function (s) {
      var b = B[s.machine].s, nI = s.ins.length, nO = s.outs.length, name = B[s.machine].n + ' (' + iname(s.item) + ')';
      var perRow = perRowFor(b.w, nI, nO, Wm, K), depth = (nI + nO) * LANE + b.l;
      for (var Wf = 1; Wf <= 40; Wf++) if (perRowFor(b.w, nI, nO, Wf * 8, 1)) { need.W = Math.max(need.W, Wf); break; }
      need.L = Math.max(need.L, Math.ceil((depth + 2 * WALL) / 8));
      if (!perRow) fail.push(name + ' is ' + b.w + ' m wide; with ' + (2 * K) + ' lift columns of 2 m the floor has only ' + (ix[1] - ix[0]) + ' m between them');
      if (depth > innerL + 1e-9) fail.push(name + ' row needs ' + depth + ' m deep (' + nI + ' input lane' + (nI === 1 ? '' : 's') + ' + ' + b.l + ' m machine + ' + nO + ' output lane' + (nO === 1 ? '' : 's') + '); the floor has ' + innerL + ' m inside the walls');
      perRow = Math.max(1, perRow);
      for (var i = 0; i < s.count; i += perRow) {
        var n = Math.min(perRow, s.count - i), share = n / s.count;
        rows.push({ step: s, from: i, n: n, w: b.w, l: b.l, h: b.h, nI: nI, nO: nO, depth: depth,
          ins: s.ins.map(function (x) { return { item: x.item, rate: x.rate * share }; }),
          outs: s.outs.map(function (x) { return { item: x.item, rate: x.rate * share }; }) });
      }
    });
    fail = uniq(fail);
    if (fail.length) return { floors: [], Wm: Wm, Lm: Lm, warn: [], fail: fail, need: need };
    // assign rows to floors. pack >= 1: later rows whose inputs are already made may fill spare depth;
    // pack >= 2: two small rows may share a band side by side, each fed from its own side's lift columns.
    var span = ix[1] - ix[0], pack = opts.pack === undefined ? 2 : opts.pack;
    rows.forEach(function (r) {
      var pl = 0, pr = 0;
      [r.nI, r.nO].forEach(function (np) { if (!np) return;
        pl = Math.max(pl, 2 - portOff(r.w, np, 0)); pr = Math.max(pr, portOff(r.w, np, np - 1) + 2 - r.w); });
      r.pl = Math.max(0, pl); r.pr = Math.max(0, pr); r.ext = r.pl + r.n * r.w + r.pr;
    });
    var producersOf = {};
    rows.forEach(function (r) { r.outs.forEach(function (x) { (producersOf[x.item] = producersOf[x.item] || []).push(r); }); });
    var floors = [], placed = [], left = [], solo = [], consF = {}, prodF = {}, failFloor = -1, routeFail = false;
    var trunks = {}; // item -> {side, y, rate, from}
    var colHist = []; // per floor: column intervals
    function ready(r) { return r.ins.every(function (x) { return (producersOf[x.item] || []).every(function (q) { return q === r || placed.indexOf(q) >= 0; }); }); }
    function bandDepth(b) { return b.reduce(function (a, r) { return Math.max(a, r.depth); }, 0); }
    function usedOf(f) { return f.bands.reduce(function (a, b) { return a + bandDepth(b); }, 0); }
    function totalNeedFrom(item, fi) {
      var t = 0; floors.forEach(function (f, g) { if (g >= fi) f.rows.forEach(function (r) { r.ins.forEach(function (x) { if (x.item === item) t += x.rate; }); }); });
      return t;
    }
    function needAbove(item, fi) {
      if ((consF[item] || []).some(function (g) { return g > fi; })) return true;
      if (sol.outputs[item] && !(consF[item] || []).some(function (g) { return g > fi; })) {
        // product / surplus leaves through the top
        return true;
      }
      return (prodF[item] || []).some(function (g) { return g > fi; });
    }
    var firstStep = {};
    sol.steps.forEach(function (s) { s.outs.forEach(function (o) { if (firstStep[o.item] === undefined) firstStep[o.item] = s.id; }); s.ins.forEach(function (o) { if (firstStep[o.item] === undefined) firstStep[o.item] = s.id; }); });
    for (var att = 0; ; att++) {
      floors = []; placed = []; left = rows.slice(); fail = [];
      while (left.length) {
        var cur = { rows: [], bands: [] }; floors.push(cur);
        for (;;) {
          var put = false, used = usedOf(cur);
          for (var ci = 0; ci < left.length && !put; ci++) {
            var r = left[ci];
            if (ci > 0 && !pack) break;
            if (ci > 0 && !ready(r)) continue;
            if (pack >= 2) for (var bi = 0; bi < cur.bands.length && !put; bi++) {
              var b = cur.bands[bi];
              if (b.length !== 1 || b[0].ext + r.ext + 1 > span + 1e-9 || solo.indexOf(r) >= 0 || solo.indexOf(b[0]) >= 0) continue;
              var its = {}; b[0].ins.concat(b[0].outs).forEach(function (x) { its[x.item] = 1; });
              if (r.ins.concat(r.outs).some(function (x) { return its[x.item]; })) continue; // halves never share an item, so neither waits on a crossing
              if (used - bandDepth(b) + Math.max(bandDepth(b), r.depth) > innerL + 1e-9) continue;
              b.push(r); put = true;
            }
            if (!put && used + r.depth <= innerL + 1e-9 && cur.bands.length < (opts.maxBands || 4)) { cur.bands.push([r]); put = true; }
            if (put) { left.splice(ci, 1); placed.push(r); }
          }
          if (!put) break;
        }
        if (!cur.bands.length) { var r0 = left.shift(); placed.push(r0); cur.bands.push([r0]); }
      }
      if (opts.packOnly) return { n: floors.length, fail: [] };
      floors.forEach(function (f) {
        f.used = usedOf(f);
        f.bands.forEach(function (b, bi) {
          b.forEach(function (r, j) { r.band = bi; r.half = b.length === 2 ? j : -1; f.rows.push(r); });
        });
      });
      // which floors consume / produce each item; what must keep rising
      consF = {}; prodF = {};
      floors.forEach(function (f, fi) { f.rows.forEach(function (r) {
        r.ins.forEach(function (x) { (consF[x.item] = consF[x.item] || []).push(fi); });
        r.outs.forEach(function (x) { (prodF[x.item] = prodF[x.item] || []).push(fi); });
      }); });
      failFloor = -1; routeFail = false; trunks = {}; colHist = [];
      var budget = { n: 0 }, deadline = Math.min(Date.now() + (timeMs || 1000), opts.gdl || 1e15), memo = {};
      var chosen = [];
      (function dfs(fi) {
        if (fi === floors.length) return true;
        if (budget.n > 20000 || Date.now() > deadline) return false;
        var mk = fi + '#' + Object.keys(trunks).sort().map(function (k) { return k + trunks[k].side + '@' + trunks[k].y; }).join('|');
        if (memo[mk] === false) return false;
        var tq = Date.now(); var cands = searchFloor(floors[fi], fi); if (opts.dbg > 1) console.log('  floor', fi, 'rows', floors[fi].rows.length, 'cands', cands.length, Date.now() - tq, 'ms');
        for (var c = 0; c < cands.length; c++) {
          budget.n++;
          var saveT = trunks, saveH = colHist.length;
          trunks = applyTrunks(cands[c], fi); colHist.push(cands[c].occ); chosen[fi] = cands[c];
          if (dfs(fi + 1)) return true;
          trunks = saveT; colHist.length = saveH;
        }
        memo[mk] = false;
        if (!cands.length && failFloor < fi) failFloor = fi;
        return false;
      })(0) || (function () {
        var f = floors[Math.max(0, failFloor)];
        routeFail = true; fail.push('Floor ' + (failFloor + 1) + ': the conveyor lifts for ' + f.rows.map(function (r) { return iname(r.step.item); }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(' + ') + ' can\'t be routed up the side lift columns without crossing other lifts');
      })();
      if (!routeFail || att >= 4 || (opts.gdl && Date.now() > opts.gdl)) break;
      // routing failed: stop pairing rows on the floor that failed and try again
      var ff = floors[Math.max(0, failFloor)], more = false;
      ff.bands.forEach(function (bd) { if (bd.length === 2) { solo.push(bd[0], bd[1]); more = true; } });
      if (!more) break;
    }
    if (routeFail) return { floors: [], Wm: Wm, Lm: Lm, warn: [], fail: uniq(fail), need: need, routeFail: true };
    if (!fail.length) { trunks = {}; colHist = []; floors.forEach(function (f, i) { emitFloor(f, i, chosen[i]); }); }
    if (!fail.length) floors.forEach(function (f, i) {
      f.els.filter(function (e) { return e.t === 'lift' && e.dir === 'in' && /below the factory/.test(e.lbl); }).forEach(function (e) {
        for (var g = 0; g < i; g++) {
          var p = { t: 'lift', x: e.x, y: e.y, w: e.w, l: e.l, item: e.item, step: e.step, rate: e.rate, dir: 'pass', lane: e.lane, lbl: 'passes through' };
          floors[g].els.push(p); floors[g].lifts.push(p);
        }
      });
      if (i === floors.length - 1) f.lifts.forEach(function (e) { if (e.dir === 'out') e.lbl = 'factory output'; });
    });
    if (fail.length) return { floors: [], Wm: Wm, Lm: Lm, warn: [], fail: uniq(fail), need: need };

    function rowLanes(r, y, flip) {
      // returns machine y and lane centre ys
      var o = { y: y, flip: flip, ins: [], outs: [] };
      if (!flip) {
        o.yM = y + r.nI * LANE;
        for (var k = 0; k < r.nI; k++) o.ins.push(o.yM - (k + 0.5) * LANE);
        for (k = 0; k < r.nO; k++) o.outs.push(o.yM + r.l + (k + 0.5) * LANE);
      } else {
        o.yM = y + r.nO * LANE;
        for (k = 0; k < r.nO; k++) o.outs.push(o.yM - (k + 0.5) * LANE);
        for (k = 0; k < r.nI; k++) o.ins.push(o.yM + r.l + (k + 0.5) * LANE);
      }
      return o;
    }
    function perms(a) { if (a.length <= 1) return [a]; var out = []; a.forEach(function (x, i) { perms(a.slice(0, i).concat(a.slice(i + 1))).forEach(function (p) { out.push([x].concat(p)); }); }); return out; }
    function gapSets(slots, S, step) {
      var out = [];
      (function rec(i, left, acc) { if (i === slots - 1) { out.push(acc.concat([left])); return; }
        for (var g = 0; g <= left + 1e-9; g += step) rec(i + 1, left - g, acc.concat([g])); })(0, S, []);
      return out;
    }
    function searchFloor(f, fi) {
      var r = f.rows, bd = f.bands, S = innerL - f.used, step = S > 16 ? 2 : 1;
      var idx = bd.map(function (_, i) { return i; });
      var P = bd.length <= 4 ? perms(idx) : [idx, idx.slice().reverse()];
      var G = gapSets(bd.length + 1, Math.floor(S / step) * step, step);
      while (G.length > 80) { step *= 2; G = gapSets(bd.length + 1, Math.floor(S / step) * step, step); }
      var floorDeadline = Math.min(deadline, Date.now() + 400);
      var seen = {}, nflip = Math.min(bd.length, 3);
      // try the (order, flips, gaps) combos in a spread-out order so a short time budget still sees variety
      var combos = [], NF = 1 << nflip, tot = P.length * NF * G.length, stride = 7919;
      while (tot > 1 && (function g(a, b) { return b ? g(b, a % b) : a; })(stride, tot) !== 1) stride += 2;
      for (var cx = 0, cv = 0; cx < tot; cx++, cv = (cv + stride) % tot) combos.push(cx === 0 ? 0 : cv);
      for (var cc = 0; cc < combos.length; cc++) {
        var cvv = combos[cc], gi = cvv % G.length, fm = Math.floor(cvv / G.length) % NF, pi = Math.floor(cvv / (G.length * NF));
        var y = WALL, place = [];
        for (var k = 0; k < bd.length; k++) {
          y += G[gi][k];
          var bi = P[pi][k], dep = 0, fl = !!(fm & (1 << Math.min(bi, 2))) && bi < 3;
          r.forEach(function (row, ri) { if (row.band === bi) { place[ri] = rowLanes(row, y, fl); dep = Math.max(dep, row.depth); } });
          y += dep;
        }
        var orders = itemOrders(f);
        if (Date.now() > floorDeadline || Object.keys(seen).length >= 6) break;
        var nm = 1 << Math.min(4, orders[0].length);
        for (var oi = 0; oi < orders.length; oi++) for (var mask = 0; mask < nm; mask++) {
          if ((mask & 3) === 0 && Date.now() > floorDeadline) break;
          var res = route(f, fi, place, orders[oi], mask);
          if (!res) continue;
          res.place = place;
          var nt = applyTrunks(res, fi), cnt = [0, 0];
          for (var tk in nt) cnt[sideOf(nt[tk].side)]++;
          res.score = res.cost + 8 * Math.abs(cnt[0] - cnt[1]);
          var sig = Object.keys(nt).sort().map(function (k) { return k + nt[k].side; }).join('|');
          if (!seen[sig] || seen[sig].score > res.score) seen[sig] = res;
        }
        
      }
      return Object.keys(seen).map(function (k) { return seen[k]; }).sort(function (a, b) { return a.score - b.score; }).slice(0, 12);
    }
    // Column routing. occ[side] = list of [y0, y1, item]
    // mode: 0 belt along the column, 1 lift, 2 lane belt crossing the column. Same-item belts may share; lifts never share.
    function free(occ, side, y0, y1, item, mode) {
      return occ[side].every(function (o) { return y1 <= o[0] + 1e-6 || y0 >= o[1] - 1e-6 || (o[2] === item && !(mode && o[3])); });
    }
    function lowerFree(side, y, item) {
      for (var g = 0; g < colHist.length; g++) if (!free(colHist[g], side, y - 1, y + 1, item, 1)) return false;
      return true;
    }
    function itemOrders(f) {
      var t = {}; f.rows.forEach(function (r) { r.ins.concat(r.outs).forEach(function (x) { t[x.item] = 1; }); });
      var k = Object.keys(t);
      return k.length <= 3 ? perms(k) : [k, k.slice().reverse(), k.slice(1).concat(k[0]), [k[k.length - 1]].concat(k.slice(0, -1))];
    }
    function applyTrunks(res, fi) {
      var nt = {}; for (var it in trunks) nt[it] = trunks[it];
      res.plan.forEach(function (g) {
        if (g.k === 'lift' && g.dir === 'in') delete nt[g.item];
        if (g.k === 'lift' && g.dir === 'out') nt[g.item] = { side: g.side, y: g.y, rate: g.rate, from: fi };
      });
      return nt;
    }
    function trunkSig(res, fi) { var t = applyTrunks(res, fi); return Object.keys(t).sort().map(function (k) { return k + t[k].side + '@' + t[k].y; }).join('|'); }
    function route(f, fi, place, items, mask) {
      var occ = [], plan = [], cost = 0, crossIv = [];
      var bandIv = f.rows.map(function (r, ri) { return [place[ri].y, place[ri].y + r.depth]; });
      for (var c = 0; c < NC; c++) occ.push([]);
      function take(col, y0, y1, item, mode) {
        if (y0 > y1) { var t = y0; y0 = y1; y1 = t; }
        if (y0 < WALL - 1e-6 || y1 > Lm - WALL + 1e-6) return false;
        if (!free(occ, col, y0, y1, item, mode)) return false;
        occ[col].push(mode === 1 ? [y0, y1, item, 1] : [y0, y1, item]); return true;
      }
      function reach(col, y, item) { // lane belt passes the inner columns on its way to this one
        var inn = innerOf(col);
        for (var j = 0; j < inn.length; j++) if (!take(inn[j], y - 1, y + 1, item, 2)) return false;
        return true;
      }
      function snapshot() { return occ.map(function (o) { return o.slice(); }); }
      var touched = {};
      f.rows.forEach(function (r) { r.ins.concat(r.outs).forEach(function (x) { touched[x.item] = 1; }); });
      for (var it in trunks) if (!touched[it]) {
        var t = trunks[it];
        if (!take(t.side, t.y - 1, t.y + 1, it, 1)) return null;
        plan.push({ k: 'pass', item: it, side: t.side, y: t.y, rate: t.rate });
      }
      for (var ii = 0; ii < items.length; ii++) {
        var item = items[ii], prodL = [], consL = [];
        f.rows.forEach(function (r, ri) {
          r.outs.forEach(function (x, k) { if (x.item === item) prodL.push({ ri: ri, k: k, y: place[ri].outs[k], rate: x.rate, kind: 'out', half: r.half }); });
          r.ins.forEach(function (x, k) { if (x.item === item) consL.push({ ri: ri, k: k, y: place[ri].ins[k], rate: x.rate, kind: 'in', half: r.half }); });
        });
        var flipPref = !!(mask & (1 << Math.min(ii, 3)));
        var src = trunks[item], cont = needAbove(item, fi), tries = [];
        if (src) tries.push({ col: src.side, y: src.y, rate: src.rate });
        else if (!prodL.length) {
          var rate = totalNeedFrom(item, fi);
          consL.forEach(function (cl) { for (var c2 = 0; c2 < NC; c2++) tries.push({ col: [K - 1, K, 0, NC - 1, 1, NC - 2][c2] !== undefined ? [K - 1, K, 0, NC - 1, 1, NC - 2][c2] : c2, y: cl.y, ext: true, rate: rate }); });
        } else { tries.push({ start: flipPref ? 1 : 0 }); tries.push({ start: flipPref ? 0 : 1 }); }
        if (flipPref && tries.length && tries[0].ext) tries.reverse();
        var done = false;
        for (var ti = 0; ti < tries.length && !done; ti++) {
          var snap = snapshot(), crossN = crossIv.length, segs = [], c0 = 0, ok = true, s = tries[ti];
          var col = null, exitSide = null, y = null, flow = 0;
          if (s.start === undefined) {
            if (s.ext && !lowerFree(s.col, s.y, item)) ok = false;
            else if (!take(s.col, s.y - 1, s.y + 1, item, 1)) ok = false;
            else { segs.push({ k: 'lift', dir: 'in', item: item, side: s.col, y: s.y, rate: s.rate, ext: s.ext }); col = s.col; y = s.y; flow = s.rate; }
          }
          var pendP = prodL.slice(), pendC = consL.slice();
          var pick = function (arr) { // half lanes on the side we're on first, then full lanes, nearest first
            var sd = col !== null ? sideOf(col) : exitSide, bi = 0, bs = 1e9;
            arr.forEach(function (L, i) { var sc = (L.half >= 0 ? (sd === null || L.half === sd ? 0 : 2000) : 1000) + (y === null ? L.y : Math.abs(L.y - y)); if (sc < bs) { bs = sc; bi = i; } });
            return arr.splice(bi, 1)[0];
          };
          while (ok && (pendP.length || pendC.length)) {
            var L = pick(pendP.length ? pendP : pendC);
            if (L.half >= 0) { // half-width row: its lane dead-ends, fed from / draining into a column on its own side
              var h = L.half;
              var curS = col !== null ? sideOf(col) : exitSide;
              if (curS !== null && curS !== h) { // wrong side: cross the floor on a belt through a free gap between bands
                if (col === null) {
                  var xs = colsOf(exitSide), xg = false;
                  for (var xq = 0; xq < xs.length && !xg; xq++) { var xsn = snapshot(); if (reach(xs[xq], y, item) && take(xs[xq], y - 1, y + 1, item)) { xg = true; col = xs[xq]; segs[segs.length - 1].toC = col; } else occ = xsn; }
                  if (!xg) { ok = false; break; }
                }
                var ycs = [];
                for (var yc = WALL + 1; yc <= Lm - WALL - 1 + 1e-9; yc += 1) {
                  if (bandIv.some(function (b) { return yc + 1 > b[0] + 1e-6 && yc - 1 < b[1] - 1e-6; })) continue;
                  if (crossIv.some(function (c) { return Math.abs(c - yc) < 2 - 1e-6; })) continue;
                  ycs.push(yc);
                }
                ycs.sort(function (a, b) { return Math.abs(a - y) + Math.abs(a - L.y) - Math.abs(b - y) - Math.abs(b - L.y); });
                var crossed = false;
                for (var yi = 0; yi < ycs.length && !crossed && yi < 6; yi++) {
                  var ycc = ycs[yi], csn = snapshot();
                  if (!take(col, Math.min(y, ycc) - 1, Math.max(y, ycc) + 1, item) || !reach(col, ycc, item)) { occ = csn; continue; }
                  var ds = colsOf(h);
                  for (var dq = 0; dq < ds.length && !crossed; dq++) {
                    var dsn = snapshot();
                    if (reach(ds[dq], ycc, item) && take(ds[dq], ycc - 1, ycc + 1, item)) {
                      crossed = true;
                      if (Math.abs(ycc - y) > 1e-6) segs.push({ k: 'col', item: item, side: col, y0: y, y1: ycc, rate: flow });
                      segs.push({ k: 'cross', item: item, a: col, b: ds[dq], y: ycc, rate: flow });
                      crossIv.push(ycc); c0 += 4 + Math.abs(ycc - y); col = ds[dq]; y = ycc;
                    } else occ = dsn;
                  }
                  if (!crossed) occ = csn;
                }
                if (!crossed) { ok = false; break; }
              }
              if (col === null) {
                var hs = colsOf(h), hg = false; if (flipPref) hs = hs.slice().reverse();
                for (var hq = 0; hq < hs.length && !hg; hq++) {
                  var hsn = snapshot(), y0 = y === null ? L.y : y;
                  if ((y === null || reach(hs[hq], y, item)) && take(hs[hq], Math.min(y0, L.y) - 1, Math.max(y0, L.y) + 1, item)) { hg = true; col = hs[hq]; if (y !== null) segs[segs.length - 1].toC = col; }
                  else occ = hsn;
                }
                if (!hg) { ok = false; break; }
              } else if (sideOf(col) !== h) { ok = false; break; }
              else {
                var dsn0 = snapshot();
                if (!take(col, Math.min(y, L.y) - 1, Math.max(y, L.y) + 1, item)) {
                  // column blocked (another lift sits in it): hop sideways to a free column on this side, then run to the lane
                  occ = dsn0;
                  var hopped = false, hcs = colsOf(h), offs = [0, 2, -2, 4, -4, 6, -6, 8, -8, 10, -10];
                  for (var hc = 0; hc < hcs.length && !hopped; hc++) {
                    var c2 = hcs[hc]; if (c2 === col) continue;
                    for (var oi2 = 0; oi2 < offs.length && !hopped; oi2++) {
                      var yh = y + offs[oi2], hsn2 = snapshot();
                      if (yh < WALL + 1 || yh > Lm - WALL - 1) continue;
                      var lo = Math.min(col, c2), hi = Math.max(col, c2), okh = true;
                      if (offs[oi2] && !take(col, Math.min(y, yh) - 1, Math.max(y, yh) + 1, item)) okh = false;
                      for (var cq = lo; cq <= hi && okh; cq++) if (cq !== col && !take(cq, yh - 1, yh + 1, item)) okh = false;
                      if (okh && !take(c2, Math.min(yh, L.y) - 1, Math.max(yh, L.y) + 1, item)) okh = false;
                      if (!okh) { occ = hsn2; continue; }
                      hopped = true;
                      if (offs[oi2]) segs.push({ k: 'col', item: item, side: col, y0: y, y1: yh, rate: flow });
                      segs.push({ k: 'cross', item: item, a: col, b: c2, y: yh, rate: flow });
                      c0 += 3 + Math.abs(yh - y); col = c2; y = yh;
                    }
                  }
                  if (!hopped) { ok = false; break; }
                }
              }
              if (y !== null && Math.abs(L.y - y) > 1e-6) { segs.push({ k: 'col', item: item, side: col, y0: y, y1: L.y, rate: flow }); c0 += Math.abs(L.y - y); }
              if (!reach(col, L.y, item)) { ok = false; break; }
              segs.push({ k: 'lane', lane: L, half: true, col: col, rate0: flow });
              flow += L.kind === 'out' ? L.rate : -L.rate; y = L.y;
              continue;
            }
            if (col === null && exitSide === null) { // producer lane with nothing feeding it
              segs.push({ k: 'lane', lane: L, fromSide: s.start, fromC: null, toSide: 1 - s.start, rate0: 0 });
              flow += L.rate; exitSide = 1 - s.start; y = L.y; continue;
            }
            if (col === null) { // pick a column on the exit side that can carry the belt to this lane
              var cs = colsOf(exitSide), got = false; if (flipPref) cs = cs.slice().reverse();
              for (var q = 0; q < cs.length && !got; q++) {
                var sn = snapshot();
                if (reach(cs[q], y, item) && take(cs[q], Math.min(y, L.y) - 1, Math.max(y, L.y) + 1, item)) { got = true; col = cs[q]; segs[segs.length - 1].toC = col; }
                else occ = sn;
              }
              if (!got) { ok = false; break; }
            } else if (!take(col, Math.min(y, L.y) - 1, Math.max(y, L.y) + 1, item)) { ok = false; break; }
            if (Math.abs(L.y - y) > 1e-6) { segs.push({ k: 'col', item: item, side: col, y0: y, y1: L.y, rate: flow }); c0 += Math.abs(L.y - y); }
            if (!reach(col, L.y, item)) { ok = false; break; }
            segs.push({ k: 'lane', lane: L, fromSide: sideOf(col), fromC: col, toSide: 1 - sideOf(col), rate0: flow });
            flow += L.kind === 'out' ? L.rate : -L.rate;
            exitSide = 1 - sideOf(col); col = null; y = L.y;
          }
          if (ok && cont && flow > 1e-6) {
            if (col !== null) { // still in a column (after a half-width lane): rise from here
              if (!take(col, y - 1, y + 1, item, 1)) ok = false;
              else segs.push({ k: 'lift', dir: 'out', item: item, side: col, y: y, rate: flow });
            } else {
              var cs2 = colsOf(exitSide), got2 = false; if (flipPref) cs2 = cs2.slice().reverse();
              for (var q2 = 0; q2 < cs2.length && !got2; q2++) {
                var sn2 = snapshot();
                if (reach(cs2[q2], y, item) && take(cs2[q2], y - 1, y + 1, item, 1)) { got2 = true; segs[segs.length - 1].toC = cs2[q2]; segs.push({ k: 'lift', dir: 'out', item: item, side: cs2[q2], y: y, rate: flow }); }
                else occ = sn2;
              }
              if (!got2) ok = false;
            }
          }
          if (ok) { plan = plan.concat(segs); cost += c0; done = true; }
          else { occ = snap; crossIv.length = crossN; }
        }
        if (!done) return null;
      }
      return { cost: cost, plan: plan, occ: occ };
    }
    function emitFloor(f, fi, best) {
      f.els = []; f.issues = []; f.power = 0; f.lifts = [];
      var hmax = 0;
      f.rows.forEach(function (r, ri) {
        var p = best.place[ri], s = r.step; hmax = Math.max(hmax, r.h);
        var span = ix[1] - ix[0], x0 = r.half === 0 ? ix[0] + r.pl : r.half === 1 ? ix[1] - r.pr - r.n * r.w : ix[0] + (span - r.n * r.w) / 2;
        r.x0 = x0; r.yM = p.yM; r.flip = p.flip; r.place = p;
        var inFace = p.flip ? p.yM + r.l : p.yM, outFace = p.flip ? p.yM : p.yM + r.l;
        r.ins.forEach(function (x, k) {
          var cy = p.ins[k];
          for (var m = 0; m < r.n; m++) {
            var px = x0 + m * r.w + portOff(r.w, r.nI, k);
            f.els.push({ t: 'split', x: px - 2, y: cy - 2, w: 4, l: 4, item: x.item, step: s.id, lane: 'i' + ri + k });
            f.els.push({ t: 'belt', band: 'stub', pts: [[px, cy + (p.flip ? -2 : 2)], [px, inFace]], item: x.item, step: s.id, lane: 'i' + ri + k, rate: x.rate / r.n, bridge: k > 0 });
          }
        });
        r.outs.forEach(function (x, k) {
          var cy = p.outs[k];
          for (var m = 0; m < r.n; m++) {
            var px = x0 + m * r.w + portOff(r.w, r.nO, k);
            f.els.push({ t: 'merge', x: px - 2, y: cy - 2, w: 4, l: 4, item: x.item, step: s.id, lane: 'o' + ri + k });
            f.els.push({ t: 'belt', band: 'stub', pts: [[px, outFace], [px, cy + (p.flip ? 2 : -2)]], item: x.item, step: s.id, lane: 'o' + ri + k, rate: x.rate / r.n, out: true, bridge: k > 0 });
          }
        });
        for (var m = 0; m < r.n; m++) {
          var idx = r.from + m, c = s.clocks[idx];
          f.els.push({ t: 'machine', x: x0 + m * r.w, y: p.yM, w: r.w, l: r.l, h: r.h, step: s.id, idx: idx,
            clock: c.clock, fixed: c.fixed, nIn: r.nI, nOut: r.nO, flip: p.flip });
          f.power += c.power;
        }
      });
      var nextTrunks = {};
      for (var it in trunks) nextTrunks[it] = trunks[it];
      best.plan.forEach(function (g) {
        var st = firstStep[g.item] !== undefined ? firstStep[g.item] : 0;
        if (g.k === 'pass' || g.k === 'lift') {
          var e = { t: 'lift', x: colX(g.side) - LIFT / 2, y: g.y - LIFT / 2, w: LIFT, l: LIFT, item: g.item, step: st, rate: g.rate,
            dir: g.k === 'pass' ? 'pass' : g.dir, lane: 'c' + g.side };
          e.lbl = g.k === 'pass' ? 'passes through' : g.dir === 'in' ? (g.ext ? 'from below the factory' : 'from F' + (trunks[g.item].from + 1)) : 'continues up';
          f.els.push(e); f.lifts.push(e);
          if (g.k === 'lift' && g.dir === 'in') delete nextTrunks[g.item];
          if (g.k === 'lift' && g.dir === 'out') nextTrunks[g.item] = { side: g.side, y: g.y, rate: g.rate, from: fi };
        } else if (g.k === 'cross') {
          f.els.push({ t: 'belt', band: 'cross', pts: [[colX(g.a), g.y], [colX(g.b), g.y]], item: g.item, step: st, rate: g.rate, lane: 'x' + g.item });
        } else if (g.k === 'col') {
          f.els.push({ t: 'belt', band: 'col', pts: [[colX(g.side), g.y0], [colX(g.side), g.y1]], item: g.item, step: st, rate: g.rate, lane: 'c' + g.side });
        } else if (g.k === 'lane' && g.half) {
          var HL = g.lane, hr = f.rows[HL.ri], hk = HL.kind === 'in' ? 'ins' : 'outs', hnp = HL.kind === 'in' ? hr.nI : hr.nO;
          var far = hr.x0 + (hr.half === 0 ? (hr.n - 1) * hr.w : 0) + portOff(hr.w, hnp, HL.k);
          var hln = (HL.kind === 'in' ? 'i' : 'o') + HL.ri + HL.k;
          if (hr.n === 1) { // one machine: no splitter/merger, its belt turns straight into the lane
            f.els = f.els.filter(function (e) { return !((e.t === 'merge' || e.t === 'split') && e.lane === hln); });
            f.els.forEach(function (e) { if (e.t === 'belt' && e.band === 'stub' && e.lane === hln) { if (HL.kind === 'out') e.pts[1] = [far, HL.y]; else e.pts[0] = [far, HL.y]; } });
          }
          f.els.push({ t: 'belt', band: HL.kind, pts: [[colX(g.col), HL.y], [far, HL.y]], item: hr[hk][HL.k].item, step: hr.step.id, lane: hln, rate: HL.rate });
        } else if (g.k === 'lane') {
          var L = g.lane, r = f.rows[L.ri];
          var edge = function (sd, c) { return c !== null && c !== undefined ? colX(c) : (sd === 0 ? ix[0] + 1 : ix[1] - 1); };
          var xa = edge(g.fromSide, g.fromC), xb = edge(g.toSide, g.toC);
          if (L.kind === 'out' && r.n === 1 && g.rate0 < 1e-6) {
            // single machine on this output with nothing arriving: no merger, its belt turns straight into the lane
            var ln = 'o' + L.ri + L.k, mg = null;
            f.els = f.els.filter(function (e) { if (e.t === 'merge' && e.lane === ln) { mg = e; return false; } return true; });
            if (mg) {
              var pxm = mg.x + 2; xa = pxm;
              f.els.forEach(function (e) { if (e.t === 'belt' && e.band === 'stub' && e.lane === ln) e.pts[1] = [pxm, L.y]; });
            }
          }
          f.els.push({ t: 'belt', band: L.kind, pts: [[xa, L.y], [xb, L.y]], item: r[L.kind === 'in' ? 'ins' : 'outs'][L.k].item, step: r.step.id,
            lane: (L.kind === 'in' ? 'i' : 'o') + L.ri + L.k, rate: g.rate0 + (L.kind === 'out' ? L.rate : 0) });
        }
      });
      trunks = nextTrunks;
      f.H = hmax; f.raised = false; // floor height is the player's call; we only report the tallest machine
      validate(f, Wm, Lm);
      // lane belts start/end in a lift column; they "connect" to any column element of their item
    }
    var warn = [];
    floors.forEach(function (f, i) {
      f.els.forEach(function (e) {
        if (e.t !== 'lift' && !(e.t === 'belt' && e.band !== 'stub')) return;
        var cap = isFluid(e.item) ? PIPES[opts.pipe] : BELTS[opts.belt];
        e.cap = cap; e.pct = e.rate / cap;
        if (e.rate > cap + 1e-6 && e.t === 'lift' && e.dir !== 'pass') warn.push('Floor ' + (i + 1) + ': ' + iname(e.item) + ' ' + fmt(e.rate) + '/min exceeds the ' + (isFluid(e.item) ? 'pipe' : 'belt') + ' (' + cap + '/min)');
      });
      if (f.issues.length) fail.push('Floor ' + (i + 1) + ': ' + f.issues.join('; '));
    });
    if (opts.oreTop) floors.reverse();
    return { floors: fail.length ? [] : floors, Wm: Wm, Lm: Lm, warn: uniq(warn), fail: uniq(fail), need: need };
  }
  // smallest footing (never smaller than the current one) that stacks the build in at most maxF floors
  function suggestFootprint(sol, opts, maxF) {
    var c = [];
    for (var W = opts.W; W <= 20; W++) for (var L = opts.L; L <= 20; L++) if (W !== opts.W || L !== opts.L) c.push([W, L]);
    c.sort(function (a, b) { return a[0] * a[1] - b[0] * b[1] || Math.abs(a[0] - a[1]) - Math.abs(b[0] - b[1]); });
    var full = 0, t0 = Date.now();
    for (var i = 0; i < c.length; i++) {
      var o = {}; for (var k in opts) o[k] = opts[k]; o.W = c[i][0]; o.L = c[i][1];
      o.packOnly = true; var q = layout(sol, o);
      if (q.fail.length || q.n > maxF) continue;
      delete o.packOnly; var r = layout(sol, o);
      if (!r.fail.length && r.floors.length <= maxF) return { W: o.W, L: o.L, floors: r.floors.length };
      if (++full >= 4 || Date.now() - t0 > 8000) break;
    }
    return null;
  }
  function uniq(a) { return a.filter(function (v, i) { return a.indexOf(v) === i; }); }
  function rectOf(e) {
    if (e.t !== 'belt') return { x: e.x, y: e.y, w: e.w, l: e.l };
    var a = e.pts[0], b = e.pts[1], h = BELT / 2;
    return { x: Math.min(a[0], b[0]) - h, y: Math.min(a[1], b[1]) - h, w: Math.abs(a[0] - b[0]) + BELT, l: Math.abs(a[1] - b[1]) + BELT };
  }
  function hit(a, b) { var E = 0.05; return a.x < b.x + b.w - E && b.x < a.x + a.w - E && a.y < b.y + b.l - E && b.y < a.y + a.l - E; }
  function connected(belt, o) {
    if (o.t === 'machine') return belt.band === 'stub' && o.step === belt.step;
    if (o.item !== belt.item) return false;
    if (o.t === 'lift') return true;              // a belt meets lifts of its own item in the column
    return o.lane === belt.lane;
  }
  function validate(f, Wm, Lm) {
    var solid = f.els.filter(function (e) { return e.t !== 'belt'; });
    var belts = f.els.filter(function (e) { return e.t === 'belt'; });
    function name(e) { return e.t === 'machine' ? 'machine' : e.t === 'lift' ? iname(e.item) + ' lift' : e.t === 'split' ? iname(e.item) + ' splitter' : iname(e.item) + ' merger'; }
    solid.forEach(function (e) {
      if (e.x < WALL - 1e-6 || e.y < WALL - 1e-6 || e.x + e.w > Wm - WALL + 1e-6 || e.y + e.l > Lm - WALL + 1e-6) { f.issues.push(name(e) + ' hits the wall'); e.bad = true; }
    });
    for (var a = 0; a < solid.length; a++) for (var b = a + 1; b < solid.length; b++)
      if (hit(rectOf(solid[a]), rectOf(solid[b]))) { f.issues.push(name(solid[a]) + ' overlaps ' + name(solid[b])); solid[a].bad = solid[b].bad = true; }
    belts.forEach(function (bl) {
      var r = rectOf(bl);
      solid.forEach(function (o) {
        if (connected(bl, o)) return;
        if (hit(r, rectOf(o))) { f.issues.push((isFluid(bl.item) ? 'pipe' : 'belt') + ' (' + iname(bl.item) + ') runs through ' + name(o)); bl.bad = o.bad = true; }
      });
    });
    // belts of different items must not share a column
    belts.forEach(function (b1, i) { belts.forEach(function (b2, j) {
      if (j <= i || b1.item === b2.item || b1.band !== 'col' && b2.band !== 'col') return;
      if (b1.band === 'stub' || b2.band === 'stub') return;
      if (hit(rectOf(b1), rectOf(b2))) { f.issues.push('belts for ' + iname(b1.item) + ' and ' + iname(b2.item) + ' cross in a lift column'); b1.bad = b2.bad = true; }
    }); });
    f.issues = uniq(f.issues);
  }
  function fmt(n) { return (Math.round(n * 100) / 100).toString(); }

  return { D: D, R: R, I: I, B: B, RAW: RAW, BY_ID: BY_ID, SHORT: SHORT, SLOOP_SLOTS: SLOOP_SLOTS, BELTS: BELTS, PIPES: PIPES,
    TIER_SPEED: TIER_SPEED, iname: iname, isFluid: isFluid, producible: producible, recipesFor: recipesFor,
    recipeOf: recipeOf, isInput: isInput, solve: solve, layout: layout, suggestFootprint: suggestFootprint, perMin: perMin, basePower: basePower, fmt: fmt };
})();
if (typeof module !== 'undefined') module.exports = CORE;
