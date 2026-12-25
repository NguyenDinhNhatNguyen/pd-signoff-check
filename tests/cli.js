// CLI spec: write the made-up sample runs to a temp folder, run each command, check output and exit code.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const {spawnSync} = require('child_process');
require('../site/js/core.js'); require('../site/js/samples.js');
const P = globalThis.PSC, S = globalThis.SAMPLES;
const cli = path.join(__dirname, '..', 'cli.js');
const run = (...args) => spawnSync(process.execPath, [cli, ...args], {encoding: 'utf8'});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psc-cli-'));
const write = (run, files) => { for (const f of files) { const p = path.join(dir, run, f.name); fs.mkdirSync(path.dirname(p), {recursive: true}); fs.writeFileSync(p, f.text); } return path.join(dir, run); };
const A = write('A', S.A), B = write('B', S.B);
const named = (run, files) => files.map(f => ({name: run + '/' + f.name, text: f.text}));

// check: same items as the page's checklist, failing run exits 1
let r = run('check', A);
const want = P.checklist(named('A', S.A)), nFail = want.items.filter(i => i.status === 'fail').length;
assert.strictEqual(r.status, 1, r.stderr);
assert.match(r.stdout, new RegExp(`${nFail} checks fail`));
assert.match(r.stdout, /Pegasus antenna/);
// line numbers are the page's 1-based report lines
const ant = want.items.find(i => i.check === 'pv-ant');
assert.ok(r.stdout.includes(`A/pv/ant/result.sum:${ant.line}`), 'every row names its report line');
r = run('check', A, '--json');
const js = JSON.parse(r.stdout);
assert.strictEqual(js.items.length, want.items.length);
// folders are read in name order, so compare the sets, not the order
assert.deepStrictEqual(js.items.map(i => i.key + '=' + i.status).sort(), want.items.map(i => i.key + '=' + i.status).sort());
assert.strictEqual(js.fail, nFail);

// a clean run exits 0
r = run('check', B);
assert.strictEqual(r.status, P.checklist(named('B', S.B)).items.some(i => i.status === 'fail') ? 1 : 0);

// unknown files are listed, images and layout databases are skipped, .gz is read
fs.writeFileSync(path.join(A, 'notes.txt'), 'hello');
fs.writeFileSync(path.join(A, 'chip.gds'), 'binary');
fs.writeFileSync(path.join(A, 'pv', 'lvs', 'soc_top.lvsrpt.cls.gz'), zlib.gzipSync(S.A.find(f => f.name === 'pv/lvs/soc_top.lvsrpt.cls').text));
fs.unlinkSync(path.join(A, 'pv', 'lvs', 'soc_top.lvsrpt.cls'));
r = run('check', A, '--json');
const js2 = JSON.parse(r.stdout);
assert.ok(js2.items.some(i => i.check === 'lvs'), 'gzipped LVS report is read');
assert.deepStrictEqual(js2.unknown, ['A/notes.txt']);
r = run('check', A);
assert.match(r.stdout, /not a known report: A\/notes\.txt/);

// compare: same rows as the page, exits 1 when a status got worse
r = run('compare', A, B, '--json');
const cmp = P.compare(P.checklist(named('A', S.A)).items, P.checklist(named('B', S.B)).items);
const jc = JSON.parse(r.stdout);
assert.deepStrictEqual(jc.rows.map(x => x.key + '=' + x.change).sort(), cmp.map(x => x.key + '=' + x.change).sort());
assert.strictEqual(r.status, cmp.some(x => x.regressed) ? 1 : 0);
r = run('compare', B, A);
assert.strictEqual(r.status, 1, 'B to A slips back');
assert.match(r.stdout, /slipped/);

// usage and file errors exit 2
for (const a of [[], ['check'], ['compare', A], ['check', path.join(dir, 'nope')], ['check', A, '--bogus'], ['frob', A]]) {
  r = run(...a);
  assert.strictEqual(r.status, 2, a.join(' ') + ': ' + r.stdout + r.stderr);
}
assert.match(run('--help').stdout, /usage/);
assert.match(run('-V').stdout, /^\d+\.\d+\.\d+/);

fs.rmSync(dir, {recursive: true, force: true});
console.log('cli tests passed');
