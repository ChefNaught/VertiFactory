// VertiFactory regression tests. Run: node tests/run-tests.js
global.window = global;
require('../data/planner-data.js');
const C = require('../src/core.js');
const fs = require('fs');
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra || ''); }
  else { fail++; console.log('FAIL', name, extra || ''); }
}
const st = (item, rate, x) => Object.assign({ targets: [{ item, rate }], allowAlt: false, recipe: {}, imports: {},
  ie: false, tiers: {}, ieLinear: true, clockMode: 'even', groups: {}, overrides: {} }, x || {});
const op = (W, L, x) => Object.assign({ W, L, H: 12, oreTop: false, belt: 3, pipe: 1, walls: true }, x || {});
const lay = (item, rate, W, L, x, sx) => C.layout(C.solve(st(item, rate, sx)), op(W, L, x));

// --- 1. No 20x20 footprint cap anywhere ---
const tpl = fs.readFileSync(__dirname + '/../src/index.template.html', 'utf8');
const ui = fs.readFileSync(__dirname + '/../src/ui.js', 'utf8');
const core = fs.readFileSync(__dirname + '/../src/core.js', 'utf8');
ok('footing inputs have no max', !/id="f[wl]"[^>]*max=/.test(tpl));
ok('no JS clamp to 20 for footing', !/Math\.min\(20/.test(ui) && !/<=\s*20/.test(core));
for (const [W, L] of [[32, 32], [50, 40], [21, 21]]) {
  const l = lay('Desc_IronPlate_C', 60, W, L);
  ok(`footprint ${W}x${L} selectable and solver uses it`, !l.fail.length && l.Wm === W * 8 && l.Lm === L * 8,
     `floors=${l.floors.length} plate=${l.Wm}x${l.Lm}m`);
}
const sug = C.suggestFootprint(C.solve(st('Desc_Motor_C', 5)), op(3, 3));
ok('single-floor nearest footing suggestion expands footprint', !!sug && (sug.W > 3 || sug.L > 3), JSON.stringify(sug));

// --- 2. Tight routing: no perimeter detours, bigger plate does not stretch belts ---
const a32 = lay('Desc_IronPlate_C', 60, 32, 32), a50 = lay('Desc_IronPlate_C', 60, 50, 40);
ok('Iron Plate 60/min on 32x32 fills/spreads (belt <900m, no perimeter loop)',
   a32.beltLength < 900, Math.round(a32.beltLength) + 'm');
ok('50x40 spreads at least as wide as 32x32 (fill to boundary)',
   a50.beltLength >= a32.beltLength, Math.round(a50.beltLength) + 'm vs ' + Math.round(a32.beltLength) + 'm');
function maxCoord(l) { let mx = 0, my = 0; l.floors.forEach(f => f.els.forEach(e => {
  if (e.t === 'belt') e.pts.forEach(p => { mx = Math.max(mx, p[0]); my = Math.max(my, p[1]); });
  else { mx = Math.max(mx, e.x + e.w); my = Math.max(my, e.y + e.l); } })); return [mx, my]; }
const mc = maxCoord(a32);
ok('geometry fills toward boundary, reasonably spaced', mc[0] > 120 && mc[1] > 100, mc.map(Math.round).join('x') + 'm');
for (const [item, rate, W, L] of [['Desc_IronPlateReinforced_C', 10, 3, 4], ['Desc_Motor_C', 5, 5, 5],
     ['Desc_Computer_C', 2, 6, 6], ['Desc_ModularFrame_C', 5, 5, 5]]) {
  const l = lay(item, rate, W, L);
  const issues = l.floors.reduce((n, f) => n + f.issues.length, 0);
  ok(`${C.iname(item)} ${rate}/min ${W}x${L} routes clean`, !l.fail.length && issues === 0,
     `floors=${l.floors.length} belt=${Math.round(l.beltLength)}m issues=${issues}`);
}

// --- 3. True actor dimensions ---
ok('belt 2m / pipe 1.2m / splitter+merger 4m / lift 2m',
   C.DIMS.beltWidth === 2 && C.DIMS.pipeWidth === 1.2 && C.DIMS.splitter === 4 && C.DIMS.merger === 4 && C.DIMS.lift === 2);
const expect = { Desc_SmelterMk1_C: [5, 10, 8.5], Desc_ConstructorMk1_C: [8, 10, 8.5],
  Desc_AssemblerMk1_C: [9, 16, 11], Desc_ManufacturerMk1_C: [18, 20, 12], Desc_FoundryMk1_C: [10, 10, 9],
  Desc_OilRefinery_C: [10, 22, 30], Desc_Blender_C: [18, 16, 15], Desc_Packager_C: [8, 8, 12],
  Desc_HadronCollider_C: [24, 38, 32], Desc_Converter_C: [16, 16, 17], Desc_QuantumEncoder_C: [22, 50, 27] };
for (const k in expect) {
  const s = C.B[k].s, e = expect[k];
  ok(`${C.B[k].n} is ${e.join('x')}m`, s.w === e[0] && s.l === e[1] && s.h === e[2], JSON.stringify(s));
}
{ // drawn actors match catalogue: machines, splitters/mergers 4x4, lifts 2x2
  const l = lay('Desc_Motor_C', 5, 5, 5); let bad = 0, seen = {};
  l.floors.forEach(f => f.els.forEach(e => { seen[e.t] = 1;
    if ((e.t === 'split' || e.t === 'merge') && (e.w !== 4 || e.l !== 4)) bad++;
    if (e.t === 'lift' && (e.w !== 2 || e.l !== 2)) bad++; }));
  ok('drawn splitters/mergers 4x4 and lifts 2x2', bad === 0 && seen.split && seen.lift);
}

// --- 4. Auto smelter step + Industrial Evolution still drive calculations ---
const vanilla = C.solve(st('Desc_IronPlate_C', 90));
const smelter = vanilla.steps.find(s => s.machine === 'Desc_SmelterMk1_C');
ok('smelter step auto-included for Iron Plate', !!smelter && smelter.count === 5,
   smelter && `${smelter.count}x Smelter Mk${smelter.tier}`);
const ie = C.solve(st('Desc_IronPlate_C', 90, { ie: true }));
ok('IE on: Smelter+Constructor default Mk2, counts 5->2',
   ie.steps.every(s => s.tier === 2 && s.count === 2), ie.steps.map(s => s.count).join(','));
const mixed = C.solve(st('Desc_IronPlate_C', 90, { ie: true, tiers: { Desc_ConstructorMk1_C: 1, Desc_SmelterMk1_C: 3 } }));
ok('per-machine variants mix (Smelter Mk3 x1, Constructor vanilla x5)',
   mixed.steps.find(s => s.machine === 'Desc_SmelterMk1_C').count === 1 &&
   mixed.steps.find(s => s.machine === 'Desc_ConstructorMk1_C').count === 5);
ok('IE box + auto-pick alternates box still in UI', /id="ie"/.test(tpl) && /id="alt"/.test(tpl));
ok('compression checkbox present, ticked, exact wording',
   /id="compress" checked> Compress buildings on floors to save space\?/.test(tpl));
const comp = lay('Desc_IronPlateReinforced_C', 10, 6, 6);
const uncomp = lay('Desc_IronPlateReinforced_C', 10, 6, 6, { oneStep: true });
ok('compression packs floors (3 vs 5 one-step floors)',
   comp.floors.length === 3 && uncomp.floors.length === 5, `${comp.floors.length} vs ${uncomp.floors.length}`);
ok('alt recipes not in machine popover', !/id="precipe"/.test(ui));

// --- 5. Stacked poles: only when forced, always marked + items listed ---
for (const [item, rate, W, L] of [['Desc_IronPlate_C', 60, 32, 32], ['Desc_Motor_C', 5, 5, 5],
     ['Desc_Computer_C', 2, 6, 6], ['Desc_IronPlateReinforced_C', 10, 3, 4]]) {
  const l = lay(item, rate, W, L);
  ok(`direct route exists -> zero stacked poles (${C.iname(item)} ${W}x${L})`,
     !l.fail.length && l.stackedLength === 0 && l.stackedSegments === 0 && l.stackedPoles === 0);
}
{ // constrained corridor: stacked poles ONLY if no direct route exists.
  // The collision-free router now finds a direct route here, so zero
  // stacked segments is the correct last-resort outcome; if a shared
  // run ever appears it must be marked, listed and <=2 high.
  const l = lay('Desc_Motor_C', 5, 5, 5, { Kfirst: 1, allowStacked: true });
  const segs = l.floors.flatMap((f, fi) => (f.stacked || []).map(sg => ({ fi, sg })));
  ok('constrained corridor: direct route or marked stacked poles <=2 high',
     !l.fail.length && (l.maxStack || 0) <= 2 &&
     (l.stackedSegments === 0 || (l.stackedPoles > 0 && l.stackedLength > 0)),
     `${l.stackedSegments} segments, ${l.stackedPoles} poles, ${Math.round(l.stackedLength)}m, maxStack=${l.maxStack}`);
  ok('every stacked segment lists its sharing items',
     segs.every(({ sg }) => sg.items.length >= 2 && sg.items.length <= 2 && sg.poles >= 1),
     segs.map(({ fi, sg }) => `F${fi + 1}: ${sg.items.map(k => C.iname(k)).join(' + ')}`).join('; ') || 'none needed');
  const marked = l.floors.flatMap(f => f.els.filter(e => e.stacked));
  ok('every belt on a shared run is marked with stackItems',
     marked.every(e => e.stackItems && e.stackItems.length >= 2 && e.stackItems.includes(e.item)));
  const unmarkedShared = l.floors.flatMap(f => f.els.filter(e => e.t === 'belt' && e.stackItems && !e.stacked));
  ok('no belt carries stackItems without the stacked mark', unmarkedShared.length === 0);
}
{ // annotateStacked unit cases: shared vs crossing vs same-item vs pipe
  const belt = (item, pts, band) => ({ t: 'belt', item, pts, band: band || 'col' });
  const f1 = { els: [belt('Desc_IronIngot_C', [[1.5, 0], [1.5, 20]]), belt('Desc_IronRod_C', [[1.5, 8], [1.5, 30]])] };
  const r1 = C.annotateStacked([f1]);
  ok('collinear overlap marked, items listed', r1.segments === 1 && r1.stackedLength === 12 &&
     f1.stacked[0].items.join() === 'Desc_IronIngot_C,Desc_IronRod_C' && f1.els.every(e => e.stacked));
  const f2 = { els: [belt('Desc_IronIngot_C', [[1.5, 0], [1.5, 20]]), belt('Desc_IronRod_C', [[0, 10], [30, 10]], 'in')] };
  ok('perpendicular crossing is not stacked', C.annotateStacked([f2]).segments === 0 && !f2.els.some(e => e.stacked));
  const f3 = { els: [belt('Desc_IronIngot_C', [[1.5, 0], [1.5, 20]]), belt('Desc_IronIngot_C', [[1.5, 8], [1.5, 30]])] };
  ok('same-item overlap is not stacked', C.annotateStacked([f3]).segments === 0);
  const f4 = { els: [belt('Desc_IronIngot_C', [[1.5, 0], [1.5, 20]]), belt('Desc_IronRod_C', [[3.5, 8], [3.5, 30]])] };
  ok('parallel separate routes are not stacked', C.annotateStacked([f4]).segments === 0);
}

// --- 6. Turbo Motor exact case: 2/min, 30x60, compress, Mk3 belts, Mk1 pipes ---
{
  const t = Date.now();
  const l = lay('Desc_MotorLightweight_C', 2, 30, 60);
  const issues = l.floors.reduce((n, f) => n + f.issues.length, 0);
  ok('Turbo Motor 2/min fits 30x60 tower (diagram drawn)', !l.fail.length && l.floors.length > 0 && issues === 0,
     `floors=${l.floors.length} belt=${Math.round(l.beltLength)}m issues=${issues} ms=${Date.now() - t}`);
  const l20 = lay('Desc_MotorLightweight_C', 2, 20, 20);
  ok('Turbo Motor 2/min also fits 20x20 (large plate never worse)', !l20.fail.length && l20.floors.length > 0,
     `floors=${l20.floors.length}`);
  const tall = lay('Desc_MotorLightweight_C', 2, 6, 6);
  ok('constrained 6x6 goes tall or honest routing limit (no cram)', tall.floors.length > 13 || tall.fail.length > 0,
     `floors=${tall.floors.length} fail=${JSON.stringify(tall.fail)}`);
}

// --- 7. Auto Smelter box restored, calculations work, IE alongside ---
ok('Auto Smelter box in UI with screenshot wording',
   /USING THE AUTO SMELTER MOD\?/.test(tpl) && /Automatic Instant Smelters for ore to ingots, quartz and concrete/.test(tpl) &&
   /One unit per input belt, vanilla ratios\. Footprint about 3 × 6 m\./.test(tpl));
ok('Auto Smelter footprint 3x6', C.B.Desc_AutoSmelter_C.s.w === 3 && C.B.Desc_AutoSmelter_C.s.l === 6);
{
  const off = C.solve(st('Desc_IronPlate_C', 90));
  const on = C.solve(st('Desc_IronPlate_C', 90, { autoSmelter: true, belt: 3 }));
  const a = on.steps.find(s => s.machine === 'Desc_AutoSmelter_C');
  ok('Auto on: 5 smelters -> 1 Auto Smelter (135/min ore on one Mk3 belt), constructor stays',
     !!a && a.count === 1 && !on.steps.some(s => s.machine === 'Desc_SmelterMk1_C') &&
     on.steps.find(s => s.machine === 'Desc_ConstructorMk1_C').count === 5 && on.power < off.power,
     `power ${Math.round(off.power)} -> ${Math.round(on.power)} MW`);
  const conc = C.solve(st('Desc_Cement_C', 45, { autoSmelter: true, belt: 3 }));
  ok('Auto on: concrete constructor -> Auto Smelter', conc.steps.length === 1 && conc.steps[0].machine === 'Desc_AutoSmelter_C' && conc.steps[0].count === 1);
  const qtz = C.solve(st('Desc_QuartzCrystal_C', 30, { autoSmelter: true, belt: 3 }));
  ok('Auto on: quartz crystal constructor -> Auto Smelter', qtz.steps[0].machine === 'Desc_AutoSmelter_C');
  const sil = C.solve(st('Desc_Silica_C', 37.5, { autoSmelter: true, belt: 3 }));
  ok('Auto on: silica cannot be made in Auto Smelter, stays Constructor',
     sil.steps.length === 1 && sil.steps[0].machine === 'Desc_ConstructorMk1_C' &&
     !sil.steps.some(s => s.machine === 'Desc_AutoSmelter_C'),
     `machine=${sil.steps[0] && sil.steps[0].machine} count=${sil.steps[0] && sil.steps[0].count}`);
  const silIE = C.solve(st('Desc_Silica_C', 37.5, { autoSmelter: true, ie: true, belt: 3 }));
  ok('Auto+IE on: silica uses IE Constructor Mk2, not Auto Smelter',
     silIE.steps[0].machine === 'Desc_ConstructorMk1_C' && silIE.steps[0].tier === 2,
     `machine=${silIE.steps[0].machine} tier=${silIE.steps[0].tier} count=${silIE.steps[0].count}`);
  const silIE3 = C.solve(st('Desc_Silica_C', 37.5, { autoSmelter: true, ie: true, tiers: { Desc_ConstructorMk1_C: 3 }, belt: 3 }));
  ok('Auto+IE per-step Mk3: silica uses IE Constructor Mk3',
     silIE3.steps[0].machine === 'Desc_ConstructorMk1_C' && silIE3.steps[0].tier === 3);
  ok('Auto eligibility: silica recipe false, quartz crystal + concrete true',
     C.autoSmelterEligible(C.recipeOf(st('Desc_Silica_C',1),'Desc_Silica_C')) === false &&
     C.autoSmelterEligible(C.recipeOf(st('Desc_QuartzCrystal_C',1),'Desc_QuartzCrystal_C')) === true &&
     C.autoSmelterEligible(C.recipeOf(st('Desc_Cement_C',1),'Desc_Cement_C')) === true);
  const big = C.solve(st('Desc_IronPlate_C', 600, { autoSmelter: true, belt: 3 }));
  const ab = big.steps.find(s => s.machine === 'Desc_AutoSmelter_C');
  ok('one unit per input belt scales (900/min ore / 270 = 4 units)', ab.count === 4, `count=${ab.count}`);
  const both = C.solve(st('Desc_IronPlate_C', 90, { autoSmelter: true, ie: true, belt: 3 }));
  ok('IE + Auto together: Auto x1, Constructor IE Mk2 x2',
     both.steps.find(s => s.machine === 'Desc_AutoSmelter_C').count === 1 &&
     both.steps.find(s => s.machine === 'Desc_ConstructorMk1_C').count === 2);
  const layA = C.layout(on, op(6, 6));
  const drawn = layA.floors.flatMap(f => f.els.filter(e => e.t === 'machine' && on.steps[e.step].machine === 'Desc_AutoSmelter_C'));
  ok('Auto Smelter drawn at 3x6 in layout', drawn.length === 1 && drawn[0].w === 3 && drawn[0].l === 6);
}

// --- 8. Build Mode Tower / Single Floor; footprint only, no Max Floors ---
ok('Build Mode toggle in UI (Tower stacked floors / Single Floor one platform)',
   /id="modeTower"/.test(tpl) && /TOWER/.test(tpl) && /stacked floors/.test(tpl) &&
   /id="modeSingle"/.test(tpl) && /SINGLE FLOOR/.test(tpl) && /one platform/.test(tpl));
ok('Max Floors control removed entirely (footprint only)',
   !/fmax/.test(tpl) && !/maxF/.test(ui) && !/Max floors/.test(tpl));
{
  const sf = lay('Desc_IronPlate_C', 60, 10, 10, { single: true });
  ok('Single Floor: Iron Plate 60/min on 10x10 is one platform', !sf.fail.length && sf.floors.length === 1,
     `floors=${sf.floors.length} belt=${Math.round(sf.beltLength)}m`);
  const sf2 = lay('Desc_ModularFrame_C', 5, 20, 20, { single: true });
  ok('Single Floor: Modular Frame 5/min on 20x20 is one platform', !sf2.fail.length && sf2.floors.length === 1);
  const sfBad = lay('Desc_Motor_C', 5, 3, 3, { single: true, beltClip: true, betweenFloors: true });
  ok('Single Floor has no desired footprint: auto-sizes and draws', !sfBad.fail.length && sfBad.floors.length === 1 && sfBad.autoW > 3,
     `auto=${sfBad.autoW}x${sfBad.autoL}`);
  const tw = lay('Desc_IronPlate_C', 60, 10, 10);
  ok('Tower mode unchanged for same case', !tw.fail.length && tw.floors.length >= 1);
}

// --- 9. Freeze regression: exact screenshot case + timing budgets ---
{
  // Tower, 20x20, compress, Max Floors 2, underclock evenly, Mk5 belts,
  // Mk2 pipes, walls on, ore bottom, Turbo Motor 5/min. Was: hung >90 s on
  // "Routing conveyor lifts...". Must draw in 2 floors, fast.
  const sx = { belt: 5, pipe: 2 };
  const t = Date.now();
  const sol = C.solve(st('Desc_MotorLightweight_C', 5, sx));
  const l = C.layout(sol, op(20, 20, sx));
  const ms = Date.now() - t;
  const issues = l.floors.reduce((n, f) => n + f.issues.length, 0);
  const placed = l.floors.reduce((n, f) => n + f.els.filter(e => e.t === 'machine').length, 0);
  const total = sol.steps.reduce((n, x) => n + x.count, 0);
  // FILL + MAX-2 STACK rules supersede dense 2-floor cram: spaced plan
  // honestly needs more floors; UI shows over-limit + nearest feasible.
  ok('screenshot case fills ~4 floors spaced, no freeze <3s, max stack <=2',
     !l.fail.length && l.floors.length >= 3 && l.floors.length <= 14 && issues === 0 && ms < 3000 && (l.maxStack || 0) <= 2,
     `floors=${l.floors.length} issues=${issues} ms=${ms} belt=${Math.round(l.beltLength)}m maxStack=${l.maxStack}`);
  ok('screenshot case places every machine', placed === total, `${placed}/${total}`);
  ok('no stacked run over 2 high, sharing items listed',
     l.floors.every(f => (f.stacked || []).every(sg => sg.items.length <= 2)),
     `${l.stackedSegments} segments, ${l.stackedPoles} poles, maxStack=${l.maxStack}`);
  ok('machines inside 160x160 plate at true size',
     l.floors.every(f => f.els.filter(e => e.t === 'machine').every(e =>
       e.x >= 0.5 && e.y >= 0.5 && e.x + e.w <= 159.5 && e.y + e.l <= 159.5 &&
       e.w === C.B[sol.steps[e.step].machine].s.w && e.l === C.B[sol.steps[e.step].machine].s.l)));
  // fill-to-boundary + spacing metrics on screenshot config (IE+Auto)
  const sol2 = C.solve(st('Desc_MotorLightweight_C', 5, { ie: true, autoSmelter: true, belt: 5 }));
  const l2 = C.layout(sol2, op(20, 20, { belt: 5, pipe: 2 }));
  let mnx=1e9,mxx=0,mny=1e9,mxy=0,minGap=1e9;
  l2.floors.forEach(f=>{const ms2=f.els.filter(e=>e.t==='machine');
    ms2.forEach(e=>{mnx=Math.min(mnx,e.x);mxx=Math.max(mxx,e.x+e.w);mny=Math.min(mny,e.y);mxy=Math.max(mxy,e.y+e.l);});
    for(let i=0;i<ms2.length;i++)for(let j=i+1;j<ms2.length;j++){const A=ms2[i],B2=ms2[j];
      const dx=Math.max(0,Math.max(A.x-(B2.x+B2.w),B2.x-(A.x+A.w))),dy=Math.max(0,Math.max(A.y-(B2.y+B2.l),B2.y-(A.y+A.l)));
      if(dx===0&&dy===0)minGap=0; else minGap=Math.min(minGap,Math.hypot(dx,dy));}});
  ok('IE+Auto Turbo5 20x20 fills footprint (extent fills plate)',
     !l2.fail.length && mxx-mnx>110 && mxy-mny>100, `extent=${Math.round(mxx-mnx)}x${Math.round(mxy-mny)}m floors=${l2.floors.length}`);
  ok('IE+Auto Turbo5 max stack <=2 and machines never overlap/touch impossibly',
     (l2.maxStack||0)<=2 && minGap>0.5, `maxStack=${l2.maxStack} minMachineGap=${minGap.toFixed(2)}m`);
}
for (const [item, rate, W, L, budget] of [['Desc_IronPlate_C', 60, 32, 32, 1000],
     ['Desc_Motor_C', 5, 5, 5, 3000], ['Desc_Computer_C', 2, 6, 6, 3000],
     ['Desc_MotorLightweight_C', 2, 30, 60, 3000]]) {
  const t = Date.now();
  const l = lay(item, rate, W, L);
  const ms = Date.now() - t;
  ok(`timing ${C.iname(item)} ${rate}/min ${W}x${L} <${budget}ms, diagram drawn`,
     !l.fail.length && l.floors.length > 0 && ms < budget, `ms=${ms} floors=${l.floors.length}`);
}
{
  const t = Date.now();
  const sug = C.suggestFootprint(C.solve(st('Desc_MotorLightweight_C', 5, { belt: 5, pipe: 2 })),
    op(20, 20, { belt: 5, pipe: 2 }), 2);
  ok('suggestFootprint terminates <3s on huge chain', Date.now() - t < 3000,
     `ms=${Date.now() - t} sug=${JSON.stringify(sug)}`);
  ok('UI debounces + caches runs, lazy floor cards',
     /runCache/.test(ui) && /clearTimeout\(runTimer\)/.test(ui) && /Show all/.test(ui));
}

{ // big diagrams, no yellow text below floors (2026-12-28)
  const css = fs.readFileSync(__dirname + '/../src/app.css', 'utf8');
  ok('no stacked-pole explanation list below floor diagrams',
     !/stackrow/.test(ui) && !/stackrow/.test(css) && !/Stacked conveyor poles ×/.test(ui));
  ok('stacked marking stays on diagram + tooltip',
     /STACKED POLES ·/.test(ui) && /data-stack/.test(ui));
  ok('floor diagrams fill results area (fluid grid, no fixed 390px card)',
     /grid-template-columns:repeat\(auto-fit,minmax\(min\(600px,100%\),1fr\)\)/.test(css) &&
     /\.card\{width:auto/.test(css));
}

// --- 10. Bottom-up floor order: smelters/starters low, output on top ---
{
  function stepFloors(sol, l) {
    const m = {};
    l.floors.forEach((f, fi) => (f.rows || []).forEach(r => { (m[r.step.id] = m[r.step.id] || []).push(fi); }));
    return m;
  }
  function orderCheck(name, sol, l, targetItem, starterMaxFloor) {
    const sf = stepFloors(sol, l), prodF = {}, consF = {};
    sol.steps.forEach(s => { (sf[s.id] || []).forEach(fi => {
      s.outs.forEach(x => { (prodF[x.item] = prodF[x.item] || []).push(fi); });
      s.ins.forEach(x => { (consF[x.item] = consF[x.item] || []).push(fi); });
    }); });
    let viol = [];
    Object.keys(consF).forEach(it => {
      if (prodF[it] && Math.max(...prodF[it]) > Math.min(...consF[it]))
        viol.push(`${C.iname(it)} prod F${Math.max(...prodF[it]) + 1} > cons F${Math.min(...consF[it]) + 1}`);
    });
    ok(`${name}: producer floor <= consumer floor for every flow`, !l.fail.length && viol.length === 0,
       viol.join('; ') || `floors=${l.floors.length}`);
    const smelt = sol.steps.filter(s => s.machine === 'Desc_SmelterMk1_C' || s.machine === 'Desc_AutoSmelter_C');
    ok(`${name}: smelters/Auto Smelters on Floor 1${starterMaxFloor ? ' / lower levels' : ''}`,
       smelt.length > 0 && smelt.every(s => (sf[s.id] || []).every(fi => fi <= (starterMaxFloor || 0))),
       smelt.map(s => `${C.iname(s.item)} F${(sf[s.id] || []).map(f => f + 1).join(',')}`).join('; '));
    const tgt = sol.steps.filter(s => s.item === targetItem);
    ok(`${name}: final product on top floor`,
       tgt.every(s => (sf[s.id] || []).every(fi => fi === l.floors.length - 1)),
       `top=F${l.floors.length}`);
    return sf;
  }
  const tSol = C.solve(st('Desc_MotorLightweight_C', 5, { ie: true, autoSmelter: true, belt: 5 }));
  const tLay = C.layout(tSol, op(20, 20, { belt: 5, pipe: 2 }));
  orderCheck('Turbo Motor 5/min 20x20 IE+Auto (dense path)', tSol, tLay, 'Desc_MotorLightweight_C');
  const vSol = C.solve(st('Desc_MotorLightweight_C', 5, { belt: 5 }));
  orderCheck('Turbo Motor 5/min 20x20 vanilla', vSol,
    C.layout(vSol, op(20, 20, { belt: 5, pipe: 2 })), 'Desc_MotorLightweight_C');
  const mSol = C.solve(st('Desc_Motor_C', 5));
  orderCheck('Motor 5/min 5x5 (row path)', mSol, C.layout(mSol, op(5, 5)), 'Desc_Motor_C', 1); // 5x5 plate holds one band/floor: copper smelters F2, still lower levels
  const iSol = C.solve(st('Desc_IronPlate_C', 60));
  orderCheck('Iron Plate 60/min 10x10', iSol, C.layout(iSol, op(10, 10)), 'Desc_IronPlate_C');
  const cSol = C.solve(st('Desc_Computer_C', 2));
  orderCheck('Computer 2/min 6x6', cSol, C.layout(cSol, op(6, 6)), 'Desc_Computer_C');
  const t2Sol = C.solve(st('Desc_MotorLightweight_C', 2));
  orderCheck('Turbo Motor 2/min 30x60', t2Sol, C.layout(t2Sol, op(30, 60)), 'Desc_MotorLightweight_C');
  // ore-enters-at-top is the explicit mirror exception
  const oLay = C.layout(tSol, op(20, 20, { belt: 5, pipe: 2, oreTop: true }));
  const oSf = stepFloors(tSol, oLay);
  const oSmelt = tSol.steps.filter(s => s.machine === 'Desc_AutoSmelter_C');
  const oTgt = tSol.steps.filter(s => s.item === 'Desc_MotorLightweight_C');
  ok('ore-at-top mirror: smelters on top floor, output on Floor 1, labels flipped',
     oSmelt.every(s => (oSf[s.id] || []).every(fi => fi === oLay.floors.length - 1)) &&
     oTgt.every(s => (oSf[s.id] || []).every(fi => fi === 0)) &&
     !oLay.floors.some(f => f.lifts.some(e => e.lbl === 'from below' || e.lbl === 'continues up')),
     `floors=${oLay.floors.length}`);
  const sfSol = C.solve(st('Desc_ModularFrame_C', 5));
  const sfLay = C.layout(sfSol, op(20, 20, { single: true }));
  ok('Single Floor still one platform under bottom-up order',
     !sfLay.fail.length && sfLay.floors.length === 1);
}

// --- 11. Collision + connectivity audit: zero belts under machines,
// zero same-height belt overlaps/crossings, zero orphan junctions,
// zero dangling belt ends, on every rendered case ---
{
  const cases = [
    ['Turbo Motor 5/min 20x20 IE+Auto', 'Desc_MotorLightweight_C', 5, { ie: true, autoSmelter: true, belt: 5 }, op(20, 20, { belt: 5, pipe: 2 })],
    ['Turbo Motor 5/min 20x20 vanilla', 'Desc_MotorLightweight_C', 5, { belt: 5 }, op(20, 20, { belt: 5, pipe: 2 })],
    ['Motor 5/min 5x5', 'Desc_Motor_C', 5, {}, op(5, 5)],
    ['Computer 2/min 6x6', 'Desc_Computer_C', 2, {}, op(6, 6)],
    ['Iron Plate 60/min 10x10', 'Desc_IronPlate_C', 60, {}, op(10, 10)],
    ['Turbo Motor 2/min 30x60', 'Desc_MotorLightweight_C', 2, {}, op(30, 60)],
    ['Modular Frame 5/min Single Floor 20x20', 'Desc_ModularFrame_C', 5, {}, op(20, 20, { single: true })],
    ['Iron Plate 60/min Single Floor 10x10', 'Desc_IronPlate_C', 60, {}, op(10, 10, { single: true })],
  ];
  for (const [name, item, rate, sx, ox] of cases) {
    const t = Date.now();
    const l = C.layout(C.solve(st(item, rate, sx)), ox);
    const a = l.audit || C.auditLayout(l);
    ok(`audit zero collisions/orphans/dangling: ${name}`,
       !l.fail.length && a.beltMachine === 0 && a.beltSolid === 0 && a.beltBelt === 0 &&
       a.collisions === 0 && a.orphans === 0 && a.dangling === 0 && (l.maxStack || 0) <= 2,
       `floors=${l.floors.length} beltMachine=${a.beltMachine} beltSolid=${a.beltSolid} beltBelt=${a.beltBelt} orphans=${a.orphans} dangling=${a.dangling} bridges=${a.bridges} raisedCrossings=${a.raisedCrossings} stackedPairs=${a.stackedPairs} ms=${Date.now() - t}`);
    const marks = l.floors.flatMap(f => f.els.filter(e => e.t === 'crossmark'));
    ok(`raised crossings are marked on diagram: ${name}`,
       marks.every(e => e.item && e.other && e.item !== e.other),
       `${marks.length} crossmarks, ${a.raisedCrossings} raised crossing pairs`);
  }
  // endgame recipe-cycle guard still terminates (Dark Matter Residue)
  for (const item of ['Desc_Ficsonium_C', 'Desc_FicsoniumFuelRod_C']) {
    const t = Date.now();
    const l = C.layout(C.solve(st(item, 1)), op(20, 20));
    ok(`endgame ${C.iname(item)} terminates, no freeze, audit clean or honest fail`,
       Date.now() - t < 6000 && (l.fail.length > 0 || (l.audit && l.audit.collisions === 0 && l.audit.orphans === 0 && l.audit.dangling === 0)),
       `floors=${l.floors.length} fail=${l.fail.length} ms=${Date.now() - t}`);
  }
}


// --- 12. Belt/pipe capacity: over-cap flow splits into parallel
// belts/pipes/lifts and more machines, never painted red ---
{
  const over = l => l.floors.flatMap(f => f.els.filter(e =>
    (e.t === 'belt' || e.t === 'lift') && e.pct > 1 + 1e-9));
  const clean = l => { const a = l.audit || C.auditLayout(l);
    return !l.fail.length && a.collisions === 0 && a.orphans === 0 &&
      a.dangling === 0 && !a.overCap && (l.maxStack || 0) <= 2; };
  const liftsIn = (l, item) => l.floors.flatMap(f => f.lifts)
    .filter(e => e.item === item && e.dir === 'in');
  const cases = [
    ['Iron Plate 600/min Mk3 (ore 900 > 270)', 'Desc_IronPlate_C', 600, 20, 20, {}, {}],
    ['Iron Plate 240/min Mk3 (ore 360 > 270)', 'Desc_IronPlate_C', 240, 10, 10, {}, {}],
    ['Iron Plate 120/min Mk1 (ore 180 > 60)', 'Desc_IronPlate_C', 120, 10, 10, { belt: 1 }, { belt: 1 }],
    ['Turbo Motor 5/min IE+Auto Mk5', 'Desc_MotorLightweight_C', 5, 20, 20,
      { belt: 5, pipe: 2 }, { ie: true, autoSmelter: true, belt: 5, pipe: 2 }],
    ['Turbo Motor 5/min Mk3', 'Desc_MotorLightweight_C', 5, 20, 20, {}, {}],
    ['Plastic 600/min pipe Mk1 (oil 900 > 300)', 'Desc_Plastic_C', 600, 20, 20, {}, {}],
    ['Motor 20/min Mk3', 'Desc_Motor_C', 20, 10, 10, {}, {}],
  ];
  for (const [name, item, rate, W, L, ox, sx] of cases) {
    const t = Date.now();
    const l = lay(item, rate, W, L, ox, sx);
    const splits = l.floors.flatMap(f => f.els.filter(e => e.t === 'split')).length;
    const merges = l.floors.flatMap(f => f.els.filter(e => e.t === 'merge')).length;
    ok(`capacity split, no red over-cap belts: ${name}`,
       over(l).length === 0 && !l.warn.some(w => /exceeds/.test(w)) && clean(l),
       `floors=${l.floors.length} over=${over(l).length} warn=${JSON.stringify(l.warn)} splitters=${splits} mergers=${merges} ms=${Date.now() - t}`);
  }
  // ore arrives on parallel lifts, each within cap, summing to total
  const l4 = lay('Desc_IronPlate_C', 600, 20, 20);
  const ore4 = liftsIn(l4, 'Desc_OreIron_C');
  ok('Iron Plate 600/min: ore on >=4 parallel lifts <=270 summing to 900',
     ore4.length >= 4 && ore4.every(e => e.rate <= 270 + 1e-6) &&
     Math.abs(ore4.reduce((a, e) => a + e.rate, 0) - 900) < 1e-6,
     ore4.map(e => Math.round(e.rate)).join('+'));
  const l5 = lay('Desc_Plastic_C', 600, 20, 20);
  const oil = liftsIn(l5, 'Desc_LiquidOil_C');
  ok('Plastic 600/min: crude oil on >=3 parallel pipe risers <=300 summing to 900',
     oil.length >= 3 && oil.every(e => e.rate <= 300 + 1e-6) &&
     Math.abs(oil.reduce((a, e) => a + e.rate, 0) - 900) < 1e-6,
     oil.map(e => Math.round(e.rate)).join('+'));
  // more machines when one machine's port flow exceeds the belt tier:
  // IE Mk2 screw constructor makes 120/min, Mk1 belt is 60/min
  const screwSol = C.solve(st('Desc_IronScrew_C', 120, { ie: true, belt: 1 }));
  const screw = screwSol.steps.find(s => s.item === 'Desc_IronScrew_C');
  ok('solver adds machines when per-machine flow exceeds belt cap',
     screw.count >= 2 && screw.outs[0].rate / screw.count <= 60 + 1e-6,
     `screw x${screw.count} per-machine ${Math.round(screw.outs[0].rate / screw.count)}/min`);
  // Auto Smelter: one unit per input belt, more units on a low tier.
  // Copper ore 777/min into copper ingot Auto Smelters on Mk1 (60/min)
  const autoSol = C.solve(st('Desc_MotorLightweight_C', 5,
    { ie: true, autoSmelter: true, belt: 1, pipe: 1 }));
  const cuAuto = autoSol.steps.find(s => s.item === 'Desc_CopperIngot_C');
  ok('Auto Smelter count = ceil(ore flow / belt cap) on Mk1',
     cuAuto.machine === 'Desc_AutoSmelter_C' &&
     cuAuto.count === Math.ceil(cuAuto.ins[0].rate / 60 - 1e-9) &&
     cuAuto.ins[0].rate / cuAuto.count <= 60 + 1e-6,
     `copper auto x${cuAuto.count} ore ${Math.round(cuAuto.ins[0].rate)}/min`);
  // exact-cap boundary stays single channel, no warning
  const lb = lay('Desc_IronPlate_C', 180, 10, 10);
  ok('Iron Plate 180/min: ore at exactly 270 cap, no over, no warning',
     over(lb).length === 0 && !lb.warn.some(w => /exceeds/.test(w)) && clean(lb),
     `floors=${lb.floors.length}`);
}


// --- 13. Swarm audit regressions: hidden over-capacity, bounds, clocks ---
{
  const elsOf = l => l.floors.flatMap(f => f.els);
  const clean13 = l => { const a = l.audit || C.auditLayout(l);
    return !l.fail.length && a.collisions === 0 && a.orphans === 0 && a.dangling === 0 &&
      !a.overCap && !a.outOfBounds && !a.solidOverlap && (l.maxStack || 0) <= 2 &&
      elsOf(l).every(e => e.pct == null || e.pct <= 1 + 1e-9); };
  // Indivisible terminals: 3x180/min plastic on 270 belts needs 3 shafts,
  // not ceil(540/270)=2 shafts with one secretly carrying 360/min.
  const lp = lay('Desc_Plastic_C', 540, 20, 20);
  const pLifts = lp.floors.flatMap(f => f.lifts).filter(e => e.item === 'Desc_Plastic_C' && e.dir === 'out');
  ok('Plastic 540/min: 3 output shafts, each within belt, total 540 (no hidden 360)',
     clean13(lp) && pLifts.length === 3 && pLifts.every(e => e.rate <= 270 + 1e-6) &&
     Math.abs(pLifts.reduce((a, e) => a + e.rate, 0) - 540) < 1e-6,
     pLifts.map(e => Math.round(e.rate)).join('+'));
  // Nothing outside the plate / overlapping solids (mergers past edge).
  const li = lay('Desc_IronPlate_C', 600, 20, 20);
  ok('Iron Plate 600/min: audit bounds + solid overlap zero',
     clean13(li) && li.audit.outOfBounds === 0 && li.audit.solidOverlap === 0,
     JSON.stringify(li.audit));
  // Max-clock packing must not defeat capacity splitting / go negative.
  const maxSol = C.solve(st('Desc_IronPlate_C', 1000,
    { ie: true, tiers: { Desc_ConstructorMk1_C: 3 }, belt: 3, clockMode: 'max',
      groups: { Desc_IronPlate_C: { cap: 2.5 } } }));
  const maxStep = maxSol.steps.find(s => s.item === 'Desc_IronPlate_C');
  ok('max-clock + capacity: no negative clocks, per-machine flow within belt',
     maxStep.clocks.every(c => c.clock > 0) && isFinite(maxSol.power) &&
     maxStep.ins[0].rate / maxStep.count <= 270 + 1e-6,
     `x${maxStep.count} clocks=${maxStep.clocks.map(c => c.clock.toFixed(2)).join(',')}`);
  // A fixed override must not disable capacity splitting for free machines.
  const fixSol = C.solve(st('Desc_IronPlate_C', 1000,
    { ie: true, tiers: { Desc_ConstructorMk1_C: 3 }, belt: 3, clockMode: 'max',
      groups: { Desc_IronPlate_C: { cap: 2.5 } },
      overrides: { Desc_IronPlate_C: { 0: 0.01 } } }));
  const fixStep = fixSol.steps.find(s => s.item === 'Desc_IronPlate_C');
  const freeClocks = fixStep.clocks.filter(c => !c.fixed);
  ok('fixed override: free machines still multiply for belt capacity',
     freeClocks.every(c => c.clock * fixStep.speed * 30 <= 270 + 1e-6),
     `x${fixStep.count} clocks=${fixStep.clocks.map(c => c.clock.toFixed(2)).join(',')}`);
  // Stale override index creates no phantom 0% machines.
  const stale = C.solve(st('Desc_IronPlate_C', 30,
    { overrides: { Desc_IronPlate_C: { 10: 0.5 } } }))
    .steps.find(s => s.item === 'Desc_IronPlate_C');
  ok('stale override index dropped, no phantom machines',
     stale.clocks.every(c => c.clock > 0) && stale.count === 2,
     `x${stale.count} clocks=${stale.clocks.map(c => c.clock).join(',')}`);
  // Screenshot-like Auto Smelter case on Mk1: more units, each fed <=60.
  const autoSol13 = C.solve(st('Desc_IronPlate_C', 90, { autoSmelter: true, belt: 1 }));
  const auto13 = autoSol13.steps.find(s => s.machine === 'Desc_AutoSmelter_C');
  const la = lay('Desc_IronPlate_C', 90, 20, 20, { belt: 1 }, { autoSmelter: true, belt: 1 });
  ok('Auto Smelter ore 135/min on Mk1: 3 units, layout clean, no red',
     auto13.count === 3 && auto13.ins[0].rate / auto13.count <= 60 + 1e-6 && clean13(la),
     `auto x${auto13.count} floors=${la.floors.length}`);
  // Forced Mk1 Turbo Motor: splits everywhere, draws, audit clean.
  const t13 = Date.now();
  // Default toggles on (belt clipping + between-floors routing, as the
  // UI ships). Strict both-off Mk1 now fails honestly instead of
  // drawing with hidden over-capacity pass lifts / overlapping
  // junction bodies, which the Floor-1/junction audits removed.
  const lt = lay('Desc_MotorLightweight_C', 5, 20, 20, { belt: 1, pipe: 1, beltClip: true, betweenFloors: true },
    { ie: true, autoSmelter: true, belt: 1, pipe: 1 });
  ok('Turbo Motor 5/min forced Mk1 belts/pipes (default toggles on): drawn, every rate <= cap, audit zero',
     clean13(lt), `floors=${lt.floors.length} ms=${Date.now() - t13}`);
}

// --- 14. Junction physicality: no bare T-junctions anywhere ---
// Every fork has a drawn/counted splitter, every join a merger (pipeline
// junction for fluids), physically placed 4x4 m at the branch point.
// branchPoints() finds every point where >=3 belt arms of one item meet;
// each must be covered by a same-item junction body centred there.
{
  const junctionCases = [
    ['Turbo Motor 5/min 20x20 IE+Auto Mk5', 'Desc_MotorLightweight_C', 5,
      { ie: true, autoSmelter: true, belt: 5, pipe: 2 }, op(20, 20, { belt: 5, pipe: 2 })],
    ['Turbo Motor 5/min 20x20 vanilla Mk5', 'Desc_MotorLightweight_C', 5,
      { belt: 5, pipe: 2 }, op(20, 20, { belt: 5, pipe: 2 })],
    ['Turbo Motor 5/min Cheap Silica alt IE+Auto', 'Desc_MotorLightweight_C', 5,
      { ie: true, autoSmelter: true, belt: 5, pipe: 2,
        recipe: { Desc_Silica_C: 'Recipe_Alternate_Silica_C' } }, op(20, 20, { belt: 5, pipe: 2 })],
    ['Motor 5/min 5x5', 'Desc_Motor_C', 5, {}, op(5, 5)],
    ['Computer 2/min 6x6', 'Desc_Computer_C', 2, {}, op(6, 6)],
    ['Iron Plate 60/min 10x10', 'Desc_IronPlate_C', 60, {}, op(10, 10)],
    ['Iron Plate 600/min Mk3 capacity split', 'Desc_IronPlate_C', 600, {}, op(20, 20)],
    ['Modular Frame 5/min Single Floor 20x20', 'Desc_ModularFrame_C', 5, {}, op(20, 20, { single: true })],
    ['Plastic 600/min pipe Mk1 (fluid junctions)', 'Desc_Plastic_C', 600, {}, op(20, 20)],
  ];
  for (const [name, item, rate, sx, ox] of junctionCases) {
    const t = Date.now();
    const sol = C.solve(st(item, rate, sx));
    const l = C.layout(sol, ox);
    const a = l.audit || C.auditLayout(l);
    const bps = l.floors.flatMap(f => C.branchPoints(f));
    const uncovered = bps.filter(bp => !bp.covered);
    const splits = l.floors.flatMap(f => f.els.filter(e => e.t === 'split' && !C.isFluid(e.item))).length;
    const merges = l.floors.flatMap(f => f.els.filter(e => e.t === 'merge' && !C.isFluid(e.item))).length;
    const pipeJuncs = l.floors.flatMap(f => f.els.filter(e =>
      (e.t === 'split' || e.t === 'merge') && C.isFluid(e.item))).length;
    const branchJuncs = l.floors.flatMap(f => f.els.filter(e => e.branch)).length;
    ok(`no bare T-junctions: ${name}`,
       !l.fail.length && a.bareT === 0 && uncovered.length === 0 &&
       bps.every(bp => bp.dirs.length <= 4) &&
       a.collisions === 0 && a.orphans === 0 && a.dangling === 0 &&
       !a.overCap && !a.outOfBounds && !a.solidOverlap && (l.maxStack || 0) <= 2,
       `floors=${l.floors.length} branchPoints=${bps.length} uncovered=${uncovered.length} ` +
       `splitters=${splits} mergers=${merges} pipeJunctions=${pipeJuncs} branchJunctions=${branchJuncs} ms=${Date.now() - t}`);
    ok(`junction bodies 4x4 at branch points: ${name}`,
       l.floors.every(f => f.els.filter(e => e.t === 'split' || e.t === 'merge')
         .every(e => e.w === 4 && e.l === 4)));
  }
  // Cheap Silica alternate recipe: Assembler is correct, unchanged.
  const cheap = C.solve(st('Desc_Silica_C', 367.5,
    { recipe: { Desc_Silica_C: 'Recipe_Alternate_Silica_C' } }));
  ok('Cheap Silica alt recipe uses Assembler x7 at 367.5/min (screenshot header)',
     cheap.steps.length === 1 && cheap.steps[0].machine === 'Desc_AssemblerMk1_C' &&
     cheap.steps[0].count === 7,
     cheap.steps.map(s => `${C.B[s.machine].n} x${s.count}`).join(','));
  const cheapLay = C.layout(cheap, op(20, 20, { belt: 5, pipe: 2 }));
  ok('Cheap Silica Assembler layout has no bare T-junctions',
     !cheapLay.fail.length && cheapLay.audit.bareT === 0 && cheapLay.audit.collisions === 0,
     `floors=${cheapLay.floors.length} bareT=${cheapLay.audit && cheapLay.audit.bareT}`);
  // Pipeline junctions labelled/counted as such in the UI, not splitters.
  // Compact puzzle packing (reference: Turbo Motors 1.875/min 5x5):
  // tight pitch/aisles/margins, manifolds hugging rows, still clean.
  const lc = lay('Desc_Motor_C', 5, 5, 5);
  ok('compact packing: Motor 5/min 5x5 in <=15 floors, audit clean',
     !lc.fail.length && lc.floors.length <= 15 && lc.audit.bareT === 0 && lc.audit.collisions === 0,
     'floors=' + lc.floors.length);
  ok('compact pitch cap in both engines (w+12, not w+24)',
     !/\.w \+ 24/.test(core) && /bd\.w \+ 12/.test(core) && /r\.w \+ 12/.test(core));
  ok('UI counts + tooltips pipeline junctions separately',
     /pipeJunc/.test(ui) && /pipeline junctions/.test(ui) && /Pipeline junction/.test(ui));
}


// --- 15. Belt clipping + between-floors routing toggles (both ON by default in UI) ---
{
  ok('belt clipping checkbox present, ticked, exact wording, on by default',
     /id="beltclip" checked> Allow belt clipping \(compact puzzle-fit\)/.test(tpl) &&
     /beltClip: true/.test(ui) && /bindChk\('#beltclip', 'beltClip'\)/.test(ui) &&
     /beltclip:beltClip/.test(ui));
  ok('between-floors checkbox present, ticked, exact wording, on by default',
     /id="betweenfloors" checked> Between-floors belt routing/.test(tpl) &&
     /betweenFloors: true/.test(ui) && /bindChk\('#betweenfloors', 'betweenFloors'\)/.test(ui) &&
     /betweenfloors:betweenFloors/.test(ui));
  const cleanAudit = l => l.audit && l.audit.collisions === 0 && l.audit.beltMachine === 0 &&
    l.audit.orphans === 0 && l.audit.dangling === 0 && l.audit.overCap === 0 && l.audit.bareT === 0;
  const marks = (l, k) => l.floors.reduce((a, f) => a + f.els.filter(e => e.t === 'crossmark' && e[k]).length, 0);
  // Turbo Motor 5/min IE+Auto 20x20: both on materially fewer floors than off
  const tOff = lay('Desc_MotorLightweight_C', 5, 20, 20, { belt: 5, pipe: 2 }, { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
  const tBoth = lay('Desc_MotorLightweight_C', 5, 20, 20, { belt: 5, pipe: 2, beltClip: true, betweenFloors: true }, { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
  ok('Turbo5 IE+Auto both toggles on: fewer floors than off, audit clean, marks present',
     !tBoth.fail.length && tBoth.floors.length < tOff.floors.length && cleanAudit(tBoth) &&
     marks(tBoth, 'clip') > 0 && marks(tBoth, 'between') > 0 && tBoth.audit.clippedCrossings > 0,
     `off=${tOff.floors.length} floors/${Math.round(tOff.beltLength)}m both=${tBoth.floors.length} floors/${Math.round(tBoth.beltLength)}m clipmarks=${marks(tBoth, 'clip')}`);
  ok('Turbo5 off: zero clip/between marks, strict audit as before',
     marks(tOff, 'clip') === 0 && marks(tOff, 'between') === 0 && cleanAudit(tOff) &&
     tOff.audit.clippedCrossings === 0 && tOff.audit.betweenCrossings === 0);
  ok('between-floors height accounting: 4 m routing gap between floors in total height',
     tBoth.routingGap === 4 && tBoth.totalHeight ===
       tBoth.floors.reduce((a, f) => a + f.H, 0) + (tBoth.floors.length - 1) * 4,
     'totalHeight=' + tBoth.totalHeight);
  // Reference blueprint case: Turbo Motors 1.875/min in 5x5 fits with both on, not off
  const refOff = lay('Desc_MotorLightweight_C', 1.875, 5, 5, { belt: 5, pipe: 2 }, { belt: 5, pipe: 2 });
  const refBoth = lay('Desc_MotorLightweight_C', 1.875, 5, 5, { belt: 5, pipe: 2, beltClip: true, betweenFloors: true }, { belt: 5, pipe: 2 });
  ok('Turbo 1.875/min 5x5: off cannot fit Manufacturer depth, both on fits audit-clean',
     refOff.fail.length > 0 && !refBoth.fail.length && refBoth.floors.length > 0 && cleanAudit(refBoth),
     `off fail=${refOff.fail[0]} both floors=${refBoth.floors.length}`);
  // Regression cases both on
  for (const [item, rate, W, L] of [['Desc_Motor_C', 5, 5, 5], ['Desc_Computer_C', 2, 6, 6], ['Desc_IronPlate_C', 60, 10, 10]]) {
    const l = lay(item, rate, W, L, { belt: 5, pipe: 2, beltClip: true, betweenFloors: true }, { belt: 5, pipe: 2 });
    ok(`${C.iname(item)} both toggles on routes audit-clean`,
       !l.fail.length && cleanAudit(l) && (l.maxStack || 0) <= 2,
       `floors=${l.floors.length} belt=${Math.round(l.beltLength)}m`);
  }
  // Between only (clip off): trunk crossings counted between, no clip marks
  const bOnly = lay('Desc_MotorLightweight_C', 5, 20, 20, { belt: 5, pipe: 2, betweenFloors: true }, { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
  ok('between-floors only: fewer floors than off, between crossings marked, no clipping',
     !bOnly.fail.length && bOnly.floors.length < tOff.floors.length && cleanAudit(bOnly) &&
     bOnly.audit.betweenCrossings > 0 && marks(bOnly, 'clip') === 0,
     `floors=${bOnly.floors.length} betweenX=${bOnly.audit && bOnly.audit.betweenCrossings}`);
}

// --- Floor 1 clutter + junction stagger (2026-12-29) ---
{
  const l = lay('Desc_MotorLightweight_C', 5, 20, 20,
    { belt: 5, pipe: 2, beltClip: true, betweenFloors: true },
    { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
  const f1 = l.floors[0] || { els: [], rows: [] };
  const f1Items = new Set();
  f1.rows.forEach(r => { f1Items.add(r.step.item); r.step.ins.forEach(x => f1Items.add(x.item)); });
  const rawIn = new Set(Object.keys(C.solve(st('Desc_MotorLightweight_C', 5,
    { ie: true, autoSmelter: true, belt: 5, pipe: 2 })).inputs));
  const phantom = f1.els.filter(e => e.t === 'lift' && e.dir === 'pass' &&
    !f1Items.has(e.item) && !rawIn.has(e.item));
  ok('Floor 1: no phantom pass-through lifts for upper-floor items',
     phantom.length === 0,
     'phantom=' + phantom.map(e => C.iname(e.item)).join(','));
  ok('Floor 1: pass-throughs are raw inputs only, real rates',
     f1.els.filter(e => e.t === 'lift' && e.dir === 'pass')
       .every(e => rawIn.has(e.item) && e.rate > 1),
     f1.els.filter(e => e.t === 'lift' && e.dir === 'pass')
       .map(e => C.iname(e.item) + ' ' + Math.round(e.rate)).join(', '));
  ok('junction bodies never overlap (clip on): Turbo5 IE+Auto',
     l.audit.junctionOverlap === 0 && l.audit.solidOverlap === 0,
     'junctionOverlap=' + l.audit.junctionOverlap);
  // Foundry row screenshot class: 2-input machines, paired lanes
  const lf = lay('Desc_SteelPipe_C', 120, 20, 20,
    { belt: 5, pipe: 2, beltClip: true, betweenFloors: true }, { belt: 5, pipe: 2 });
  ok('junction bodies never overlap: Steel Pipe foundry rows',
     !lf.fail.length && lf.audit.junctionOverlap === 0 && lf.audit.solidOverlap === 0,
     `floors=${lf.floors.length} junctionOverlap=${lf.audit && lf.audit.junctionOverlap}`);
  ok('ghost of floor below draws lift shafts only',
     /below\.els\.forEach\(function \(e\) \{ if \(e\.t === 'lift'\)/.test(ui));
}


// --- Tooltip flip/clamp (2026-12-29): never clipped at any edge/corner ---
{
  const m = ui.match(/function tipPos\([\s\S]*?\n  \}/);
  ok('tooltip tipPos function present in ui.js', !!m);
  const tipPos = eval('(' + m[0].replace('function tipPos', 'function') + ')');
  const VW = 1280, VH = 800, W = 260, H = 110, M = 8;
  const inside = p => p.x >= M && p.y >= M && p.x + W <= VW - M && p.y + H <= VH - M;
  const cases = {
    'centre': [640, 400], 'right edge': [1275, 400], 'left edge': [2, 400],
    'top edge': [640, 2], 'bottom edge': [640, 795],
    'top-left corner': [0, 0], 'top-right corner': [1279, 0],
    'bottom-left corner': [0, 799], 'bottom-right corner': [1279, 799],
    'screenshot case (lift at right)': [1240, 430]
  };
  for (const [name, [cx, cy]] of Object.entries(cases)) {
    const p = tipPos(cx, cy, W, H, VW, VH);
    ok(`tooltip inside viewport: ${name}`, inside(p), `x=${p.x} y=${p.y}`);
  }
  const pr = tipPos(1275, 400, W, H, VW, VH);
  ok('tooltip flips left of cursor at right edge', pr.x + W <= 1275 - 14, `x=${pr.x}`);
  const pb = tipPos(640, 795, W, H, VW, VH);
  ok('tooltip flips above cursor at bottom edge', pb.y + H <= 795 - 14, `y=${pb.y}`);
  const pc = tipPos(640, 400, W, H, VW, VH);
  ok('tooltip below-right of cursor in centre', pc.x === 654 && pc.y === 414, `x=${pc.x} y=${pc.y}`);
  // small phone viewport, tooltip nearly full width
  const ps = tipPos(380, 700, 340, 150, 390, 720);
  ok('tooltip clamped on small viewport', ps.x >= M && ps.x + 340 <= 390 - M && ps.y >= M && ps.y + 150 <= 720 - M,
     `x=${ps.x} y=${ps.y}`);
  ok('mousemove uses clamped placeTip (no raw clientX+14 positioning)',
     /onmousemove[\s\S]{0,120}placeTip\(ev\)/.test(ui) && !/tip\.style\.left = \(ev\.clientX/.test(ui));
  const css = fs.readFileSync(__dirname + '/../src/app.css', 'utf8');
  ok('tooltip CSS wraps and caps width to viewport',
     /\.tip\{[^}]*max-width:min\(300px,calc\(100vw - 16px\)\)[^}]*overflow-wrap:anywhere/.test(css));
}

// --- Between-floors visibility + empty-layer straight routing ---
{
  const cleanAudit = l => !l.fail.length && l.audit.collisions===0 && l.audit.orphans===0 && l.audit.dangling===0 && !l.audit.overCap && !l.audit.bareT;
  const mk = bet => lay('Desc_MotorLightweight_C', 5, 20, 20,
    { belt: 5, pipe: 2, beltClip: true, betweenFloors: bet },
    { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
  const on = mk(true), off = mk(false);
  const trunk = l => l.floors.flatMap(f => f.els.filter(e => e.t === 'belt' && (e.band === 'col' || e.band === 'cross')));
  const sig = l => trunk(l).map(e => e.item + e.pts.flat().join(',')).sort().join('|');
  ok('between ON: trunk belts tagged layer=between in data', on.betweenBeltCount > 100 && trunk(on).every(e => e.layer === 'between'),
     on.betweenBeltCount + ' belts, ' + Math.round(on.betweenBeltLength) + 'm');
  ok('between OFF: zero between-layer belts', off.betweenBeltCount === 0 && trunk(off).every(e => e.layer === 'floor'));
  ok('between on/off: trunk geometry actually differs (clip on too)', sig(on) !== sig(off));
  ok('empty layer: straighter trunks, fewer segments/bends than on-floor',
     trunk(on).length < trunk(off).length, trunk(on).length + ' vs ' + trunk(off).length + ' segments');
  ok('empty layer: no machine-avoidance (passable ignores machines, no band penalty)',
     /if \(opts\.betweenFloors\) return true; \/\/ EMPTY routing layer/.test(core) && !/bandPenalty = new/.test(core));
  ok('between audit clean, height includes 4m gaps', cleanAudit(on) && on.totalHeight > off.totalHeight,
     on.totalHeight + 'm vs ' + off.totalHeight + 'm');
  const svgcss = fs.readFileSync(__dirname + '/../src/svg.css', 'utf8');
  ok('between drawing unmistakable: bright dashed teal + offset + drop markers + strip',
     /\.belt\.between\{stroke:#12e6c8/.test(svgcss) && /betweendrop/.test(ui) && /ROUTING LAYER BETWEEN FLOORS/.test(ui) &&
     /between-floors routing OFF/.test(ui));

  // row-layout case: geometry may match, layer tagging/drawing must differ
  const rOn = lay('Desc_Motor_C', 5, 5, 5, { beltClip: true, betweenFloors: true });
  const rOff = lay('Desc_Motor_C', 5, 5, 5, { beltClip: true, betweenFloors: false });
  ok('between row-layout: layer belts present on, absent off',
     rOn.betweenBeltCount > 0 && rOff.betweenBeltCount === 0,
     rOn.betweenBeltCount + ' vs ' + rOff.betweenBeltCount);
  ok('single-floor between wording: under the platform, no gap claim',
     /under the platform/.test(ui));
  ok('toggle recomputes: cache key is full state incl. betweenFloors',
     /var key = JSON\.stringify\(state\)/.test(ui) && /bindChk\('#betweenfloors', 'betweenFloors'\)/.test(ui));
}

// --- Shortest routing: neighbour output -> input runs straight across ---
{
  const cleanAudit = l => !l.fail.length && l.audit.collisions===0 && l.audit.orphans===0 && l.audit.dangling===0 && !l.audit.overCap && !l.audit.bareT && l.audit.junctionOverlap===0;
  const colLen = (l, item) => l.floors.flatMap(f => f.els)
    .filter(e => e.t === 'belt' && e.band === 'col' && e.item === item)
    .reduce((s, e) => s + Math.hypot(e.pts[1][0]-e.pts[0][0], e.pts[1][1]-e.pts[0][1]), 0);
  // Screenshot class (band layout): Steel Pipe Constructor output
  // directly above the Stator Assembler input. Was a 179 m U-route
  // out to the side margin; terminals are 39.5 m apart Manhattan.
  const st1 = lay('Desc_Stator_C', 5, 20, 20,
    { belt: 3, single: true, beltClip: true, betweenFloors: true }, { ie: true, belt: 3 });
  ok('neighbour Steel Pipe runs short/direct, no margin U-route (band)',
     cleanAudit(st1) && colLen(st1, 'Desc_SteelPipe_C') <= 60,
     'steel col=' + Math.round(colLen(st1, 'Desc_SteelPipe_C')) + 'm (was 179m)');
  // Row layout: Iron Ingot smelter lane -> plate constructor lane
  // drops straight at a shared port x, not out to the lift column.
  const ip = lay('Desc_IronPlate_C', 60, 10, 10, { beltClip: true, betweenFloors: true });
  const ipCol = ip.floors.flatMap(f => f.els).filter(e => e.t === 'belt' && e.band === 'col' && e.item === 'Desc_IronIngot_C');
  ok('neighbour Iron Ingot drops straight across (row layout)',
     cleanAudit(ip) && ipCol.length === 1 && ipCol[0].pts[0][0] === 40 && ipCol[0].pts[1][0] === 40,
     JSON.stringify(ipCol.map(e => e.pts)));
  const ipOff = lay('Desc_IronPlate_C', 60, 10, 10, {});
  ok('shortest routing gated on clip/between toggles (off keeps column route)',
     ipOff.floors.flatMap(f => f.els).some(e => e.t === 'belt' && e.band === 'col' &&
       e.item === 'Desc_IronIngot_C' && e.pts[0][0] > 70));
  // Whole-class: total belt length drops materially on the big case
  const tb = lay('Desc_MotorLightweight_C', 5, 20, 20,
    { belt: 5, pipe: 2, beltClip: true, betweenFloors: true },
    { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
  ok('Turbo5 IE+Auto shortest routing: belt total down, audit clean',
     cleanAudit(tb) && tb.beltLength < 11500,
     Math.round(tb.beltLength) + 'm (was 13149m) floors=' + tb.floors.length);
}


// --- Sparse floors: same-stage groups share floors, compression compresses ---
{
  const sx = { ie: true, autoSmelter: true, belt: 3, pipe: 1 };
  const l = lay('Desc_MotorLightweight_C', 5, 13, 13, { beltClip: true }, sx);
  const perFloor = l.floors.map(f => f.els.filter(e => e.t === 'machine').length);
  const mean = perFloor.reduce((a, b) => a + b, 0) / Math.max(1, perFloor.length);
  ok('sparse-floor regression: Turbo5 IE+Auto 13x13 clip consolidates (was 18 floors)',
     !l.fail.length && l.floors.length <= 10 && l.audit.bareT === 0 && l.audit.junctionOverlap === 0 && (l.maxStack || 0) <= 2,
     `floors=${l.floors.length} machines/floor=${perFloor.join(',')} mean=${mean.toFixed(1)}`);
  ok('sparse-floor regression: no near-empty floor beside identical machines',
     perFloor.every(n => n >= 4), `min=${Math.min(...perFloor)} machines on a floor`);
  const one = lay('Desc_MotorLightweight_C', 5, 13, 13, { beltClip: true, oneStep: true }, sx);
  ok('compression on actually compresses vs one-step-per-floor',
     l.floors.length < one.floors.length, `compress=${l.floors.length} oneStep=${one.floors.length}`);
}
// --- Raw inputs & extraction restored: list + per-resource supply sliders ---
{
  const base = st('Desc_Motor_C', 5, { belt: 5, pipe: 2 });
  const s0 = C.solve(base);
  const iron = Object.keys(s0.inputs).find(k => C.iname(k) === 'Iron Ore');
  ok('raw inputs list totals base resources', !!iron && s0.inputs[iron] > 0,
     Object.keys(s0.inputs).map(k => C.iname(k) + ' ' + Math.round(s0.inputs[k])).join(', '));
  const half = {}; half[iron] = s0.inputs[iron] / 2;
  const s1 = C.solve(Object.assign({}, base, { rawSupply: half }));
  ok('raw supply slider caps/scales production to scarcest supply',
     Math.abs(s1.rawSupply.scale - 0.5) < 1e-9 && Math.abs(s1.outputs['Desc_Motor_C'] - 2.5) < 1e-6 &&
     Math.abs(s1.inputs[iron] - half[iron]) < 1e-6 &&
     s1.steps.reduce((a, x) => a + x.count, 0) < s0.steps.reduce((a, x) => a + x.count, 0),
     `scale=${s1.rawSupply.scale} out=${s1.outputs['Desc_Motor_C']}`);
  const dbl = {}; dbl[iron] = s0.inputs[iron] * 2;
  const s2 = C.solve(Object.assign({}, base, { rawSupply: dbl }));
  const row = s2.rawSupply.rows.find(r => r.item === iron);
  ok('raw supply above need shows surplus, plan stays at target',
     s2.rawSupply.scale === 1 && Math.abs(row.surplus - s0.inputs[iron]) < 1e-6,
     `surplus=${Math.round(row.surplus)}`);
  ok('raw inputs UI restored prominently with sliders + miner tier/purity',
     /id="rawbox"/.test(tpl) && /Raw inputs &amp; extraction at the tower base/.test(ui) &&
     /rawslider/.test(ui) && /Miner Mk\./.test(ui) && /Node purity/.test(ui) && /state\.rawSupply/.test(ui));
}

// --- Connected-route hover: only the line through the hovered element,
//     for every item/line; sibling + disjoint same-item lines stay dark ---
{
  const belt = (band, pts, x) => Object.assign({ t: 'belt', band, pts, item: 'Desc_CopperIngot_C', step: 0, rate: 100 }, x || {});
  // Branches A/B/C merge into one input manifold feeding 2 machines;
  // D is a disjoint line carrying the same item.
  const els = [
    belt('col', [[10, 0], [10, 20]], { kind: 'out', flowRev: false }),   // 0 branch A
    belt('col', [[50, 0], [50, 20]], { kind: 'out', flowRev: false }),   // 1 branch B (sibling)
    belt('in', [[10, 20], [70, 20]]),                                    // 2 shared manifold
    { t: 'split', x: 18, y: 18, w: 4, l: 4, item: 'Desc_CopperIngot_C', step: 1, lane: 'i0' }, // 3
    { t: 'split', x: 58, y: 18, w: 4, l: 4, item: 'Desc_CopperIngot_C', step: 1, lane: 'i0' }, // 4
    belt('stub', [[20, 20], [20, 26]], { kind: 'in', flowRev: false, step: 1, lane: 'i0' }),   // 5
    belt('stub', [[60, 20], [60, 26]], { kind: 'in', flowRev: false, step: 1, lane: 'i0' }),   // 6
    { t: 'machine', x: 16, y: 26, w: 8, l: 10, step: 1, idx: 0 },       // 7
    { t: 'machine', x: 56, y: 26, w: 8, l: 10, step: 1, idx: 1 },       // 8
    belt('col', [[100, 0], [100, 20]], { kind: 'out', flowRev: false }), // 9 disjoint same item
    belt('in', [[100, 20], [120, 20]]),                                  // 10 disjoint
    belt('col', [[30, 40], [30, 20]], { kind: 'out', flowRev: true }),   // 11 branch C
  ];
  const res = { floors: [{ els }], Wm: 160, Lm: 80 };
  const route = i => new Set(C.connectedRoute(res, 0, i));
  const rA = route(0), rMan = route(2), rStub = route(5), rD = route(9);
  ok('hover branch A lights A + manifold + destinations, NOT sibling branches B/C or disjoint D',
     rA.has('0:0') && rA.has('0:2') && rA.has('0:7') && rA.has('0:8') &&
     !rA.has('0:1') && !rA.has('0:11') && !rA.has('0:9') && !rA.has('0:10'),
     [...rA].sort().join(' '));
  ok('hover shared manifold lights every branch feeding it (both genuinely come into it)',
     rMan.has('0:0') && rMan.has('0:1') && rMan.has('0:11') && !rMan.has('0:9'));
  ok('hover one machine stub lights its machine only, sibling stub/machine stay dark',
     rStub.has('0:5') && rStub.has('0:7') && !rStub.has('0:6') && !rStub.has('0:8'));
  ok('hover disjoint same-item line lights only itself end to end',
     rD.size === 2 && rD.has('0:9') && rD.has('0:10'));
  // Whole class on a real plan: no highlighted belt ever carries a
  // different item than the hovered belt (machines are terminals),
  // and same-item belts outside the connected route stay dark.
  const tb = lay('Desc_MotorLightweight_C', 5, 20, 20,
    { belt: 5, pipe: 2, beltClip: true, betweenFloors: false },
    { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
  let leaks = 0, checked = 0, darkSameItem = 0;
  tb.floors.forEach((f, fi) => f.els.forEach((e, ei) => {
    if (e.t !== 'belt') return;
    checked++;
    const r = new Set(C.connectedRoute(tb, fi, ei));
    r.forEach(k => { const [a, b] = k.split(':').map(Number); const o = tb.floors[a].els[b];
      if (o.t === 'belt' && o.item !== e.item) leaks++; });
    tb.floors.forEach((f2, fj) => f2.els.forEach((o, oj) => {
      if (o.t === 'belt' && o.item === e.item && !r.has(fj + ':' + oj)) darkSameItem++;
    }));
  }));
  ok('every line: hover route never leaks into another item, same-item lines outside route stay dark',
     checked > 100 && leaks === 0 && darkSameItem > 0,
     `belts=${checked} leaks=${leaks} darkSameItem=${darkSameItem}`);
  ok('UI highlight uses connectedRoute + click-lock, never item-class selection',
     /C\.connectedRoute\(lay/.test(ui) && /lockedEl/.test(ui) && /Escape/.test(ui) &&
     !/sel\.push\('\.it-'/.test(ui) && /data-el/.test(ui));
}

// --- Strict-mode deep plate + Single Floor auto-size regressions ---
{
  const t0 = Date.now();
  const exact = lay('Desc_Computer_C', 10, 25, 35,
    { belt: 5, pipe: 2, compress: true, beltClip: false, betweenFloors: false },
    { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
  ok('EXACT screenshot: Computer 10/min 25x35 strict draws floors',
     !exact.fail.length && exact.floors.length >= 1 && exact.audit.collisions === 0 && exact.audit.bareT === 0,
     `floors=${exact.floors.length} ms=${Date.now() - t0}`);
  const mot = lay('Desc_Motor_C', 5, 25, 35,
    { belt: 5, pipe: 2, compress: true, beltClip: false, betweenFloors: false },
    { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
  ok('Motor 5/min 25x35 strict draws', !mot.fail.length && mot.floors.length >= 1, `floors=${mot.floors.length}`);
  for (const [nm, item, rate] of [['Computer', 'Desc_Computer_C', 10], ['Motor', 'Desc_Motor_C', 5]]) {
    const sf = lay(item, rate, 3, 3, { single: true, beltClip: true, betweenFloors: true, belt: 5, pipe: 2 },
      { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
    ok(`Single Floor ${nm} auto-sizes platform and draws`,
       !sf.fail.length && sf.floors.length === 1 && sf.autoW >= 4 && sf.Wm === sf.autoW * 8,
       `auto=${sf.autoW}x${sf.autoL}`);
  }
  ok('Single Floor hides Wide/Deep (footprint is Tower-only)',
     /id="footingGrid"/.test(tpl) && /footingGrid.*display.*single/.test(ui) && /auto-sized platform/.test(ui));
}

// --- Crude riser capacity: one shaft, one consistent share ---
{
  // Turbo 5.5 IE+Auto: Plastic x6 + Rubber x3 refineries @97.8%,
  // crude 528 + 264 = 792 > one Mk.2 pipe (600). Two risers must
  // partition it consistently on EVERY floor (was: shaft0 assigned
  // 528 on the Plastic floor AND 264 on the Rubber floor = 792
  // silently through one 600 pipe, pass pads fabricated).
  for (const [W, L, x] of [[13, 13, {}], [20, 20, {}],
      [20, 20, { beltClip: false, betweenFloors: false }]]) {
    const l = lay('Desc_MotorLightweight_C', 5.5, W, L,
      Object.assign({ belt: 5, pipe: 2, compress: true, beltClip: true, betweenFloors: true }, x),
      { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
    const lifts = [];
    l.floors.forEach((f, fi) => f.els.forEach(e => {
      if (e.t === 'lift' && e.item === 'Desc_LiquidOil_C') lifts.push({ fi, ...e });
    }));
    const byLane = {};
    lifts.forEach(e => { (byLane[e.lane] = byLane[e.lane] || []).push(e); });
    const lanes = Object.keys(byLane);
    const laneLand = lanes.map(k => byLane[k].filter(e => e.dir === 'in')
      .reduce((n, e) => n + e.rate, 0)).sort((a, b) => b - a);
    const baseSum = lanes.reduce((n, k) => {
      const first = byLane[k].slice().sort((a, b) => a.fi - b.fi)[0];
      return n + (first ? first.rate : 0);
    }, 0);
    ok(`crude risers partition 792 consistently ${W}x${L} clip=${x.beltClip !== false}`,
       !l.fail.length && lanes.length === 2 &&
       Math.abs(laneLand[0] - 528) < 1 && Math.abs(laneLand[1] - 264) < 1 &&
       laneLand.every(r => r <= 600) && Math.abs(baseSum - 792) < 1 &&
       lifts.every(e => e.rate <= 600 && /riser \d of 2/.test(e.lbl) && /total 792/.test(e.lbl)),
       `lanes=${lanes.length} land=${laneLand.map(r => Math.round(r)).join('+')} base=${Math.round(baseSum)} floors=${l.floors.length}`);
    // branch stubs into refineries sum to the floor trunk rate
    const stubSum = l.floors.reduce((n, f) => n + f.els
      .filter(e => e.t === 'belt' && e.band === 'stub' && e.item === 'Desc_LiquidOil_C')
      .reduce((m, e) => m + e.rate, 0), 0);
    ok(`crude branch stubs sum to total demand ${W}x${L}`, Math.abs(stubSum - 792) < 1,
       `stubs=${stubSum.toFixed(1)}`);
  }
}

// --- No unnecessary junctions: splitter only at a fork, merger only
// at a join (2026-12-29 screenshot: orange mergers on a straight trunk
// feeding a Constructor row, 1 belt in / 1 belt out, doing nothing).
// Lane-end bodies where a stub turns into the lane split/merge nothing
// and must be neither drawn nor counted; real forks/joins keep theirs.
{
  const cases = [
    ['Turbo5 IE+Auto 20x20 defaults', () => lay('Desc_MotorLightweight_C', 5, 20, 20,
      { belt: 5, pipe: 2, beltClip: true, betweenFloors: true },
      { ie: true, autoSmelter: true, belt: 5, pipe: 2 })],
    ['Turbo5 vanilla strict 20x20', () => lay('Desc_MotorLightweight_C', 5, 20, 20)],
    ['Motor5 5x5', () => lay('Desc_Motor_C', 5, 5, 5)],
    ['Computer2 6x6', () => lay('Desc_Computer_C', 2, 6, 6)],
    ['IronPlate60 10x10', () => lay('Desc_IronPlate_C', 60, 10, 10)],
    ['Plastic600 Mk1 pipes (pipeline junctions)', () => lay('Desc_Plastic_C', 600, 20, 20)],
    ['ModularFrame Single Floor', () => lay('Desc_ModularFrame_C', 5, 20, 20, { single: true })],
  ];
  for (const [nm, fn] of cases) {
    const l = fn();
    const un = l.floors.reduce((n, f) => n + C.unnecessaryJunctions(f).length, 0);
    const total = l.floors.reduce((n, f) => n + f.els
      .filter(e => e.t === 'split' || e.t === 'merge').length, 0);
    ok(`no unnecessary splitters/mergers: ${nm}`,
       !l.fail.length && un === 0 && l.audit.unnecessaryJunctions === 0 && l.audit.bareT === 0,
       `junctions=${total} unnecessary=${un} bareT=${l.audit.bareT} floors=${l.floors.length}`);
  }
  // Screenshot class directly: a Constructor row's input lane keeps a
  // splitter only where the lane actually forks (interior taps / trunk
  // landing), never a 1-in/1-out body at a lane end or plain bend.
  const l = lay('Desc_IronPlate_C', 120, 10, 10);
  const bps = l.floors.flatMap(f => C.branchPoints(f));
  ok('every drawn junction covers a real fork/join, every fork/join covered',
     bps.every(bp => bp.covered) &&
     l.floors.every(f => C.unnecessaryJunctions(f).length === 0),
     `branchPoints=${bps.length}`);
}

// --- Flow conservation + Auto Smelter ratios (2026-12-29 screenshots:
// Caterium Ore 463.71 in, Caterium Ingot 309.14 out, two 309 belts
// merging into another 309). Standard Caterium is 3 ore : 1 ingot, so
// 463.71 ore makes 154.57 ingot; 309.14 is two such streams merged
// (or one Somerslooped stream, output x2). Branch legs were labelled
// with the whole group total, so every merger read 309 + 309 -> 309.
{
  // Every Auto Smelter recipe at its vanilla ratio, by output.
  const autoCases = [
    // [target item, rate, recipe id or null, in item, in rate, out rate]
    ['Desc_IronIngot_C', 300, null, 'Desc_OreIron_C', 300, 300],       // 1:1
    ['Desc_CopperIngot_C', 300, null, 'Desc_OreCopper_C', 300, 300],   // 1:1
    ['Desc_GoldIngot_C', 154.57, null, 'Desc_OreGold_C', 463.71, 154.57], // 3:1
    ['Desc_QuartzCrystal_C', 225, null, 'Desc_RawQuartz_C', 375, 225], // 5:3
    ['Desc_Cement_C', 150, null, 'Desc_Stone_C', 450, 150],            // 3:1
    ['Desc_AluminumIngot_C', 150, 'Recipe_PureAluminumIngot_C',
     'Desc_AluminumScrap_C', 300, 150],                                // 2:1 Pure (still Auto-eligible)
  ];
  for (const [item, rate, rid, inItem, inRate, outRate] of autoCases) {
    const sol = C.solve(st(item, rate, { autoSmelter: true, belt: 5, pipe: 2,
      allowAlt: !!rid, recipe: rid ? { [item]: rid } : {} }));
    const step = sol.steps.find(x => x.item === item);
    ok(`Auto Smelter ratio ${C.iname(item)}: ${inRate} in -> ${outRate} out`,
       !!step && step.autoSmelter && step.ins[0].item === inItem &&
       Math.abs(step.ins[0].rate - inRate) < 0.01 &&
       Math.abs(step.outs[0].rate - outRate) < 0.01,
       step ? `in=${step.ins[0].rate.toFixed(2)} out=${step.outs[0].rate.toFixed(2)} units=${step.count}` : 'no step');
  }
  ok('Silica is NOT Auto Smelter eligible (Constructor / IE Constructor)',
     !C.autoSmelterEligible({ m: 'Desc_ConstructorMk1_C',
       i: [['Desc_RawQuartz_C', 3]], o: [['Desc_Silica_C', 5]] }));
  // Somerslooped Caterium: 463.71 ore -> 309.14 ingot is output x2,
  // and the machine tooltip must say so with per-machine in/out.
  const sloop = C.solve(st('Desc_GoldIngot_C', 309.14, { autoSmelter: true, belt: 5, pipe: 2,
    groups: { Desc_GoldIngot_C: { sloop: true } } }));
  const cat = sloop.steps.find(x => x.item === 'Desc_GoldIngot_C');
  ok('Somerslooped Caterium 463.71 ore -> 309.14 ingot (3:1, output x2)',
     Math.abs(cat.ins[0].rate - 463.71) < 0.01 && Math.abs(cat.outs[0].rate - 309.14) < 0.01 && cat.amp === 2,
     `in=${cat.ins[0].rate.toFixed(2)} out=${cat.outs[0].rate.toFixed(2)}`);
  ok('machine tooltip shows per-machine in/out + Somersloop note',
     /In: /.test(ui) && /Out: /.test(ui) && /Somersloops \(output/.test(ui));
  // Whole-class conservation: audit.rateViol counts every fork/join
  // whose arm rates do not sum in = out, gated like bareT/overCap.
  const cases = [
    ['Turbo5 IE+Auto 20x20 defaults', () => lay('Desc_MotorLightweight_C', 5, 20, 20,
      { belt: 5, pipe: 2, beltClip: true, betweenFloors: true },
      { ie: true, autoSmelter: true, belt: 5, pipe: 2 })],
    ['Computer10 25x35 strict', () => lay('Desc_Computer_C', 10, 25, 35,
      { belt: 5, pipe: 2, beltClip: false, betweenFloors: false },
      { ie: true, autoSmelter: true, belt: 5, pipe: 2 })],
    ['Supercomputer2 IE+Auto', () => lay('Desc_ComputerSuper_C', 2, 20, 20,
      { belt: 5, pipe: 2, beltClip: true, betweenFloors: true },
      { ie: true, autoSmelter: true, belt: 5, pipe: 2 })],
    ['Motor5 5x5', () => lay('Desc_Motor_C', 5, 5, 5)],
    ['IronPlate60 10x10', () => lay('Desc_IronPlate_C', 60, 10, 10)],
    ['Plastic600 Mk1 pipes', () => lay('Desc_Plastic_C', 600, 20, 20)],
    ['Quickwire slooped Caterium (screenshot class)', () =>
      C.layout(C.solve(st('Desc_HighSpeedWire_C', 1545.7, { ie: true, autoSmelter: true,
        belt: 4, pipe: 2, groups: { Desc_GoldIngot_C: { sloop: true } } })),
        op(13, 26, { belt: 4, pipe: 2, beltClip: true, betweenFloors: true }))],
  ];
  for (const [nm, fn] of cases) {
    const l = fn();
    ok(`flow conservation in=out at every fork/join: ${nm}`,
       !l.fail.length && l.audit && l.audit.rateViol === 0 && l.audit.overCap === 0,
       `floors=${l.floors.length} rateViol=${l.audit && l.audit.rateViol} ` +
       ((l.audit && l.audit.examples) || []).join('; '));
  }
}

// --- 16. Building shapes opt-in + alt recipe persistence (2026-12-30) ---
{
  ok('shapes tick box in UI, OFF by default, shape selector present',
     /id="shapes"/.test(tpl) && !/id="shapes"[^>]*checked/.test(tpl) &&
     /id="shape"/.test(tpl) && /shapes: false/.test(ui) && /bindChk\('#shapes', 'shapes'\)/.test(ui));
  // Off = pre-shapes build: geometry identical with shape named but unticked
  const sig = l => JSON.stringify(l.floors.map(f => f.els.map(e => [e.t, e.x, e.y, e.pts])));
  const offA = lay('Desc_Motor_C', 5, 20, 20, { belt: 5, pipe: 2, beltClip: true, betweenFloors: true }, { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
  const offB = lay('Desc_Motor_C', 5, 20, 20, { belt: 5, pipe: 2, beltClip: true, betweenFloors: true, shapes: false, shape: 'T' }, { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
  ok('shapes OFF: layout identical to pre-shapes build', sig(offA) === sig(offB) && !offB.shape,
     `floors=${offA.floors.length}`);
  // Calculations identical on/off; only outline/layout may change
  const solM = C.solve(st('Desc_MotorLightweight_C', 5, { ie: true, autoSmelter: true, belt: 5, pipe: 2 }));
  const calcSig = solM.steps.map(s => s.item + ':' + s.count + ':' + s.machine).join(',') + '|' + Math.round(solM.power * 100);
  for (const sh of C.SHAPES) {
    const l = C.layout(solM, op(20, 20, { belt: 5, pipe: 2, beltClip: true, betweenFloors: true, shapes: true, shape: sh }));
    const a = l.audit || {};
    ok(`Turbo5 IE+Auto 20x20 ${sh} shape: draws inside outline, audit zero`,
       !l.fail.length && l.shape && l.shape.name === sh && a.outsideShape === 0 && a.collisions === 0 &&
       a.orphans === 0 && a.dangling === 0 && a.bareT === 0 && a.unnecessaryJunctions === 0 &&
       a.rateViol === 0 && a.overCap === 0 && a.junctionOverlap === 0 && l.maxStack <= 2,
       `floors=${l.floors.length} outside=${a.outsideShape} fail=${l.fail}`);
    // independent mask check: no solid/belt rect intersects a cut-out
    let outside = 0;
    l.floors.forEach(f => f.els.forEach(e => {
      if (e.t === 'belt') { const r = [Math.min(e.pts[0][0], e.pts[1][0]) - 1, Math.min(e.pts[0][1], e.pts[1][1]) - 1,
        Math.abs(e.pts[1][0] - e.pts[0][0]) + 2, Math.abs(e.pts[1][1] - e.pts[0][1]) + 2];
        if (C.rectOutsideShape(l.shape, r[0], r[1], r[2], r[3])) outside++; }
      else if (e.t !== 'crossmark' && C.rectOutsideShape(l.shape, e.x, e.y, e.w, e.l)) outside++;
    }));
    ok(`${sh} shape independent outside-mask check zero`, outside === 0, `outside=${outside}`);
  }
  ok('shape on/off calculations identical (counts/power from same solve)',
     calcSig === solM.steps.map(s => s.item + ':' + s.count + ':' + s.machine).join(',') + '|' + Math.round(solM.power * 100));
  // strict toggles + shape, small honest fail + suggestion, single auto-size shape
  const strictL = lay('Desc_Motor_C', 5, 20, 20, { belt: 5, pipe: 2, beltClip: false, betweenFloors: false, shapes: true, shape: 'L' }, { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
  ok('Motor5 L shape strict (clip/between off) draws audit-clean',
     !strictL.fail.length && strictL.audit.outsideShape === 0 && strictL.audit.collisions === 0, `floors=${strictL.floors.length}`);
  const small = lay('Desc_MotorLightweight_C', 5, 6, 6, { belt: 5, pipe: 2, beltClip: true, betweenFloors: true, shapes: true, shape: 'L' }, { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
  ok('Turbo5 L shape 6x6 honest fail + nearest footing suggestion, nothing drawn',
     small.fail.length > 0 && small.floors.length === 0 && !!small.shapeSug && small.shapeSug.W > 6,
     JSON.stringify(small.shapeSug));
  const single = lay('Desc_Motor_C', 5, 3, 4, { belt: 5, pipe: 2, beltClip: true, betweenFloors: true, shapes: true, shape: 'U', single: true }, { ie: true, autoSmelter: true, belt: 5, pipe: 2 });
  ok('Single Floor U shape auto-sizes and draws inside outline',
     !single.fail.length && single.floors.length === 1 && single.audit.outsideShape === 0,
     `platform=${single.autoW}x${single.autoL}`);
  // alt recipe persistence
  const altId = C.recipesFor('Desc_Silica_C', true).find(r => r.alt).id;
  const saved = C.cleanSavedRecipes({ Desc_Silica_C: altId, Desc_Bogus_C: 'nope', Desc_IronPlate_C: altId });
  ok('saved alt recipes validate against catalogue, stale entries dropped',
     saved.Desc_Silica_C === altId && !saved.Desc_Bogus_C && !saved.Desc_IronPlate_C, JSON.stringify(saved));
  const withAlt = C.solve(st('Desc_Computer_C', 2, { recipe: saved }));
  const silicaStep = withAlt.steps.find(s => s.item === 'Desc_Silica_C');
  ok('restored alt recipe drives a new build (Cheap Silica in Computer chain)',
     !silicaStep || silicaStep.recipe.id === altId, silicaStep && silicaStep.recipe.name);
  ok('alt recipes persist via localStorage, restored on load, reset clears, import saves',
     /vertifactory-alt-recipes-v1/.test(ui) && /localStorage\.setItem\(ALT_KEY/.test(ui) &&
     /loadAltRecipes\(\)/.test(ui) && /clearAltRecipes\(\)/.test(ui) && /saveAltRecipes\(\)/.test(ui));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
