
// ===== Core: data helpers, solver, layout (DOM-free) =====
var CORE = (function () {
  var D = (typeof window !== 'undefined' ? window : global).DATA;
  var R = D.recipes, I = D.items, B = D.buildings;
  // Auto Smelter mod building (not in vanilla data): Automatic Instant
  // Smelter, footprint about 3 x 6 m, one unit per input belt.
  if (!B.Desc_AutoSmelter_C) B.Desc_AutoSmelter_C = { n: 'Automatic Instant Smelter', p: 4, s: { w: 3, l: 6, h: 8.5 } };
  var RAW = {}; D.resources.forEach(function (k) { RAW[k] = 1; });
  var BY_ID = {}; R.forEach(function (r) { BY_ID[r.id] = r; });
  var PRODUCERS = {};
  R.forEach(function (r) { r.o.forEach(function (o) { (PRODUCERS[o[0]] = PRODUCERS[o[0]] || []).push(r); }); });

  var SLOOP_SLOTS = { Desc_SmelterMk1_C: 1, Desc_ConstructorMk1_C: 1, Desc_AssemblerMk1_C: 2, Desc_FoundryMk1_C: 1,
    Desc_OilRefinery_C: 2, Desc_Packager_C: 1, Desc_ManufacturerMk1_C: 4, Desc_Blender_C: 2,
    Desc_HadronCollider_C: 4, Desc_Converter_C: 2, Desc_QuantumEncoder_C: 4, Desc_AutoSmelter_C: 1 };
  var SHORT = { Desc_SmelterMk1_C: 'Smelter', Desc_ConstructorMk1_C: 'Constructor', Desc_AssemblerMk1_C: 'Assembler',
    Desc_FoundryMk1_C: 'Foundry', Desc_ManufacturerMk1_C: 'Manufacturer', Desc_OilRefinery_C: 'Refinery',
    Desc_Packager_C: 'Packager', Desc_Blender_C: 'Blender', Desc_HadronCollider_C: 'Particle Acc.',
    Desc_Converter_C: 'Converter', Desc_QuantumEncoder_C: 'Quantum Enc.', Desc_AutoSmelter_C: 'Auto Smelter' };
  var TIER_SPEED = { 1: 1, 2: 3, 3: 5 }, TIER_POWER = { 1: 1, 2: 3, 3: 5 };
  var BELTS = { 1: 60, 2: 120, 3: 270, 4: 480, 5: 780, 6: 1200 }, PIPES = { 1: 300, 2: 600 };
  // Belt/pipe capacity is a splitting rule, never just a red warning:
  // a flow over capacity is split into ceil(flow/cap) parallel belts /
  // pipes / lifts (and more machines when one machine's own port flow
  // exceeds capacity), each within capacity, with splitters/mergers.
  function capOf(stateOrOpts, item) {
    var o = stateOrOpts || {};
    return isFluid(item) ? (PIPES[o.pipe || 1] || 300) : (BELTS[o.belt || 3] || 270);
  }
  function lanesNeeded(rate, cap) { return Math.max(1, Math.ceil(rate / cap - 1e-9)); }
  // Share of a step's total flow carried by machines [from, from+n).
  // Uses the actual clocks, never the average: with max-clock packing or
  // fixed overrides a chunk of high-clock machines carries more than
  // n/count of the flow, and labelling it n/count would hide an
  // over-capacity lane belt.
  function clockShare(step, from, n) {
    var tot = 0, part = 0;
    step.clocks.forEach(function (c, i) {
      tot += c.clock;
      if (i >= from && i < from + n) part += c.clock;
    });
    return tot > 1e-12 ? part / tot : n / Math.max(1, step.count);
  }
  function chunkRateOk(step, opts, from, n) {
    var share = clockShare(step, from, n);
    return step.ins.concat(step.outs).every(function (x) {
      return x.rate * share <= capOf(opts, x.item) + 1e-6;
    });
  }
  // Contiguous machine ranges that may share one lane belt: each range
  // is at most maxN machines (geometry) and its actual-clock lane rate
  // is within belt/pipe capacity on every port. A single machine whose
  // own port flow exceeds capacity (only possible with a fixed user
  // clock) stays a range of 1 and is caught by the audit, not hidden.
  function chunkRanges(step, opts, maxN) {
    var ranges = [], from = 0;
    maxN = Math.max(1, maxN || step.count);
    while (from < step.count) {
      var n = 1;
      while (from + n < step.count && n < maxN && chunkRateOk(step, opts, from, n + 1)) n++;
      ranges.push({ from: from, n: n, share: clockShare(step, from, n) });
      from += n;
    }
    return ranges;
  }
  // Largest lane chunk anywhere in the step (for depth estimates).
  function capChunk(step, opts) {
    return chunkRanges(step, opts, step.count).reduce(function (a, r) {
      return Math.max(a, r.n);
    }, 1);
  }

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
    if (r.m === 'Desc_Converter_C') s += 10; // primary Converter recipe must beat byproduct recipes (Dark Matter Residue cycle)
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

  function solveInner(state) {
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

  // Raw supply sliders: state.rawSupply = {item: rate/min brought in}.
  // The plan scales to the scarcest set supply (original Maximize-cap
  // semantics, per resource): supply below the target need shrinks
  // production to what the miners/extraction actually feed; supply
  // above need is surplus and does not grow the plan past its target
  // unless every input is set above need. Unset = exactly enough.
  function solve(state) {
    var supply = state.rawSupply || {};
    var set = Object.keys(supply).filter(function (k) { return supply[k] !== null && supply[k] !== undefined && isFinite(+supply[k]); });
    if (!set.length) return solveInner(state);
    var base = solveInner(state);
    var scale = 1, limiting = null, allSet = Object.keys(base.inputs).every(function (k) { return set.indexOf(k) >= 0; });
    if (allSet) scale = Infinity;
    set.forEach(function (k) {
      var need = base.inputs[k];
      if (!need || need <= 0) return;
      var r = Math.max(0, +supply[k]) / need;
      if (r < scale) { scale = r; limiting = k; }
    });
    if (!isFinite(scale)) scale = 1;
    var sol = base;
    if (Math.abs(scale - 1) > 1e-9 && scale > 0) {
      var scaled = {}; for (var k2 in state) scaled[k2] = state[k2];
      scaled.targets = state.targets.map(function (t) { return { item: t.item, rate: t.rate * scale }; });
      delete scaled.rawSupply;
      sol = solveInner(scaled);
    } else if (scale <= 0) {
      sol = { steps: [], inputs: {}, outputs: {}, power: 0, targets: {} };
      Object.keys(base.targets).forEach(function (k) { sol.targets[k] = 0; });
    }
    sol.rawSupply = {
      scale: scale, limiting: limiting, supply: supply,
      baseInputs: base.inputs, baseTargets: base.targets,
      rows: Object.keys(base.inputs).sort(function (a, b) { return iname(a).localeCompare(iname(b)); }).map(function (k) {
        var sup = set.indexOf(k) >= 0 ? Math.max(0, +supply[k]) : null;
        return { item: k, need: base.inputs[k], supply: sup,
          used: sol.inputs[k] || 0,
          surplus: sup === null ? 0 : Math.max(0, sup - (sol.inputs[k] || 0)),
          deficit: sup === null ? 0 : Math.max(0, base.inputs[k] - sup) };
      })
    };
    return sol;
  }

  // Auto Smelter mod: Automatic Instant Smelters replace regular smelters
  // AND constructors for ore -> ingots, quartz crystal and concrete. One
  // unit per input belt (throughput = the selected belt tier), vanilla
  // ratios. Silica cannot be made in the Auto Smelter: its constructor
  // recipe also takes Raw Quartz, so eligibility is by output item, not
  // input — Quartz Crystal and Concrete only.
  function autoSmelterEligible(r) {
    if (r.o && r.o[0] && r.o[0][0] === 'Desc_Silica_C') return false;
    if (r.m === 'Desc_SmelterMk1_C') return true;
    if (r.m === 'Desc_ConstructorMk1_C' && r.i.length === 1 && r.o.length === 1 &&
        ((r.i[0][0] === 'Desc_RawQuartz_C' && r.o[0][0] === 'Desc_QuartzCrystal_C') ||
         (r.i[0][0] === 'Desc_Stone_C' && r.o[0][0] === 'Desc_Cement_C'))) return true;
    return false;
  }
  function ampOf(state, item, r) { var g = state.groups[item]; return g && g.sloop ? 2 : 1; }

  function buildStep(state, item, r, me, amp) {
    if (state.autoSmelter && autoSmelterEligible(r)) {
      var beltCap = BELTS[state.belt || 3] || 270;
      var gA = state.groups[item] || {};
      var capA = Math.min(1, Math.max(0.01, gA.cap || 1)); // group clock cap = max belt utilisation per unit
      var inRate = me * perMin(r.i[0][1], r); // vanilla ratio input rate
      var outRate = me * perMin(r.o[0][1], r) * amp;
      var nAuto = Math.max(1, Math.ceil(inRate / (beltCap * capA) - 1e-9),
        Math.ceil(outRate / ((isFluid(r.o[0][0]) ? (PIPES[state.pipe || 1] || 300) : beltCap) * capA) - 1e-9)); // one unit per input belt; more units if output belt would overflow
      var unitPower = 4 * (amp > 1 ? 4 : 1); // Somersloop power multiplier, as normal machines
      var clocksA = [];
      for (var ai = 0; ai < nAuto; ai++) clocksA.push({ clock: Math.min(1, inRate / nAuto / beltCap), fixed: false, power: unitPower });
      var insA = r.i.map(function (x) { return { item: x[0], rate: me * perMin(x[1], r), per: me * perMin(x[1], r) / nAuto }; });
      var outsA = r.o.map(function (x) { return { item: x[0], rate: me * perMin(x[1], r) * amp, per: me * perMin(x[1], r) * amp / nAuto }; });
      return { item: item, recipe: r, machine: 'Desc_AutoSmelter_C', tier: 1, speed: 1, amp: amp, cap: capA,
        clocks: clocksA, count: nAuto, power: unitPower * nAuto, ins: insA, outs: outsA, need: nAuto, over: false, autoSmelter: true };
    }
    var tier = state.ie ? (state.tiers[r.m] || 2) : 1; // IE on: every machine defaults to Mk.2 (first IE step, Mateo), lower it per machine
    if (!TIER_SPEED[tier]) tier = 1; // invalid imported tier must not NaN the plan
    var speed = TIER_SPEED[tier];
    var g = state.groups[item] || {};
    var cap = Math.min(2.5, Math.max(0.01, isFinite(g.cap) && g.cap > 0 ? g.cap : 1));
    var ovRaw = state.overrides[item] || {};
    var need = me / speed; // in machine-at-100% units of this tier
    // Sanitise overrides: integer index, finite clock in the UI range.
    // A stale index past every machine this step could need (target
    // lowered after the override was set) is dropped instead of
    // creating phantom 0% machines that dilute lane rates.
    var nClockOnly = Math.max(1, Math.ceil(need / cap - 1e-9));
    var nCapAll = 1;
    r.i.forEach(function (x) { nCapAll = Math.max(nCapAll, lanesNeeded(need * speed * perMin(x[1], r), capOf(state, x[0]))); });
    r.o.forEach(function (x) { nCapAll = Math.max(nCapAll, lanesNeeded(need * speed * perMin(x[1], r) * amp, capOf(state, x[0]))); });
    var maxIdx = Math.max(nClockOnly, nCapAll);
    var ov = {};
    Object.keys(ovRaw).forEach(function (k) {
      var idx = Number(k), v = +ovRaw[k];
      if (Number.isInteger(idx) && idx >= 0 && idx < maxIdx && isFinite(v) && v > 0)
        ov[idx] = Math.min(2.5, Math.max(0.01, v));
    });
    var clocks = [];
    var fixedIdx = Object.keys(ov).map(Number).sort(function (a, b) { return a - b; });
    var covered = 0;
    fixedIdx.forEach(function (i) { covered += ov[i]; });
    var rem = Math.max(0, need - covered);
    var nOther = rem > 1e-9 ? Math.ceil(rem / cap - 1e-9) : 0;
    var nClock = nOther;
    // Capacity splitting at the machine: if the selected belt/pipe tier
    // cannot carry one machine's input/output at the needed clock, add
    // machines and spread the flow so every machine port is within
    // capacity (counts/power/footprint all follow). This applies to
    // the free machines even when some clocks are fixed by the user;
    // a fixed machine whose own port exceeds capacity cannot be split
    // and is flagged overCap instead of hidden.
    if (rem > 1e-9) {
      var nCap = 1;
      r.i.forEach(function (x) { nCap = Math.max(nCap, lanesNeeded(rem * speed * perMin(x[1], r), capOf(state, x[0]))); });
      r.o.forEach(function (x) { nCap = Math.max(nCap, lanesNeeded(rem * speed * perMin(x[1], r) * amp, capOf(state, x[0]))); });
      if (nCap > nOther) nOther = nCap;
    }
    var fixedOverCap = fixedIdx.some(function (i) {
      return r.i.some(function (x) { return ov[i] * speed * perMin(x[1], r) > capOf(state, x[0]) + 1e-6; }) ||
        r.o.some(function (x) { return ov[i] * speed * perMin(x[1], r) * amp > capOf(state, x[0]) + 1e-6; });
    });
    var total = Math.max(fixedIdx.length ? fixedIdx[fixedIdx.length - 1] + 1 : 0,
      fixedIdx.length + nOther);
    // If fixed indices are sparse, the gaps are free machines too.
    nOther = Math.max(nOther, total - fixedIdx.length);
    total = fixedIdx.length + nOther;
    var others = [];
    if (nOther) {
      // Max-clock packing only when capacity did not add machines and
      // a machine at the clock cap still fits its belts/pipes;
      // otherwise concentrating flow would defeat capacity splitting
      // (and could drive the last clock negative).
      var capFitsPorts = r.i.every(function (x) { return cap * speed * perMin(x[1], r) <= capOf(state, x[0]) + 1e-6; }) &&
        r.o.every(function (x) { return cap * speed * perMin(x[1], r) * amp <= capOf(state, x[0]) + 1e-6; });
      var lastClock = rem - cap * (nOther - 1);
      if (state.clockMode === 'max' && nOther === nClock && capFitsPorts &&
          rem / nOther > cap / 2 && lastClock > 1e-9) {
        for (var k = 0; k < nOther; k++) others.push(k < nOther - 1 ? cap : lastClock);
      } else for (var j = 0; j < nOther; j++) others.push(rem / nOther);
    }
    var oi = 0;
    for (var m = 0; m < total; m++) {
      if (ov[m] !== undefined) clocks.push({ clock: ov[m], fixed: true });
      else clocks.push({ clock: others[oi++] || 0, fixed: false });
    }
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
      overCap: fixedOverCap,
      over: actualMe / speed - need > 1e-6 };
  }

  // ---- Layout ----
  // opts: {W, L (foundations), H (floor height m), autoRaise, oreTop, belt, pipe, beltClip}
  // beltClip (user toggle, ON by default in UI): belts may clip through
  // other belts/pipes and junction bodies for compact puzzle-fit packing
  // (tighter aisles/margins/pitch, direct routing). Never under machines;
  // splitters/mergers stay physical; clipped crossings are marked.
  var WALL = 0.5, LANE = 4, LIFT = 2, SP = 3, BELT = 2;
  // FILL TO BOUNDARY (2026-12-28): spread across the full selected plate
  // with real clearance -- >=2 m between machines in a row, >=4 m between
  // bands -- buildable in game. Spacing wins over tightness; never cram.
  var MGAP = 2, BGAP = 4 /* band spacing created by fill transform */, MAXSTACK = 2;
  var DIMS = { foundation: 8, beltWidth: 2, pipeWidth: 1.2, splitter: 4, merger: 4, lift: 2, laneDepth: LANE, wall: WALL, machineGap: MGAP, bandGap: BGAP, maxStack: MAXSTACK };
  // ---- Building shapes (opt-in tick box, OFF by default) ----
  // A shape is the Wide x Deep bounding box minus cut-out rectangles
  // (in foundations). Off = no mask anywhere: calculations and layout
  // are exactly the pre-shapes build. On = every machine, belt, lift
  // and junction must lie inside the outline, walls follow it, and
  // the audit gates on outsideShape like any other collision.
  // Each shape's horizontal slice is one interval, so a band row can
  // centre symmetrically in the width available at its depth.
  var SHAPES = ['L', 'U', 'T', 'stepped', 'notched'];
  function shapeMask(name, W, L) {
    if (!name || SHAPES.indexOf(name) < 0 || !(W >= 3) || !(L >= 3)) return null;
    var cw = Math.max(1, Math.floor(W / 3)), cl = Math.max(1, Math.floor(L / 3));
    var cuts = []; // [x0,y0,x1,y1] in foundations
    if (name === 'L') cuts = [[W - cw, L - cl, W, L]];
    else if (name === 'U') cuts = [[0, cl, cw, L - cl]]; // side-opening U (C): stem + two arms
    else if (name === 'T') cuts = [[0, cl, cw, L], [W - cw, cl, W, L]];
    else if (name === 'stepped') cuts = [[W - Math.max(1, Math.floor(W / 2)), L - cl, W, L],
                                         [W - Math.max(1, Math.floor(W / 4)), L - 2 * cl, W, L - cl]];
    else if (name === 'notched') cuts = [[W - Math.max(1, Math.floor(W / 4)), L - Math.max(1, Math.floor(L / 4)), W, L]];
    var cells = [];
    for (var cy = 0; cy < L; cy++) { var row = '';
      for (var cx = 0; cx < W; cx++)
        row += cuts.some(function (c) { return cx >= c[0] && cx < c[2] && cy >= c[1] && cy < c[3]; }) ? '.' : '#';
      cells.push(row); }
    return { name: name, W: W, L: L, cuts: cuts.map(function (c) {
      return { x: c[0] * 8, y: c[1] * 8, w: (c[2] - c[0]) * 8, l: (c[3] - c[1]) * 8 }; }),
      cells: cells, outline: shapeOutline(cells, W, L) };
  }
  function shapeOutline(cells, W, L) { // polygon points in metres, traced on cell edges
    var pts = [], seen = {};
    function edge(x0, y0, x1, y1) { pts.push([x0 * 8, y0 * 8, x1 * 8, y1 * 8]); }
    for (var cy = 0; cy < L; cy++) for (var cx = 0; cx < W; cx++) {
      if (cells[cy][cx] !== '#') continue;
      if (cy === 0 || cells[cy - 1][cx] !== '#') edge(cx, cy, cx + 1, cy);
      if (cy === L - 1 || cells[cy + 1][cx] !== '#') edge(cx + 1, cy + 1, cx, cy + 1);
      if (cx === 0 || cells[cy][cx - 1] !== '#') edge(cx, cy + 1, cx, cy);
      if (cx === W - 1 || cells[cy][cx + 1] !== '#') edge(cx + 1, cy, cx + 1, cy + 1);
    }
    // chain edges into one loop
    var byStart = {};
    pts.forEach(function (e) { (byStart[e[0] + ',' + e[1]] = byStart[e[0] + ',' + e[1]] || []).push(e); });
    var loop = [], cur = pts[0];
    while (cur && !seen[cur.join(',')]) {
      seen[cur.join(',')] = 1; loop.push([cur[0], cur[1]]);
      var nxts = byStart[cur[2] + ',' + cur[3]] || [];
      cur = nxts.filter(function (e) { return !seen[e.join(',')]; })[0];
    }
    // drop collinear points
    return loop.filter(function (p, i) {
      var a = loop[(i + loop.length - 1) % loop.length], b = loop[(i + 1) % loop.length];
      return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 1e-9;
    });
  }
  function rectOutsideShape(mask, x, y, w, l) {
    if (!mask) return false;
    return mask.cuts.some(function (c) {
      return Math.min(x + w, c.x + c.w) - Math.max(x, c.x) > 0.01 &&
             Math.min(y + l, c.y + c.l) - Math.max(y, c.y) > 0.01; });
  }
  // Usable x-interval (metres) of the shape across depth span y0..y1:
  // intersection of the present run of every foundation row touched.
  function shapeInterval(mask, y0, y1) {
    var x0 = 0, x1 = mask.W * 8;
    for (var cy = Math.max(0, Math.floor(y0 / 8)); cy <= Math.min(mask.L - 1, Math.floor((y1 - 0.01) / 8)); cy++) {
      var row = mask.cells[cy], a = row.indexOf('#'), b = row.lastIndexOf('#');
      if (a < 0) return null;
      x0 = Math.max(x0, a * 8); x1 = Math.min(x1, (b + 1) * 8);
    }
    return x1 > x0 ? [x0, x1] : null;
  }
  function shapeMinInterval(mask) {
    var m = mask.W * 8;
    for (var cy = 0; cy < mask.L; cy++) {
      var iv = shapeInterval(mask, cy * 8, cy * 8 + 8);
      if (iv) m = Math.min(m, iv[1] - iv[0]);
    }
    return m;
  }
  // Alt-recipe persistence: validate a saved {item: recipeId} map
  // against the catalogue, dropping anything stale/unknown.
  function cleanSavedRecipes(obj) {
    var out = {};
    if (!obj || typeof obj !== 'object') return out;
    Object.keys(obj).forEach(function (k) {
      var r = BY_ID[obj[k]];
      if (r && r.o.some(function (o) { return o[0] === k; })) out[k] = obj[k];
    });
    return out;
  }
  // Floor model: a 2 m lift column runs down each long side (x 0.5-2.5 and W-2.5..W-0.5).
  // Lifts (active and pass-through) and vertical belts live only in those columns, so they line up floor to floor.
  // Machines, splitters, mergers and lane belts live between the columns. Each row has one lane per input and per output.
  function portOff(w, n, k) { return w / 2 + (k - (n - 1) / 2) * SP; }
  // Clip mode pairs manifold lanes: two input (or output) lanes share one
  // lane row, belts clipping over each other like stacked splitter
  // manifolds in compact blueprints. Halves multi-port band depth.
  function laneRows(n, clip) { return clip ? Math.ceil(n / 2) : n; }
  function laneIdx(k, clip) { return clip ? (k >> 1) : k; }
  // Belt clipping is belt-through-belt ONLY. Splitter/merger bodies
  // (4x4 m) must never overlap each other or machines: paired lanes
  // share a row, so stagger junction centres along the manifold by
  // port (port spacing is 3 m < body 4 m). Centre separation becomes
  // 4.5 m; machine pitch floor keeps the next machine's first
  // junction clear of this machine's last.
  function juncDX(n, k, clip) { return clip && n > 1 ? (k - (n - 1) / 2) * 1.5 : 0; }
  function juncPitch(nI, nO, clip) {
    if (!clip) return 0;
    return Math.max((nI - 1) * 4.5 + 4, (nO - 1) * 4.5 + 4, 0);
  }
  function innerX(Wm, K) { K = K || 1; return [WALL + K * LIFT, Wm - WALL - K * LIFT]; }
  function rowExt(w, n) { return n * w + Math.max(0, n - 1) * MGAP; }
  function perRowSpan(w, nI, nO, span) {
    var n = Math.floor((span + MGAP + 1e-9) / (w + MGAP));
    while (n > 0) {
      var x0 = (span - rowExt(w, n)) / 2, ok = true;
      [nI, nO].forEach(function (np) { if (!np) return;
        if (x0 + portOff(w, np, 0) - 2 < -1e-6) ok = false;
        if (x0 + (n - 1) * (w + MGAP) + portOff(w, np, np - 1) + 2 > span + 1e-6) ok = false; });
      if (ok) return n; n--;
    }
    return 0;
  }
  function perRowFor(w, nI, nO, Wm, K) { var ix = innerX(Wm, K); return perRowSpan(w, nI, nO, ix[1] - ix[0]); }
  function portExt(w, nI, nO) { // extra lane room a row needs beyond n*w for its end ports/splitters
    var pl = 0, pr = 0;
    [nI, nO].forEach(function (np) { if (!np) return;
      pl = Math.max(pl, 2 - portOff(w, np, 0)); pr = Math.max(pr, portOff(w, np, np - 1) + 2 - w); });
    return Math.max(0, pl) + Math.max(0, pr);
  }
  // Compact block width: never stretch rows/lanes just because the plate is huge.
  // Target a roughly square machine block; the widest single machine always fits.
  function compactSpan(sol, Wm) {
    // FILL TO BOUNDARY, reasonably: big builds spread across the full
    // inner width of the selected plate; a small plan on a huge plate
    // spreads across a content-sized span instead of stretching lanes
    // hundreds of metres. Area includes lanes + spacing clearance.
    var full = Wm - 2 * WALL - 2 * LIFT, area = 0, widest = 0;
    sol.steps.forEach(function (st) {
      var b = B[st.machine].s, depth = (st.ins.length + st.outs.length) * LANE + b.l + BGAP;
      area += st.count * (b.w + MGAP) * depth;
      widest = Math.max(widest, b.w + portExt(b.w, st.ins.length, st.outs.length));
    });
    return full; // fill to boundary: rows spread across the selected plate
  }

  // Dense packing for a hard floor limit (Max Floors / Single Floor): use the
  // FULL plate. Machine blocks (chunks of one step) are skyline-packed across
  // the whole width/depth with one shared 2 m manifold strip per block;
  // multi-port manifolds stack belts on poles in that strip (marked +
  // item-listed by annotateStacked). Only used when a floor limit forces it,
  // never for convenience. Returns null if it cannot pack in the limit.
  // Ore-enters-at-top: floors are reversed after labels/warnings were
  // computed for the bottom-up tower; relabel so text matches the
  // reversed numbering and downward flow.
  function oreTopRelabel(floors, warn) {
    floors.reverse();
    var n = floors.length;
    floors.forEach(function (f) { f.lifts.forEach(function (e) {
      if (e.lbl === 'from below') e.lbl = 'from above';
      else if (e.lbl === 'continues up') e.lbl = 'continues down';
      else if (e.lbl === 'from below the factory') e.lbl = 'from above the factory';
      else if (/^from F\d+$/.test(e.lbl || '')) e.lbl = 'from above';
    }); });
    return warn.map(function (w) {
      return w.replace(/^Floor (\d+):/, function (m, d) { return 'Floor ' + (n - (+d) + 1) + ':'; });
    });
  }
  // ---- Band layout for large chains / Single Floor ----
  // Collision-free by construction, unlike the old dense skyline packer
  // whose manifold lanes ran straight through neighbouring machines.
  // Each step is a full-width band: input lanes, machine row, output
  // lanes, then a clear aisle. Bands stack bottom-up in production
  // order (smelters/starters Floor 1, final product top floor) and
  // spread across the full footprint. Lane ends connect through the
  // side margins / aisles with grid A* routing where machines,
  // junctions, lifts and every already-routed belt are hard obstacles,
  // so no belt can pass under a machine or over another belt. The only
  // height-separated crossing is a multi-port stub hopping a nearer
  // manifold lane of its own machine (bridge, drawn raised).
  function bandLayout(sol, opts) {
    var Wm = opts.W * 8, Lm = opts.L * 8;
    var widest = 0;
    sol.steps.forEach(function (st) { widest = Math.max(widest, B[st.machine].s.w); });
    // Very long chains route far more often with wide side margins;
    // trying 32 m late burned the whole deadline on failed attempts.
    var clip = opts.beltClip === true || opts.betweenFloors === true;
    var margins = opts._margin ? [opts._margin]
      : clip ? (opts._suggest ? [8, 12, 16, 20] : [8, 12, 16, 20, 24, 28, 32])
      : opts._suggest ? [16, 12, 20, 8]
      : sol.steps.length > 35 ? [20, 24, 16, 28, 12, 32, 8]
      : opts.W >= 28 ? [28, 32, 24, 20, 16, 12, 8]
      : [16, 20, 12, 24, 28, 8, 32];
    var attempts = opts._attempt !== undefined ? [opts._attempt]
      : opts._suggest ? [0] : clip ? [1, 0, 2] : [0, 1, 2];
    var best = null;
    // Reserve budget for the row/tall fallback: band attempts that
    // route-fail slowly must not starve it (Mk1 capacity case).
    var bandDl = opts._dl && !opts.single ? opts._dl - (opts.beltClip ? 400 : 300) : opts._dl;
    var bopts = opts;
    if (bandDl && bandDl !== opts._dl) { bopts = {}; for (var bk in opts) bopts[bk] = opts[bk]; bopts._dl = bandDl; }
    // Consolidation ladder: densest packing first; if routing/audit
    // cannot make that density buildable, back off floor depth in
    // steps rather than falling back to sparse one-band floors.
    // Keep the fewest-floor audit-clean candidate seen within budget:
    // a looser packing that routes must never beat a denser one that
    // also routes just because it was tried first.
    var cands = [];
    if (opts._depthFrac || opts._packSeq || opts.single || opts.oneStep || opts._suggest) {
      attempts.forEach(function (at) { margins.forEach(function (mg) { cands.push({ at: at, mg: mg }); }); });
    } else {
      (clip ? [[1, 8, 1], [1, 12, 1], [1, 8, 0], [1, 12, 2],
       ['seq', 8, 1], ['seq', 12, 1],
       [0.88, 8, 1], [0.88, 12, 0],
       [0.76, 8, 1], [0.76, 12, 1],
       ['old', 12, 1], ['old', 16, 1], ['old', 8, 0],
       [0.64, 8, 1], [0.52, 8, 1]]
      : (opts.W >= 28 ? [['old', 28, 0], ['old', 32, 0], ['old', 24, 0], ['old', 16, 0]]
         : [['old', 16, 0], ['old', 12, 0], ['old', 20, 0], ['old', 24, 0], ['old', 28, 0], ['old', 32, 0]])
        .concat([[1, 16, 0], [1, 12, 0], ['seq', 16, 0],
         [0.88, 16, 0], [0.76, 16, 0], [0.64, 16, 0]])).forEach(function (c) {
        if (margins.indexOf(c[1]) >= 0) cands.push({ frac: c[0], mg: c[1], at: c[2] });
      });
    }
    var bestRes = null, tStart = Date.now();
    for (var ci3 = 0; ci3 < cands.length; ci3++) {
      var cand = cands[ci3], mg = cand.mg;
      if (mg * 2 + widest + 4 > Wm) continue;
      if (bandDl && Date.now() > bandDl) break;
      // with a success in hand, only spend a bounded slice hunting denser
      if (bestRes && !bestRes.flowViol && bestRes.span >= Wm - 40 && bandDl && Date.now() > tStart + Math.max(600, (bandDl - tStart) * 0.65)) break;
      var fopts = bopts;
      if (cand.frac !== undefined && cand.frac !== 1) {
        fopts = {}; for (var fk in bopts) fopts[fk] = bopts[fk];
        if (cand.frac === 'seq') fopts._packSeq = true;
        else if (cand.frac === 'old') { fopts._packSeq = true; fopts._noMerge = true; }
        else fopts._depthFrac = cand.frac;
      }
      var res = bandTry(sol, fopts, Wm, Lm, mg, cand.at);
      if (res && res.shaftHeavy) return null;
      if (res && (!bestRes || res.floors.length < bestRes.floors.length ||
          (res.floors.length === bestRes.floors.length &&
            ((res.flowViol || 0) < (bestRes.flowViol || 0) ||
             ((res.flowViol || 0) === (bestRes.flowViol || 0) &&
              (res.span > bestRes.span + 16 ||
               (Math.abs(res.span - bestRes.span) <= 16 && res.beltLength < bestRes.beltLength))))))) bestRes = res;
      if (bestRes && !bestRes.flowViol && (bestRes.floors.length === 1 || cand.frac === 1 || cands.length === attempts.length * margins.length)) return bestRes; // 1 floor cannot be beaten // densest packing routed: cannot beat it
    }
    return bestRes || best;
  }
  function bandTry(sol, opts, Wm, Lm, margin, attempt) {
    var innerX0 = margin, innerX1 = Wm - margin, innerW = innerX1 - innerX0;
    // topological stage order, starters first, target last
    var produced = {};
    sol.steps.forEach(function (s) { s.outs.forEach(function (o) { produced[o.item] = 1; }); });
    var deps = {}, consumers = {};
    sol.steps.forEach(function (s) { deps[s.id] = {}; });
    sol.steps.forEach(function (s) { s.ins.forEach(function (x) {
      sol.steps.forEach(function (p) {
        if (p.id !== s.id && p.outs.some(function (o) { return o.item === x.item; })) {
          deps[s.id][p.id] = 1; (consumers[p.id] = consumers[p.id] || {})[s.id] = 1;
        } }); }); });
    var indeg = {}, order = [], left = sol.steps.slice();
    sol.steps.forEach(function (s) { indeg[s.id] = Object.keys(deps[s.id]).length; });
    function starter(s) {
      return (s.machine === 'Desc_SmelterMk1_C' || s.machine === 'Desc_AutoSmelter_C' || s.machine === 'Desc_FoundryMk1_C') &&
        s.ins.every(function (x) { return !produced[x.item]; }) ? 0 : 1;
    }
    while (left.length) {
      var ready = left.filter(function (s) { return indeg[s.id] === 0; });
      if (!ready.length) ready = left.slice();
      ready.sort(function (a, b) {
        return starter(a) - starter(b) ||
          ((sol.targets[a.item] ? 1 : 0) - (sol.targets[b.item] ? 1 : 0)) ||
          b.depth - a.depth || a.id - b.id;
      });
      var nxt = ready[0];
      order.push(nxt); left.splice(left.indexOf(nxt), 1);
      Object.keys(consumers[nxt.id] || {}).forEach(function (cid) { indeg[cid]--; });
    }
    // bands: chunks of one step per row; Single Floor may use columns
    var cols = 1;
    if (opts.single) {
      for (;;) {
        var estDepth = 0;
        order.forEach(function (st) {
          var b0 = B[st.machine].s;
          var n0 = Math.max(1, Math.min(Math.floor((innerW / cols + 2) / (b0.w + 2)), capChunk(st, opts)));
          estDepth += chunkRanges(st, opts, n0).length * ((laneRows(st.ins.length, opts.beltClip && !opts._noPair) + laneRows(st.outs.length, opts.beltClip && !opts._noPair)) * LANE + b0.l + (opts.beltClip ? 4 : 8));
        });
        if (estDepth / cols <= Lm - 2 * WALL || cols >= 6 || innerW / (cols + 1) < 20) break;
        cols++;
      }
    }
    var colW = innerW / cols;
    if (opts._shapeMask) { // rows must fit the narrowest slice of the shape
      var shapeAvail = shapeMinInterval(opts._shapeMask) - 2 * margin;
      if (!opts.single) cols = 1;
      else cols = Math.max(1, Math.min(cols, Math.floor(shapeAvail / 24)));
      colW = Math.min(innerW, shapeAvail / cols);
      if (colW < 12) return null; // shape leg too narrow for machines + margins
    }
    var bands = [];
    order.forEach(function (st) {
      if (!bands) return;
      var b = B[st.machine].s;
      var pl = 0, pr = 0;
      [st.ins.length, st.outs.length].forEach(function (np) { if (!np) return;
        pl = Math.max(pl, 2 - portOff(b.w, np, 0)); pr = Math.max(pr, portOff(b.w, np, np - 1) + 2 - b.w); });
      pl = Math.max(0, pl); pr = Math.max(0, pr);
      var mgap = opts.beltClip ? Math.max(0, 4 - b.w) : 2; // clip: machines touch puzzle-style (junction width kept)
      var nGeom = Math.floor((colW - pl - pr + mgap) / (b.w + mgap));
      if (nGeom < 1) { bands = null; return; } // column narrower than one machine: fail, never squeeze
      // Lane belt within capacity at actual clocks: capacity chunks of
      // one step sit SIDE BY SIDE in one machine row, each chunk with
      // its own segmented lane belt / terminal (parallel channels),
      // instead of each chunk reserving its own full-width, full-depth
      // band -- that was the sparse-floor bug (3 Auto Smelters alone on
      // a floor, identical machines on the next floor, plate empty).
      var pitch0 = Math.max(b.w + mgap, juncPitch(st.ins.length, st.outs.length, opts.beltClip && !opts._noPair));
      var segGap = 6; // trunk drop + junction clearance between segments
      var curBand = null, curW = 0;
      chunkRanges(st, opts, nGeom).forEach(function (rg) {
        var segW = (rg.n - 1) * pitch0 + b.w;
        var seg = { from: rg.from, n: rg.n, share: rg.share,
          ins: st.ins.map(function (x) { return { item: x.item, rate: x.rate * rg.share }; }),
          outs: st.outs.map(function (x) { return { item: x.item, rate: x.rate * rg.share }; }) };
        if (curBand && !opts._noMerge && curW + segGap + segW <= colW - pl - pr + 1e-9) {
          curBand.segs.push(seg); curBand.n += rg.n; curW += segGap + segW;
          seg.ins.forEach(function (x, k) { curBand.ins[k].rate += x.rate; });
          seg.outs.forEach(function (x, k) { curBand.outs[k].rate += x.rate; });
          return;
        }
        curBand = { step: st, from: rg.from, n: rg.n, w: b.w, l: b.l, h: b.h, pl: pl, pr: pr,
          pitch0: pitch0, segGap: segGap, segs: [seg],
          depth: (laneRows(st.ins.length, opts.beltClip && !opts._noPair) + laneRows(st.outs.length, opts.beltClip && !opts._noPair)) * LANE + b.l,
          ins: seg.ins.map(function (x) { return { item: x.item, rate: x.rate }; }),
          outs: seg.outs.map(function (x) { return { item: x.item, rate: x.rate }; }) };
        curW = segW;
        bands.push(curBand);
      });
    });
    if (!bands) return null;
    var AISLE = (opts.beltClip || opts.betweenFloors) ? 4 : 8, depthAvail = (Lm - 2 * WALL) * (opts._depthFrac || 1); // clip/between: trunks route through/under lanes, aisle only needs junction width
    var floorBands = [];
    if (opts.single) {
      var colDepth = [], ci;
      for (ci = 0; ci < cols; ci++) colDepth.push(0);
      bands.forEach(function (bd) {
        var cBest = 0;
        for (ci = 1; ci < cols; ci++) if (colDepth[ci] < colDepth[cBest]) cBest = ci;
        // keep stage order roughly: prefer earliest column that fits
        bd.col = cBest;
        bd.x0base = innerX0 + cBest * colW;
        bd.rowAvail = colW;
        colDepth[cBest] += bd.depth + AISLE;
      });
      if (Math.max.apply(null, colDepth) - AISLE > depthAvail + 1e-9) return null;
      if (opts.dbg) console.log('single cols', cols, 'colDepth', colDepth, 'bands', bands.map(function(bd){return bd.col+':'+bd.depth;}).join(' '));
      floorBands = [bands];
    } else {
      // Floor packing with ready-backfill: sequential next-fit sealed
      // floors with a third of their depth empty whenever the next
      // band did not fit, and the tail-move stripped bands off floors
      // with no backfill -- identical machines ended up on adjacent
      // mostly-empty floors. Now each floor scans ahead for later
      // bands that fit the remaining depth and whose producers are
      // already placed on this floor or below (bottom-up preserved:
      // producer floor <= consumer floor), and pulls them forward.
      var placedFloor = {}; // band index -> floor
      var remaining = bands.map(function (bd, bi) { bd._bi = bi; return bd; });
      var prodBands = {}; // item -> [band indices producing it]
      bands.forEach(function (bd) { bd.outs.forEach(function (x) {
        (prodBands[x.item] = prodBands[x.item] || []).push(bd._bi); }); });
      function readyFor(bd, fi) {
        return bd.ins.every(function (x) {
          return (prodBands[x.item] || []).every(function (pbi) {
            return pbi === bd._bi || bands[pbi].step.id === bd.step.id ||
              (placedFloor[pbi] !== undefined && placedFloor[pbi] <= fi);
          });
        });
      }
      function cyclePartner(a, b) { // true two-way loop (alumina <-> scrap water)
        return a.outs.some(function (x) { return b.ins.some(function (y) { return y.item === x.item; }); }) &&
               b.outs.some(function (x) { return a.ins.some(function (y) { return y.item === x.item; }); });
      }
      var packFail = false;
      if (opts._packSeq) {
        var curS = [], curDepthS = 0;
        bands.forEach(function (bd, bdi) {
          if (bd.depth > depthAvail + 1e-9) { packFail = true; return; }
          var stepBreak = opts.oneStep && curS.length && curS[0].step.id !== bd.step.id;
          // cycle pair reserve: do not start a loop partner on a floor
          // where its pair cannot also fit
          if (curS.length && !stepBreak) {
            var partnerLater = null, partnerDepthS = 0;
            for (var pj = bdi + 1; pj < bands.length; pj++)
              if (cyclePartner(bd, bands[pj])) partnerLater = bands[pj];
            if (partnerLater) for (var pj2 = bdi + 1; pj2 < bands.length; pj2++)
              if (cyclePartner(bd, bands[pj2]) || bands[pj2].step.id === bd.step.id) partnerDepthS += bands[pj2].depth + AISLE;
            if (partnerLater && bd.depth + partnerDepthS <= depthAvail + 1e-9 &&
                curDepthS + bd.depth + AISLE + partnerDepthS > depthAvail + 1e-9) {
              floorBands.push(curS); curS = []; curDepthS = 0;
            }
          }
          if (curS.length && (stepBreak || curDepthS + bd.depth + AISLE > depthAvail + 1e-9)) {
            // true cycle pair stays together: partner moves up with bd
            // only if donor floor remains reasonably full
            var partnerIdx = -1;
            for (var qi = curS.length - 1; qi >= 0; qi--)
              if (cyclePartner(curS[qi], bd)) { partnerIdx = qi; break; }
            var tail = [];
            if (partnerIdx >= 0 && !stepBreak) {
              var donorDepth = curDepthS - curS[partnerIdx].depth - (curS.length > 1 ? AISLE : 0);
              if (donorDepth >= 0 &&
                  curS[partnerIdx].depth + AISLE + bd.depth <= depthAvail + 1e-9)
                tail = curS.splice(partnerIdx, 1);
            }
            if (curS.length) floorBands.push(curS);
            curS = tail; curDepthS = tail.length ? tail[0].depth : 0;
          }
          curDepthS += bd.depth + (curS.length ? AISLE : 0); curS.push(bd);
        });
        if (curS.length) floorBands.push(curS);
        if (packFail) return null;
      }
      while (!opts._packSeq && remaining.length && !packFail) {
        var fi2 = floorBands.length, cur = [], curDepth = 0;
        for (;;) {
          var pick = -1;
          var pickPartner = -1;
          for (var ri = 0; ri < remaining.length; ri++) {
            var bd2 = remaining[ri];
            if (bd2.depth > depthAvail + 1e-9) { packFail = true; break; }
            if (opts.oneStep && cur.length && cur[0].step.id !== bd2.step.id) continue;
            // true two-way loop pair (alumina <-> scrap water) packs
            // as a unit on one floor, or not at all on this floor
            var partner = -1, partnerDepth = 0;
            var cycleSteps = {};
            remaining.forEach(function (rb) { if (cyclePartner(bd2, rb)) cycleSteps[rb.step.id] = 1; });
            if (Object.keys(cycleSteps).length) {
              partner = ri;
              remaining.forEach(function (rb, rbi) {
                if (rbi !== ri && (cycleSteps[rb.step.id] || rb.step.id === bd2.step.id)) partnerDepth += rb.depth + AISLE;
              });
            }
            var need2 = bd2.depth + (cur.length ? AISLE : 0) + partnerDepth;
            if (curDepth + need2 > depthAvail + 1e-9) {
              if (!cur.length && partner >= 0 && bd2.depth + partnerDepth > depthAvail + 1e-9) partner = -1;
              else continue;
            }
            if (cur.length && !readyFor(bd2, fi2) && partner < 0) continue;
            if (cur.length && partner >= 0 && !readyFor(bd2, fi2) &&
                !bd2.ins.every(function (x) { return (prodBands[x.item] || []).every(function (pbi) {
                  return pbi === bd2._bi || bands[pbi].step.id === bd2.step.id ||
                    cycleSteps[bands[pbi].step.id] ||
                    (placedFloor[pbi] !== undefined && placedFloor[pbi] <= fi2); }); })) continue;
            pick = ri; pickPartner = partner; break;
          }
          if (packFail || pick < 0) break;
          var chosen = remaining.splice(pick, 1)[0];
          curDepth += chosen.depth + (cur.length ? AISLE : 0);
          cur.push(chosen); placedFloor[chosen._bi] = fi2;
          if (pickPartner >= 0) {
            for (;;) {
              var pIdx = remaining.findIndex(function (b3) { return cyclePartner(chosen, b3) || b3.step.id === chosen.step.id; });
              if (pIdx < 0) break;
              var pBand = remaining.splice(pIdx, 1)[0];
              curDepth += pBand.depth + AISLE;
              cur.push(pBand); placedFloor[pBand._bi] = fi2;
            }
          }
        }
        if (packFail) break;
        if (!cur.length) { packFail = true; break; } // nothing fits: honest fail, never squeeze
        // True cycle partner stranded on the next floor: move it down
        // with its partner only if this floor stays reasonably full
        // and the pair fits together on the next floor.
        floorBands.push(cur);
      }
      if (packFail) return null;
      // Cycle-pair reunion: if a two-way loop pair landed on adjacent
      // floors and swapping the upper partner down still fits depth
      // (it cannot: depth was the reason) -- left as-is; lifts carry
      // the return flow. No tail-stripping.
    }
    // item production / consumption per floor
    var prod = {}, cons = {};
    floorBands.forEach(function (fbs, fi) { fbs.forEach(function (bd) {
      bd.outs.forEach(function (x) { (prod[x.item] = prod[x.item] || {})[fi] = ((prod[x.item] || {})[fi] || 0) + x.rate; });
      bd.ins.forEach(function (x) { (cons[x.item] = cons[x.item] || {})[fi] = ((cons[x.item] || {})[fi] || 0) + x.rate; });
    }); });
    var items = {}; Object.keys(prod).concat(Object.keys(cons)).forEach(function (k) { items[k] = 1; });
    // shaft slots in outer margin tracks, one per item needing verticals.
    // channelCount = parallel capacity channels per item: terminals are
    // indivisible lane chunks, so ceil(total/cap) shafts can still leave
    // one shaft carrying two 180/min terminals on a 270 belt. Count the
    // bins first-fit-decreasing actually needs on every floor.
    var shaft = {}, channelCount = {}, usedSlot = {}, shaftIdx = 0;
    var shaftTracks = [];
    for (var tx0 = 1.5; tx0 + 1 <= margin + 0.01; tx0 += 2) shaftTracks.push(tx0);
    if (!shaftTracks.length) shaftTracks = [Math.max(1.5, margin - 1.5)];
    shaftTracks.sort(function (a, b) {
      return Math.abs(a - (3.5 + 2 * (attempt % 2))) - Math.abs(b - (3.5 + 2 * (attempt % 2)));
    });
    function binsNeeded(rates, cap) {
      var bins = [];
      rates.slice().sort(function (a, b) { return b - a; }).forEach(function (r) {
        for (var bi = 0; bi < bins.length; bi++)
          if (bins[bi] + r <= cap + 1e-6) { bins[bi] += r; return; }
        bins.push(r);
      });
      return Math.max(1, bins.length);
    }
    var itemFrac = {};
    floorBands.forEach(function (fbs, fi2) { fbs.forEach(function (bd, bi2) {
      var fr = (fi2 + (bi2 + 0.5) / Math.max(1, fbs.length)) / floorBands.length;
      bd.ins.concat(bd.outs).forEach(function (x) {
        (itemFrac[x.item] = itemFrac[x.item] || []).push(fr);
      });
    }); });
    Object.keys(items).sort().forEach(function (it) {
      var pF = Object.keys(prod[it] || {}).map(Number), cF = Object.keys(cons[it] || {}).map(Number);
      var extIn = (opts.single && sol.inputs && sol.inputs[it] > 0) || (cF.length && (!pF.length || Math.min.apply(null, cF) < Math.min.apply(null, pF))); // net-imported item needs an external shaft seed even when produced+consumed on one floor (Water cycle)
      var extOut = pF.length && (!cF.length || Math.max.apply(null, pF) > Math.max.apply(null, cF)) ||
        (sol.outputs && sol.outputs[it] > 0);
      var cross = extIn || extOut || (pF.length && cF.length &&
        (Math.min.apply(null, pF) !== Math.min.apply(null, cF) || Math.max.apply(null, pF) !== Math.max.apply(null, cF)));
      if (!cross && pF.length && cF.length && pF.length === 1 && cF.length === 1 && pF[0] === cF[0]) cross = false;
      // Capacity splitting: parallel lift shafts / channels, each within
      // belt/pipe capacity. Count from the largest cross-floor / external
      // flow AND from bin-packing the indivisible lane terminals.
      var cap = capOf(opts, it), maxFlow = 0, bins = 1;
      for (var ff = 0; ff < floorBands.length; ff++) {
        var pp = (prod[it] || {})[ff] || 0, cc2 = (cons[it] || {})[ff] || 0;
        maxFlow = Math.max(maxFlow, Math.abs(pp - cc2),
          (Object.keys(prod[it] || {}).length + Object.keys(cons[it] || {}).length > 1) ? Math.max(pp, cc2) : 0);
        var pRates = [], cRates = [];
        floorBands[ff].forEach(function (bd) {
          // terminals are per-segment lane chunks, not whole-band totals
          (bd.segs || [bd]).forEach(function (sg) {
            sg.outs.forEach(function (x) { if (x.item === it) pRates.push(x.rate); });
            sg.ins.forEach(function (x) { if (x.item === it) cRates.push(x.rate); });
          });
        });
        bins = Math.max(bins, binsNeeded(pRates, cap), binsNeeded(cRates, cap));
      }
      maxFlow = Math.max(maxFlow, sol.inputs[it] || 0, sol.outputs[it] || 0);
      // Cumulative upward flow across floor boundaries can exceed any
      // single floor's terminals (Screw 164/min through one Mk1 shaft
      // was hidden by fabricated pass rates). Shafts must carry it.
      var cumFlow = sol.inputs[it] || 0;
      for (var cf = 0; cf < floorBands.length; cf++) {
        cumFlow += ((prod[it] || {})[cf] || 0) - ((cons[it] || {})[cf] || 0);
        maxFlow = Math.max(maxFlow, cumFlow);
      }
      if (!cross && bins <= 1) return;
      var nShaft = cross ? Math.max(lanesNeeded(maxFlow, cap), bins) : 0;
      channelCount[it] = Math.max(bins, nShaft, 1);
      if (!cross) { shaft[it] = []; return; } // same-floor parallel channels, no lifts
      shaft[it] = [];
      var frs0 = itemFrac[it] || [0.5];
      var wantY0 = frs0.reduce(function (a, v) { return a + v; }, 0) / frs0.length * Lm;
      for (var sh = 0; sh < nShaft; sh++) {
        var best = null;
        // Shaft slot tracks across both margins. Lift pads are solid
        // 2x2 bodies and never share a slot (clipping is belt-only),
        // so capacity-split plans need enough distinct slots.
        for (var sx = 0; sx < 2; sx++) for (var ti3 = 0; ti3 < shaftTracks.length; ti3++)
        for (var sy = 1.5; sy < Lm - 1; sy += 2) {
          var cx = sx === 0 ? shaftTracks[ti3] : Wm - 1 - shaftTracks[ti3]; // right tracks stay on routing-cell centres
          if (opts._shapeMask && rectOutsideShape(opts._shapeMask, cx - 1 - WALL, sy - 1 - WALL, 2 + 2 * WALL, 2 + 2 * WALL)) continue;
          var key = cx + ',' + sy;
          if (usedSlot[key]) continue;
          var score = Math.abs(sy - (wantY0 + (sh - (nShaft - 1) / 2) * 20)) +
            (sx === ((sh + attempt + it.length) % 2) ? 0 : 40) + ti3 * 500;
          if (!best || score < best.score) best = { x: cx, y: sy, score: score, key: key };
        }
        if (!best) { shaft[it] = null; return; }
        shaft[it].push({ x: best.x, y: best.y }); usedSlot[best.key] = it; shaftIdx++;
      }
    });
    // an item that needed shafts but ran out of margin slots fails this
    // attempt (other margins/attempts get a turn) instead of going red
    if (Object.keys(shaft).some(function (k) { return !shaft[k]; })) return null;
    // Global shaft assignment for raw inputs / final outputs: partition
    // every floor's consumer (or producer) terminals among the parallel
    // shafts ONCE, for the whole tower. Per-floor partitioning swapped
    // shaft identity between floors (Plastic 528 on shaft 0 one floor,
    // Rubber 264 on shaft 0 the next), so one physical riser silently
    // carried both floors' demand (792 through a 600 Mk.2 pipe) while
    // pass pads showed a fabricated total/shafts share. Each shaft now
    // carries one consistent share on every floor, within capacity.
    var globalShaftGroups = {};
    Object.keys(shaft).forEach(function (it) {
      if (!shaft[it] || !shaft[it].length) return;
      var rawIn = (sol.inputs[it] || 0) > 0 && !prod[it];
      var rawOut = (sol.outputs[it] || 0) > 0 && !cons[it];
      if (!rawIn && !rawOut) return;
      var kind = rawIn ? 'in' : 'out', terms = [];
      floorBands.forEach(function (fbs, fi3) { fbs.forEach(function (bd, bi3) {
        var list = rawIn ? bd.ins : bd.outs;
        list.forEach(function (x, k) {
          if (x.item !== it) return;
          (bd.segs || [bd]).forEach(function (sg, sgi) {
            terms.push({ fi: fi3, rate: (rawIn ? sg.ins : sg.outs)[k].rate,
              lane: kind[0] + fi3 + '-' + bi3 + '-' + k + 's' + sgi });
          });
        });
      }); });
      if (!terms.length) return;
      var capG = capOf(opts, it), bins = [];
      terms.slice().sort(function (a, b) { return b.rate - a.rate; }).forEach(function (t) {
        for (var bi4 = 0; bi4 < bins.length; bi4++)
          if (bins[bi4].total + t.rate <= capG + 1e-6) { bins[bi4].terms.push(t); bins[bi4].total += t.rate; return; }
        bins.push({ terms: [t], total: t.rate });
      });
      if (bins.length > shaft[it].length) return; // indivisible terminals: keep per-floor fallback
      var laneShaft = {}, groupsG = [];
      for (var gi3 = 0; gi3 < shaft[it].length; gi3++)
        groupsG.push({ shaftIdx: gi3, total: 0, byFloor: {} });
      bins.forEach(function (bin, bi5) {
        groupsG[bi5].total = bin.total;
        bin.terms.forEach(function (t) {
          laneShaft[t.lane] = bi5;
          groupsG[bi5].byFloor[t.fi] = (groupsG[bi5].byFloor[t.fi] || 0) + t.rate;
        });
      });
      globalShaftGroups[it] = { kind: kind, laneShaft: laneShaft, groups: groupsG,
        total: terms.reduce(function (a, t) { return a + t.rate; }, 0), n: shaft[it].length };
    });
    if (shaftIdx > 100 && !opts.beltClip && !opts.betweenFloors) return { shaftHeavy: true }; // huge shaft demand: band fail-slow starves tall fallback
    var warn = [], floors = [];
    for (var fi = 0; fi < floorBands.length; fi++) {
      var f = bandFloor(sol, opts, Wm, Lm, margin, innerX0, innerX1, floorBands[fi], fi,
        floorBands.length, prod, cons, shaft, attempt, channelCount, globalShaftGroups);
      if (!f) { if (opts.dbg) console.log('band floor fail', fi, 'margin', margin, 'attempt', attempt); return null; }
      insertBranchJunctions([f], opts.beltClip === true, opts.betweenFloors === true, false, opts._shapeMask);
      var barePts = branchPoints(f).filter(function (bp) { return !bp.covered; });
      var bareHere = barePts.length;
      if (bareHere) { if (opts.dbg) console.log('band bareT floor', fi, bareHere, 'margin', margin, 'attempt', attempt, 'frac', opts._depthFrac || 1,
        barePts.map(function (bp) { return iname(bp.item) + '@' + bp.x + ',' + bp.y + ' req=' + bp.required + ' dirs=' + bp.dirs.join('') + ' in' + bp.inN + ' out' + bp.outN + ' arms[' + f.els.filter(function (e) { return e.t === 'belt' && e.item === bp.item && pointOnSeg(bp.x, bp.y, e); }).map(function (e) { return e.band + '/' + e.lane + ' ' + JSON.stringify(e.pts) + ' r' + Math.round(e.rate) + ' rev' + e.flowRev; }).join('; ') + ']' }).join(' | ')); return null; }
      floors.push(f);
    }
    // Flow rates first: junction type (splitter vs merger) is decided
    // from actual arm directions, which only exist once segment
    // flows are assigned; inserting junctions before that left
    // wrong-type bodies the audit then counted bare + unnecessary.
    assignFlowRates(floors, opts);
    insertBranchJunctions(floors, opts.beltClip === true, opts.betweenFloors === true, true, opts._shapeMask);
    floors.forEach(function (f, i) {
      f.els.forEach(function (e) {
        if ((e.t !== 'lift' && e.t !== 'belt' && e.t !== 'split' && e.t !== 'merge') || e.rate == null) return;
        var cap = capOf(opts, e.item);
        e.cap = cap; e.pct = e.rate / cap;
        if (e.rate > cap + 1e-6 && e.t === 'lift' && e.dir !== 'pass')
          warn.push('Floor ' + (i + 1) + ': ' + iname(e.item) + ' ' + fmt(e.rate) + '/min exceeds the ' + (isFluid(e.item) ? 'pipe' : 'belt') + ' (' + cap + '/min)');
      });
    });
    var stacked = annotateStacked(floors);
    if (opts.oreTop) warn = oreTopRelabel(floors, warn);
    var res = { floors: floors, Wm: Wm, Lm: Lm, warn: uniq(warn), fail: [], need: { W: opts.W, L: opts.L },
      beltLength: stacked.beltLength, stackedLength: stacked.stackedLength, stackedPoles: stacked.poles,
      stackedSegments: stacked.segments, maxStack: stacked.maxStack, span: innerX1 - innerX0, K: 0, band: true, beltClip: opts.beltClip === true,
      betweenFloors: opts.betweenFloors === true, routingGap: opts.betweenFloors ? 4 : 0,
      shape: opts._shapeMask || null };
    // bottom-up violations (producer above consumer; true cycle pairs
    // split across floors count) — candidate selection prefers none
    var stepFl = {};
    floors.forEach(function (f, fi2) { f.rows.forEach(function (r) { (stepFl[r.step.id] = stepFl[r.step.id] || []).push(fi2); }); });
    res.flowViol = 0;
    sol.steps.forEach(function (c) { c.ins.forEach(function (x) { sol.steps.forEach(function (p) {
      if (p.id !== c.id && p.outs.some(function (o) { return o.item === x.item; }) &&
          stepFl[p.id] && stepFl[c.id] && Math.max.apply(null, stepFl[p.id]) > Math.min.apply(null, stepFl[c.id])) res.flowViol++;
    }); }); });
    var audit = auditLayout(res);
    res.audit = audit;
    if (audit.collisions > 0 || audit.orphans > 0 || audit.dangling > 0 || audit.overCap > 0 || audit.bareT > 0 || audit.unnecessaryJunctions > 0 || audit.rateViol > 0 || audit.outsideShape > 0 || stacked.maxStack > MAXSTACK) { if (opts.dbg) console.log('band audit fail', margin, attempt, JSON.stringify(audit)); return null; }
    return res;
  }
  function bandFloor(sol, opts, Wm, Lm, margin, innerX0, innerX1, fbs, fi, nFloors, prod, cons, shaft, attempt, channelCount, globalShaftGroups) {
    var innerW = innerX1 - innerX0, AISLE = (opts.beltClip || opts.betweenFloors) ? 4 : 8;
    var f = { els: [], issues: [], lifts: [], rows: [], power: 0, H: 0, band: true };
    var usedDepth = (function () {
      var byCol = {};
      fbs.forEach(function (bd) { var c = bd.col || 0; byCol[c] = (byCol[c] || 0) + bd.depth + AISLE; });
      return Math.max.apply(null, Object.keys(byCol).map(function (c) { return byCol[c] - AISLE; }));
    })();
    var spare = Math.max(0, (Lm - 2 * WALL) - usedDepth);
    // fill to boundary: spare depth becomes wider aisles / end margins,
    // capped so spacing stays reasonable, snapped to whole metres
    var gaps = [];
    for (var gi = 0; gi <= fbs.length; gi++) gaps.push(gi === 0 || gi === fbs.length ? 0 : AISLE);
    var extra = spare, guard = 0;
    while (extra >= 2 && guard++ < 10000) {
      var progressed = false;
      for (var gj = 1; gj < fbs.length && extra >= 2; gj++)
        if (gaps[gj] < (opts.beltClip ? 8 : 20)) { gaps[gj] += 2; extra -= 2; progressed = true; }
      for (var ge = 0; ge <= fbs.length && extra >= 2; ge += Math.max(1, fbs.length))
        if (gaps[ge] < (opts.beltClip ? 8 : 16)) { gaps[ge] += 2; extra -= 2; progressed = true; }
      if (!progressed) break;
    }
    var y = 3.5 + 2 * Math.max(0, Math.round((gaps[0] + extra / 2 - 3) / 2));
    var colY = {}, colCount = {};
    fbs.forEach(function (bd) { colCount[bd.col || 0] = (colCount[bd.col || 0] || 0) + 1; });
    if (Object.keys(colCount).length > 1) y = 3.5 + 2 * Math.floor(Math.min(16, spare / 4) / 2);
    else {
      // Hard plate bound: bands + distributed aisles must end inside
      // the wall. (Fill spacing previously pushed the last band's
      // mergers past the plate edge while the audit reported clean.)
      var internalGaps = 0;
      for (var gg = 1; gg < fbs.length; gg++) internalGaps += Math.max(0, (gaps[gg] || AISLE) - AISLE);
      var maxStart = Lm - WALL - usedDepth - internalGaps;
      if (maxStart < WALL - 1e-9) return null;
      y = Math.min(Math.max(y, WALL), maxStart);
    }
    var yStart = y;
    var terminals = {}; // item -> [{xL,xR,y,kind,rate,step,lane}]
    fbs.forEach(function (bd, bi) {
      var col = bd.col || 0;
      if (colY[col] === undefined) colY[col] = yStart;
      y = colY[col];
      var st = bd.step;
      f.rows.push({ step: st, n: bd.n, from: bd.from });
      f.H = Math.max(f.H, bd.h);
      var yM = y + laneRows(st.ins.length, opts.beltClip && !opts._noPair) * LANE;
      var availW = bd.rowAvail || innerW;
      if (opts._shapeMask) { // row centres symmetrically in the shape slice at its depth
        var siv = shapeInterval(opts._shapeMask, y, y + bd.depth);
        if (!siv) return null;
        bd._shapeIv = siv;
        availW = ((siv[1] - siv[0]) - 2 * margin) / Math.max(1, Object.keys(colCount).length);
        if (availW < 12) return null;
      }
      // Segmented row: capacity chunks side by side, each with its own
      // lane belt/terminal. Extra width spreads pitch and segment gaps
      // (fill to boundary, reasonably), never past junction clearance.
      var segs = bd.segs || [{ from: bd.from, n: bd.n, ins: bd.ins, outs: bd.outs }];
      var pitch0 = bd.pitch0 || Math.max(bd.w + 2, juncPitch(st.ins.length, st.outs.length, opts.beltClip && !opts._noPair));
      var segGap0 = bd.segGap || 6;
      var rowWmin = segs.reduce(function (a, sg) { return a + (sg.n - 1) * pitch0 + bd.w; }, 0) + segGap0 * (segs.length - 1);
      var extraW = Math.max(0, availW - (bd.pl || 0) - (bd.pr || 0) - rowWmin);
      var pitch = Math.min(bd.w + 12, pitch0 + (bd.n > 1 ? Math.min(extraW * 0.5 / (bd.n - 1), opts.beltClip ? 4 : 12) : 0));
      var segGap = segGap0 + (segs.length > 1 ? Math.min(14, extraW * 0.5 / (segs.length - 1)) : 0);
      var rowW = segs.reduce(function (a, sg) { return a + (sg.n - 1) * pitch + bd.w; }, 0) + segGap * (segs.length - 1);
      if (rowW > availW) { pitch = pitch0; segGap = segGap0; rowW = rowWmin; }
      var x0 = (opts._shapeMask ? bd._shapeIv[0] + margin + col * availW
                : bd.x0base !== undefined ? bd.x0base : innerX0) + (availW - rowW) / 2;
      bd.x0 = x0; bd.pitch = pitch; bd.yM = yM;
      var machX = {}; // machine idx -> x
      var segX = [];
      (function () {
        var cx = x0;
        segs.forEach(function (sg) {
          segX.push(cx);
          for (var m = 0; m < sg.n; m++) machX[sg.from + m] = cx + m * pitch;
          cx += (sg.n - 1) * pitch + bd.w + segGap;
        });
      })();
      for (var m = 0; m < bd.n; m++) {
        var idx = bd.from + m, c = st.clocks[idx];
        f.els.push({ t: 'machine', x: machX[idx], y: yM, w: bd.w, l: bd.l, h: bd.h, step: st.id, idx: idx,
          clock: c.clock, fixed: c.fixed, nIn: st.ins.length, nOut: st.outs.length, flip: false });
        f.power += c.power;
      }
      [['ins', 'in'], ['outs', 'out']].forEach(function (cfg) {
        bd[cfg[0]].forEach(function (x, k) {
          var laneY = cfg[1] === 'in' ? yM - 2 - laneIdx(k, opts.beltClip && !opts._noPair) * LANE : yM + bd.l + 2 + laneIdx(k, opts.beltClip && !opts._noPair) * LANE;
          segs.forEach(function (sg, sgi) {
            var lane = cfg[1][0] + fi + '-' + bi + '-' + k + 's' + sgi;
            var pxs = [];
            for (var m2 = 0; m2 < sg.n; m2++) {
              var px = machX[sg.from + m2] + portOff(bd.w, bd[cfg[0]].length, k);
              pxs.push(px);
              var mRate = st[cfg[0]][k].rate * clockShare(st, sg.from + m2, 1);
              if (sg.n > 1) f.els.push({ t: cfg[1] === 'in' ? 'split' : 'merge', x: px + juncDX(bd[cfg[0]].length, k, opts.beltClip && !opts._noPair) - 2, y: laneY - 2, w: 4, l: 4,
                item: x.item, step: st.id, lane: lane, rate: mRate });
              f.els.push({ t: 'belt', band: 'stub', pts: [[px, laneY], [px, cfg[1] === 'in' ? yM : yM + bd.l]],
                item: x.item, step: st.id, lane: lane, rate: mRate, bridge: k > 0, out: cfg[1] === 'out', kind: cfg[1], flowRev: cfg[1] === 'out' });
            }
            if (sg.n > 1) f.els.push({ t: 'belt', band: cfg[1], pts: [[pxs[0], laneY], [pxs[pxs.length - 1], laneY]],
              item: x.item, step: st.id, lane: lane, rate: sg[cfg[0]][k].rate });
            (terminals[x.item] = terminals[x.item] || []).push(
              { xL: pxs[0], xR: pxs[pxs.length - 1], y: laneY, kind: cfg[1], rate: sg[cfg[0]][k].rate, step: st.id, lane: lane,
                x0base: opts._shapeMask ? bd._shapeIv[0] + margin + col * availW : bd.x0base,
                rowAvail: opts._shapeMask ? availW : bd.rowAvail });
          });
        });
      });
      if (Object.keys(colCount).length <= 1) colY[col] = y + bd.depth + (gaps[bi + 1] || 0);
      else {
        var extraGap = Math.min(24, Math.floor(Math.max(0, spare - 16) / Math.max(1, colCount[col] - 1) / 2) * 2);
        colY[col] = y + bd.depth + AISLE + Math.max(0, extraGap);
      }
      y = colY[col];
    });
    // Partition an item's terminals among its parallel shafts, balancing
    // producer and consumer rates per shaft so each lift/belt group
    // stays within capacity and every used pad gets connected belts.
    var groupCache = {};
    function assignGroups(it) {
      if (groupCache[it]) return groupCache[it];
      var terms = terminals[it] || [];
      var gg = globalShaftGroups && globalShaftGroups[it];
      if (gg) {
        var gGroups = [];
        for (var gi4 = 0; gi4 < gg.n; gi4++) gGroups.push({ shaftIdx: gi4, terms: [], prod: 0, cons: 0 });
        terms.forEach(function (t) {
          var idx = gg.laneShaft[t.lane];
          if (idx === undefined) idx = 0;
          var clone = Object.assign({}, t);
          gGroups[idx].terms.push(clone);
          if (t.kind === 'in') gGroups[idx].cons += t.rate; else gGroups[idx].prod += t.rate;
        });
        groupCache[it] = gGroups;
        return gGroups;
      }
      var nS = Math.max(1, (channelCount && channelCount[it]) || (shaft[it] ? shaft[it].length : 1));
      var cap = capOf(opts, it);
      // First-fit-decreasing per kind: producer terminals and consumer
      // terminals each bin-pack within capacity, so no shaft/channel
      // group physically carries more than one belt/pipe can hold.
      function pack(kind) {
        var bins = [];
        terms.filter(function (t) { return t.kind === kind; })
          .sort(function (a, b) { return b.rate - a.rate; })
          .forEach(function (t) {
            for (var bi = 0; bi < bins.length; bi++)
              if (bins[bi].sum + t.rate <= cap + 1e-6) {
                bins[bi].terms.push(t); bins[bi].sum += t.rate; return;
              }
            bins.push({ terms: [t], sum: t.rate });
          });
        return bins;
      }
      var cBins = pack('in');
      var groups = [];
      for (var gi = 0; gi < Math.max(nS, cBins.length); gi++) {
        var g0 = { shaftIdx: gi, terms: [], prod: 0, cons: 0 };
        if (cBins[gi]) { g0.terms = g0.terms.concat(cBins[gi].terms); g0.cons = cBins[gi].sum; }
        groups.push(g0);
      }
      // Producer terminals may split across channels with a splitter
      // (that is what splitters are for): fill each group's consumer
      // deficit first so same-floor groups reconcile exactly, then
      // place any surplus (external/cross-floor flow) in headroom.
      // Every group stays within capacity; no group is left with a
      // lone producer terminal and nowhere for its flow to go.
      var splitParts = {};
      terms.filter(function (t) { return t.kind === 'out'; })
        .sort(function (a, b) { return b.rate - a.rate; })
        .forEach(function (t) {
          var remaining = t.rate, partIdx = 0;
          // Whole terminal first: splitting is only for terminals no
          // single channel can take (never split into the same group).
          var whole = null;
          groups.forEach(function (g) {
            if (g.prod + t.rate <= cap + 1e-6 &&
                (!whole || (g.cons - g.prod) > (whole.cons - whole.prod))) whole = g;
          });
          var anyDeficit = groups.some(function (g) { return g.cons - g.prod > 1e-9; });
          if (whole && ((whole.cons - whole.prod) > 1e-9 || !anyDeficit)) {
            var clone0 = Object.assign({}, t, { rate: t.rate });
            whole.terms.push(clone0);
            whole.prod += t.rate;
            splitParts[t.lane + '@' + t.y] = { term: t, parts: 1, clones: [clone0] };
            return;
          }
          while (remaining > 1e-9) {
            var best = null, bestAlloc = 0;
            groups.forEach(function (g) {
              var deficit = g.cons - g.prod;
              var alloc = Math.min(remaining, deficit, cap - g.prod);
              if (alloc > bestAlloc + 1e-9) { best = g; bestAlloc = alloc; }
            });
            if (!best) groups.forEach(function (g) {
              var alloc = Math.min(remaining, cap - g.prod);
              if (alloc > bestAlloc + 1e-9) { best = g; bestAlloc = alloc; }
            });
            if (!best) {
              best = { shaftIdx: groups.length, terms: [], prod: 0, cons: 0 };
              groups.push(best);
              bestAlloc = Math.min(remaining, cap);
            }
            var clone = Object.assign({}, t, { rate: bestAlloc, forceSide: partIdx % 2 });
            best.terms.push(clone);
            best.prod += bestAlloc;
            remaining -= bestAlloc;
            partIdx++;
            var rec = splitParts[t.lane + '@' + t.y] || (splitParts[t.lane + '@' + t.y] = { term: t, parts: 0, clones: [] });
            rec.parts = partIdx; rec.clones.push(clone);
          }
        });
      // Split-terminal clone routes diverge at a branch point; the
      // branch-junction pass draws/counts the splitter there, at the
      // actual fork, rather than a pre-drawn cascade beside the lane.
      Object.keys(splitParts).forEach(function (key) {
        var sp = splitParts[key];
        if (sp.parts <= 1) delete sp.clones[0].forceSide;
      });
      groupCache[it] = groups;
      return groups;
    }
    // lift pads for shafts touching / passing this floor
    Object.keys(shaft).forEach(function (it) {
      var p = (prod[it] || {})[fi] || 0, cn = (cons[it] || {})[fi] || 0;
      var prodBelow = Object.keys(prod[it] || {}).some(function (g) { return +g < fi; });
      var consAbove = Object.keys(cons[it] || {}).some(function (g) { return +g > fi; });
      var prodAbove = Object.keys(prod[it] || {}).some(function (g) { return +g > fi; });
      var consBelow = Object.keys(cons[it] || {}).some(function (g) { return +g < fi; });
      var touched = p > 0 || cn > 0;
      // A shaft pad belongs on this floor only if the item's flow
      // actually crosses it: cumulative upward flow across the floor
      // boundaries (external input enters below Floor 1, surplus
      // leaves above the top). Items produced/consumed entirely on
      // upper floors have zero boundary flow here — drawing their
      // pads on Floor 1 was phantom clutter ("nothing produced
      // there yet"). Raw inputs consumed upstairs legitimately pass
      // through as lift shafts only.
      var flowBelow = sol.inputs[it] || 0, flowAbove = sol.inputs[it] || 0;
      for (var gf = 0; gf < fi; gf++) flowBelow += ((prod[it] || {})[gf] || 0) - ((cons[it] || {})[gf] || 0);
      flowAbove = flowBelow + p - cn;
      var pass = !touched && (flowBelow > 1e-6 || flowAbove > 1e-6);
      if (!touched && !pass) return;
      var dir, lbl, rate;
      if (!touched) { dir = 'pass'; lbl = 'passes through'; rate = Math.max(flowBelow, flowAbove); }
      else if (cn > p && !prodBelow) { dir = 'in'; lbl = fi === 0 ? 'from below the factory' : 'from outside'; rate = cn - p; }
      else if (prodBelow && cn > 0 && !consAbove) { dir = 'in'; lbl = 'from below'; rate = cn; }
      else if (p > cn && !consAbove) { dir = 'out'; lbl = fi === nFloors - 1 ? 'factory output' : 'leaves here'; rate = p - cn; }
      else if (consAbove && p > 0) { dir = 'out'; lbl = 'continues up'; rate = p; }
      else if (prodBelow && cn > 0) { dir = 'in'; lbl = 'from below'; rate = cn; }
      else { dir = 'pass'; lbl = 'same floor'; rate = Math.max(p, cn); }
      if (rate <= 0) rate = Math.max(p, cn, 1);
      // parallel shafts split the flow: each lift carries its own
      // group's actual flow (bin-packed within capacity above), never
      // a fabricated total/count. Groups with no terminal on this
      // floor are pass-through pads carrying their channel's share.
      var groups = assignGroups(it);
      var gsg = globalShaftGroups && globalShaftGroups[it];
      shaft[it].forEach(function (shPos, shIdx) {
        var g = groups.filter(function (gg) { return gg.shaftIdx === shIdx; })[0];
        var used = !!(g && g.terms.length);
        var gRate, gDir = used ? dir : 'pass', gLbl = used ? lbl : 'passes through';
        if (gsg) {
          // One consistent share per shaft on every floor: landing pad
          // shows what leaves the riser here, pass pad shows what is
          // still travelling up it to floors above. A shaft with no
          // flow left draws no pad at all.
          var grp = gsg.groups[shIdx], here = grp.byFloor[fi] || 0, above = 0, below = 0;
          Object.keys(grp.byFloor).forEach(function (gf2) {
            if (+gf2 > fi) above += grp.byFloor[gf2]; else if (+gf2 < fi) below += grp.byFloor[gf2];
          });
          if (gsg.kind === 'in') {
            if (here > 1e-9) { gDir = 'in'; gRate = here; gLbl = fi === 0 ? 'from below the factory' : 'from below'; }
            else if (above > 1e-9) { gDir = 'pass'; gRate = above; gLbl = 'passes through'; }
            else return;
          } else {
            if (here > 1e-9) { gDir = 'out'; gRate = here; gLbl = fi === nFloors - 1 ? 'factory output' : 'continues up'; }
            else if (below > 1e-9) { gDir = 'pass'; gRate = below; gLbl = 'passes through'; }
            else return;
          }
          if (gsg.n > 1) gLbl += ' · riser ' + (shIdx + 1) + ' of ' + gsg.n +
            ' · total ' + fmt(gsg.total) + '/min across ' + gsg.n + ' risers';
        } else if (!used) gRate = rate / Math.max(1, shaft[it].length);
        else if (dir === 'in' && lbl !== 'from below') gRate = Math.max(0, g.cons - g.prod);
        else if (dir === 'in') gRate = g.cons - g.prod; // net supply from below, not gross consumption
        else if (dir === 'out' && lbl === 'continues up') gRate = g.prod - g.cons; // net this floor adds upward, not gross production
        else if (dir === 'out') gRate = Math.max(0, g.prod - g.cons);
        else gRate = Math.max(g.prod, g.cons);
        var e = { t: 'lift', x: shPos.x - 1, y: shPos.y - 1, w: 2, l: 2, item: it,
          step: firstStepOf(sol, it), rate: Math.abs(gRate),
          net: gDir === 'in' ? gRate : gDir === 'out' ? -gRate : 0,
          dir: gDir, lane: 'shaft' + shIdx, lbl: gLbl };
        f.els.push(e); f.lifts.push(e);
      });
    });
    // ---- grid A* routing in margins + aisles ----
    // routing cell centres 1.5, 3.5, ... must keep a 2 m belt inside
    // the plate: last centre <= plate - 1.5 (not plate - 0.5)
    var GX = Math.floor((Wm - 3) / 2) + 1, GY = Math.floor((Lm - 3) / 2) + 1;
    function cellCX(i) { return 1.5 + 2 * i; }
    function cellCY(j) { return 1.5 + 2 * j; }
    var blockedBy = new Array(GX * GY), solidBy = {}, machineBy = {}, beltDirBy = {}, crossCells = {};
    function rasterRect(rx, ry, rw, rl, item) {
      var i0 = Math.max(0, Math.floor((rx - 1 - 1.5) / 2)), i1 = Math.min(GX - 1, Math.ceil((rx + rw + 1 - 1.5) / 2));
      var j0 = Math.max(0, Math.floor((ry - 1 - 1.5) / 2)), j1 = Math.min(GY - 1, Math.ceil((ry + rl + 1 - 1.5) / 2));
      for (var j = j0; j <= j1; j++) for (var i = i0; i <= i1; i++) {
        var cx = cellCX(i), cy = cellCY(j);
        var ox = Math.min(cx + 1, rx + rw) - Math.max(cx - 1, rx);
        var oy = Math.min(cy + 1, ry + rl) - Math.max(cy - 1, ry);
        if (ox > 0.01 && oy > 0.01) {
          var key = j * GX + i;
          (blockedBy[key] = blockedBy[key] || {})[item || ''] = 1;
        }
      }
    }
    function segRect(pts, wdt) {
      var a = pts[0], b = pts[1], h = (wdt || 2) / 2;
      if (Math.abs(a[1] - b[1]) < 1e-9) return [Math.min(a[0], b[0]), a[1] - h, Math.abs(a[0] - b[0]), 2 * h];
      return [a[0] - h, Math.min(a[1], b[1]), 2 * h, Math.abs(a[1] - b[1])];
    }
    function rasterBeltDir(pts, item) {
      var horiz = Math.abs(pts[0][1] - pts[1][1]) < 1e-9;
      var r = segRect(pts, isFluid(item) ? 1.2 : 2);
      var i0 = Math.max(0, Math.floor((r[0] - 1 - 1.5) / 2)), i1 = Math.min(GX - 1, Math.ceil((r[0] + r[2] + 1 - 1.5) / 2));
      var j0 = Math.max(0, Math.floor((r[1] - 1 - 1.5) / 2)), j1 = Math.min(GY - 1, Math.ceil((r[1] + r[3] + 1 - 1.5) / 2));
      for (var j = j0; j <= j1; j++) for (var i = i0; i <= i1; i++) {
        var cx = cellCX(i), cy = cellCY(j);
        var ox = Math.min(cx + 1, r[0] + r[2]) - Math.max(cx - 1, r[0]);
        var oy = Math.min(cy + 1, r[1] + r[3]) - Math.max(cy - 1, r[1]);
        if (ox > 0.01 && oy > 0.01) {
          var k = j * GX + i;
          (beltDirBy[k] = beltDirBy[k] || {})[item] = (beltDirBy[k][item] || 0) | (horiz ? 1 : 2);
        }
      }
    }
    f.els.slice().forEach(function (e) {
      if (e.t === 'belt') { var r = segRect(e.pts, isFluid(e.item) ? 1.2 : 2); rasterRect(r[0], r[1], r[2], r[3], e.item); rasterBeltDir(e.pts, e.item); }
      else { rasterRect(e.x, e.y, e.w, e.l, e.item || '');
        var i0 = Math.max(0, Math.floor((e.x - 1 - 1.5) / 2)), i1 = Math.min(GX - 1, Math.ceil((e.x + e.w + 1 - 1.5) / 2));
        var j0 = Math.max(0, Math.floor((e.y - 1 - 1.5) / 2)), j1 = Math.min(GY - 1, Math.ceil((e.y + e.l + 1 - 1.5) / 2));
        for (var j = j0; j <= j1; j++) for (var i = i0; i <= i1; i++) {
          var cx = cellCX(i), cy = cellCY(j);
          if (Math.min(cx + 1, e.x + e.w) - Math.max(cx - 1, e.x) > 0.01 &&
              Math.min(cy + 1, e.y + e.l) - Math.max(cy - 1, e.y) > 0.01) {
            solidBy[j * GX + i] = 1;
            if (e.t === 'machine') machineBy[j * GX + i] = 1;
          }
        } }
    });
    // Cells whose centre is <2.5 m from a solid: a branch junction
    // centred there would overlap that solid, so trunks prefer to run
    // one cell further away where a 4x4 splitter/merger can fit.
    var nearSolid = {};
    f.els.forEach(function (e) {
      if (e.t === 'belt' || e.t === 'crossmark') return;
      var i0 = Math.max(0, Math.floor((e.x - 2.5 - 1.5) / 2)), i1 = Math.min(GX - 1, Math.ceil((e.x + e.w + 2.5 - 1.5) / 2));
      var j0 = Math.max(0, Math.floor((e.y - 2.5 - 1.5) / 2)), j1 = Math.min(GY - 1, Math.ceil((e.y + e.l + 2.5 - 1.5) / 2));
      for (var j = j0; j <= j1; j++) for (var i = i0; i <= i1; i++) {
        var cx = cellCX(i), cy = cellCY(j);
        var dx = Math.max(e.x - cx, 0, cx - (e.x + e.w));
        var dy = Math.max(e.y - cy, 0, cy - (e.y + e.l));
        if (Math.hypot(dx, dy) < 2.5) nearSolid[j * GX + i] = 1;
      }
    });
    // aisle y ranges: gaps between bands plus top/bottom margins
    var aisleRanges = [], ay = WALL;
    // recompute band y spans from rows
    var bandSpans = fbs.map(function (bd) {
      return [bd.yM - laneRows(bd.step.ins.length, opts.beltClip && !opts._noPair) * LANE, bd.yM + bd.l + laneRows(bd.step.outs.length, opts.beltClip && !opts._noPair) * LANE];
    });
    var prevEnd = WALL;
    bandSpans.forEach(function (sp) { if (sp[0] > prevEnd) aisleRanges.push([prevEnd, sp[0]]); prevEnd = Math.max(prevEnd, sp[1]); });
    if (prevEnd < Lm - WALL) aisleRanges.push([prevEnd, Lm - WALL]);
    // Between-floors layer is EMPTY: no machines, so no band/aisle
    // penalty and no machine avoidance — trunks route straight.
    var bandPenalty = null;
    function allowed(i, j, termYs) {
      if (opts.beltClip || opts.betweenFloors) return true; // direct routes clip / run between floors; machines still blocked in passable()
      var cx = cellCX(i), cy = cellCY(j);
      if (cx < innerX0 || cx > innerX1) return true; // side margins
      // vertical gaps between single-floor columns
      for (var cb = 0; cb < fbs.length; cb++) {
        var bd2 = fbs[cb];
        if (bd2.x0base !== undefined && bd2.col > 0 && Math.abs(cx - bd2.x0base) <= 3) return true;
      }
      for (var a = 0; a < aisleRanges.length; a++)
        if (cy - 1 >= aisleRanges[a][0] - 0.01 && cy + 1 <= aisleRanges[a][1] + 0.01) return true;
      if (termYs) for (var t = 0; t < termYs.length; t++) if (Math.abs(cy - termYs[t]) < 0.01) return true;
      return false;
    }
    var reservedBy = {};
    Object.keys(terminals).forEach(function (it2) {
      terminals[it2].forEach(function (t2) {
        termCells(t2).forEach(function (tc2) {
          if (tc2.interior) return; // lane drop points are not reserved corridors
          var k2 = tc2.cell[1] * GX + tc2.cell[0];
          (reservedBy[k2] = reservedBy[k2] || {})[it2] = 1;
        });
      });
    });
    function crossingAt(i, j, item) {
      var bb = blockedBy[j * GX + i], base = item.split('#')[0];
      if (!bb) return false;
      return Object.keys(bb).some(function (k) { return k !== item && k !== base; });
    }
    function passable(i, j, item, termYs, dir, termCell) {
      if (i < 0 || j < 0 || i >= GX || j >= GY) return false;
      if (opts._shapeMask && rectOutsideShape(opts._shapeMask, cellCX(i) - 1, cellCY(j) - 1, 2, 2)) return false; // cut-out: no belt, even between floors
      if (!allowed(i, j, termYs)) return false;
      var key = j * GX + i;
      var rb = reservedBy[key], base = item.split('#')[0];
      if (rb && !rb[item] && !rb[base] && dir !== 2 && !opts.betweenFloors) return false; // lane-end cell (between layer: drop point, passable)
      var bb = blockedBy[key];
      if (opts.betweenFloors) return true; // EMPTY routing layer: no machines to avoid, only other belts/junctions/shafts (cost, not walls)
      if (opts.beltClip) return !machineBy[key]; // clipping: through belts/pipes/junctions, never machines
      if (!bb) return true;
      var others = Object.keys(bb).filter(function (k) { return k !== item && k !== base; });
      if (!others.length) return true;
      // Raised crossing on stacked poles: perpendicular only, never
      // through a solid, never a third belt, never parallel overlap.
      if (!dir || solidBy[key]) return false;
      if (crossCells[key] && crossCells[key].length >= 2 && crossCells[key].indexOf(item) < 0) return false;
      // a terminal cell may share its corridor with one other belt on
      // stacked poles (marked by annotateStacked, max 2 high)
      if (termCell && others.length === 1) return true;
      var bd = beltDirBy[key] || {};
      return others.every(function (k) {
        var d = bd[k] || 0;
        return d && !(d & dir); // existing belt runs perpendicular
      });
    }
    function astar(starts, goals, item, termYs, ownBlock, startCosts, goalCosts) {
      // starts/goals: arrays of [i,j]; goal test via set.
      // startCosts/goalCosts: lane-extension length in cells for each
      // start/goal cell. Without them a margin start looked free —
      // A* compared only the margin-to-margin leg and happily chose
      // a U-route whose horizontal extensions were 70 m each over a
      // short direct run between neighbouring terminals.
      var goalSet = {};
      goals.forEach(function (g) { goalSet[g[1] * GX + g[0]] = 1; });
      var open = [], came = {}, gScore = {}, closed = {};
      function pushOpen(v) { open.push(v); var i = open.length - 1;
        while (i > 0) { var par = (i - 1) >> 1; if (open[par][0] <= open[i][0]) break;
          var tmp = open[par]; open[par] = open[i]; open[i] = tmp; i = par; } }
      function popOpen() { var top = open[0], last = open.pop();
        if (open.length) { open[0] = last; var i = 0;
          for (;;) { var l = 2 * i + 1, r = l + 1, m = i;
            if (l < open.length && open[l][0] < open[m][0]) m = l;
            if (r < open.length && open[r][0] < open[m][0]) m = r;
            if (m === i) break; var tmp = open[m]; open[m] = open[i]; open[i] = tmp; i = m; } }
        return top; }
      var heurGoals = goals.length > 24 ? goals.filter(function (_, gi) { return gi % Math.ceil(goals.length / 24) === 0; }) : goals;
      function heur(i, j) {
        var best = 1e9;
        heurGoals.forEach(function (g) { best = Math.min(best, Math.abs(g[0] - i) + Math.abs(g[1] - j)); });
        return best;
      }
      starts.forEach(function (s, si) {
        var k = (s[1] * GX + s[0]) * 3, c0 = (startCosts && startCosts[si]) || 0;
        if (gScore[k] === undefined || c0 < gScore[k]) {
          gScore[k] = c0; pushOpen([c0 + heur(s[0], s[1]), s[0], s[1], 0]);
        }
      });
      var bestGoal = null, bestGoalCost = Infinity;
      var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]], expansions = 0;
      var ownClearCache = {}, crossCache = {}, passCache = {}, collinearCache = {};
      function crossAt(i, j) {
        var k = j * GX + i;
        if (crossCache[k] === undefined) crossCache[k] = crossingAt(i, j, item);
        return crossCache[k];
      }
      function passAt(i, j, dir) {
        var k = (j * GX + i) * 3 + dir;
        if (passCache[k] === undefined) passCache[k] = passable(i, j, item, termYs, dir);
        return passCache[k];
      }
      function ownCellClear(i, j) {
        var k = j * GX + i;
        if (ownClearCache[k] === undefined)
          ownClearCache[k] = junctionClear(cellCX(i), cellCY(j), item.split('#')[0]);
        return ownClearCache[k];
      }
      function ownCollinear(i, j, dir) {
        var ck2 = (j * GX + i) * 3 + dir;
        if (collinearCache[ck2] === undefined) {
          var bd = beltDirBy[j * GX + i] || {}, base = item.split('#')[0];
          collinearCache[ck2] = Object.keys(bd).some(function (k) {
            return (k === base || k.indexOf(base + '#') === 0) && (bd[k] & dir); });
        }
        return collinearCache[ck2];
      }
      while (open.length) {
        if ((++expansions & 4095) === 0 && (expansions > 400000 || (opts._dl && Date.now() > opts._dl))) return null;
        var cur = popOpen(), ci = cur[1], cj = cur[2], cdir = cur[3] || 0;
        if (bestGoal !== null && cur[0] >= bestGoalCost) break; // no open path can beat the complete route found
        var ck = (cj * GX + ci) * 3 + cdir;
        if (closed[ck]) continue;
        closed[ck] = 1;
        if (goalSet[cj * GX + ci]) {
          var total = gScore[ck] + ((goalCosts && goalCosts[cj * GX + ci]) || 0);
          if (total < bestGoalCost) { bestGoalCost = total; bestGoal = ck; }
          continue;
        }
        var atCross = crossAt(ci, cj);
        for (var d = 0; d < 4; d++) {
          var ndir = dirs[d][0] ? 1 : 2;
          if (atCross && cdir && ndir !== cdir && !opts.beltClip && !opts.betweenFloors) continue; // straight through a raised crossing
          var ni = ci + dirs[d][0], nj = cj + dirs[d][1], nk = (nj * GX + ni) * 3 + ndir;
          if (closed[nk] || ni < 0 || nj < 0 || ni >= GX || nj >= GY || !passAt(ni, nj, ndir)) continue;
          var ownCell = ownBlock && ownBlock[nj * GX + ni] && !goalSet[nj * GX + ni], ownUnclear = false;
          if (ownCell) {
            // Crossing/joining a same-item belt is only allowed where
            // the resulting junction body physically fits, or when
            // running collinearly along that belt from a fitted
            // junction point toward its end (e.g. into a lift).
            var collinearRun = cdir === ndir && ownCollinear(ni, nj, ndir) &&
              (ownBlock[cj * GX + ci] || ownCellClear(ci, cj));
            var ownBd = beltDirBy[nj * GX + ni] || {}, ownBase = item.split('#')[0], ownBend = false;
            Object.keys(ownBd).forEach(function (k) {
              if ((k === ownBase || k.indexOf(ownBase + '#') === 0) && (ownBd[k] & 1) && (ownBd[k] & 2)) ownBend = true;
            });
            if (ownBend) continue; // never share another channel's bend point
            ownUnclear = !collinearRun && !ownCellClear(ni, nj);
          }
          // Between-floors trunks run under the plate, but route them
          // along aisles/margins where possible instead of straight
          // across the machine bands — a dashed tangle over Floor 1
          // read as belts serving nothing. Penalty per cell inside a
          // band span (terminal lane rows exempt: the trunk must
          // reach its lane end).
          var bandCell = 0;
          if (bandPenalty && bandPenalty[nj * GX + ni]) {
            var bcy = cellCY(nj), termRow = false;
            if (termYs) for (var ty2 = 0; ty2 < termYs.length; ty2++)
              if (Math.abs(bcy - termYs[ty2]) < 0.01) { termRow = true; break; }
            if (!termRow) bandCell = bandPenalty[nj * GX + ni];
          }
          // Penalties are in cells (1 = 2 m) and must never outweigh
          // distance: a 60-cell own-network penalty made A* prefer a
          // 100 m detour over joining its own belt next door. With
          // clipping / between-floors, crossing or joining a same-item
          // belt where the junction body fits is nearly free; where it
          // does not fit it is a modest nudge to a fitted point.
          var ng = gScore[ck] + 1 + bandCell + (crossAt(ni, nj) ? (opts.betweenFloors ? 0.5 : opts.beltClip ? 1 : 60) : 0) +
            (ownCell ? (ownUnclear ? ((opts.beltClip || opts.betweenFloors) ? 60 : 250) : 60) : 0) +
            (nearSolid[nj * GX + ni] && !goalSet[nj * GX + ni] && !opts.beltClip && !opts.betweenFloors ? 18 : 0) +
            (cdir && ndir !== cdir ? 0.25 : 0); // slight bend cost: straight runs win ties, never detours
          if (gScore[nk] === undefined || ng < gScore[nk]) {
            gScore[nk] = ng; came[nk] = ck;
            pushOpen([ng + heur(ni, nj), ni, nj, ndir]);
          }
        }
      }
      if (bestGoal === null) return null;
      var bpath = [], bkk = bestGoal;
      while (bkk !== undefined) {
        var bcell = Math.floor(bkk / 3);
        bpath.push([bcell % GX, Math.floor(bcell / GX)]);
        bkk = came[bkk];
      }
      return bpath.reverse();
    }
    function extOverlap(end, cell, item) {
      // distinct other items whose parallel belt the straight lane
      // extension would share a corridor with (stacked poles, max 2);
      // -1 if it would pass through a machine/junction/lift
      var r = segRect([end, [cellCX(cell[0]), cellCY(cell[1])]], isFluid(item) ? 1.2 : 2);
      var rr = { x: r[0], y: r[1], w: r[2], l: r[3] }, over = {};
      if (opts._shapeMask && rectOutsideShape(opts._shapeMask, rr.x, rr.y, rr.w, rr.l)) return -1;
      for (var ei = 0; ei < f.els.length; ei++) {
        var e = f.els[ei];
        if (e.item === item.split('#')[0] || e.t === 'crossmark') continue;
        if (e.t === 'belt') {
          var horizE = Math.abs(e.pts[0][1] - e.pts[1][1]) < 1e-9;
          if (horizE) {
            var er = segRect(e.pts, isFluid(e.item) ? 1.2 : 2);
            var ox = Math.min(rr.x + rr.w, er[0] + er[2]) - Math.max(rr.x, er[0]);
            var oy = Math.min(rr.y + rr.l, er[1] + er[3]) - Math.max(rr.y, er[1]);
            if (ox > 0.01 && oy > 0.01) over[e.item] = 1;
          }
          continue; // vertical belt: raised crossing, marked later
        }
        var ox2 = Math.min(rr.x + rr.w, e.x + e.w) - Math.max(rr.x, e.x);
        var oy2 = Math.min(rr.y + rr.l, e.y + e.l) - Math.max(rr.y, e.y);
        if (ox2 > 0.01 && oy2 > 0.01) {
          // Staggered paired-lane junction body in the extension path:
          // belt clips through it (marked), bodies themselves never
          // overlap. Machines/lifts still block outright.
          if ((opts.beltClip || opts.betweenFloors) && (e.t === 'split' || e.t === 'merge')) over[e.item] = 1;
          else return -1;
        }
      }
      return Object.keys(over).length;
    }
    function extFree(end, cell, item) {
      var ov = extOverlap(end, cell, item);
      return ov >= 0 && ov <= 1;
    }
    function termCells(t) {
      // routing cells at lane height: side margins, plus the column-gap
      // cells beside this band's own column (Single Floor columns), so a
      // middle column's lane never has to cross neighbouring machines
      var j = Math.round((t.y - 1.5) / 2);
      if (Math.abs(cellCY(j) - t.y) > 0.01) return [];
      var out = [], seenC = {};
      function addCell(boundX, isLeft, endX) {
        var i = Math.floor((boundX - 1.5) / 2);
        if (isLeft) { while (cellCX(i) >= boundX) i--; }
        else { i = Math.ceil((boundX - 1.5) / 2); while (cellCX(i) <= boundX) i++; }
        var k = i + ',' + j;
        if (seenC[k]) return; seenC[k] = 1;
        out.push({ cell: [i, j], end: [endX, t.y], side: isLeft ? 0 : 1 });
      }
      if (t.x0base !== undefined) {
        addCell(t.x0base, true, t.xL);
        addCell(t.x0base + (t.rowAvail || 0), false, t.xR);
      }
      addCell(innerX0, true, t.xL);
      addCell(innerX1, false, t.xR);
      if ((opts.beltClip || opts.betweenFloors) && !opts._noInterior) {
        // Shortest routing: with clipping / the empty between-floors
        // layer, a trunk may drop off the lane ANYWHERE along it, not
        // only at the side margins. Margin-only terminals forced a
        // neighbour-to-neighbour belt (producer output directly above
        // the consumer input) into a long U-route out to the margin
        // and back. Interior drop cells along the lane let A* take
        // the short direct run; the branch-junction pass puts the
        // physical splitter/merger at the drop point.
        function addInterior(x, endX) {
          var i = Math.round((x - 1.5) / 2);
          if (i < 0 || i >= GX) return;
          var k = i + ',' + j;
          if (seenC[k]) return; seenC[k] = 1;
          out.push({ cell: [i, j], end: [endX, t.y], side: 2, interior: true });
        }
        // snapped cells at both lane ends (single machine: end is the
        // port stub foot, extension connects stub to the drop cell)
        addInterior(t.xL, t.xL);
        addInterior(t.xR, t.xR);
        // drop points along the lane belt itself (end on the lane),
        // every 4 m: neighbour alignment within 2 m, half the starts
        for (var gx = Math.ceil((t.xL - 1.5) / 2); cellCX(gx) <= t.xR + 0.01; gx += 2)
          if (cellCX(gx) >= t.xL - 0.01) addInterior(cellCX(gx), cellCX(gx));
      }
      if (t.forceSide !== undefined) out = out.filter(function (tc) { return tc.side === t.forceSide; });
      return out;
    }
    var jcIndex = null, jcLen = -1;
    function junctionClear(cx, cy, item) {
      var jx = cx - 2, jy = cy - 2;
      if (jx < 0 || jy < 0 || jx + 4 > Wm || jy + 4 > Lm) return false;
      if (opts._shapeMask && rectOutsideShape(opts._shapeMask, jx, jy, 4, 4)) return false;
      if (!jcIndex || jcLen !== f.els.length) {
        jcIndex = {}; jcLen = f.els.length;
        f.els.forEach(function (e) {
          if (e.t === 'crossmark') return;
          var r = e.t === 'belt' ? segRect(e.pts, isFluid(e.item) ? 1.2 : 2) : [e.x, e.y, e.w, e.l];
          var bx0 = Math.floor(r[0] / 16), bx1 = Math.floor((r[0] + r[2]) / 16);
          var by0 = Math.floor(r[1] / 16), by1 = Math.floor((r[1] + r[3]) / 16);
          for (var by = by0; by <= by1; by++) for (var bx = bx0; bx <= bx1; bx++) {
            var k = bx + ',' + by;
            (jcIndex[k] = jcIndex[k] || []).push([e, r]);
          }
        });
      }
      var seen = new Set();
      for (var by2 = Math.floor(jy / 16); by2 <= Math.floor((jy + 4) / 16); by2++)
        for (var bx2 = Math.floor(jx / 16); bx2 <= Math.floor((jx + 4) / 16); bx2++) {
          var bucket = jcIndex[bx2 + ',' + by2] || [];
          for (var bi = 0; bi < bucket.length; bi++) {
            var e = bucket[bi][0], r = bucket[bi][1];
            if (seen.has(e)) continue; seen.add(e);
            if (e.t === 'belt' && (e.item === item || opts.beltClip || opts.betweenFloors)) continue; // clip/between: junction body may overlap routed belts
            if (opts.betweenFloors && e.t === 'machine') continue; // trunk junction sits in routing layer under plate, machine above
            if (Math.min(jx + 4, r[0] + r[2]) - Math.max(jx, r[0]) > 0.01 &&
                Math.min(jy + 4, r[1] + r[3]) - Math.max(jy, r[1]) > 0.01) return false;
          }
        }
      return true;
    }
    function addSegCells(set, pts) {
      // routing-cell centres lying exactly on an axis-aligned segment
      var a = pts[0], b = pts[1];
      if (Math.abs(a[1] - b[1]) < 1e-9) {
        var j = Math.round((a[1] - 1.5) / 2);
        if (Math.abs(cellCY(j) - a[1]) > 0.01 || j < 0 || j >= GY) return;
        var i0 = Math.max(0, Math.ceil((Math.min(a[0], b[0]) - 1.5) / 2 - 1e-9));
        var i1 = Math.min(GX - 1, Math.floor((Math.max(a[0], b[0]) - 1.5) / 2 + 1e-9));
        for (var i = i0; i <= i1; i++) set[j * GX + i] = 1;
      } else if (Math.abs(a[0] - b[0]) < 1e-9) {
        var i2 = Math.round((a[0] - 1.5) / 2);
        if (Math.abs(cellCX(i2) - a[0]) > 0.01 || i2 < 0 || i2 >= GX) return;
        var j0 = Math.max(0, Math.ceil((Math.min(a[1], b[1]) - 1.5) / 2 - 1e-9));
        var j1 = Math.min(GY - 1, Math.floor((Math.max(a[1], b[1]) - 1.5) / 2 + 1e-9));
        for (var j2 = j0; j2 <= j1; j2++) set[j2 * GX + i2] = 1;
      }
    }
    function extClear(end, cell, item) {
      // lane-end extension belt must not cross/touch a same-item belt
      // at a point where the resulting junction body would not fit
      var a = end, b = [cellCX(cell[0]), cellCY(cell[1])];
      return f.els.every(function (e) {
        if (e.t !== 'belt' || e.item !== item) return true;
        var c = e.pts[0], d = e.pts[1];
        var aH = Math.abs(a[1] - b[1]) < 1e-9, eH = Math.abs(c[1] - d[1]) < 1e-9;
        if (aH === eH) return true; // collinear overlap = same belt line, junction at its end
        var h = aH ? [a, b] : [c, d], v = aH ? [c, d] : [a, b];
        var px = v[0][0], py = h[0][1];
        if (px < Math.min(h[0][0], h[1][0]) - 1e-6 || px > Math.max(h[0][0], h[1][0]) + 1e-6) return true;
        if (py < Math.min(v[0][1], v[1][1]) - 1e-6 || py > Math.max(v[0][1], v[1][1]) + 1e-6) return true;
        if (Math.abs(px - a[0]) < 1e-6 && Math.abs(py - a[1]) < 1e-6) return true; // lane end itself
        return junctionClear(px, py, item);
      });
    }
    function ownDirsAt(cx, cy, item) {
      var dirs = {};
      f.els.forEach(function (e) {
        if (e.t !== 'belt' || e.item !== item || !pointOnSeg(cx, cy, e)) return;
        if (Math.abs(e.pts[0][1] - e.pts[1][1]) < 1e-9) {
          if (cx > Math.min(e.pts[0][0], e.pts[1][0]) + 1e-6) dirs.W = 1;
          if (cx < Math.max(e.pts[0][0], e.pts[1][0]) - 1e-6) dirs.E = 1;
        } else {
          if (cy > Math.min(e.pts[0][1], e.pts[1][1]) + 1e-6) dirs.N = 1;
          if (cy < Math.max(e.pts[0][1], e.pts[1][1]) - 1e-6) dirs.S = 1;
        }
      });
      return dirs;
    }
    var joinCache = {}, joinCacheLen = -1;
    function joinableAt(cx, cy, item) {
      if (joinCacheLen !== f.els.length) { joinCache = {}; joinCacheLen = f.els.length; }
      var k = item + '|' + cx + ',' + cy;
      if (joinCache[k] === undefined) {
        var dirs = ownDirsAt(cx, cy, item), dl = Object.keys(dirs);
        var straight = dl.length === 2 && ((dirs.E && dirs.W) || (dirs.N && dirs.S));
        joinCache[k] = dl.length <= 1 || (straight && junctionClear(cx, cy, item));
      }
      return joinCache[k];
    }
    // order items: most terminals first, attempt rotates tie-breaks
    var itemList = Object.keys(terminals);
    itemList.sort(function (a, b) {
      return terminals[b].length - terminals[a].length ||
        ((a.charCodeAt(5) + attempt * 7) % 13) - ((b.charCodeAt(5) + attempt * 7) % 13) ||
        a.localeCompare(b);
    });
    for (var ii = 0; ii < itemList.length; ii++) {
      var it = itemList[ii];
      var itemGroups = assignGroups(it);
      for (var gi2 = 0; gi2 < itemGroups.length; gi2++) {
      var terms = itemGroups[gi2].terms.slice();
      if (!terms.length) continue;
      var chanKey = it + '#' + itemGroups[gi2].shaftIdx;
      var network = []; // cells
      var networkSet = {};
      function addNetwork(cells) {
        cells.forEach(function (c) {
          var k = c[1] * GX + c[0];
          if (!networkSet[k]) { networkSet[k] = 1; network.push(c); }
          (blockedBy[k] = blockedBy[k] || {})[chanKey] = 1;
        });
      }
      // seed network with this group's shaft cell if it touches the floor
      var shPos2 = shaft[it] && shaft[it][itemGroups[gi2].shaftIdx];
      var hasShaft = shPos2 && f.lifts.some(function (e) {
        return e.item === it && e.dir !== 'pass' && e.lane === 'shaft' + itemGroups[gi2].shaftIdx; });
      if (hasShaft) {
        var si = Math.round((shPos2.x - 1.5) / 2), sj = Math.round((shPos2.y - 1.5) / 2);
        addNetwork([[si, sj]]);
      }
      Object.keys(beltDirBy).forEach(function (k) { if (beltDirBy[k][it]) networkSet[k] = 1; });
      // parallel channels of the same item are separate belts: crossing
      // one mid-run would be a bare T between channels
      f.els.forEach(function (e) {
        if (e.t === 'belt' && e.item === it) addSegCells(networkSet, e.pts);
      });
      // connect terminals one by one
      for (var ti = 0; ti < terms.length; ti++) {
        var t = terms[ti], tcs = termCells(t);
        if (!tcs.length) { if (opts.dbg) console.log('no term cells', it, t.y); return null; }
        if (!network.length && ti === terms.length - 1) {
          if (opts.dbg) console.log('single terminal no shaft', it, t.kind, t.y, 'shaft', JSON.stringify(shaft[it]),
            'groups', JSON.stringify(itemGroups.map(function (g) { return { p: g.prod, c: g.cons, terms: g.terms.map(function (x) { return x.kind + x.rate; }) }; })),
            'lifts', f.lifts.filter(function(e){return e.item===it;}).map(function(e){return e.dir;}).join(','));
          return null;
        }
        function extOwnOverlap(tc) {
          var a = tc.end, b = [cellCX(tc.cell[0]), cellCY(tc.cell[1])];
          if (Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01) return false;
          return f.els.some(function (e) {
            if (e.t !== 'belt' || e.item !== it) return false;
            var c = e.pts[0], d = e.pts[1];
            if (Math.abs(a[1] - b[1]) < 1e-9 && Math.abs(c[1] - d[1]) < 1e-9 && Math.abs(a[1] - c[1]) < 1e-9)
              return Math.min(Math.max(a[0], b[0]), Math.max(c[0], d[0])) - Math.max(Math.min(a[0], b[0]), Math.min(c[0], d[0])) > 2;
            if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(c[0] - d[0]) < 1e-9 && Math.abs(a[0] - c[0]) < 1e-9)
              return Math.min(Math.max(a[1], b[1]), Math.max(c[1], d[1])) - Math.max(Math.min(a[1], b[1]), Math.min(c[1], d[1])) > 2;
            return false;
          });
        }
        tcs.forEach(function (tc) { tc._ov = tc.interior ? 0 : extOverlap(tc.end, tc.cell, chanKey); });
        var starts = tcs.filter(function (tc) { return passable(tc.cell[0], tc.cell[1], chanKey, [t.y], 1, true) &&
          tc._ov >= 0 && tc._ov <= 1 && !extOwnOverlap(tc) && (tc.interior || extClear(tc.end, tc.cell, it)) &&
          joinableAt(cellCX(tc.cell[0]), cellCY(tc.cell[1]), it); });
        starts.sort(function (a, b) { return a._ov - b._ov; });
        if (starts.length && starts[0]._ov === 0) starts = starts.filter(function (tc) { return tc._ov === 0; });
        if (!starts.length) starts = tcs.filter(function (tc) {
          return passable(tc.cell[0], tc.cell[1], chanKey, [t.y], 1, true) && !extOwnOverlap(tc) && extFree(tc.end, tc.cell, chanKey); });
        if (!starts.length && t.forceSide !== undefined) {
          // Split-terminal clone pinned to one margin, but that lane
          // extension is blocked by a solid: use interior/other-side
          // drop points instead of failing the whole floor. The
          // branch-junction pass still draws the physical splitter at
          // the actual divergence and the audit gate checks it.
          var savedSide = t.forceSide; delete t.forceSide;
          tcs = termCells(t); t.forceSide = savedSide;
          tcs.forEach(function (tc) { tc._ov = tc.interior ? 0 : extOverlap(tc.end, tc.cell, chanKey); });
          starts = tcs.filter(function (tc) { return passable(tc.cell[0], tc.cell[1], chanKey, [t.y], 1, true) &&
            tc._ov >= 0 && tc._ov <= 1 && !extOwnOverlap(tc) && (tc.interior || extClear(tc.end, tc.cell, it)) &&
            joinableAt(cellCX(tc.cell[0]), cellCY(tc.cell[1]), it); });
          if (!starts.length) starts = tcs.filter(function (tc) {
            return passable(tc.cell[0], tc.cell[1], chanKey, [t.y], 1, true) && !extOwnOverlap(tc) && extFree(tc.end, tc.cell, chanKey); });
        }
        if (!starts.length) { if (opts.dbg) console.log('no starts', it, t.y, t.kind); return null; }
        var goals, goalEnd = null;
        var itemBelts = f.els.filter(function (e) { return e.t === 'belt' && e.item === it; });
        if (network.length) {
          // Branch point must physically fit a 4x4 splitter/merger:
          // only join the network where the junction body clears every
          // other item's belt and every solid. Bare T otherwise.
          goals = network.filter(function (c) {
            return joinableAt(cellCX(c[0]), cellCY(c[1]), it);
          });
          if (!goals.length) goals = network.filter(function (c) {
            // never terminate on an existing 3+ arm branch (4-way bare
            // junction no single splitter/merger can serve); a straight
            // trunk cell at least takes one physical junction
            return Object.keys(ownDirsAt(cellCX(c[0]), cellCY(c[1]), it)).length <= 2;
          });
          if (!goals.length) goals = network.slice();
        } else {
          // connect to next terminal directly
          var nt = terms[ti + 1], ntcs = termCells(nt);
          var ntcsAll = ntcs.filter(function (tc) { return passable(tc.cell[0], tc.cell[1], chanKey, [nt.y], 1, true) &&
            (tc.interior || extFree(tc.end, tc.cell, chanKey)); });
          ntcs = ntcsAll.filter(function (tc) { return (tc.interior || extClear(tc.end, tc.cell, it)) &&
            joinableAt(cellCX(tc.cell[0]), cellCY(tc.cell[1]), it); });
          if (!ntcs.length) ntcs = ntcsAll;
          if (!ntcs.length) { if (opts.dbg) console.log('no goal cells', it); return null; }
          goals = ntcs.map(function (tc) { return tc.cell; });
          goalEnd = ntcs;
        }
        var extCells = function (tc) { return Math.abs(tc.end[0] - cellCX(tc.cell[0])) / 2; };
        var goalCosts = null;
        if (goalEnd) { goalCosts = {}; goalEnd.forEach(function (tc) {
          var gk = tc.cell[1] * GX + tc.cell[0];
          if (goalCosts[gk] === undefined || extCells(tc) < goalCosts[gk]) goalCosts[gk] = extCells(tc);
        }); }
        var path = astar(starts.map(function (s) { return s.cell; }), goals, chanKey, [t.y].concat(goalEnd ? [terms[ti + 1].y] : []), networkSet,
          starts.map(extCells), goalCosts);
        if (!path) { if (opts.dbg) console.log('no path', it, t.y, t.kind, 'network', network.length, 'starts', JSON.stringify(starts), 'goals', JSON.stringify(goals.slice(0,5)), 'shaft', JSON.stringify(shaft[it])); return null; }
        // identify which start / goal was used
        var startUsed = starts.filter(function (s) { return s.cell[0] === path[0][0] && s.cell[1] === path[0][1]; })[0] || starts[0];
        var pts = [startUsed.end];
        path.forEach(function (c) { pts.push([cellCX(c[0]), cellCY(c[1])]); });
        if (goalEnd) {
          var gUsed = goalEnd.filter(function (s) {
            return s.cell[0] === path[path.length - 1][0] && s.cell[1] === path[path.length - 1][1];
          })[0];
          if (gUsed) pts.push(gUsed.end);
          ti++; // next terminal now connected too
        }
        // Drop backtrack points: extension overshoots the turn column
        // then the path comes back along the same line (lane end ->
        // gap cell -> turn). The overshoot point is not a branch; the
        // belt simply turns where the path leaves the extension line.
        // Keeping it draws a bare T at the turn needing a junction
        // body that overlaps the lane junction.
        for (var bi3 = 1; bi3 + 1 < pts.length; bi3++) {
          var pa = pts[bi3 - 1], pb = pts[bi3], pc = pts[bi3 + 1];
          var crossB = Math.abs((pb[0] - pa[0]) * (pc[1] - pb[1]) - (pb[1] - pa[1]) * (pc[0] - pb[0]));
          var pcBetween = (pc[0] - pa[0]) * (pc[0] - pb[0]) <= 1e-9 && (pc[1] - pa[1]) * (pc[1] - pb[1]) <= 1e-9;
          var pbBetween = (pb[0] - pa[0]) * (pb[0] - pc[0]) <= 1e-9 && (pb[1] - pa[1]) * (pb[1] - pc[1]) <= 1e-9;
          var paBetween = (pa[0] - pb[0]) * (pa[0] - pc[0]) <= 1e-9 && (pa[1] - pb[1]) * (pa[1] - pc[1]) <= 1e-9;
          if (crossB < 1e-9 && !pbBetween && (pcBetween || paBetween)) { pts.splice(bi3, 1); bi3 = Math.max(0, bi3 - 2); }
        }
        // simplify collinear points (only when b lies between a and c;
        // a collinear backtrack to a margin and back must be kept, or
        // the drawn belt loses the leg through its splitter)
        var simp = [pts[0]];
        for (var pi = 1; pi < pts.length - 1; pi++) {
          var a = simp[simp.length - 1], b = pts[pi], c2 = pts[pi + 1];
          var cross = Math.abs((b[0] - a[0]) * (c2[1] - b[1]) - (b[1] - a[1]) * (c2[0] - b[0]));
          var between = (b[0] - a[0]) * (b[0] - c2[0]) <= 1e-9 && (b[1] - a[1]) * (b[1] - c2[1]) <= 1e-9;
          if (cross > 1e-9 || !between) simp.push(b);
        }
        simp.push(pts[pts.length - 1]);
        for (var si2 = 0; si2 + 1 < simp.length; si2++) {
          if (Math.hypot(simp[si2 + 1][0] - simp[si2][0], simp[si2 + 1][1] - simp[si2][1]) < 0.01) continue;
          // Branch flow for this terminal; assignFlowRates() then
          // recomputes every segment's true cumulative flow from the
          // stub/lift injections, so a branch leg never reads as the
          // whole group total (two 154/min branches merging into a
          // 309/min trunk, not two 309s into a 309).
          f.els.push({ t: 'belt', band: 'col', pts: [simp[si2], simp[si2 + 1]], item: it,
            step: t.step, lane: 'net-' + chanKey, chan: itemGroups[gi2].shaftIdx, kind: t.kind, flowRev: t.kind === 'in',
            rate: t.rate });
          var rr = segRect([simp[si2], simp[si2 + 1]], isFluid(it) ? 1.2 : 2);
          rasterRect(rr[0], rr[1], rr[2], rr[3], chanKey);
          rasterBeltDir([simp[si2], simp[si2 + 1]], chanKey);
        }
        // mark raised crossings where this route crosses another belt
        var newBelts = f.els.filter(function (e) { return e.t === 'belt' && e.item === it && e.lane === 'net-' + chanKey; });
        f.els.filter(function (e) { return e.t === 'belt' && e.item !== it; }).forEach(function (o) {
          newBelts.forEach(function (nb) {
            var aH = Math.abs(nb.pts[0][1] - nb.pts[1][1]) < 1e-9;
            var oH = Math.abs(o.pts[0][1] - o.pts[1][1]) < 1e-9;
            if (aH === oH) return;
            var hx = aH ? nb : o, vx = aH ? o : nb;
            var px = vx.pts[0][0], py = hx.pts[0][1];
            if (px < Math.min(hx.pts[0][0], hx.pts[1][0]) - 0.01 || px > Math.max(hx.pts[0][0], hx.pts[1][0]) + 0.01) return;
            if (py < Math.min(vx.pts[0][1], vx.pts[1][1]) - 0.01 || py > Math.max(vx.pts[0][1], vx.pts[1][1]) + 0.01) return;
            var exists = f.els.some(function (e) { return e.t === 'crossmark' &&
              Math.abs(e.x + 1 - px) < 0.6 && Math.abs(e.y + 1 - py) < 0.6; });
            if (!exists) f.els.push({ t: 'crossmark', x: px - 1, y: py - 1, w: 2, l: 2,
              item: it, other: o.item, step: t.step, lane: 'cross', clip: opts.beltClip || undefined, between: opts.betweenFloors || undefined });
            var ci3 = Math.round((px - 1.5) / 2), cj3 = Math.round((py - 1.5) / 2);
            var ck3 = cj3 * GX + ci3;
            crossCells[ck3] = crossCells[ck3] || [];
            [chanKey, o.item].forEach(function (x3) { if (crossCells[ck3].indexOf(x3) < 0) crossCells[ck3].push(x3); });
          });
        });
        // Network = cells actually on the drawn belt. Adding raw A*
        // path cells marked overshoot/backtrack cells (removed from
        // the drawn route) as goals; a later leg then terminated at
        // a phantom cell with no belt there -- a dangling end.
        var netCells = {};
        for (var ei2 = 0; ei2 + 1 < simp.length; ei2++)
          addSegCells(netCells, [simp[ei2], simp[ei2 + 1]]);
        addNetwork(Object.keys(netCells).map(function (k) { return [+k % GX, Math.floor(+k / GX)]; }));
        // Physical junction at the branch just created, reserved as a
        // solid so later items route around its 4x4 body, not through it.
        insertBranchJunctions([f], opts.beltClip === true, opts.betweenFloors === true, false, opts._shapeMask).forEach(function (je) {
          rasterRect(je.x, je.y, je.w, je.l, je.item);
          var ji0 = Math.max(0, Math.floor((je.x - 1 - 1.5) / 2)), ji1 = Math.min(GX - 1, Math.ceil((je.x + je.w + 1 - 1.5) / 2));
          var jj0 = Math.max(0, Math.floor((je.y - 1 - 1.5) / 2)), jj1 = Math.min(GY - 1, Math.ceil((je.y + je.l + 1 - 1.5) / 2));
          for (var jj = jj0; jj <= jj1; jj++) for (var ji = ji0; ji <= ji1; ji++) {
            var jcx = cellCX(ji), jcy = cellCY(jj);
            if (Math.min(jcx + 1, je.x + je.w) - Math.max(jcx - 1, je.x) > 0.01 &&
                Math.min(jcy + 1, je.y + je.l) - Math.max(jcy - 1, je.y) > 0.01) solidBy[jj * GX + ji] = 1;
          }
        });
      }
    }
      }
    return f;
  }
  function firstStepOf(sol, item) {
    for (var i = 0; i < sol.steps.length; i++)
      if (sol.steps[i].item === item || sol.steps[i].ins.some(function (x) { return x.item === item; })) return sol.steps[i].id;
    return 0;
  }

  function auditClean(res) {
    if (!res || !res.floors || !res.floors.length) return false;
    if (!res.audit) res.audit = auditLayout(res);
    var a = res.audit;
    return a.collisions === 0 && a.orphans === 0 && a.dangling === 0 &&
      !a.overCap && !a.bareT && !a.unnecessaryJunctions && !a.rateViol && !a.outsideShape && (res.maxStack || 0) <= MAXSTACK;
  }
  function layoutInner(sol, opts) {
    // Hard global deadline: every retry path shares it, so no setting can
    // freeze the page. Best-so-far / fail-fast is returned past it.
    if (!opts._dl) { var od0 = {}; for (var kd0 in opts) od0[kd0] = opts[kd0];
      od0._dl = Date.now() + (opts.budgetMs || 3000); return layoutInner(sol, od0); }
    // Freeze guard: a cyclic recipe choice (e.g. Dark Matter Residue via
    // Superposition Oscillator) makes solve() diverge to tens of thousands
    // of machines; row/dense/validate passes have no deadline, so refuse
    // fast instead of hanging the page.
    var totalMachines = sol.steps.reduce(function (a, st) { return a + st.count; }, 0);
    if (totalMachines > 6000) return { floors: [], Wm: opts.W * 8, Lm: opts.L * 8, warn: [],
      fail: ['This plan needs ' + totalMachines.toLocaleString() + ' machines, which usually means a recipe cycle (an ingredient made by a recipe that consumes itself downstream). Check the recipe choices, lower the rate, or split the build.'],
      need: { W: opts.W, L: opts.L }, beltLength: 0, stackedLength: 0, stackedPoles: 0, stackedSegments: 0 };
    // No dense cram packing: it stacked 7-15 belts high with machines
    // touching (logistically impossible). Fill-to-boundary row layout
    // only; if a floor limit cannot hold it spaced, layout returns the
    // taller spaced plan and the UI shows nearest feasible.
    // No footprint cap: W/L are whatever the user picked. The machine block is
    // compacted to a roughly square span inside the plate, so a bigger plate
    // never stretches lanes or sends belts around the outside.
    if (opts.spanCap === undefined) {
      var o0 = {}; for (var k0 in opts) o0[k0] = opts[k0];
      o0.spanCap = compactSpan(sol, opts.W * 8);
      return layoutInner(sol, o0);
    }
    // Fewest lift columns first (tightest); more columns only if routing fails.
    // More columns shrink the row span (spanCap is a maximum, not a fixed
    // width), so small plates can still trade row width for lift columns.
    if (opts.single && !opts.packOnly && opts.pack === undefined) {
      var sp1 = bandLayout(sol, opts);
      if (sp1 && (sp1.maxStack || 0) <= MAXSTACK) return sp1;
      if (opts._shapeMask && !opts._suggest) return { floors: [], Wm: opts.W * 8, Lm: opts.L * 8, warn: [], shape: opts._shapeMask,
        fail: ['The ' + opts._shapeMask.name + ' shape cannot hold this build on one platform of this size.'],
        need: { W: opts.W, L: opts.L }, beltLength: 0, stackedLength: 0, stackedPoles: 0, stackedSegments: 0 };
      if (opts._suggest) return { floors: [], Wm: opts.W * 8, Lm: opts.L * 8, warn: [],
        fail: ['single floor does not fit'], need: { W: opts.W, L: opts.L },
        beltLength: 0, stackedLength: 0, stackedPoles: 0, stackedSegments: 0 };
    }
    var overCapFlow = !opts.packOnly && !opts.single && opts.pack === undefined &&
      (Object.keys(sol.inputs).some(function (k) { return sol.inputs[k] > capOf(opts, k) + 1e-6; }) ||
       Object.keys(sol.outputs).some(function (k) { return sol.outputs[k] > capOf(opts, k) + 1e-6; }) ||
       sol.steps.some(function (st) { return st.ins.concat(st.outs).some(function (x) { return x.rate > capOf(opts, x.item) + 1e-6; }); }));
    if ((sol.steps.length > 12 || overCapFlow || opts.L >= 26 || opts._shapeMask) && !opts.packOnly && !opts.single && opts.pack === undefined) { // deep plate: band A* first, row lift columns choke
      var sp2 = bandLayout(sol, opts);
      if (sp2 && (sp2.maxStack || 0) <= MAXSTACK) return sp2;
      if (opts._shapeMask) return { floors: [], Wm: opts.W * 8, Lm: opts.L * 8, warn: [], shape: opts._shapeMask,
        fail: ['The ' + opts._shapeMask.name + ' shape on a ' + opts.W + '×' + opts.L + ' footing cannot hold this build inside its outline. Try a wider/deeper footing, a different shape, or untick Building shapes.'],
        need: { W: opts.W, L: opts.L }, beltLength: 0, stackedLength: 0, stackedPoles: 0, stackedSegments: 0 };
      // fall through to row routing / tall fallback rather than drawing
      // a colliding plan
    }
    var KM = Math.max(1, Math.min(5, Math.floor((opts.W * 8 - 2 * WALL - 8) / (2 * LIFT)) || 1));
    var order = [3, 4, 2, 1, 5].filter(function (k) { return k <= KM; });
    if (opts.Kfirst) order = [opts.Kfirst];
    if (opts.packOnly) { // quick floor-count estimate: densest packing, no lift routing
      var o3 = {}; for (var k3 in opts) o3[k3] = opts[k3]; o3.pack = 2; o3.spanCap = 99999;
      return layoutK(sol, o3, 1, 0);
    }
    if (opts.single && opts.pack === undefined) {
      // Single Floor: everything on one platform. Try compact width first,
      // then wider spans of the same plate; infeasible only if the whole
      // plate genuinely cannot hold it on one floor.
      var fullS = opts.W * 8 - 2 * WALL - 2 * LIFT, spans = [48, 64, opts.spanCap, Math.min(fullS, 128), fullS].filter(function (v) { return v <= fullS; }), lastS = null;
      for (var si2 = 0; si2 < spans.length; si2++) {
        if (si2 && spans[si2] === spans[si2 - 1]) continue;
        for (var pk2 = 2; pk2 >= 0; pk2--) {
          var os = {}; for (var ks in opts) os[ks] = opts[ks];
          os.spanCap = spans[si2]; os.pack = pk2; os.gdl = Math.min(opts._dl, Date.now() + 700); os._denseTried2 = true;
          var rs2 = layoutInner(sol, os);
          if (rs2 && !rs2.fail.length && rs2.floors.length === 1 && auditClean(rs2)) return rs2;
          if (!lastS || (rs2.need && lastS.need && rs2.need.L < lastS.need.L)) lastS = rs2;
          if (rs2.singleFail) break; // depth cannot fit this span; wider span = fewer rows
        }
      }
      return lastS;
    }
    if (opts.pack === undefined) {
      // Routing priority: 1) shortest direct unstacked route; 2) stacked poles
      // ONLY if no unstacked layout routes (or every unstacked success needed a
      // shared corridor, which is itself marked stacked and kept only as a
      // last resort after all packing levels were tried unstacked).
      var rr = { fail: ['routing deadline'], floors: [] }, gdl, stackedCand = null;
      for (var pk = sol.steps.length > 18 ? 0 : 2; pk >= -1; pk--) { // large chains: dense pack never routes, save budget for tall
        if (pk < 2 && Date.now() > opts._dl) break; // hard deadline: fall through to band fallback, never burn past it
        var o2 = {}; for (var kk in opts) o2[kk] = opts[kk]; o2.pack = Math.max(0, pk); o2.maxBands = pk < 0 ? 2 : 99; // <=3 bands/floor, spread across full depth
        // Fresh budget per packing level: densest packing is the hardest to
        // route and must not starve looser packing, which usually routes.
        o2.gdl = Math.min(opts._dl - 900, Date.now() + (pk === 2 ? 600 : pk === 1 ? 1000 : 450)); // reserve for tall fallback
        rr = layoutInner(sol, o2);
        if (!rr.fail.length && !auditClean(rr)) rr = { fail: ['routing audit failed'], floors: [], audit: rr.audit };
        if (!rr.fail.length && !rr.stackedLength) return rr;
        if (!rr.fail.length && !stackedCand) stackedCand = rr;
      }
      if (stackedCand && (stackedCand.maxStack || 0) <= MAXSTACK) return stackedCand;
      // Row lift-column routing failed (small chain, big plate: every row
      // packs onto one floor and the side columns choke). The band layout
      // routes the same plan collision-free with A* through the margins;
      // it was previously only tried for >12-step chains or audit-dirty
      // results, so a route failure here refused a buildable tower.
      if (!opts.single && sol.steps.length <= 12 && !opts._bandFallback) {
        var ob = {}; for (var kb in opts) ob[kb] = opts[kb];
        ob._bandFallback = true; ob._dl = Date.now() + 3500; delete ob.pack; delete ob.gdl;
        var rb = bandLayout(sol, ob);
        if (rb && !rb.fail.length && auditClean(rb)) return rb;
      }
      if (!opts.single && !opts._tallTried && !opts.oneStep && Date.now() < opts._dl - 100) {
        // Last resort in Tower mode: go tall. One band per floor, however
        // many floors that takes -- never declare infeasible for height.
        var o7 = {}; for (var k7 in opts) o7[k7] = opts[k7];
        o7.oneStep = true; o7._tallTried = true; o7.gdl = opts._dl; o7.pack = 1; if (opts.W >= 12) o7.Kfirst = 3;
        var rt2 = layoutInner(sol, o7);
        if (rt2 && !rt2.fail.length && auditClean(rt2)) return rt2;
        if (opts.W >= 12 && Date.now() < opts._dl - 100) { o7.Kfirst = 4; var rt3 = layoutInner(sol, o7); if (rt3 && !rt3.fail.length && auditClean(rt3)) return rt3; }
      }
      if (!opts.allowStacked && !opts._stackedTried && Date.now() < opts._dl - 100) {
        // No direct route at any packing level: retry allowing belts to share
        // a lift-column corridor on stacked conveyor poles (marked + listed).
        var o4 = {}; for (var k4 in opts) o4[k4] = opts[k4];
        o4.allowStacked = true; o4._stackedTried = true;
        var rs = layoutInner(sol, o4);
        if (rs && !rs.fail.length && auditClean(rs)) return rs;
      }
      if (!opts.single && (!rr || rr.fail.length) && !opts._fillRetry) {
        // Last resort: one band per floor, full plate, however tall.
        var o8 = {}; for (var k8 in opts) o8[k8] = opts[k8];
        o8.pack = 0; o8.maxBands = 1; o8._fillRetry = true; o8.gdl = opts._dl;
        var rf = layoutInner(sol, o8);
        if (rf && !rf.fail.length && auditClean(rf)) return rf;
      }
      return rr;
    }
    var res, first, stackedK = null;
    for (var oi = 0; oi < order.length; oi++) {
      if (opts.gdl && Date.now() > opts.gdl && (first || stackedK)) break;
      var t0 = Date.now(); res = layoutK(sol, opts, order[oi], oi === order.length - 1 ? (opts.timeMs || 600) : 220);
      if (opts.dbg) console.log('K', order[oi], Date.now() - t0, res.routeFail ? 'fail' : 'ok');
      if (!res.routeFail && !auditClean(res)) res.routeFail = true;
      if (!res.routeFail && !res.stackedLength) return res;
      if (!res.routeFail && !stackedK) stackedK = res;
      if (!first) first = res;
    }
    return stackedK || first || { floors: [], Wm: opts.W * 8, Lm: opts.L * 8, warn: [], fail: ['routing deadline'], routeFail: true };
  }
  function layoutK(sol, opts, K, timeMs) {
    var Wm = opts.W * 8, Lm = opts.L * 8, innerL = Lm - 2 * WALL, NC = 2 * K;
    var bgap = (opts.beltClip || opts.betweenFloors) ? 2 : BGAP; // clip/between: bands nest tighter, trunks route through/under lanes
    // Compact block: lift columns sit immediately beside the machine rows,
    // not out at the plate walls, so lanes never run around the outside.
    var spanCap = opts.spanCap === undefined ? Wm : opts.spanCap;
    var span = Math.min(Wm - 2 * WALL - 2 * K * LIFT, spanCap);
    var ix = [WALL + K * LIFT, WALL + K * LIFT + span];
    function sideOf(c) { return c < K ? 0 : 1; }
    function colsOf(sd) { var a = []; for (var j = 0; j < K; j++) a.push(sd === 0 ? K - 1 - j : K + j); return a; } // inner first
    function innerOf(c) { var a = []; if (c < K) for (var j = c + 1; j < K; j++) a.push(j); else for (j = K; j < c; j++) a.push(j); return a; }
    function colX(c) { return c < K ? WALL + LIFT * (c + 0.5) : ix[1] + LIFT * (c - K + 0.5); }
    var rows = [], fail = [], need = { W: 1, L: 1 };
    // One overall deadline for this K attempt, shared across solo retries,
    // so a hard packing level cannot burn 5x its budget before looser
    // packing (which usually routes) gets a turn.
    var layoutDeadline = Math.min(Date.now() + (timeMs || 1000), opts.gdl || 1e15, opts._dl || 1e15);
    sol.steps.forEach(function (s) {
      var b = B[s.machine].s, nI = s.ins.length, nO = s.outs.length, name = B[s.machine].n + ' (' + iname(s.item) + ')';
      var perRow = perRowSpan(b.w, nI, nO, span), depth = (laneRows(nI, opts.beltClip && !opts._noPair) + laneRows(nO, opts.beltClip && !opts._noPair)) * LANE + b.l;
      need.W = Math.max(need.W, Math.ceil((b.w + portExt(b.w, nI, nO) + 2 * WALL + 2 * LIFT) / 8));
      need.L = Math.max(need.L, Math.ceil((depth + 2 * WALL) / 8));
      if (!perRow) fail.push(name + ' is ' + b.w + ' m wide; with ' + (2 * K) + ' lift columns of 2 m the floor has only ' + (ix[1] - ix[0]) + ' m between them');
      if (depth > innerL + 1e-9) fail.push(name + ' row needs ' + depth + ' m deep (' + nI + ' input lane' + (nI === 1 ? '' : 's') + ' + ' + b.l + ' m machine + ' + nO + ' output lane' + (nO === 1 ? '' : 's') + '); the floor has ' + innerL + ' m inside the walls');
      // lane belt within capacity at actual clocks (parallel row lanes)
      chunkRanges(s, opts, Math.max(1, perRow)).forEach(function (rg) {
        rows.push({ step: s, from: rg.from, n: rg.n, w: b.w, l: b.l, h: b.h, nI: nI, nO: nO, depth: depth,
          ins: s.ins.map(function (x) { return { item: x.item, rate: x.rate * rg.share }; }),
          outs: s.outs.map(function (x) { return { item: x.item, rate: x.rate * rg.share }; }) });
      });
    });
    fail = uniq(fail);
    if (fail.length) return { floors: [], Wm: Wm, Lm: Lm, warn: [], fail: fail, need: need };
    // assign rows to floors. pack >= 1: later rows whose inputs are already made may fill spare depth;
    // pack >= 2: two small rows may share a band side by side, each fed from its own side's lift columns.
    var pack = opts.pack === undefined ? 2 : opts.pack;
    // Tower mode: cap how much plate depth one floor uses, however deep the
    // plate is. Filling 480 m of depth with bands overwhelms the side lift
    // columns and falsely reads as infeasible; instead stack more floors.
    // Single Floor mode uses the whole plate depth on its one platform.
    // FILL TO BOUNDARY: a floor may use the full plate depth; bands are
    // then spread across it with >=BGAP clearance (searchFloor). More
    // floors are added rather than squeezing bands together.
    var depthLimit = innerL; // fill to boundary; more floors rather than squeezing
    rows.forEach(function (r) {
      var pl = 0, pr = 0;
      [r.nI, r.nO].forEach(function (np) { if (!np) return;
        pl = Math.max(pl, 2 - portOff(r.w, np, 0)); pr = Math.max(pr, portOff(r.w, np, np - 1) + 2 - r.w); });
      r.pl = Math.max(0, pl); r.pr = Math.max(0, pr); r.ext = r.pl + rowExt(r.w, r.n) + r.pr;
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
            if (opts.oneStep && cur.bands.length && r.step.id !== cur.bands[0][0].step.id) continue;
            if (ci > 0 && !pack) break;
            if (ci > 0 && !ready(r)) continue;
            if (pack >= 2 && !opts.oneStep) for (var bi = 0; bi < cur.bands.length && !put; bi++) {
              var b = cur.bands[bi];
              if (b.length !== 1 || b[0].ext + r.ext + 1 > span + 1e-9 || solo.indexOf(r) >= 0 || solo.indexOf(b[0]) >= 0) continue;
              var its = {}; b[0].ins.concat(b[0].outs).forEach(function (x) { its[x.item] = 1; });
              if (r.ins.concat(r.outs).some(function (x) { return its[x.item]; })) continue; // halves never share an item, so neither waits on a crossing
              if (used - bandDepth(b) + Math.max(bandDepth(b), r.depth) + bgap * (cur.bands.length - 1) > Math.max(depthLimit, r.depth) + 1e-9) continue;
              b.push(r); put = true;
            }
            if (!put && used + r.depth + (cur.bands.length ? bgap * cur.bands.length : 0) <= Math.max(depthLimit, r.depth) + 1e-9 && cur.bands.length < (opts.maxBands || Infinity)) { cur.bands.push([r]); put = true; }
            if (put) { left.splice(ci, 1); placed.push(r); }
          }
          if (!put) break;
        }
        if (!cur.bands.length) { var r0 = left.shift(); placed.push(r0); cur.bands.push([r0]); }
      }
      if (opts.packOnly) return { n: floors.length, fail: [] };
      if (opts.single && floors.length > 1) {
        var totDepth = floors.reduce(function (a, f) { return a + usedOf(f); }, 0);
        return { floors: [], Wm: Wm, Lm: Lm, warn: [], singleFail: true,
          fail: ['Single Floor: this build needs about ' + Math.ceil(totDepth) + ' m of row depth on one platform; the plate has ' + Math.floor(innerL) + ' m inside the walls. Use a deeper/wider footing or Tower mode.'],
          need: { W: opts.W, L: Math.ceil((totDepth + 2 * WALL) / 8) } };
      }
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
      var budget = { n: 0 }, deadline = layoutDeadline, memo = {};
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
        if (!cands.length && failFloor < fi) { failFloor = fi;
          if (opts.dbg) console.log('NO CANDS floor', fi, floors[fi].rows.map(function(r){return iname(r.step.item)+' ins:'+r.ins.map(x=>iname(x.item)).join(',')+' outs:'+r.outs.map(x=>iname(x.item)).join(',')}).join(' | '),
            'trunks:', Object.keys(trunks).map(function(k){return iname(k)+'@col'+trunks[k].side+',y'+trunks[k].y}).join(' ; ')); }
        return false;
      })(0) || (function () {
        var f = floors[Math.max(0, failFloor)];
        routeFail = true; fail.push('Floor ' + (Math.max(0, failFloor) + 1) + ': the conveyor lifts for ' + f.rows.map(function (r) { return iname(r.step.item); }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(' + ') + ' can\'t be routed up the side lift columns without crossing other lifts');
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
        o.yM = y + laneRows(r.nI, opts.beltClip && !opts._noPair) * LANE;
        for (var k = 0; k < r.nI; k++) o.ins.push(o.yM - (laneIdx(k, opts.beltClip && !opts._noPair) + 0.5) * LANE);
        for (k = 0; k < r.nO; k++) o.outs.push(o.yM + r.l + (laneIdx(k, opts.beltClip && !opts._noPair) + 0.5) * LANE);
      } else {
        o.yM = y + laneRows(r.nO, opts.beltClip && !opts._noPair) * LANE;
        for (k = 0; k < r.nO; k++) o.outs.push(o.yM - (laneIdx(k, opts.beltClip && !opts._noPair) + 0.5) * LANE);
        for (k = 0; k < r.nI; k++) o.ins.push(o.yM + r.l + (laneIdx(k, opts.beltClip && !opts._noPair) + 0.5) * LANE);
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
      var r = f.rows, bd = f.bands, S = Math.max(0, innerL - f.used), step = S > 16 ? 4 : 1;
      var idx = bd.map(function (_, i) { return i; });
      var P = bd.length <= 4 ? perms(idx) : [idx, idx.slice().reverse()];
      var G;
      // FILL TO BOUNDARY: spare depth is distributed as clearance between
      // bands (and modest end margins), so the floor uses the whole plate
      // reasonably spaced. Internal gaps never below BGAP when spare
      // allows; end margins capped so bands reach near both walls.
      (function () {
        var nb = bd.length, endCap = 32;
        function spread(endEach) {
          var inner = Math.max(0, S - 2 * endEach), g = [endEach];
          var each = nb > 1 ? Math.min(64, inner / (nb - 1)) : 0; // fill to boundary, reasonably spaced
          for (var i = 1; i < nb; i++) g.push(each);
          g.push(S - g.reduce(function (a, v) { return a + v; }, 0));
          return g;
        }
        if (nb === 1) G = [[S / 2, S / 2], [Math.min(endCap, S / 2), S - Math.min(endCap, S / 2)]];
        else { var z = []; for (var zi = 0; zi < nb; zi++) z.push(0);
          G = [spread(Math.min(endCap, S / (nb + 1))), spread(0), spread(Math.min(endCap, S / 4)), z.concat([S]), [S].concat(z)]; }
        // plus the full placement search routing historically needs
        var gs = gapSets(nb + 1, Math.floor(S / step) * step, step);
        while (gs.length > 80) { step *= 2; gs = gapSets(nb + 1, Math.floor(S / step) * step, step); }
        G = G.concat(gs); // fill-to-boundary placements tried first
        var seenG = {}; G = G.filter(function (g) { var k = g.map(function (v) { return v.toFixed(2); }).join(','); if (seenG[k]) return false; seenG[k] = 1; return true; });
      })();
      var floorDeadline = Math.min(deadline, Date.now() + (opts.floorMs || 100));
      var seen = {}, nflip = Math.min(bd.length, opts.boost ? 6 : 3);
      // try the (order, flips, gaps) combos in a spread-out order so a short time budget still sees variety
      var combos = [], NF = 1 << nflip, tot = P.length * NF * G.length, stride = 7919;
      while (tot > 1 && (function g(a, b) { return b ? g(b, a % b) : a; })(stride, tot) !== 1) stride += 2;
      var nCombos = Math.min(tot, 6000); // bounded search, never an unbounded combo list
      for (var cx = 0, cv = 0; cx < nCombos; cx++, cv = (cv + stride) % tot) combos.push(cx === 0 ? 0 : cv);
      for (var cc = 0; cc < combos.length; cc++) {
        var cvv = combos[cc], gi = cvv % G.length, fm = Math.floor(cvv / G.length) % NF, pi = Math.floor(cvv / (G.length * NF));
        var y = WALL, place = [];
        for (var k = 0; k < bd.length; k++) {
          y += G[gi][k];
          var bi = P[pi][k], dep = 0, fl = !!(fm & (1 << bi)) && bi < nflip;
          r.forEach(function (row, ri) { if (row.band === bi) { place[ri] = rowLanes(row, y, fl); dep = Math.max(dep, row.depth); } });
          y += dep;
        }
        var orders = itemOrders(f);
        if (Date.now() > floorDeadline || Object.keys(seen).length >= (opts.boost ? 24 : 6)) break;
        var nm = 1 << Math.min(4, orders[0].length);
        for (var oi = 0; oi < orders.length; oi++) for (var mask = 0; mask < nm; mask++) {
          if (Date.now() > floorDeadline) break;
          var res = route(f, fi, place, orders[oi], mask);
          if (!res) continue;
          res.place = place;
          var nt = applyTrunks(res, fi), cnt = [0, 0];
          for (var tk in nt) cnt[sideOf(nt[tk].side)]++;
          var extent = 0, top = 1e9; place.forEach(function (pl, ri2) { extent = Math.max(extent, pl.y + r[ri2].depth); top = Math.min(top, pl.y); });
          var fillFrac = Math.max(0, extent - top) / Math.max(1, innerL);
          res.score = res.cost + 8 * Math.abs(cnt[0] - cnt[1]) + 3 * Math.max(0, innerL - (extent - top)); // prefer filling the plate depth
          var sig = Object.keys(nt).sort().map(function (k) { return k + nt[k].side; }).join('|');
          if (!seen[sig] || seen[sig].score > res.score) seen[sig] = res;
        }
        
      }
      return Object.keys(seen).map(function (k) { return seen[k]; }).sort(function (a, b) { return a.score - b.score; }).slice(0, opts.boost ? 24 : 12);
    }
    // Column routing. occ[side] = list of [y0, y1, item]
    // mode: 0 belt along the column, 1 lift, 2 lane belt crossing the column. Same-item belts may share; lifts never share.
    function free(occ, side, y0, y1, item, mode) {
      if (opts.allowStacked && !mode && !isFluid(item)) {
        // distinct other items already sharing any part of [y0,y1] as belts:
        // adding this belt must keep stack height <= MAXSTACK everywhere.
        var others = {};
        occ[side].forEach(function (o) {
          if (o[3] || o[2] === item || isFluid(o[2])) return;
          if (y1 <= o[0] + 1e-6 || y0 >= o[1] - 1e-6) return;
          others[o[2]] = 1;
        });
        if (Object.keys(others).length >= MAXSTACK) return false;
        // also no point may already have MAXSTACK others overlapping it
        var pts = [y0, y1];
        occ[side].forEach(function (o) { if (!o[3] && o[2] !== item) { pts.push(Math.max(y0, o[0])); pts.push(Math.min(y1, o[1])); } });
        for (var pi = 0; pi < pts.length; pi++) {
          var at = {}; occ[side].forEach(function (o) {
            if (!o[3] && o[2] !== item && !isFluid(o[2]) && pts[pi] > o[0] + 1e-6 && pts[pi] < o[1] - 1e-6) at[o[2]] = 1; });
          if (Object.keys(at).length >= MAXSTACK) return false;
        }
      }
      return occ[side].every(function (o) {
        if (y1 <= o[0] + 1e-6 || y0 >= o[1] - 1e-6) return true;
        if (o[2] === item && !(mode && o[3])) return true;
        // Stacked conveyor poles: at most MAXSTACK (2) belts high, ever.
        // Fallback only (allowStacked), never lifts/crossings/fluids. The
        // count check lives in free() below via occ scan.
        if (opts.allowStacked && !mode && !o[3] && !isFluid(item) && !isFluid(o[2])) return true;
        return false;
      });
    }
    function lowerFree(side, y, item) {
      for (var g = 0; g < colHist.length; g++) if (!free(colHist[g], side, y - 1, y + 1, item, 1)) return false;
      return true;
    }
    function itemOrders(f) {
      var t = {}; f.rows.forEach(function (r) { r.ins.concat(r.outs).forEach(function (x) { t[x.item] = 1; }); });
      var k = Object.keys(t);
      return k.length <= (opts.boost ? 4 : 3) ? perms(k) : [k, k.slice().reverse(), k.slice(1).concat(k[0]), [k[k.length - 1]].concat(k.slice(0, -1))];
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
        if (Date.now() > deadline) return null;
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
          consL.forEach(function (cl) { [0, 2, -2, 4, -4, 6, -6, 8, -8, 12, -12, 16, -16, 24, -24, 32, -32].forEach(function (off) {
            for (var c2 = 0; c2 < NC; c2++) tries.push({ col: [K - 1, K, 0, NC - 1, 1, NC - 2][c2] !== undefined ? [K - 1, K, 0, NC - 1, 1, NC - 2][c2] : c2, y: cl.y + off, ext: true, rate: rate }); }); });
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
                  var hopped = false, hcs = colsOf(h), offs = [0, 2, -2, 4, -4, 6, -6, 8, -8, 12, -12, 16, -16, 24, -24, 32, -32];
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
            } else if (!take(col, Math.min(y, L.y) - 1, Math.max(y, L.y) + 1, item)) {
              // Column blocked by a pass-through lift: hop sideways to a free
              // column on this side (cross belt), then run to the lane.
              var hopped2 = false, hcs2 = colsOf(sideOf(col)), offs3 = [0, 2, -2, 4, -4, 6, -6, 8, -8, 12, -12, 16, -16, 24, -24, 32, -32];
              for (var hc2 = 0; hc2 < hcs2.length && !hopped2; hc2++) {
                var c3 = hcs2[hc2]; if (c3 === col) continue;
                for (var oi4 = 0; oi4 < offs3.length && !hopped2; oi4++) {
                  var yh2 = y + offs3[oi4], hsn3 = snapshot();
                  if (yh2 < WALL + 1 || yh2 > Lm - WALL - 1) continue;
                  var lo2 = Math.min(col, c3), hi2 = Math.max(col, c3), okh2 = true;
                  if (offs3[oi4] && !take(col, Math.min(y, yh2) - 1, Math.max(y, yh2) + 1, item)) okh2 = false;
                  for (var cq2 = lo2; cq2 <= hi2 && okh2; cq2++) if (cq2 !== col && !take(cq2, yh2 - 1, yh2 + 1, item)) okh2 = false;
                  if (okh2 && !take(c3, Math.min(yh2, L.y) - 1, Math.max(yh2, L.y) + 1, item)) okh2 = false;
                  if (!okh2) { occ = hsn3; continue; }
                  hopped2 = true;
                  if (offs3[oi4]) segs.push({ k: 'col', item: item, side: col, y0: y, y1: yh2, rate: flow });
                  segs.push({ k: 'cross', item: item, a: col, b: c3, y: yh2, rate: flow });
                  if (Math.abs(L.y - yh2) > 1e-6) segs.push({ k: 'col', item: item, side: c3, y0: yh2, y1: L.y, rate: flow });
                  c0 += 3 + Math.abs(yh2 - y); col = c3; y = L.y;
                }
              }
              if (!hopped2) { ok = false; break; }
              if (!reach(col, L.y, item)) { ok = false; break; }
              segs.push({ k: 'lane', lane: L, fromSide: sideOf(col), fromC: col, toSide: 1 - sideOf(col), rate0: flow });
              flow += L.kind === 'out' ? L.rate : -L.rate;
              exitSide = 1 - sideOf(col); col = null; y = L.y;
              continue;
            }
            if (Math.abs(L.y - y) > 1e-6) { segs.push({ k: 'col', item: item, side: col, y0: y, y1: L.y, rate: flow }); c0 += Math.abs(L.y - y); }
            if (!reach(col, L.y, item)) { ok = false; break; }
            segs.push({ k: 'lane', lane: L, fromSide: sideOf(col), fromC: col, toSide: 1 - sideOf(col), rate0: flow });
            flow += L.kind === 'out' ? L.rate : -L.rate;
            exitSide = 1 - sideOf(col); col = null; y = L.y;
          }
          if (ok && cont && flow > 1e-6) {
            // Rise from the last lane, or offset along the column on a short
            // column belt when that exact spot is taken by a pass-through lift.
            var offs2 = [0, 2, -2, 4, -4, 6, -6, 8, -8, 12, -12, 16, -16, 24, -24, 32, -32], got2 = false;
            var cs2 = col !== null ? [col] : colsOf(exitSide); if (flipPref && col === null) cs2 = cs2.slice().reverse();
            for (var oi3 = 0; oi3 < offs2.length && !got2; oi3++) {
              var y2 = y + offs2[oi3];
              if (y2 < WALL + 1 || y2 > Lm - WALL - 1) continue;
              for (var q2 = 0; q2 < cs2.length && !got2; q2++) {
                var sn2 = snapshot();
                if ((col !== null || reach(cs2[q2], y, item)) &&
                    take(cs2[q2], Math.min(y, y2) - 1, Math.max(y, y2) + 1, item) &&
                    take(cs2[q2], y2 - 1, y2 + 1, item, 1)) {
                  got2 = true;
                  if (col === null && segs.length) segs[segs.length - 1].toC = cs2[q2];
                  if (offs2[oi3]) segs.push({ k: 'col', item: item, side: cs2[q2], y0: y, y1: y2, rate: flow });
                  segs.push({ k: 'lift', dir: 'out', item: item, side: cs2[q2], y: y2, rate: flow });
                } else occ = sn2;
              }
            }
            if (!got2) ok = false;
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
        var span = ix[1] - ix[0];
        // FILL TO BOUNDARY horizontally: spread machines across the row
        // span with >=MGAP clearance (extra space becomes wider gaps,
        // capped at 10 m so ports/labels stay readable).
        var avail = r.half >= 0 ? span / 2 : span;
        var pitch = r.n > 1 ? Math.min(r.w + 12, Math.max(r.w + MGAP, juncPitch(r.nI, r.nO, opts.beltClip && !opts._noPair), (avail - r.pl - r.pr - r.w) / (r.n - 1))) : r.w;
        if (r.n > 1 && (r.n - 1) * pitch + r.w > avail - r.pl - r.pr) pitch = Math.max(r.w, juncPitch(r.nI, r.nO, opts.beltClip && !opts._noPair), (avail - r.pl - r.pr - r.w) / (r.n - 1));
        var rowW = r.n > 1 ? (r.n - 1) * pitch + r.w : r.w;
        var x0 = r.half === 0 ? ix[0] + r.pl : r.half === 1 ? ix[1] - r.pr - rowW : ix[0] + (span - rowW) / 2;
        r.pitch = pitch; r.rowW = rowW;
        r.x0 = x0; r.yM = p.yM; r.flip = p.flip; r.place = p;
        var inFace = p.flip ? p.yM + r.l : p.yM, outFace = p.flip ? p.yM : p.yM + r.l;
        r.ins.forEach(function (x, k) {
          var cy = p.ins[k];
          for (var m = 0; m < r.n; m++) {
            var px = x0 + m * pitch + portOff(r.w, r.nI, k);
            var mRate = s.ins[k].rate * clockShare(s, r.from + m, 1);
            if (r.n > 1) f.els.push({ t: 'split', x: px + juncDX(r.nI, k, opts.beltClip && !opts._noPair) - 2, y: cy - 2, w: 4, l: 4, item: x.item, step: s.id, lane: 'i' + ri + k, rate: mRate });
            f.els.push({ t: 'belt', band: 'stub', pts: [[px, cy], [px, inFace]], item: x.item, step: s.id, lane: 'i' + ri + k, rate: mRate, bridge: k > 0, kind: 'in', flowRev: false });
          }
        });
        r.outs.forEach(function (x, k) {
          var cy = p.outs[k];
          for (var m = 0; m < r.n; m++) {
            var px = x0 + m * pitch + portOff(r.w, r.nO, k);
            var mRate = s.outs[k].rate * clockShare(s, r.from + m, 1);
            if (r.n > 1) f.els.push({ t: 'merge', x: px + juncDX(r.nO, k, opts.beltClip && !opts._noPair) - 2, y: cy - 2, w: 4, l: 4, item: x.item, step: s.id, lane: 'o' + ri + k, rate: mRate });
            f.els.push({ t: 'belt', band: 'stub', pts: [[px, outFace], [px, cy]], item: x.item, step: s.id, lane: 'o' + ri + k, rate: mRate, out: true, bridge: k > 0, kind: 'out', flowRev: false });
          }
        });
        for (var m = 0; m < r.n; m++) {
          var idx = r.from + m, c = s.clocks[idx];
          f.els.push({ t: 'machine', x: x0 + m * pitch, y: p.yM, w: r.w, l: r.l, h: r.h, step: s.id, idx: idx,
            clock: c.clock, fixed: c.fixed, nIn: r.nI, nOut: r.nO, flip: p.flip });
          f.power += c.power;
        }
      });
      // Shortest routing (row layout): a producer lane feeding a
      // consumer lane on the same floor at the same rate, with no
      // lift involved, must not detour out to a side column and back
      // when their port spans overlap — run straight across between
      // the lanes (under the plate when between-floors is on, clipped
      // when belt clipping is on). Emit-only: route()/occupancy and
      // trunk state are untouched, rates unchanged.
      if (opts.beltClip || opts.betweenFloors) {
        var directUsed = [];
        var portSpan = function (L) {
          var r = f.rows[L.ri], np = L.kind === 'in' ? r.nI : r.nO, xs = [];
          for (var m = 0; m < r.n; m++) xs.push(r.x0 + m * (r.pitch || r.w) + portOff(r.w, np, L.k));
          return xs;
        };
        for (var pi2 = 0; pi2 + 2 < best.plan.length; pi2++) {
          var g0 = best.plan[pi2], g1 = best.plan[pi2 + 1], g2 = best.plan[pi2 + 2];
          if (g0.k !== 'lane' || g0.half || g0.lane.kind !== 'out' || (g0.fromC !== null && g0.fromC !== undefined)) continue;
          if (g1.k !== 'col' || g2.k !== 'lane' || g2.half || g2.lane.kind !== 'in') continue;
          var laneItem = function (g) { var r = f.rows[g.lane.ri];
            return r[g.lane.kind === 'in' ? 'ins' : 'outs'][g.lane.k].item; };
          if (laneItem(g0) !== g1.item || g1.item !== laneItem(g2)) continue;
          g0.item = g1.item; g2.item = g1.item;
          if (Math.abs(g0.lane.rate - g2.lane.rate) > 1e-6 || Math.abs(g1.rate - g0.lane.rate) > 1e-6) continue;
          if (f.rows[g0.lane.ri].half >= 0 || f.rows[g2.lane.ri].half >= 0) continue;
          if (best.plan.some(function (g) { return (g.k === 'lift' || g.k === 'pass') && g.item === g0.item; })) continue;
          var pxs = portSpan(g0.lane), cxs = portSpan(g2.lane);
          var lo = Math.max(pxs[0], cxs[0]), hi = Math.min(pxs[pxs.length - 1], cxs[cxs.length - 1]);
          if (lo > hi + 1e-6) continue;
          var cand = [];
          pxs.forEach(function (x) { if (cxs.indexOf(x) >= 0) cand.push(x); });
          pxs.forEach(function (x) { if (x >= lo && x <= hi && cand.indexOf(x) < 0) cand.push(x); });
          cxs.forEach(function (x) { if (x >= lo && x <= hi && cand.indexOf(x) < 0) cand.push(x); });
          for (var gx2 = Math.ceil((lo - 1.5) / 2); 1.5 + 2 * gx2 <= hi + 0.01; gx2++) cand.push(1.5 + 2 * gx2);
          var yA = g0.lane.y, yB = g2.lane.y;
          for (var ci2 = 0; ci2 < cand.length; ci2++) {
            var dx = cand[ci2];
            if (pxs.length === 1 && Math.abs(dx - pxs[0]) > 0.01) continue; // single machine: drop at its port
            if (cxs.length === 1 && Math.abs(dx - cxs[0]) > 0.01) continue;
            if (directUsed.some(function (u) { return Math.abs(u.x - dx) < 2 &&
              Math.min(yA, yB) < u.y1 && Math.max(yA, yB) > u.y0; })) continue;
            var clear = [[yA, 'merge'], [yB, 'split']].every(function (cfg) {
              var yy = cfg[0], jr = { x: dx - 2, y: yy - 2, w: 4, l: 4 };
              return !f.els.some(function (e) { return e.t !== 'belt' && rectOverlap(jr, e) &&
                !(e.t === cfg[1] && e.item === g0.item &&
                  Math.abs(e.x + 2 - dx) < 0.01 && Math.abs(e.y + 2 - yy) < 0.01); }) &&
                !best.plan.some(function (g) { return (g.k === 'lift' || g.k === 'pass') &&
                  rectOverlap(jr, { x: colX(g.side) - 1, y: g.y - 1, w: 2, l: 2 }); });
            });
            if (!clear) continue;
            if (!opts.betweenFloors && f.els.some(function (e) { return e.t === 'machine' &&
              rectOverlap({ x: dx - 1, y: Math.min(yA, yB), w: 2, l: Math.abs(yB - yA) }, e); })) continue;
            if (best.plan.some(function (g) { return g.k === 'cross' &&
              g.y > Math.min(yA, yB) && g.y < Math.max(yA, yB) &&
              dx >= Math.min(colX(g.a), colX(g.b)) && dx <= Math.max(colX(g.a), colX(g.b)); })) continue;
            g0.directX = dx; g1.directX = dx; g2.directX = dx;
            directUsed.push({ x: dx, y0: Math.min(yA, yB), y1: Math.max(yA, yB) });
            break;
          }
        }
      }
      var nextTrunks = {};
      for (var it in trunks) nextTrunks[it] = trunks[it];
      best.plan.forEach(function (g) {
        var st = firstStep[g.item] !== undefined ? firstStep[g.item] : 0;
        if (g.k === 'pass' || g.k === 'lift') {
          var e = { t: 'lift', x: colX(g.side) - LIFT / 2, y: g.y - LIFT / 2, w: LIFT, l: LIFT, item: g.item, step: st, rate: g.rate,
            net: g.k === 'pass' ? 0 : g.dir === 'in' ? g.rate : -g.rate,
            dir: g.k === 'pass' ? 'pass' : g.dir, lane: 'c' + g.side };
          e.lbl = g.k === 'pass' ? 'passes through' : g.dir === 'in' ? (g.ext ? 'from below the factory' : 'from F' + (trunks[g.item].from + 1)) : 'continues up';
          f.els.push(e); f.lifts.push(e);
          if (g.k === 'lift' && g.dir === 'in') delete nextTrunks[g.item];
          if (g.k === 'lift' && g.dir === 'out') nextTrunks[g.item] = { side: g.side, y: g.y, rate: g.rate, from: fi };
        } else if (g.k === 'cross') {
          f.els.push({ t: 'belt', band: 'cross', pts: [[colX(g.a), g.y], [colX(g.b), g.y]], item: g.item, step: st, rate: g.rate, lane: 'x' + g.item });
        } else if (g.k === 'col') {
          var colPx = g.directX !== undefined ? g.directX : colX(g.side);
          f.els.push({ t: 'belt', band: 'col', pts: [[colPx, g.y0], [colPx, g.y1]], item: g.item, step: st, rate: g.rate, lane: 'c' + g.side });
        } else if (g.k === 'lane' && g.half) {
          var HL = g.lane, hr = f.rows[HL.ri], hk = HL.kind === 'in' ? 'ins' : 'outs', hnp = HL.kind === 'in' ? hr.nI : hr.nO;
          var far = hr.x0 + (hr.half === 0 ? (hr.n - 1) * (hr.pitch || hr.w) : 0) + portOff(hr.w, hnp, HL.k);
          var hln = (HL.kind === 'in' ? 'i' : 'o') + HL.ri + HL.k;
          if (hr.n === 1) { // one machine: no splitter/merger, its belt turns straight into the lane
            f.els = f.els.filter(function (e) { return !((e.t === 'merge' || e.t === 'split') && e.lane === hln); });
            f.els.forEach(function (e) { if (e.t === 'belt' && e.band === 'stub' && e.lane === hln) { if (HL.kind === 'out') e.pts[1] = [far, HL.y]; else e.pts[0] = [far, HL.y]; } });
          }
          f.els.push({ t: 'belt', band: HL.kind, pts: [[colX(g.col), HL.y], [far, HL.y]], item: hr[hk][HL.k].item, step: hr.step.id, lane: hln, rate: HL.rate });
        } else if (g.k === 'lane') {
          var L = g.lane, r = f.rows[L.ri];
          var npL = L.kind === 'in' ? r.nI : r.nO;
          var firstPx = r.x0 + portOff(r.w, npL, L.k), lastPx = r.x0 + (r.n - 1) * (r.pitch || r.w) + portOff(r.w, npL, L.k);
          var edge = function (sd, c) { return c !== null && c !== undefined ? colX(c) : (sd === 0 ? firstPx : lastPx); };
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
          if (g.directX !== undefined) { xa = firstPx; xb = lastPx; } // direct drop: lane keeps full port span
          if (Math.abs(xb - xa) > 0.01)
            f.els.push({ t: 'belt', band: L.kind, pts: [[xa, L.y], [xb, L.y]], item: r[L.kind === 'in' ? 'ins' : 'outs'][L.k].item, step: r.step.id,
              lane: (L.kind === 'in' ? 'i' : 'o') + L.ri + L.k, rate: g.rate0 + (L.kind === 'out' ? L.rate : 0) });
        }
      });
      trunks = nextTrunks;
      f.H = hmax; f.raised = false; // floor height is the player's call; we only report the tallest machine
      validate(f, Wm, Lm, opts.allowStacked || opts.beltClip === true || opts.betweenFloors === true, opts.beltClip === true, opts.betweenFloors === true);
      // lane belts start/end in a lift column; they "connect" to any column element of their item
    }
    // Flow rates first: junction type (splitter vs merger) is decided
    // from actual arm directions, which only exist once segment
    // flows are assigned; inserting junctions before that left
    // wrong-type bodies the audit then counted bare + unnecessary.
    assignFlowRates(floors, opts);
    insertBranchJunctions(floors, opts.beltClip === true, opts.betweenFloors === true, true, opts._shapeMask);
    var warn = [];
    floors.forEach(function (f, i) {
      f.els.forEach(function (e) {
        if ((e.t !== 'lift' && e.t !== 'belt' && e.t !== 'split' && e.t !== 'merge') || e.rate == null) return;
        var cap = capOf(opts, e.item);
        e.cap = cap; e.pct = e.rate / cap;
        if (e.rate > cap + 1e-6 && e.t === 'lift' && e.dir !== 'pass') warn.push('Floor ' + (i + 1) + ': ' + iname(e.item) + ' ' + fmt(e.rate) + '/min exceeds the ' + (isFluid(e.item) ? 'pipe' : 'belt') + ' (' + cap + '/min)');
      });
      if (f.issues.length) fail.push('Floor ' + (i + 1) + ': ' + f.issues.join('; '));
    });
    var stacked = annotateStacked(floors);
    if (opts.oreTop) warn = oreTopRelabel(floors, warn);
    return { floors: fail.length ? [] : floors, Wm: Wm, Lm: Lm, warn: uniq(warn), fail: uniq(fail), need: need,
      beltLength: stacked.beltLength, stackedLength: stacked.stackedLength, stackedPoles: stacked.poles,
      stackedSegments: stacked.segments, maxStack: stacked.maxStack, span: span, K: K, beltClip: opts.beltClip === true,
      betweenFloors: opts.betweenFloors === true, routingGap: opts.betweenFloors ? 4 : 0 };
  }

  // No affine fill transform: it moved belt points but not machine
  // sizes, detaching stubs from ports and pushing lanes under
  // machines. Layouts are built at fill-to-boundary spacing directly,
  // then audited; a colliding/disconnected plan is never presented.
  function layout(sol, opts) {
    // Building shapes opt-in: mask only when ticked; off = untouched.
    if (opts.shapes === true && opts.shape && !opts._shapeMask) {
      var om = {}; for (var km in opts) om[km] = opts[km];
      om._shapeMask = shapeMask(opts.shape, opts.W, opts.L);
      if (om._shapeMask) return layout(sol, om);
    }
    if (opts.shapes !== true && opts._shapeMask) {
      var on2 = {}; for (var kn in opts) on2[kn] = opts[kn];
      delete on2._shapeMask; return layout(sol, on2);
    }
    // Single Floor has NO desired footprint: the planner sizes the
    // platform itself, however large it needs to be, and always draws.
    // (Footprint Wide/Deep is a Tower-mode input only.) Internal
    // suggestion probes (_suggest) keep their explicit size.
    if (opts.single && !opts._suggest && !opts._autoSized) {
      var needArea = 0, widest = 0;
      sol.steps.forEach(function (stc) { var bc = B[stc.machine].s;
        needArea += stc.count * (bc.w + 4) * (bc.l + 16 + (stc.ins.length + stc.outs.length) * LANE);
        widest = Math.max(widest, bc.w); });
      var side = Math.max(4, Math.ceil(Math.sqrt(needArea / 64 * (sol.steps.length > 12 ? 3.4 : 1.5))));
      var W0 = Math.max(side, Math.ceil(widest / 8) + 4), L0 = side, last = null;
      for (var gi = 0; gi < (opts.shapes ? 7 : 4); gi++) {
        var og = {}; for (var kg in opts) og[kg] = opts[kg];
        var growF = opts.shapes ? 1.5 : 1.25; // shape rows fit the narrowest slice: platform grows more
        og.W = Math.min(96, Math.ceil(W0 * Math.pow(growF, gi))); og.L = Math.min(96, Math.ceil(L0 * Math.pow(growF, gi)));
        og._autoSized = true; og._suggest = true; delete og._dl; delete og.spanCap; delete og._shapeMask;
        og.budgetMs = opts.budgetMs || 9000;
        last = layout(sol, og);
        if (last && !last.fail.length && last.floors.length === 1) {
          last.autoW = og.W; last.autoL = og.L; return last;
        }
      }
      if (last) { last.autoW = og.W; last.autoL = og.L; }
      return last;
    }
    if (opts.beltClip && !opts._noPair && opts.budgetMs === undefined) {
      var o0 = {}; for (var k0 in opts) o0[k0] = opts[k0]; o0.budgetMs = 4000; opts = o0;
    }
    var res = layoutMain(sol, opts);
    if (res && res.fail.length && (opts.beltClip || opts.betweenFloors) && !opts._noInterior) {
      // Interior lane drops shorten routes, but on very dense
      // capacity-split chains they can leave a bare T the audit
      // rejects; retry margin-only routing rather than refusing.
      var oi = {}; for (var ki in opts) oi[ki] = opts[ki];
      oi._noInterior = true; delete oi._dl; oi.budgetMs = opts.budgetMs || 3000;
      var altI = layoutMain(sol, oi);
      if (altI && !altI.fail.length) return altI;
    }
    if (res && res.fail.length && opts.beltClip && !opts._noPair) {
      // Paired manifold lanes can make routing harder on some chains;
      // retry clip without pairing rather than refusing a buildable tower.
      var o = {}; for (var k in opts) o[k] = opts[k];
      o._noPair = true; delete o._dl; o.budgetMs = opts.budgetMs || 3000;
      var alt = layoutMain(sol, o);
      if (alt && !alt.fail.length) return alt;
    }
    if (res && res.fail.length && opts._shapeMask && !opts.single && !opts._shapeProbe) {
      // nearest larger footing that holds the shape, honestly labelled
      for (var grow = 2; grow <= 16; grow += 2) {
        var og2 = {}; for (var kg2 in opts) og2[kg2] = opts[kg2];
        og2.W = opts.W + grow; og2.L = opts.L + grow; og2._shapeProbe = true;
        delete og2._shapeMask; delete og2._dl; og2.budgetMs = 2500;
        var rp = layout(sol, og2);
        if (rp && !rp.fail.length) { res.shapeSug = { W: og2.W, L: og2.L }; break; }
      }
    }
    return res;
  }
  function layoutMain(sol, opts) {
    var res = layoutInner(sol, opts);
    if (!res || res.fail.length || !res.floors.length) return res;
    // Between-floors: trunk belts (band col/cross) live in the routing
    // layer under the plate, NOT on the machine floor. Tag them in the
    // data so drawing/counts/tests can prove on vs off differs.
    res.oreTop = opts.oreTop === true;
    res.betweenBeltCount = 0; res.betweenBeltLength = 0;
    res.floors.forEach(function (f) { f.els.forEach(function (e) {
      if (e.t === 'belt' && (e.band === 'col' || e.band === 'cross')) {
        e.layer = opts.betweenFloors ? 'between' : 'floor';
        if (e.layer === 'between') { res.betweenBeltCount++;
          for (var pi = 0; pi + 1 < e.pts.length; pi++)
            res.betweenBeltLength += Math.hypot(e.pts[pi+1][0]-e.pts[pi][0], e.pts[pi+1][1]-e.pts[pi][1]); }
      } }); });
    if (opts._shapeMask && !res.shape) res.shape = opts._shapeMask;
    res.audit = auditLayout(res);
    if (res.audit.collisions === 0 && res.audit.orphans === 0 && res.audit.dangling === 0 &&
        !res.audit.overCap && !res.audit.bareT && !res.audit.unnecessaryJunctions && !res.audit.outsideShape && (res.maxStack || 0) <= MAXSTACK) {
      res.routingGap = opts.betweenFloors ? 4 : 0; // assumed 4 m routing layer between floors (belt + splitter clearance)
      res.totalHeight = res.floors.reduce(function (a, f) { return a + f.H; }, 0) +
        Math.max(0, res.floors.length - 1) * res.routingGap;
      return res;
    }
    if (!res.band && !opts._bandFallback) {
      var o = {}; for (var k in opts) o[k] = opts[k]; o._bandFallback = true;
      var alt = bandLayout(sol, o);
      if (alt && (alt.maxStack || 0) <= MAXSTACK) return alt;
    }
    return { floors: [], Wm: res.Wm, Lm: res.Lm, warn: res.warn || [], shape: res.shape || opts._shapeMask || null,
      fail: ['No collision-free, within-capacity routing found on this footprint (' + res.audit.collisions +
        ' belt collisions, ' + res.audit.orphans + ' disconnected junctions, ' + (res.audit.bareT || 0) + ' bare T-junctions, ' + (res.audit.overCap || 0) +
        ' over-capacity belts/lifts). Try a wider/deeper footing or a higher belt/pipe tier' + (opts.beltClip ? '.' : ', or allow belt clipping for compact puzzle-fit routing.')],
      need: res.need || { W: opts.W, L: opts.L }, beltLength: 0, stackedLength: 0,
      stackedPoles: 0, stackedSegments: 0, audit: res.audit };
  }
  // Nearest footing (never smaller) that fits on ONE platform, for
  // Single Floor infeasibility. No footprint cap; time-bounded search.
  function suggestFootprint(sol, opts) {
    var t0 = Date.now(), seen = {}, full = 0;
    // rough area the chain needs on one platform (machines + lanes +
    // aisles); candidates far below it cannot fit, skip them cheaply
    var needArea = 0;
    sol.steps.forEach(function (stc) { var bc = B[stc.machine].s;
      needArea += stc.count * (bc.w + 4) * (bc.l + 16 + (stc.ins.length + stc.outs.length) * LANE); });
    needArea = needArea / 64 * 1.0;
    var maxBound = Math.max(opts.W, opts.L) * 4 + 20;
    for (var bound = Math.max(opts.W, opts.L) + 1; bound <= maxBound; bound = Math.min(maxBound, bound * 2 + 1)) {
      var c = [];
      for (var W = opts.W; W <= bound; W++) for (var L = opts.L; L <= bound; L++) {
        if ((W === opts.W && L === opts.L) || seen[W + 'x' + L]) continue;
        seen[W + 'x' + L] = 1; c.push([W, L]);
      }
      c.sort(function (a, b) { return a[0] * a[1] - b[0] * b[1] || Math.min(b[0], b[1]) - Math.min(a[0], a[1]); });
      c = c.filter(function (cd) { return cd[0] * cd[1] >= needArea; });
      // coarse ladder: nearest-area exactness is not worth freezing for
      var ladder = [], lastArea = 0;
      c.forEach(function (cd) { var ar = cd[0] * cd[1];
        if (!ladder.length || ar >= lastArea * 1.25) { ladder.push(cd); lastArea = ar; } });
      c = ladder;
      for (var i = 0; i < c.length; i++) {
        if (Date.now() - t0 > 2400 || full >= 400) return null;
        // cheap capacity prefilter (optimistic: smallest margins, up to
        // 4 columns) so hopeless footings never burn a full layout
        var innerWc = c[i][0] * 8 - 16, fits = false;
        for (var colsC = 1; colsC <= 6 && !fits; colsC++) {
          if (colsC > 1 && innerWc / colsC < 20) break;
          var estC = 0;
          sol.steps.forEach(function (stc) {
            var bc = B[stc.machine].s;
            var nc = Math.max(1, Math.min(Math.floor((innerWc / colsC + 2) / (bc.w + 2)), capChunk(stc, opts)));
            estC += chunkRanges(stc, opts, nc).length * ((stc.ins.length + stc.outs.length) * LANE + bc.l + 8);
          });
          if (estC / colsC <= c[i][1] * 8 - 1) fits = true;
        }
        if (!fits) continue;
        var o = {}; for (var k in opts) o[k] = opts[k]; o.W = c[i][0]; o.L = c[i][1]; o.single = true; delete o.spanCap;
        o._suggest = true; delete o._dl;
        o.budgetMs = Math.min(800, Math.max(200, 2400 - (Date.now() - t0)));
        var r = layout(sol, o); full++; // full audit gate: never suggest an over-cap/colliding footing
        if (!r.fail.length && r.floors.length === 1) return { W: o.W, L: o.L, floors: 1 };
      }
      if (bound >= maxBound) break;
    }
    return null;
  }
  // Detect belts of different items sharing the same corridor (collinear
  // overlap). Those runs ride stacked conveyor poles: each belt stays its own
  // item/lane, never a merged flow. Marks the belts and records, per shared
  // segment, exactly which items share it. Crossings (perpendicular) and
  // same-item overlaps are not stacked-pole runs.
  function annotateStacked(floors) {
    // Elementary-interval audit: each segment lists exactly the items
    // simultaneously sharing that corridor, so segment item count IS the
    // stack height. Hard rule MAXSTACK=2: layout() rejects any plan whose
    // maxStack exceeds it.
    var beltLength = 0, stackedLength = 0, poles = 0, segments = 0, maxStack = 0;
    floors.forEach(function (f, fi) {
      f.stacked = [];
      var belts = f.els.filter(function (e) { return e.t === 'belt' && e.band !== 'stub' && !isFluid(e.item); });
      f.els.forEach(function (e) {
        if (e.t === 'belt') beltLength += Math.hypot(e.pts[1][0] - e.pts[0][0], e.pts[1][1] - e.pts[0][1]);
      });
      var byLine = {};
      belts.forEach(function (bt) {
        var ah = Math.abs(bt.pts[0][1] - bt.pts[1][1]) < 1e-9, av = Math.abs(bt.pts[0][0] - bt.pts[1][0]) < 1e-9;
        if (ah) (byLine['h' + bt.pts[0][1].toFixed(3)] = byLine['h' + bt.pts[0][1].toFixed(3)] || []).push({ bt: bt, horiz: true, coord: bt.pts[0][1], lo: Math.min(bt.pts[0][0], bt.pts[1][0]), hi: Math.max(bt.pts[0][0], bt.pts[1][0]) });
        else if (av) (byLine['v' + bt.pts[0][0].toFixed(3)] = byLine['v' + bt.pts[0][0].toFixed(3)] || []).push({ bt: bt, horiz: false, coord: bt.pts[0][0], lo: Math.min(bt.pts[0][1], bt.pts[1][1]), hi: Math.max(bt.pts[0][1], bt.pts[1][1]) });
      });
      Object.keys(byLine).forEach(function (key) {
        var recs = byLine[key], cuts = [];
        recs.forEach(function (r) { cuts.push(r.lo, r.hi); });
        cuts = uniq(cuts.map(function (v) { return Math.round(v * 1000) / 1000; })).sort(function (a, b) { return a - b; });
        var segs = [];
        for (var ci = 0; ci + 1 < cuts.length; ci++) {
          var lo = cuts[ci], hi = cuts[ci + 1];
          if (hi - lo <= 0.01) continue;
          var mid = (lo + hi) / 2, items = [], bl = [];
          recs.forEach(function (r) { if (mid > r.lo + 1e-9 && mid < r.hi - 1e-9) {
            if (items.indexOf(r.bt.item) < 0) items.push(r.bt.item);
            if (bl.indexOf(r.bt) < 0) bl.push(r.bt); } });
          if (items.length < 2) continue;
          var last = segs[segs.length - 1];
          if (last && Math.abs(last.hi - lo) < 0.011 && last.items.slice().sort().join() === items.slice().sort().join()) last.hi = hi;
          else segs.push({ horiz: recs[0].horiz, coord: recs[0].coord, lo: lo, hi: hi, items: items, belts: bl });
        }
        segs.forEach(function (r) {
          var len = r.hi - r.lo;
          maxStack = Math.max(maxStack, r.items.length);
          var seg = { floor: fi, items: r.items.slice(), length: len, height: r.items.length,
            poles: Math.floor(len / 8) + 1,
            pts: r.horiz ? [[r.lo, r.coord], [r.hi, r.coord]] : [[r.coord, r.lo], [r.coord, r.hi]] };
          f.stacked.push(seg);
          stackedLength += len; poles += seg.poles; segments++;
          r.belts.forEach(function (bt) {
            bt.stacked = true;
            bt.stackItems = bt.stackItems || [];
            r.items.forEach(function (it) { if (bt.stackItems.indexOf(it) < 0) bt.stackItems.push(it); });
          });
        });
      });
    });
    return { beltLength: beltLength, stackedLength: stackedLength, poles: poles, segments: segments, maxStack: maxStack };
  }
  // ---- Collision + connectivity audit over rendered geometry ----
  // Counts, per plan: belt/pipe segments intersecting machine footprints
  // or other junctions, same-height belt-belt overlaps/crossings (marked
  // stacked-pole collinear runs and raised multi-port stub bridges are
  // height-separated and counted separately), orphan splitters/mergers/
  // lifts with no belt on them, and dangling belt ends. A plan is only
  // presented when collisions, orphans and dangling ends are all zero.
  function segRectOf(e) {
    var a = e.pts[0], b = e.pts[1], h = (isFluid(e.item) ? 1.2 : 2) / 2;
    if (Math.abs(a[1] - b[1]) < 1e-9) return { x: Math.min(a[0], b[0]), y: a[1] - h, w: Math.abs(a[0] - b[0]), l: 2 * h };
    return { x: a[0] - h, y: Math.min(a[1], b[1]), w: 2 * h, l: Math.abs(a[1] - b[1]) };
  }
  function rectOverlap(a, b) {
    var ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    var oy = Math.min(a.y + a.l, b.y + b.l) - Math.max(a.y, b.y);
    return ox > 0.01 && oy > 0.01 ? ox * oy : 0;
  }
  function pointOnSeg(px, py, e) {
    var a = e.pts[0], b = e.pts[1];
    var cross = (px - a[0]) * (b[1] - a[1]) - (py - a[1]) * (b[0] - a[0]);
    if (Math.abs(cross) > 1e-6) return false;
    return px >= Math.min(a[0], b[0]) - 1e-6 && px <= Math.max(a[0], b[0]) + 1e-6 &&
           py >= Math.min(a[1], b[1]) - 1e-6 && py <= Math.max(a[1], b[1]) + 1e-6;
  }

  // ---- Bare T-junction audit + physical junction insertion ----
  // In Satisfactory a belt cannot T-join another belt: every fork needs
  // a splitter, every join a merger (pipeline junction for fluids),
  // physically placed 4x4 m at the branch point. A branch point is a
  // point where >=3 belt arms of one item meet (endpoint touching a
  // trunk, network tree branch, lane tapping a column, lift landing).
  // Degree 3-4 fits one splitter (1 in, 3 out) / merger (3 in, 1 out);
  // degree >4 needs a cascade and is counted bare so the plan retries.
  function branchPoints(f) {
    var belts = f.els.filter(function (e) { return e.t === 'belt'; });
    var juncAt = {}, juncByItem = {}, liftByItem = {};
    f.els.forEach(function (e) {
      if (e.t === 'split' || e.t === 'merge') {
        var k = e.item + '|' + (e.x + e.w / 2).toFixed(2) + ',' + (e.y + e.l / 2).toFixed(2);
        (juncAt[k] = juncAt[k] || []).push(e.t);
        (juncByItem[e.item] = juncByItem[e.item] || []).push(e);
      }
      if (e.t === 'lift') (liftByItem[e.item] = liftByItem[e.item] || []).push(e);
    });
    var byItem = {};
    belts.forEach(function (b) {
      var rec = byItem[b.item] = byItem[b.item] || { h: {}, v: {}, cand: {} };
      var horiz = Math.abs(b.pts[0][1] - b.pts[1][1]) < 1e-9;
      var map = horiz ? rec.h : rec.v;
      var coord = (horiz ? b.pts[0][1] : b.pts[0][0]).toFixed(2);
      (map[coord] = map[coord] || []).push(b);
      b.pts.forEach(function (pt) { rec.cand[pt[0].toFixed(2) + ',' + pt[1].toFixed(2)] = pt; });
    });
    var out = [];
    Object.keys(byItem).forEach(function (item) {
      var rec = byItem[item];
      Object.keys(rec.v).forEach(function (xk) {
        rec.v[xk].forEach(function (v) {
          var x = v.pts[0][0], ylo = Math.min(v.pts[0][1], v.pts[1][1]), yhi = Math.max(v.pts[0][1], v.pts[1][1]);
          Object.keys(rec.h).forEach(function (yk) {
            var y = +yk;
            if (y < ylo - 1e-6 || y > yhi + 1e-6) return;
            rec.h[yk].forEach(function (h) {
              if (x >= Math.min(h.pts[0][0], h.pts[1][0]) - 1e-6 && x <= Math.max(h.pts[0][0], h.pts[1][0]) + 1e-6)
                rec.cand[x.toFixed(2) + ',' + y.toFixed(2)] = [x, y];
            });
          });
        });
      });
      Object.keys(rec.cand).forEach(function (k) {
        var pt = rec.cand[k], px = pt[0], py = pt[1], dirs = {}, arms = [];
        (rec.h[py.toFixed(2)] || []).forEach(function (b) {
          if (px < Math.min(b.pts[0][0], b.pts[1][0]) - 1e-6 || px > Math.max(b.pts[0][0], b.pts[1][0]) + 1e-6) return;
          if (px > Math.min(b.pts[0][0], b.pts[1][0]) + 1e-6) dirs.W = 1;
          if (px < Math.max(b.pts[0][0], b.pts[1][0]) - 1e-6) dirs.E = 1;
          arms.push(b);
        });
        (rec.v[px.toFixed(2)] || []).forEach(function (b) {
          if (py < Math.min(b.pts[0][1], b.pts[1][1]) - 1e-6 || py > Math.max(b.pts[0][1], b.pts[1][1]) + 1e-6) return;
          if (py > Math.min(b.pts[0][1], b.pts[1][1]) + 1e-6) dirs.N = 1;
          if (py < Math.max(b.pts[0][1], b.pts[1][1]) - 1e-6) dirs.S = 1;
          arms.push(b);
        });
        var dl = Object.keys(dirs);
        var endpointArms = arms.filter(function (b) {
          return (Math.abs(b.pts[0][0] - px) < 1e-6 && Math.abs(b.pts[0][1] - py) < 1e-6) ||
                 (Math.abs(b.pts[1][0] - px) < 1e-6 && Math.abs(b.pts[1][1] - py) < 1e-6);
        });
        var throughArms = arms.filter(function (b) { return endpointArms.indexOf(b) < 0; });
        if (dl.length < 3 && !(endpointArms.length && throughArms.length)) return;
        if (!endpointArms.length) return; // interior crossing: raised, marked separately
        // Flow accounting per direction arm (overlapping collinear
        // segments are one arm). Producer routes run terminal->network,
        // consumer routes are drawn terminal->network but flow back;
        // flowRev records that at creation.
        var dirFlow = {};
        arms.forEach(function (b) {
          var horiz = Math.abs(b.pts[0][1] - b.pts[1][1]) < 1e-9;
          var atStart = Math.abs(b.pts[0][0] - px) < 1e-6 && Math.abs(b.pts[0][1] - py) < 1e-6;
          var atEnd = Math.abs(b.pts[1][0] - px) < 1e-6 && Math.abs(b.pts[1][1] - py) < 1e-6;
          var segDirs = [];
          if (horiz) {
            if (px > Math.min(b.pts[0][0], b.pts[1][0]) + 1e-6) segDirs.push('W');
            if (px < Math.max(b.pts[0][0], b.pts[1][0]) - 1e-6) segDirs.push('E');
          } else {
            if (py > Math.min(b.pts[0][1], b.pts[1][1]) + 1e-6) segDirs.push('N');
            if (py < Math.max(b.pts[0][1], b.pts[1][1]) - 1e-6) segDirs.push('S');
          }
          segDirs.forEach(function (dir) {
            var flow = null; // 'in' = flows into point, 'out' = flows out
            if (b.flowRev !== undefined) {
              // flow vector along segment
              var fx = (b.pts[1][0] - b.pts[0][0]) * (b.flowRev ? -1 : 1);
              var fy = (b.pts[1][1] - b.pts[0][1]) * (b.flowRev ? -1 : 1);
              var armVec = dir === 'W' ? [-1, 0] : dir === 'E' ? [1, 0] : dir === 'N' ? [0, -1] : [0, 1];
              flow = (fx * armVec[0] + fy * armVec[1] > 0) ? 'out' : 'in';
            }
            if (!dirFlow[dir] || (dirFlow[dir] === 'unknown' && flow)) dirFlow[dir] = flow || 'unknown';
            else if (flow && dirFlow[dir] !== flow) dirFlow[dir] = 'unknown';
          });
        });
        var inN = 0, outN = 0, unkN = 0;
        Object.keys(dirFlow).forEach(function (dir) {
          if (dirFlow[dir] === 'in') inN++;
          else if (dirFlow[dir] === 'out') outN++;
          else unkN++;
        });
        var canSplit = inN <= 1 && inN + unkN >= 1 && outN + (unkN - Math.max(0, 1 - inN)) >= 2 &&
          outN + unkN - Math.max(0, 1 - inN) <= 3 && inN + outN + unkN >= 3;
        var canMerge = outN <= 1 && outN + unkN >= 1 && inN + (unkN - Math.max(0, 1 - outN)) >= 2 &&
          inN + unkN - Math.max(0, 1 - outN) <= 3 && inN + outN + unkN >= 3;
        var required = null;
        if (canSplit && !canMerge) required = 'split';
        else if (canMerge && !canSplit) required = 'merge';
        else if (canSplit && canMerge) {
          var ex0 = juncAt[item + '|' + px.toFixed(2) + ',' + py.toFixed(2)] || [];
          if (ex0.length) required = ex0[0];
          else if (arms.some(function (b) { return b.band === 'in' || b.kind === 'in'; })) required = 'split';
          else required = 'merge';
        } else if (isFluid(item) && inN + outN + unkN >= 3 && inN + outN + unkN <= 4) required = 'split';
        var existing = juncAt[item + '|' + px.toFixed(2) + ',' + py.toFixed(2)] || [];
        // Staggered junction: centre offset along the manifold, body
        // still contains the branch point — that covers the fork.
        var insideBody = (liftByItem[item] || []).some(function (e) {
          return px >= e.x - 1e-6 && px <= e.x + e.w + 1e-6 && py >= e.y - 1e-6 && py <= e.y + e.l + 1e-6;
        }); // belt landing on its lift pad: the lift is the junction
        if (!existing.length) (juncByItem[item] || []).forEach(function (e) {
          if ((e.t === 'split' || e.t === 'merge') && e.item === item &&
              px >= e.x - 1 && px <= e.x + e.w + 1 && py >= e.y - 1 && py <= e.y + e.l + 1) {
            existing.push(e.t); // trunk lands on/against this junction body: it serves the fork, no second body
            if (px >= e.x - 1e-6 && px <= e.x + e.w + 1e-6 && py >= e.y - 1e-6 && py <= e.y + e.l + 1e-6) insideBody = true;
          }
        });
        // A junction body containing the point serves it even when a
        // second branch point 0.5 m away inside the same body needs
        // the opposite type (trunk drop beside a stub tap): one
        // physical splitter/merger covers both, and the body is
        // retyped/pruned by unnecessaryJunctions if it serves none.
        var juncInside = (juncByItem[item] || []).some(function (e) {
          return px >= e.x - 1e-6 && px <= e.x + e.w + 1e-6 &&
                 py >= e.y - 1e-6 && py <= e.y + e.l + 1e-6;
        });
        out.push({ x: px, y: py, item: item, dirs: dl, inN: inN, outN: outN,
          required: required,
          covered: !!required && dl.length <= 4 &&
            (insideBody || juncInside || (isFluid(item) ? existing.length > 0 : existing.indexOf(required) >= 0)) });
      });
    });
    return out;
  }
  // A junction body earns its place only at a real fork/join: a
  // splitter needs >=2 outputs, a merger >=2 inputs, a pipeline
  // junction >=3 arms. Lane-end bodies (one stub turning into a lane,
  // a plain bend) split/merge nothing and must not be drawn or
  // counted. A junction is necessary iff it is the body covering a
  // branch point of its item (right type; fluids any), and no lift
  // pad already serves that point. Duplicates covering one point:
  // nearest body wins, the rest are unnecessary.
  function unnecessaryJunctions(f) {
    var juncs = f.els.filter(function (e) { return e.t === 'split' || e.t === 'merge'; });
    if (!juncs.length) return [];
    var lifts = f.els.filter(function (e) { return e.t === 'lift'; });
    var needed = {};
    branchPoints(f).forEach(function (bp) {
      if (!bp.required || bp.dirs.length > 4) return;
      var liftServes = lifts.some(function (e) {
        return e.item === bp.item && bp.x >= e.x - 1e-6 && bp.x <= e.x + e.w + 1e-6 &&
               bp.y >= e.y - 1e-6 && bp.y <= e.y + e.l + 1e-6;
      });
      if (liftServes) return; // the lift pad is the junction
      var best = null, bestD = 1e18;
      juncs.forEach(function (e) {
        if (e.item !== bp.item) return;
        if (!isFluid(bp.item) && e.t !== bp.required) return; // wrong type does nothing here
        if (bp.x < e.x - 1 || bp.x > e.x + e.w + 1 || bp.y < e.y - 1 || bp.y > e.y + e.l + 1) return;
        var d = Math.hypot(e.x + e.w / 2 - bp.x, e.y + e.l / 2 - bp.y);
        if (d < bestD) { bestD = d; best = e; }
      });
      if (best) needed[juncs.indexOf(best)] = 1;
    });
    return juncs.filter(function (e, i) { return !needed[i]; });
  }
  function pruneUnnecessaryJunctions(floors) {
    var removed = 0;
    floors.forEach(function (f) {
      var bad = unnecessaryJunctions(f);
      if (!bad.length) return;
      removed += bad.length;
      f.els = f.els.filter(function (e) { return bad.indexOf(e) < 0; });
    });
    return removed;
  }
  // Insert a physical splitter/merger (pipeline junction for fluids) at
  // every bare branch point. Type from the arms meeting there: a tap
  // into a consumer lane / machine input is a splitter; a producer
  // lane / machine output joining a trunk is a merger. Final passes
  // (prune=true) also remove junction bodies that split/merge nothing;
  // mid-routing passes keep them as reserved solids until routes settle.
  function insertBranchJunctions(floors, clip, between, prune, mask) {
    var added = [];
    // Prune redundant network legs drawn collinearly on top of an
    // existing same-item belt (terminal already on the trunk line):
    // the overlapping leg is not a fork and needs no junction, but
    // its interior endpoint reads as a bare T.
    floors.forEach(function (f) {
      f.els = f.els.filter(function (e) {
        if (e.t !== 'belt' || e.band !== 'col' || e.parallel) return true; // parallel capacity-split belt: drawn stacked, never pruned
        var a = e.pts[0], b = e.pts[1];
        return !f.els.some(function (o) {
          if (o === e || o.t !== 'belt' || o.item !== e.item) return false;
          var c = o.pts[0], d = o.pts[1];
          var oLen = Math.hypot(d[0] - c[0], d[1] - c[1]), eLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (oLen <= eLen) return false;
          return pointOnSeg(a[0], a[1], o) && pointOnSeg(b[0], b[1], o);
        });
      });
    });
    // Same-item interior-interior crossings ride over on stacked poles
    // (marked), preserving channel separation instead of merging flows.
    floors.forEach(function (f) {
      var belts = f.els.filter(function (e) { return e.t === 'belt'; });
      belts.forEach(function (a) { belts.forEach(function (b) {
        if (a === b || (!(clip || between) && a.item !== b.item)) return; // clip/between: mark every belt-belt crossing
        var aH = Math.abs(a.pts[0][1] - a.pts[1][1]) < 1e-9, bH = Math.abs(b.pts[0][1] - b.pts[1][1]) < 1e-9;
        if (aH === bH) return;
        var h = aH ? a : b, v = aH ? b : a, px = v.pts[0][0], py = h.pts[0][1];
        if (px <= Math.min(h.pts[0][0], h.pts[1][0]) + 1e-6 || px >= Math.max(h.pts[0][0], h.pts[1][0]) - 1e-6) return;
        if (py <= Math.min(v.pts[0][1], v.pts[1][1]) + 1e-6 || py >= Math.max(v.pts[0][1], v.pts[1][1]) - 1e-6) return;
        var exists = f.els.some(function (x) { return x.t === 'crossmark' &&
          Math.abs(x.x + 1 - px) < 1.1 && Math.abs(x.y + 1 - py) < 1.1 && x.item === a.item; });
        if (!exists) f.els.push({ t: 'crossmark', x: px - 1, y: py - 1, w: 2, l: 2,
          item: a.item, other: b.item, step: a.step, lane: 'cross', clip: clip || undefined,
          between: (between && (a.band === 'col' || b.band === 'col')) || undefined });
      }); });
    });
    // Final pass: a lane junction body already sitting on the fork
    // may be the wrong type once true flow directions are known
    // (lane fed from both ends into one stub is a merger, not the
    // splitter drawn at construction). Retype it in place -- same
    // footprint, no overlap -- instead of pruning it and failing to
    // fit a new body in the same crowded spot.
    if (prune) floors.forEach(function (f) {
      var want = {};
      branchPoints(f).forEach(function (bp) {
        if (!bp.required || isFluid(bp.item)) return;
        var bestE = null, bestD = 1e18;
        f.els.forEach(function (e) {
          if ((e.t !== 'split' && e.t !== 'merge') || e.item !== bp.item) return;
          if (bp.x < e.x - 1e-6 || bp.x > e.x + e.w + 1e-6 ||
              bp.y < e.y - 1e-6 || bp.y > e.y + e.l + 1e-6) return;
          var d = Math.hypot(e.x + e.w / 2 - bp.x, e.y + e.l / 2 - bp.y);
          if (d < bestD) { bestD = d; bestE = e; }
        });
        if (bestE) {
          var k = f.els.indexOf(bestE);
          if (want[k] && want[k] !== bp.required) want[k] = 'conflict';
          else want[k] = bp.required;
        }
      });
      Object.keys(want).forEach(function (k) {
        if (want[k] !== 'conflict') f.els[+k].t = want[k];
      });
    });
    floors.forEach(function (f) {
      branchPoints(f).forEach(function (bp) {
        if (bp.covered || !bp.required || bp.dirs.length > 4) return;
        var arms = f.els.filter(function (e) { return e.t === 'belt' && e.item === bp.item &&
          pointOnSeg(bp.x, bp.y, e); });
        var isSplit = bp.required === 'split';
        var rate = 0, step = 0;
        arms.forEach(function (e) { if ((e.rate || 0) >= rate) { rate = e.rate || 0; step = e.step; } });
        // Stagger the junction body if centred placement overlaps a
        // solid or the plate edge: centre may offset up to 2 m (branch
        // point stays inside the body, like paired-lane stagger).
        var jeRect = null;
        var offs = [[0,0],[2,0],[-2,0],[0,2],[0,-2],[2,2],[2,-2],[-2,2],[-2,-2],[1,0],[-1,0],[0,1],[0,-1],[3,0],[-3,0],[0,3],[0,-3],[3,3],[3,-3],[-3,3],[-3,-3]]; // up to 3 m stagger: branch point still against the body (covered tolerance), bodies never overlap
        for (var oi2 = 0; oi2 < offs.length; oi2++) {
          var candR = { x: bp.x - 2 + offs[oi2][0], y: bp.y - 2 + offs[oi2][1], w: 4, l: 4 };
          if (candR.x < 0 || candR.y < 0) continue;
          if (mask && rectOutsideShape(mask, candR.x, candR.y, 4, 4)) continue;
          if (f.els.some(function (e) { return e.t !== 'belt' && e.t !== 'crossmark' &&
            !(between && e.t === 'machine' && arms.some(function (a2) { return a2.band === 'col'; })) &&
            rectOverlap(candR, e); })) continue;
          jeRect = candR; break;
        }
        if (!jeRect) return;
        var je = { t: isFluid(bp.item) ? 'split' : (isSplit ? 'split' : 'merge'),
          x: jeRect.x, y: jeRect.y, w: 4, l: 4, item: bp.item, step: step,
          lane: 'junc-' + bp.x + '-' + bp.y, rate: rate, branch: true,
          pipeJunction: isFluid(bp.item) || undefined };
        f.els.push(je); added.push(je);
        // A parallel belt clipping the junction body's edge rides over
        // it on stacked poles (height-separated, marked like a raised
        // belt crossing); a belt through the centre is not exempted.
        f.els.slice().forEach(function (e) {
          if (e.t !== 'belt' || e.item === je.item) return;
          if (!rectOverlap(segRectOf(e), je)) return;
          if (pointOnSeg(bp.x, bp.y, e)) return;
          var exists = f.els.some(function (x) { return x.t === 'crossmark' &&
            Math.abs(x.x + 1 - bp.x) < 1.1 && Math.abs(x.y + 1 - bp.y) < 1.1 && x.other === e.item; });
          if (!exists) f.els.push({ t: 'crossmark', x: bp.x - 1, y: bp.y - 1, w: 2, l: 2,
            item: je.item, other: e.item, step: step, lane: 'cross', clip: clip || undefined, between: between || undefined });
        });
      });
    });
    if (prune && pruneUnnecessaryJunctions(floors)) {
      // A wrong-type body covering a fork suppressed insertion above,
      // then got pruned: re-run insertion so the correct splitter/
      // merger lands in the freed space instead of a bare T, then
      // prune again (inserted bodies are at real branch points, so
      // this settles in one extra pass).
      insertBranchJunctions(floors, clip, between, false, mask);
      pruneUnnecessaryJunctions(floors);
    }
    return added;
  }
  // ---- Flow conservation: every belt segment carries its actual flow ----
  // Belt rates were manifold/group totals copied onto every branch leg
  // and lane span, so two 154/min branches merging into a 309/min
  // trunk both read 309 (and a 463/min ore branch at 3:1 read as
  // 309/min ingot out). Recompute from the injections that are known
  // exactly: machine stub rates (recipe x clock) and lift net rates.
  // Subdivide each belt at every branch point, build the per-item
  // graph, and solve edge flows on a spanning tree (subtree injection
  // sums). Parallel overlapping edges share the total by their
  // original rate weights. Junction bodies then read the total
  // through their fork/join (largest arm), not one machine's share.
  function assignFlowRates(floors, opts) {
    floors.forEach(function (f) {
      var belts = f.els.filter(function (e) { return e.t === 'belt'; });
      if (!belts.length) return;
      var byItem = {};
      belts.forEach(function (b) { (byItem[b.item] = byItem[b.item] || []).push(b); });
      var newBelts = [];
      Object.keys(byItem).forEach(function (item) {
        var bs = byItem[item], nodes = {}, edges = [];
        function node(x, y) {
          var k = x.toFixed(2) + ',' + y.toFixed(2);
          if (!nodes[k]) nodes[k] = { x: x, y: y, inj: 0, adj: [] };
          return nodes[k];
        }
        var lifts = f.els.filter(function (e) { return e.t === 'lift' && e.item === item; });
        bs.forEach(function (b) {
          var a = b.pts[0], c = b.pts[1], horiz = Math.abs(a[1] - c[1]) < 1e-9;
          var pts = [a, c];
          function addPt(p) {
            var cr = (p[0] - a[0]) * (c[1] - a[1]) - (p[1] - a[1]) * (c[0] - a[0]);
            if (Math.abs(cr) < 1e-6 &&
                p[0] >= Math.min(a[0], c[0]) - 1e-6 && p[0] <= Math.max(a[0], c[0]) + 1e-6 &&
                p[1] >= Math.min(a[1], c[1]) - 1e-6 && p[1] <= Math.max(a[1], c[1]) + 1e-6) pts.push(p);
          }
          bs.forEach(function (o) { if (o !== b) o.pts.forEach(addPt); });
          lifts.forEach(function (e) { addPt([e.x + e.w / 2, e.y + e.l / 2]); });
          var seenPt = {}, uniq = [];
          pts.forEach(function (p) {
            var k = p[0].toFixed(2) + ',' + p[1].toFixed(2);
            if (!seenPt[k]) { seenPt[k] = 1; uniq.push(p); }
          });
          uniq.sort(function (p, q) { return horiz ? p[0] - q[0] : p[1] - q[1]; });
          for (var i = 0; i + 1 < uniq.length; i++) {
            if (Math.hypot(uniq[i + 1][0] - uniq[i][0], uniq[i + 1][1] - uniq[i][1]) < 1e-6) continue;
            var e = { b: b, u: node(uniq[i][0], uniq[i][1]), v: node(uniq[i + 1][0], uniq[i + 1][1]),
              flow: 0, orig: b.rate || 0 };
            edges.push(e); e.u.adj.push(e); e.v.adj.push(e);
          }
        });
        // Injections: machine stubs (exact per-machine rate) and lifts.
        bs.forEach(function (b) {
          if (b.band !== 'stub') return;
          var mp = null;
          f.els.forEach(function (m) {
            if (m.t !== 'machine' || m.step !== b.step) return;
            b.pts.forEach(function (p) {
              if (p[0] >= m.x - 0.01 && p[0] <= m.x + m.w + 0.01 &&
                  p[1] >= m.y - 0.01 && p[1] <= m.y + m.l + 0.01) mp = p;
            });
          });
          if (!mp) mp = b.pts[1];
          node(mp[0], mp[1]).inj += (b.kind === 'out' ? b.rate : -b.rate);
        });
        lifts.forEach(function (e) {
          var net = e.net !== undefined ? e.net :
            e.dir === 'in' ? e.rate : e.dir === 'out' ? -e.rate : 0;
          if (net) node(e.x + e.w / 2, e.y + e.l / 2).inj += net;
        });
        // Spanning-tree flow per component (subtree injection sums).
        var seen = {};
        Object.keys(nodes).forEach(function (k) {
          var root = nodes[k];
          if (seen[k] || !root.adj.length) return;
          var order = [], parent = {}, stack = [root];
          seen[k] = 1; parent[k] = null;
          while (stack.length) {
            var u = stack.pop(); order.push(u);
            u.adj.forEach(function (e) {
              var v = e.u === u ? e.v : e.u, vk = v.x.toFixed(2) + ',' + v.y.toFixed(2);
              if (!seen[vk]) { seen[vk] = 1; parent[vk] = { e: e, from: u }; stack.push(v); }
            });
          }
          var sub = {};
          order.forEach(function (u) { sub[u.x.toFixed(2) + ',' + u.y.toFixed(2)] = u.inj; });
          for (var oi = order.length - 1; oi >= 0; oi--) {
            var u2 = order[oi], uk = u2.x.toFixed(2) + ',' + u2.y.toFixed(2), p = parent[uk];
            if (p) {
              // flow from u2 toward its parent = subtree net injection
              p.e.flow = (p.e.u === u2) ? sub[uk] : -sub[uk];
              var fk = p.from.x.toFixed(2) + ',' + p.from.y.toFixed(2);
              sub[fk] += sub[uk];
            }
          }
        });
        // Parallel edges between the same nodes (stacked/overlapping
        // channels) share the total by original rate weight instead
        // of one carrying all and the rest reading zero.
        var par = {};
        edges.forEach(function (e) {
          var a = e.u.x.toFixed(2) + ',' + e.u.y.toFixed(2), b2 = e.v.x.toFixed(2) + ',' + e.v.y.toFixed(2);
          var k = a < b2 ? a + '|' + b2 : b2 + '|' + a;
          (par[k] = par[k] || []).push(e);
        });
        Object.keys(par).forEach(function (k) {
          var g = par[k];
          if (g.length < 2) return;
          var total = g.reduce(function (n, e) {
            var a = e.u.x.toFixed(2) + ',' + e.u.y.toFixed(2), b2 = e.v.x.toFixed(2) + ',' + e.v.y.toFixed(2);
            return n + ((a < b2) ? e.flow : -e.flow);
          }, 0);
          var wsum = g.reduce(function (n, e) { return n + Math.max(0, e.orig); }, 0);
          g.forEach(function (e) {
            var a = e.u.x.toFixed(2) + ',' + e.u.y.toFixed(2), b2 = e.v.x.toFixed(2) + ',' + e.v.y.toFixed(2);
            var share = wsum > 0 ? Math.max(0, e.orig) / wsum : 1 / g.length;
            e.flow = ((a < b2) ? 1 : -1) * total * share;
          });
        });
        // Cycle redistribution: spanning-tree flow can concentrate
        // two parallel channels onto one shared segment (1000/min
        // through a 780 belt) where the drawn geometry has another
        // path. Shift the excess around any alternative route with
        // spare capacity; only a segment with no alternative keeps
        // its over-capacity flow and fails the audit honestly.
        var capE = opts ? capOf(opts, item) : Infinity;
        for (var iter = 0; iter < 200; iter++) {
          var over = null;
          edges.forEach(function (e) {
            if (Math.abs(e.flow) > capE + 1e-6 && (!over || Math.abs(e.flow) > Math.abs(over.flow))) over = e;
          });
          if (!over) break;
          var excess = Math.abs(over.flow) - capE;
          var from = over.flow > 0 ? over.v : over.u, to = over.flow > 0 ? over.u : over.v;
          var prev = {}, seenN = {}, queue = [from];
          seenN[from.x.toFixed(2) + ',' + from.y.toFixed(2)] = 1;
          while (queue.length) {
            var cur = queue.shift();
            if (cur === to) break;
            cur.adj.forEach(function (e) {
              if (e === over) return;
              var nxt = e.u === cur ? e.v : e.u;
              var nk = nxt.x.toFixed(2) + ',' + nxt.y.toFixed(2);
              if (seenN[nk]) return;
              var ft = e.u === cur ? e.flow : -e.flow;
              if (capE - ft <= 1e-9) return; // no spare capacity this way
              seenN[nk] = 1; prev[nk] = { e: e, from: cur }; queue.push(nxt);
            });
          }
          var tk = to.x.toFixed(2) + ',' + to.y.toFixed(2);
          if (!prev[tk]) { if (opts && opts.dbg) console.log('flow overcap no alt', iname(item), Math.round(over.flow), '/', capE, over.b.band, over.b.lane, over.b.chan, JSON.stringify([[over.u.x,over.u.y],[over.v.x,over.v.y]])); break; } // no alternative route: genuine over-capacity
          var delta = excess, path = [], node2 = to;
          while (node2 !== from) {
            var pr = prev[node2.x.toFixed(2) + ',' + node2.y.toFixed(2)];
            path.push(pr);
            var ft2 = pr.e.u === pr.from ? pr.e.flow : -pr.e.flow;
            delta = Math.min(delta, capE - ft2);
            node2 = pr.from;
          }
          if (delta <= 1e-9) break;
          over.flow -= (over.flow > 0 ? delta : -delta);
          path.forEach(function (pr) {
            pr.e.flow += (pr.e.u === pr.from ? delta : -delta);
          });
        }
        edges.forEach(function (e) {
          // A segment whose true flow exceeds belt capacity (two
          // channels sharing one corridor with no alternative route)
          // is drawn as parallel belts on stacked poles, each within
          // capacity and marked as such -- capacity splitting, not a
          // red belt. Stack height is still gated at 2 by the audit.
          var nPar = capE === Infinity ? 1 : Math.max(1, Math.ceil(Math.abs(e.flow) / capE - 1e-9));
          for (var pi = 0; pi < nPar; pi++) {
            var nb = {};
            Object.keys(e.b).forEach(function (kk) { nb[kk] = e.b[kk]; });
            nb.pts = [[e.u.x, e.u.y], [e.v.x, e.v.y]];
            nb.rate = Math.abs(e.flow) / nPar;
            nb.flowRev = e.flow < 0; // flow runs v -> u, against pts order
            if (nPar > 1) nb.parallel = true;
            newBelts.push(nb);
          }
        });
      });
      f.els = f.els.filter(function (e) { return e.t !== 'belt'; }).concat(newBelts);
      // Junction throughput = largest arm at its fork/join.
      var bps = branchPoints(f);
      f.els.forEach(function (e) {
        if (e.t !== 'split' && e.t !== 'merge') return;
        var cx = e.x + e.w / 2, cy = e.y + e.l / 2, best = null, bestD = 1e18;
        bps.forEach(function (bp) {
          if (bp.item !== e.item) return;
          var d = Math.hypot(bp.x - cx, bp.y - cy);
          if (d < bestD) { bestD = d; best = bp; }
        });
        if (!best || bestD > 4) return;
        var mx = 0;
        f.els.forEach(function (b) {
          if (b.t === 'belt' && b.item === e.item && pointOnSeg(best.x, best.y, b))
            mx = Math.max(mx, b.rate || 0);
        });
        if (mx > 0) e.rate = mx;
      });
    });
  }
  function auditLayout(res) {
    var out = { beltMachine: 0, beltSolid: 0, beltBelt: 0, bridges: 0, raisedCrossings: 0, stackedPairs: 0,
      clippedCrossings: 0, clippedSolids: 0, betweenCrossings: 0, betweenSolids: 0,
      orphans: 0, dangling: 0, collisions: 0, overCap: 0, outOfBounds: 0, outsideShape: 0, solidOverlap: 0, junctionOverlap: 0, bareT: 0, unnecessaryJunctions: 0, rateViol: 0, examples: [] };
    var clip = !!(res && res.beltClip); // belt clipping: belt-belt / belt-junction clipping allowed + marked, machines never
    var between = !!(res && res.betweenFloors); // between-floors: network trunks pass under floor plate, marked
    if (!res || !res.floors) return out;
    res.floors.forEach(function (f, fi) {
      f.els.forEach(function (e) {
        if ((e.t === 'belt' || e.t === 'lift' || e.t === 'split' || e.t === 'merge') && e.pct > 1 + 1e-9) {
          out.overCap++;
          if (out.examples.length < 10) out.examples.push('F' + (fi + 1) + ' ' + iname(e.item) + ' over capacity ' + Math.round(e.rate) + '/' + e.cap);
        }
      });
      var belts = f.els.filter(function (e) { return e.t === 'belt'; });
      var solids = f.els.filter(function (e) { return e.t !== 'belt' && e.t !== 'crossmark'; });
      var rects = belts.map(segRectOf);
      // everything inside the plate at true width, solids never overlapping
      solids.forEach(function (o) {
        if (res.shape && rectOutsideShape(res.shape, o.x, o.y, o.w, o.l)) {
          out.outsideShape++; out.outOfBounds++;
          if (out.examples.length < 10) out.examples.push('F' + (fi + 1) + ' ' + o.t + ' ' + iname(o.item) + ' outside ' + res.shape.name + ' shape');
        }
        if (o.x < -1e-6 || o.y < -1e-6 || o.x + o.w > res.Wm + 1e-6 || o.y + o.l > res.Lm + 1e-6) {
          out.outOfBounds++;
          if (out.examples.length < 10) out.examples.push('F' + (fi + 1) + ' ' + o.t + ' ' + iname(o.item) + ' outside plate');
        }
      });
      rects.forEach(function (r, bi) {
        if (res.shape && rectOutsideShape(res.shape, r.x, r.y, r.w, r.l)) {
          out.outsideShape++; out.outOfBounds++;
          if (out.examples.length < 10) out.examples.push('F' + (fi + 1) + ' ' + iname(belts[bi].item) + ' belt outside ' + res.shape.name + ' shape');
        }
        if (r.x < -1e-6 || r.y < -1e-6 || r.x + r.w > res.Wm + 1e-6 || r.y + r.l > res.Lm + 1e-6) {
          out.outOfBounds++;
          if (out.examples.length < 10) out.examples.push('F' + (fi + 1) + ' ' + iname(belts[bi].item) + ' belt outside plate');
        }
      });
      for (var si = 0; si < solids.length; si++) for (var sj = si + 1; sj < solids.length; sj++) {
        if (!rectOverlap(solids[si], solids[sj])) continue;
        if (between && ((solids[si].branch && solids[sj].t === 'machine') ||
                        (solids[sj].branch && solids[si].t === 'machine'))) continue; // routing-layer junction under plate
        // Belt clipping never exempts solid bodies: splitter/merger/
        // junction/lift/machine overlap is always a collision.
        if (solids[si].t === 'split' || solids[si].t === 'merge' || solids[sj].t === 'split' || solids[sj].t === 'merge') out.junctionOverlap++;
        out.solidOverlap++;
        if (out.examples.length < 10) out.examples.push('F' + (fi + 1) + ' ' + solids[si].t + ' ' + iname(solids[si].item) + ' @' + (solids[si].x+solids[si].w/2) + ',' + (solids[si].y+solids[si].l/2) + ' overlaps ' + solids[sj].t + ' ' + iname(solids[sj].item) + ' @' + (solids[sj].x+solids[sj].w/2) + ',' + (solids[sj].y+solids[sj].l/2));
      }
      belts.forEach(function (bl, bi) {
        solids.forEach(function (o) {
          if (!rectOverlap(rects[bi], o)) return;
          if (o.t === 'machine') {
            if (bl.band === 'stub' && bl.step === o.step) return; // own port stub
            if (between && (bl.band === 'col' || bl.band === 'cross')) { out.betweenMachines = (out.betweenMachines || 0) + 1; return; } // under plate in empty layer, machine is above
            out.beltMachine++;
            if (out.examples.length < 10) out.examples.push('F' + (fi + 1) + ' ' + iname(bl.item) + ' belt under machine');
          } else {
            if (o.item === bl.item && (o.lane === bl.lane || o.t === 'lift' || o.t === 'split' || o.t === 'merge')) return;
            if (o.branch && f.els.some(function (x) { return x.t === 'crossmark' && x.other === bl.item &&
              Math.abs(x.x + 1 - (o.x + o.w / 2)) < 1.1 && Math.abs(x.y + 1 - (o.y + o.l / 2)) < 1.1; })) return;
            if (clip) { out.clippedSolids++; return; } // belt clips through junction/lift body
            if (between && bl.band === 'col') { out.betweenSolids++; return; } // trunk in routing layer under plate
            out.beltSolid++;
            if (out.examples.length < 10) out.examples.push('F' + (fi + 1) + ' ' + iname(bl.item) + ' belt through ' + o.t + ' ' + iname(o.item));
          }
        });
      });
      for (var i = 0; i < belts.length; i++) for (var j = i + 1; j < belts.length; j++) {
        var a = belts[i], b = belts[j];
        if (!rectOverlap(rects[i], rects[j])) continue;
        var aH = Math.abs(a.pts[0][1] - a.pts[1][1]) < 1e-9, bH = Math.abs(b.pts[0][1] - b.pts[1][1]) < 1e-9;
        var collinear = (aH && bH && Math.abs(a.pts[0][1] - b.pts[0][1]) < 0.01) ||
          (!aH && !bH && Math.abs(a.pts[0][0] - b.pts[0][0]) < 0.01);
        if (a.item === b.item) continue; // same item network/trunk
        if (collinear) { out.stackedPairs++; continue; } // stacked poles, height checked by annotateStacked
        var bridge = (a.band === 'stub' && a.bridge && (b.band === 'in' || b.band === 'out')) ||
                     (b.band === 'stub' && b.bridge && (a.band === 'in' || a.band === 'out'));
        if (bridge) { out.bridges++; continue; }
        // raised crossing on stacked poles, marked in the diagram
        var hx = aH ? a : b, vx = aH ? b : a;
        var px = vx.pts[0][0], py = hx.pts[0][1];
        var mark = null;
        f.els.forEach(function (e) { if (e.t === 'crossmark' &&
          Math.abs(e.x + 1 - px) < 1.1 && Math.abs(e.y + 1 - py) < 1.1) mark = e; });
        if (mark && mark.clip) { out.clippedCrossings++; continue; }
        if (between && (a.band === 'col' || b.band === 'col')) { out.betweenCrossings++; continue; }
        if (mark) { out.raisedCrossings++; continue; }
        if (clip) { out.clippedCrossings++; continue; }
        out.beltBelt++;
        if (out.examples.length < 10) out.examples.push('F' + (fi + 1) + ' ' + iname(a.item) + '/' + a.band + ' crosses ' + iname(b.item) + '/' + b.band);
      }
      // connectivity: junctions/lifts must have a belt of their item on them
      solids.forEach(function (o) {
        if (o.t === 'machine') return;
        if (o.t === 'lift' && o.dir === 'pass') return; // shaft passes through this floor
        var cx = o.x + o.w / 2, cy = o.y + o.l / 2;
        var connected = belts.some(function (bl) {
          return bl.item === o.item && (pointOnSeg(cx, cy, bl) || rectOverlap(segRectOf(bl), o) > 0);
        });
        if (!connected) {
          out.orphans++;
          if (out.examples.length < 10) out.examples.push('F' + (fi + 1) + ' orphan ' + o.t + ' ' + iname(o.item) + ' @' + cx + ',' + cy + ' lane=' + o.lane);
        }
      });
      belts.forEach(function (bl) {
        bl.pts.forEach(function (p, pi) {
          if (pi > 0 && pi < bl.pts.length - 1) return;
          var touchBelt = belts.some(function (o) { return o !== bl && pointOnSeg(p[0], p[1], o); });
          var touchSolid = solids.some(function (o) {
            return p[0] >= o.x - 0.01 && p[0] <= o.x + o.w + 0.01 && p[1] >= o.y - 0.01 && p[1] <= o.y + o.l + 0.01;
          });
          var atEdge = p[0] <= WALL + 0.01 || p[1] <= WALL + 0.01 ||
            p[0] >= res.Wm - WALL - 0.01 || p[1] >= res.Lm - WALL - 0.01;
          if (!touchBelt && !touchSolid && !atEdge) {
            out.dangling++;
            if (out.examples.length < 10) out.examples.push('F' + (fi + 1) + ' dangling ' + iname(bl.item) + '/' + bl.band + ' end ' + p[0].toFixed(1) + ',' + p[1].toFixed(1));
          }
        });
      });
    });
    res.floors.forEach(function (f, fi) {
      branchPoints(f).forEach(function (bp) {
        // Flow conservation at every fork/join: arm rates in must
        // sum to arm rates out (lift pad at the point counts as a
        // source/sink by its signed net). Two 309 arms merging into
        // a 309 arm is a violation, however clean the geometry is.
        var armIn = 0, armOut = 0;
        f.els.forEach(function (b) {
          if (b.t !== 'belt' || b.item !== bp.item || !pointOnSeg(bp.x, bp.y, b)) return;
          var horiz = Math.abs(b.pts[0][1] - b.pts[1][1]) < 1e-9;
          var dirs = [];
          if (horiz) {
            if (bp.x > Math.min(b.pts[0][0], b.pts[1][0]) + 1e-6) dirs.push([-1, 0]);
            if (bp.x < Math.max(b.pts[0][0], b.pts[1][0]) - 1e-6) dirs.push([1, 0]);
          } else {
            if (bp.y > Math.min(b.pts[0][1], b.pts[1][1]) + 1e-6) dirs.push([0, -1]);
            if (bp.y < Math.max(b.pts[0][1], b.pts[1][1]) - 1e-6) dirs.push([0, 1]);
          }
          var fx = (b.pts[1][0] - b.pts[0][0]) * (b.flowRev ? -1 : 1);
          var fy = (b.pts[1][1] - b.pts[0][1]) * (b.flowRev ? -1 : 1);
          dirs.forEach(function (d) {
            if (fx * d[0] + fy * d[1] > 0) armOut += b.rate || 0;
            else armIn += b.rate || 0;
          });
        });
        f.els.forEach(function (e) {
          if (e.t !== 'lift' || e.item !== bp.item) return;
          if (bp.x < e.x - 1e-6 || bp.x > e.x + e.w + 1e-6 ||
              bp.y < e.y - 1e-6 || bp.y > e.y + e.l + 1e-6) return;
          var net = e.net !== undefined ? e.net :
            e.dir === 'in' ? e.rate : e.dir === 'out' ? -e.rate : 0;
          if (net > 0) armIn += net; else armOut += -net;
        });
        if (Math.abs(armIn - armOut) > Math.max(0.5, Math.max(armIn, armOut) * 0.01)) {
          out.rateViol++;
          if (out.examples.length < 10) out.examples.push('F' + (fi + 1) + ' ' + iname(bp.item) +
            ' flow ' + Math.round(armIn) + ' in != ' + Math.round(armOut) + ' out @' + bp.x + ',' + bp.y);
        }
        if (!bp.covered) { out.bareT++;
          if (out.examples.length < 10) out.examples.push('F' + (fi + 1) + ' bare T-junction ' + iname(bp.item) + ' @' + bp.x + ',' + bp.y + ' arms=' + bp.dirs.join('')); }
      });
      unnecessaryJunctions(f).forEach(function (e) {
        out.unnecessaryJunctions++;
        if (out.examples.length < 10) out.examples.push('F' + (fi + 1) + ' unnecessary ' + (isFluid(e.item) ? 'pipeline junction' : e.t === 'split' ? 'splitter' : 'merger') + ' ' + iname(e.item) + ' @' + (e.x + e.w / 2) + ',' + (e.y + e.l / 2));
      });
    });
    out.collisions = out.beltMachine + out.beltSolid + out.beltBelt + out.outOfBounds + out.solidOverlap;
    return out;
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
  function validate(f, Wm, Lm, allowStacked, clip, between) {
    var solid = f.els.filter(function (e) { return e.t !== 'belt'; });
    var belts = f.els.filter(function (e) { return e.t === 'belt'; });
    function name(e) { return e.t === 'machine' ? 'machine' : e.t === 'lift' ? iname(e.item) + ' lift' : e.t === 'split' ? iname(e.item) + ' splitter' : iname(e.item) + ' merger'; }
    solid.forEach(function (e) {
      if (e.x < WALL - 1e-6 || e.y < WALL - 1e-6 || e.x + e.w > Wm - WALL + 1e-6 || e.y + e.l > Lm - WALL + 1e-6) { f.issues.push(name(e) + ' hits the wall'); e.bad = true; }
    });
    for (var a = 0; a < solid.length; a++) for (var b = a + 1; b < solid.length; b++)
      if (hit(rectOf(solid[a]), rectOf(solid[b]))) {
        if (clip && solid[a].t !== 'machine' && solid[b].t !== 'machine') continue; // clipped junction bodies
        f.issues.push(name(solid[a]) + ' overlaps ' + name(solid[b])); solid[a].bad = solid[b].bad = true; }
    belts.forEach(function (bl) {
      var r = rectOf(bl);
      solid.forEach(function (o) {
        if (connected(bl, o)) return;
        if (between && (bl.band === 'col' || bl.band === 'cross')) return; // empty routing layer under plate: no machine avoidance
        if (o.t !== 'machine' && clip) return; // belt clips through junction/lift body
        if (hit(r, rectOf(o))) { f.issues.push((isFluid(bl.item) ? 'pipe' : 'belt') + ' (' + iname(bl.item) + ') runs through ' + name(o)); bl.bad = o.bad = true; }
      });
    });
    // belts of different items must not share a column
    belts.forEach(function (b1, i) { belts.forEach(function (b2, j) {
      if (j <= i || b1.item === b2.item || b1.band !== 'col' && b2.band !== 'col') return;
      if (b1.band === 'stub' || b2.band === 'stub') return;
      var collinear = (Math.abs(b1.pts[0][0] - b1.pts[1][0]) < 1e-9 && Math.abs(b2.pts[0][0] - b2.pts[1][0]) < 1e-9 && Math.abs(b1.pts[0][0] - b2.pts[0][0]) < 1e-9) ||
        (Math.abs(b1.pts[0][1] - b1.pts[1][1]) < 1e-9 && Math.abs(b2.pts[0][1] - b2.pts[1][1]) < 1e-9 && Math.abs(b1.pts[0][1] - b2.pts[0][1]) < 1e-9);
      // In the stacked-pole fallback a lane belt may cross over a shared
      // column run at height; that crossing is part of the marked stacked run.
      if (!collinear && allowStacked && (b1.band === 'in' || b1.band === 'out' || b2.band === 'in' || b2.band === 'out')) return;
      if (!collinear && hit(rectOf(b1), rectOf(b2))) { f.issues.push('belts for ' + iname(b1.item) + ' and ' + iname(b2.item) + ' cross in a lift column'); b1.bad = b2.bad = true; }
    }); });
    f.issues = uniq(f.issues);
  }
  // ---- Connected-route highlighting ----
  // Hover must light only the line physically coming into and going
  // out of the hovered element -- never every line carrying the same
  // item. Build a directed flow graph over the drawn elements
  // (producer machine -> output stub -> merger -> output lane ->
  // trunk/lift -> input lane -> splitter -> input stub -> consumer
  // machine) and return ancestors + descendants of the hovered node.
  // A sibling branch merging into the same manifold is neither an
  // ancestor nor a descendant of the hovered branch, so it stays
  // dark; hovering the shared manifold itself lights both branches,
  // because both genuinely feed it. Interior belt crossings
  // (clipping / raised) are NOT connections.
  function routeGraph(res) {
    if (res._routeGraph) return res._routeGraph;
    var nodes = {}, adj = {}, radj = {};
    function key(fi, ei) { return fi + ':' + ei; }
    function addEdge(a, b) {
      if (a === b) return;
      (adj[a] = adj[a] || {})[b] = 1;
      (radj[b] = radj[b] || {})[a] = 1;
    }
    function rank(e, other) {
      if (e.t === 'machine') return other && (other.kind === 'out' || other.out) ? 0 : 8;
      if (e.t === 'belt' && e.band === 'stub') return (e.kind === 'out' || e.out) ? 1 : 7;
      if (e.t === 'merge') return e.branch ? 4 : 2;
      if (e.t === 'split') return e.branch ? 4 : 6;
      if (e.t === 'belt' && e.band === 'out') return 3;
      if (e.t === 'belt' && e.band === 'in') return 5;
      return 4; // col/cross trunks and lifts
    }
    function flowEnds(e) { // [flowStart, flowEnd] or null if unknown
      if (e.t !== 'belt') return null;
      if (e.flowRev !== undefined) return e.flowRev ? [e.pts[1], e.pts[0]] : [e.pts[0], e.pts[1]];
      if (e.band === 'stub') return [e.pts[0], e.pts[1]];
      return null;
    }
    function nearPt(p, q) { return Math.abs(p[0] - q[0]) < 0.51 && Math.abs(p[1] - q[1]) < 0.51; }
    function orient(ka, a, kb, b, pt) {
      var ra = rank(a, b), rb = rank(b, a);
      if (ra < rb) return addEdge(ka, kb);
      if (rb < ra) return addEdge(kb, ka);
      // Equal rank: trunk segments / branch junctions. Orient by
      // where the connection sits along each belt's flow.
      var fa = flowEnds(a), fb = flowEnds(b), aToB = false, bToA = false;
      if (fa && pt) {
        if (nearPt(pt, fa[1])) aToB = true;
        else if (nearPt(pt, fa[0])) bToA = true;
        else { aToB = true; bToA = true; } // through segment at a fork/join
      }
      if (fb && pt) {
        if (nearPt(pt, fb[1])) bToA = true;
        else if (nearPt(pt, fb[0])) aToB = true;
        else { aToB = true; bToA = true; }
      }
      if (!aToB && !bToA) { aToB = true; bToA = true; } // unknown: same trunk chain
      if (aToB) addEdge(ka, kb);
      if (bToA) addEdge(kb, ka);
    }
    function segRectHit(e, o, pad) {
      var r = segRectOf(e);
      return r.x < o.x + o.w + pad && o.x - pad < r.x + r.w &&
             r.y < o.y + o.l + pad && o.y - pad < r.y + r.l;
    }
    function ptInRect(p, o, pad) {
      return p[0] >= o.x - pad && p[0] <= o.x + o.w + pad &&
             p[1] >= o.y - pad && p[1] <= o.y + o.l + pad;
    }
    function distPtSeg(p, e) {
      var a = e.pts[0], b = e.pts[1], dx = b[0] - a[0], dy = b[1] - a[1];
      var len2 = dx * dx + dy * dy;
      var t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
      return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
    }
    res.floors.forEach(function (f, fi) {
      f.els.forEach(function (e, ei) { if (e.t !== 'crossmark') nodes[key(fi, ei)] = e; });
      var belts = [], solids = [];
      f.els.forEach(function (e, ei) {
        if (e.t === 'belt') belts.push([ei, e]);
        else if (e.t !== 'crossmark') solids.push([ei, e]);
      });
      // belt <-> belt, same item: an endpoint must land on the other
      // segment (a tap/join). Interior-interior crossings never connect.
      for (var i = 0; i < belts.length; i++) for (var j = i + 1; j < belts.length; j++) {
        var a = belts[i][1], b = belts[j][1];
        if (a.item !== b.item) continue;
        var pt = null;
        a.pts.forEach(function (p) { if (!pt && pointOnSeg(p[0], p[1], b)) pt = p; });
        if (!pt) b.pts.forEach(function (p) { if (!pt && pointOnSeg(p[0], p[1], a)) pt = p; });
        if (pt) orient(key(fi, belts[i][0]), a, key(fi, belts[j][0]), b, pt);
      }
      // belt <-> junction / lift / machine
      belts.forEach(function (be) {
        var bl = be[1];
        solids.forEach(function (se) {
          var o = se[1];
          if (o.t === 'machine') {
            if (bl.band !== 'stub' || bl.step !== o.step) return;
            var end = bl.pts.some(function (p) { return ptInRect(p, o, 2.1); });
            if (end) orient(key(fi, be[0]), bl, key(fi, se[0]), o, null);
            return;
          }
          if (o.item !== bl.item) return;
          var cx = o.x + o.w / 2, cy = o.y + o.l / 2;
          var touch = bl.lane && o.lane === bl.lane && segRectHit(bl, o, 0.6) ||
            distPtSeg([cx, cy], bl) <= Math.max(o.w, o.l) / 2 + 0.01 && segRectHit(bl, o, 0.01) ||
            bl.pts.some(function (p) { return ptInRect(p, o, 0.51); });
          if (touch) orient(key(fi, be[0]), bl, key(fi, se[0]), o, [cx, cy]);
        });
      });
      // lift shaft continues to the next floor at the same x/y
      if (fi + 1 < res.floors.length) {
        f.els.forEach(function (e, ei) {
          if (e.t !== 'lift') return;
          res.floors[fi + 1].els.forEach(function (o, oi) {
            if (o.t !== 'lift' || o.item !== e.item) return;
            if (Math.abs(o.x - e.x) < 0.51 && Math.abs(o.y - e.y) < 0.51) {
              addEdge(key(fi, ei), key(fi + 1, oi)); // flow runs F1->top, or top->down with oreTop: array-forward either way
            }
          });
        });
      }
    });
    var g = { nodes: nodes, adj: adj, radj: radj };
    try { Object.defineProperty(res, '_routeGraph', { value: g, enumerable: false }); }
    catch (err) { res._routeGraph = g; }
    return g;
  }
  function connectedRoute(res, fi, ei) {
    if (!res || !res.floors || !res.floors[fi]) return [];
    var start = res.floors[fi].els[ei];
    if (!start) return [];
    if (start.t === 'crossmark') { // light the belt under the marker
      var cx = start.x + 1, cy = start.y + 1, found = -1;
      res.floors[fi].els.forEach(function (e, i) {
        if (found < 0 && e.t === 'belt' && e.item === start.item && pointOnSeg(cx, cy, e)) found = i;
      });
      if (found < 0) return [fi + ':' + ei];
      ei = found;
    }
    var g = routeGraph(res), seen = {}, queue = [fi + ':' + ei];
    seen[queue[0]] = 1;
    // descendants (downstream) and ancestors (upstream) of hovered node
    [g.adj, g.radj].forEach(function (map) {
      var q = [fi + ':' + ei], vis = {};
      vis[q[0]] = 1;
      while (q.length) {
        var cur = q.pop();
        // Machines are route terminals: light the source/destination
        // machine, never traverse through it into other items' lines.
        if (cur !== fi + ':' + ei && g.nodes[cur] && g.nodes[cur].t === 'machine') continue;
        Object.keys(map[cur] || {}).forEach(function (n) {
          if (!vis[n]) { vis[n] = 1; q.push(n); }
          seen[n] = 1;
        });
      }
    });
    return Object.keys(seen);
  }
  function fmt(n) { return (Math.round(n * 100) / 100).toString(); }

  return { D: D, R: R, I: I, B: B, RAW: RAW, BY_ID: BY_ID, SHORT: SHORT, SLOOP_SLOTS: SLOOP_SLOTS, BELTS: BELTS, PIPES: PIPES,
    TIER_SPEED: TIER_SPEED, DIMS: DIMS, annotateStacked: annotateStacked, bandLayout: bandLayout, denseLayout: bandLayout, auditLayout: auditLayout, branchPoints: branchPoints, unnecessaryJunctions: unnecessaryJunctions, connectedRoute: connectedRoute, compactSpan: compactSpan, iname: iname, isFluid: isFluid, producible: producible, recipesFor: recipesFor,
    recipeOf: recipeOf, isInput: isInput, solve: solve, SHAPES: SHAPES, shapeMask: shapeMask, shapeInterval: shapeInterval, rectOutsideShape: rectOutsideShape, cleanSavedRecipes: cleanSavedRecipes, autoSmelterEligible: autoSmelterEligible, layout: layout, suggestFootprint: suggestFootprint, perMin: perMin, basePower: basePower, fmt: fmt };
})();
if (typeof module !== 'undefined') module.exports = CORE;

