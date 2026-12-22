// Spec tests for core.js, written from the plan before the code. Run: node tests/run.js
const assert = require('assert');
const zlib = require('zlib');
require('../site/js/core.js');
require('../site/js/samples.js');
const P = globalThis.PSC, S = globalThis.SAMPLES;
const by = (r, key) => r.items.find(i => i.key === key);

(async () => {
  // ---- detect: by content, not by file name
  const kinds = Object.fromEntries(S.A.map(f => [f.name, P.detect(f.text)]));
  assert.deepStrictEqual(kinds, {
    'pnr/soc_top_postRoute.summary': 'timeDesign', 'pnr/soc_top_postRoute_hold.summary': 'timeDesign',
    'pnr/drc.rpt': 'verifyDrc', 'pnr/connectivity.rpt': 'connectivity', 'pnr/antenna.rpt': 'antenna', 'pnr/power.rpt': 'power',
    'sta/setup.rpt': 'tempus', 'sta/hold.rpt': 'tempus', 'pv/drc/result.sum': 'pvDrc', 'pv/ant/result.sum': 'pvAnt',
    'pv/lvs/soc_top.lvsrpt.cls': 'lvs', 'ir/VDD.main.rpt': 'irMain', 'ir/VDD.layerbased_ir.rpt': 'irLayer',
    'sta/violators.rpt': 'violators', 'pnr/placement_check.rpt': 'checkPlace', 'lec/lec_verification.rpt': 'lec'});
  assert.strictEqual(P.detect('hello world\n'), null, 'unknown text');

  // ---- checklist, run A (before ECO)
  const a = P.checklist([...S.A, {name: 'notes.txt', text: 'todo'}]);
  assert.deepStrictEqual(a.unknown, ['notes.txt']);
  const st = Object.fromEntries(a.items.map(i => [i.key, i.status]));
  assert.deepStrictEqual(st, {
    'setup@postRoute': 'review', 'hold@postRoute': 'pass', 'drv@postRoute': 'fail', 'density@postRoute': 'info',
    'drc': 'fail', 'conn': 'review', 'antenna': 'pass', 'power': 'info', 'sta-setup': 'fail', 'sta-hold': 'pass',
    'pv-drc': 'fail', 'pv-ant': 'fail', 'lvs': 'pass', 'ir@VDD': 'pass', 'ir-layer': 'info', 'viol': 'fail', 'place': 'pass', 'lec': 'review'});
  assert.deepStrictEqual(by(a, 'viol').data.sections.map(x => x.name + ':' + x.count), ['max_delay/setup:2', 'max_transition:2'], 'violators agree with sta-setup and DRV');
  const setup = by(a, 'setup@postRoute');
  assert.deepStrictEqual([setup.data.wns, setup.data.tns, setup.data.viol, setup.data.all], [-0.031, -0.212, 12, 6120]);
  assert.deepStrictEqual(setup.data.groups.map(g => g.name), ['all', 'reg2reg', 'reg2cgate', 'default']);
  assert.strictEqual(setup.file, 'pnr/soc_top_postRoute.summary');
  assert(/WNS/.test(S.A[0].text.split('\n')[setup.line - 1]), 'line points at the WNS row');
  assert.deepStrictEqual(by(a, 'drv@postRoute').data.bad, [{name: 'max_tran', nets: 2, terms: 4, worst: -0.087}]);
  assert.strictEqual(by(a, 'density@postRoute').data.density, 78.512);
  assert.deepStrictEqual(by(a, 'drc').data, {total: 2, types: {SPACING: 2}});
  assert.deepStrictEqual(by(a, 'conn').data.problems, 2);
  assert.deepStrictEqual(by(a, 'sta-setup').data, {met: 1, violated: 2, worst: -0.031});
  assert.deepStrictEqual(by(a, 'pv-drc').data, {total: 7, checks: 4, rules: [{rule: 'VIA2.STACK.1', count: 5, line: by(a, 'pv-drc').data.rules[0].line}, {rule: 'VIA3.STACK.1', count: 2, line: by(a, 'pv-drc').data.rules[1].line}]});
  assert.strictEqual(by(a, 'pv-ant').data.total, 3);
  assert.strictEqual(by(a, 'lvs').data.result, 'MATCH');
  assert.deepStrictEqual(by(a, 'lvs').data.notes, ['ERC Results: Empty', 'Extraction Clean', 'Cells Have Been Blackboxed']);
  const ir = by(a, 'ir@VDD').data;
  assert.deepStrictEqual([ir.voltage, ir.threshold, ir.min, ir.violations], [0.9, 0.855, 0.893, 0]);
  assert(Math.abs(ir.drop - 0.007) < 1e-9 && Math.abs(ir.limit - 0.045) < 1e-9, 'drop = voltage - min, limit = voltage - threshold');
  assert.strictEqual(by(a, 'ir-layer').data.worst.layer, 'metal1_conn');
  assert(Math.abs(by(a, 'power').data.total - 4.612) < 1e-6 && by(a, 'power').data.unit === 'mW');
  for (const i of a.items) assert(i.line >= 1, 'every item points at a line: ' + i.key);

  // ---- run B (after ECO): nothing left to fix
  const b = P.checklist(S.B);
  assert.deepStrictEqual(b.items.filter(i => i.status === 'fail' || i.status === 'review').map(i => i.key), []);
  assert.strictEqual(by(b, 'drc').status, 'pass', '"No DRC violations were found"');
  assert.strictEqual(by(b, 'conn').status, 'pass', '"Found no problems or warnings."');

  // ---- edge cases
  assert.strictEqual(by(P.checklist([{name: 'x.cls', text: S.fail.lvs}]), 'lvs').status, 'fail', 'LVS MISMATCH');
  assert.strictEqual(by(P.checklist([{name: 'x.rpt', text: S.fail.ir}]), 'ir@VDD').status, 'fail', 'IR violations');
  const tiny = S.A[0].text.replace(/-0\.031/g, '-0.000').replace(/-0\.212/g, '-0.000').replace(/\|   12    \|   12    \|/, '|    1    |    1    |');
  assert.strictEqual(by(P.checklist([{name: 's', text: tiny}]), 'setup@postRoute').status, 'review', 'WNS -0.000 is a tiny negative, not a clean pass');
  const antBad = S.A.find(f => f.name === 'pnr/antenna.rpt').text.replace('No Violations Found\n', 'something we have not seen\n');
  assert.strictEqual(by(P.checklist([{name: 'a', text: antBad}]), 'antenna').status, 'unknown', 'unseen antenna wording: unknown, not a guess');
  const sig = S.A.find(f => f.name === 'pnr/connectivity.rpt').text.replace('Net VSS: dangling', 'Net n_42: dangling');
  assert.strictEqual(by(P.checklist([{name: 'c', text: sig}]), 'conn').status, 'fail', 'a signal net problem is a fail');

  // Tempus hold paths print '  Slack Time' without the '=' (seen in a real report)
  const holdNoEq = S.A.find(f => f.name === 'sta/hold.rpt').text.replace(/= Slack Time/g, '  Slack Time');
  assert.strictEqual(by(P.checklist([{name: 'h', text: holdNoEq}]), 'sta-hold').data.worst, 0.015, 'slack read without =');

  // ---- two files of the same check get separate keys
  const two = P.checklist([S.A[6], {name: 'sta2/setup.rpt', text: S.A[6].text}]);
  assert.deepStrictEqual(two.items.map(i => i.key), ['sta-setup', 'sta-setup#2']);

  // ---- Pegasus summary written as 'Rules in database: N, rules with results: N, results: N' (made-up sample)
  const sumDrc = 'Rules in database: 120, rules with results: 2, results: 5\nMacros read: 2\n\nresults at macro std area  rule: description\n      4        0        4  M2.S.1: Metal2 spacing\n                          (1.0, 2.0) - (1.1, 2.1)  std area\n      1        1        0  V1.EN.2: Via1 enclosure\n';
  const sumAntClean = 'Rules in database: 20, rules with results: 0, results: 0\nMacros read: 2\n\nresults at macro std area  rule: description\n';
  const ps = P.checklist([{name: 'run/pv/drc/summary.txt', text: sumDrc}, {name: 'run/pv/ant/summary.txt', text: sumAntClean}]).items;
  assert.deepStrictEqual(ps.map(i => [i.key, i.status, i.value]), [['pv-drc', 'fail', 5], ['pv-ant', 'pass', 0]], 'summary.txt read');
  assert.deepStrictEqual(ps[0].data.rules.map(r => [r.rule, r.count]), [['M2.S.1', 4], ['V1.EN.2', 1]]);

  // ---- a negative timeDesign WNS is only a review when Tempus sign-off for the same check is in the run
  const tdFail = S.A.find(f => f.name === 'pnr/soc_top_postRoute.summary');
  const withTempus = P.checklist([tdFail, S.B.find(f => f.name === 'sta/setup.rpt')]).items;
  assert.strictEqual(by({items: withTempus}, 'setup@postRoute').status, 'review', 'Tempus decides sign-off');
  assert.strictEqual(by(P.checklist([tdFail]), 'setup@postRoute').status, 'fail', 'alone it still fails');

  // ---- a run log can hold several layer IR tables (one per scenario): one item each, never merged, with the net when named
  const tbl = (m1, m2) => 'Layer                | IR drop (volt) | IR drop range (volt) | Elements\n---------------------|----------------|----------------------|---------\nmetal2_conn          | ' + m2 + '       | 0 -> ' + m2 + ' | 10\nmetal1_conn          | ' + m1 + '       | 0 -> ' + m1 + ' | 90\n';
  const irLog = '== rail run, static\n== report: /home/user/run/rail/VSS_static/Reports/VSS/VSS.layerbased_ir.rpt\n' + tbl('0.0120', '0.0010') + '== rail run, dynamic\n== report: /home/user/run/rail/VSS_dynamic/Reports/VSS/VSS.layerbased_ir.rpt\n' + tbl('0.0011', '0.0001');
  const layers = P.checklist([{name: 'run/ir/ir_vss.log', text: irLog}]).items;
  assert.deepStrictEqual(layers.map(i => [i.check, i.data.net, i.data.worst.drop]), [['ir-layer', 'VSS', 0.012], ['ir-layer', 'VSS', 0.0011]], 'two tables, two items');
  assert.strictEqual(P.checklist([{name: 'ir/VDD.layerbased_ir.rpt', text: tbl('0.02', '0.001')}]).items[0].data.net, 'VDD', 'net from the file name');
  assert.strictEqual(P.checklist([{name: 'ir/ir_vdd_dyn_act0.1_layer.rpt', text: tbl('0.02', '0.001')}]).items[0].data.net, 'VDD', 'net inside a longer file name');

  // ---- compare pairs repeated checks by their path in the run, not by reading order
  const aSet = S.A.find(f => f.name === 'sta/setup.rpt').text, bSet = S.B.find(f => f.name === 'sta/setup.rpt').text;
  const runA = P.checklist([{name: 'r1/base/setup.rpt', text: aSet}, {name: 'r1/unc/setup.rpt', text: bSet}]).items;
  const runB = P.checklist([{name: 'r2/unc/setup.rpt', text: bSet}]).items;
  const pairs = P.compare(runA, runB).map(r => [r.a && r.a.file, r.b && r.b.file, r.change]);
  assert.deepStrictEqual(pairs.sort(), [['r1/base/setup.rpt', null, 'gone'], ['r1/unc/setup.rpt', 'r2/unc/setup.rpt', 'same']].sort(), 'unc pairs with unc');
  // one report on each side still pairs when the paths differ
  const one = P.compare(P.checklist([{name: 'x/setup_old.rpt', text: aSet}]).items, P.checklist([{name: 'y/setup_new.rpt', text: bSet}]).items);
  assert.deepStrictEqual(one.map(r => !!(r.a && r.b)), [true], 'single reports pair');

  // ---- runs laid out differently still pair by the closest file name; a tie is left apart, not guessed
  const irMainTxt = S.A.find(f => f.name === 'ir/VDD.main.rpt').text;
  const lay1 = P.checklist([{name: 'r1/ir/act0.1/VDD.main.rpt', text: irMainTxt}, {name: 'r1/ir/dyn_act0.1/VDD.main.rpt', text: irMainTxt},
    {name: 'r1/sta/base/setup.rpt', text: aSet}, {name: 'r1/sta/unc/setup.rpt', text: aSet}]).items;
  const lay2 = P.checklist([{name: 'r2/ir/ir_vdd_dyn_act0.1_main.rpt', text: irMainTxt}, {name: 'r2/ir/ir_vdd_static_act0.1_main.rpt', text: irMainTxt},
    {name: 'r2/sta_p6p667/base/setup_top10.rpt', text: bSet}]).items;
  const got = P.compare(lay1, lay2).map(r => [r.a && r.a.file, r.b && r.b.file]).sort();
  assert.deepStrictEqual(got, [
    ['r1/ir/act0.1/VDD.main.rpt', 'r2/ir/ir_vdd_static_act0.1_main.rpt'],
    ['r1/ir/dyn_act0.1/VDD.main.rpt', 'r2/ir/ir_vdd_dyn_act0.1_main.rpt'],
    ['r1/sta/base/setup.rpt', 'r2/sta_p6p667/base/setup_top10.rpt'],
    ['r1/sta/unc/setup.rpt', null]].sort(), 'closest names pair');
  const tie = P.compare(P.checklist([{name: 'r1/x/setup.rpt', text: aSet}, {name: 'r1/y/setup.rpt', text: aSet}]).items, P.checklist([{name: 'r2/z/setup.rpt', text: bSet}]).items);
  assert.ok(tie.every(r => !(r.a && r.b)), 'a tie pairs nothing');

  // ---- Tempus all-violators, Innovus checkPlace, Conformal LEC (made-up reports in the real layouts)
  const viol = ok => ['#  Command:           report_constraint -all_violators > /home/user/run/violators.rpt', '', 'max_delay/setup', '---------------------------',
    ...(ok ? ['No paths found'] : ['      End Point            Slack    Cause     View', '      u_a_reg[1]/D r      -0.031     VIOLATED     av_setup', '      u_a_reg[2]/D r',
      '                          -0.012     VIOLATED     av_setup']), '', 'min_delay/hold', '---------------------------', 'No paths found', '',
    'Check type : max_transition', '---------------------------',
    ...(ok ? [' No Violations found'] : ['     Pin Name      Required     Actual     Slack     View', '     u_cg/ECK', '                   0.280        0.410      -0.130    av_setup']), '',
    'Check type : max_capacitance', '---------------------------', ' No Violations found', ''].join('\n');
  const place = (clean, unplaced) => ['#  Command:           checkPlace /home/user/run/placement_check.rpt', ...(clean ? ['## No violations found ##'] : []), '## Summary: ',
    '## Number of Placed Instances = 1200', `## Number of Unplaced Instances = ${unplaced}`, ''].join('\n');
  const lec = res => ['=====', '                            Verification Report', '-----', 'Category                     Count', '-----',
    '1. Non-standard modeling options used:          0', '-----', '5. Design ambiguity:                            1', '-----', `6. Compare Results:                        ${res}`, '====='].join('\n');
  assert.deepStrictEqual([viol(1), place(1, 0), lec('PASS')].map(P.detect), ['violators', 'checkPlace', 'lec']);
  const only = (name, text) => P.checklist([{name, text}]).items;
  const vb = only('sta/violators.rpt', viol(0))[0], vg = only('sta/violators.rpt', viol(1))[0];
  assert.deepStrictEqual([vb.check, vb.status, vb.value, vb.data.sections.map(x => x.name + ':' + x.count)], ['viol', 'fail', 3, ['max_delay/setup:2', 'max_transition:1']]);
  assert.strictEqual(vb.line, 3, 'opens at the first section with violations');
  assert.deepStrictEqual([vg.status, vg.value, vg.data.sections.length], ['pass', 0, 0]);
  assert.deepStrictEqual([place(1, 0), place(0, 3), place(0, 0)].map(t => only('pnr/placement_check.rpt', t)[0]).map(i => [i.check, i.status, i.data.unplaced]),
    [['place', 'pass', 0], ['place', 'fail', 3], ['place', 'unknown', 0]]);
  // Any summary line that counts violations above zero fails, whatever the exact wording.
  const placeBad = only('p.rpt', place(0, 0).replace('## Summary: ', '## Summary: \n## Number of Overlap Violations = 4'))[0];
  assert.deepStrictEqual([placeBad.status, placeBad.data.viol, placeBad.line], ['fail', 4, 3]);
  const lecs = ['PASS', 'ABORT', 'FAIL:NONEQ', 'PASS,'].map(r => only('lec/lec_verification.rpt', lec(r))[0]);
  assert.deepStrictEqual(lecs.map(i => [i.check, i.status, i.data.result]), [['lec', 'pass', 'PASS'], ['lec', 'review', 'ABORT'], ['lec', 'fail', 'FAIL:NONEQ'], ['lec', 'pass', 'PASS']]);
  assert.strictEqual(lecs[1].line, 10, 'opens at the Compare Results line');
  assert.strictEqual(P.compare([lecs[1]], [lecs[0]])[0].change, 'better', 'ABORT to PASS is better');

  // ---- compare A with B
  const rows = Object.fromEntries(P.compare(a.items, b.items).map(r => [r.key, r.change]));
  assert.strictEqual(rows['setup@postRoute'], 'better');
  assert.strictEqual(rows['pv-drc'], 'better');
  assert.strictEqual(rows['conn'], 'better');
  assert.strictEqual(rows['hold@postRoute'], 'worse', 'smaller hold WNS is worse even when both pass');
  assert.strictEqual(rows['lvs'], 'same');
  assert.strictEqual(rows['power'], 'changed', 'power has no better direction');
  // a slack that shrinks but still passes is 'worse' by value, yet not a status regression
  const full = Object.fromEntries(P.compare(a.items, b.items).map(r => [r.key, r]));
  assert.strictEqual(full['hold@postRoute'].change, 'worse');
  assert.strictEqual(full['hold@postRoute'].regressed, false, 'pass to pass is no regression');
  assert.strictEqual(P.compare(b.items, a.items).find(r => r.key === 'setup@postRoute').regressed, true, 'pass to fail regresses');
  const gone = Object.fromEntries(P.compare(a.items, b.items.filter(i => i.key !== 'lvs')).map(r => [r.key, r.change]));
  assert.strictEqual(gone.lvs, 'gone');

  // ---- gzip, as Innovus writes .tarpt.gz and .summary.gz
  const text = await P.gunzip(new Uint8Array(zlib.gzipSync(S.A[0].text)));
  assert.strictEqual(text, S.A[0].text);

  console.log('all tests passed');
})().catch(e => { console.error(e); process.exit(1); });
