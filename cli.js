#!/usr/bin/env node
// PD Signoff Check on the command line. Same reading as the web page, no network, no dependencies.
// Exit code: 0 nothing failed or slipped, 1 a check fails (check) or a status got worse (compare), 2 usage or file error.
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib');
require('./site/js/core.js'); require('./site/js/i18n.js');
const P = globalThis.PSC, L = globalThis.TEXT.en;

const USAGE = `usage:
  node cli.js check   <run folder|files...>
  node cli.js compare <run A folder> <run B folder>
Options: --json (machine-readable output), -h/--help, -V/--version.
Folders are read recursively. .gz reports are unpacked. Images and layout databases are skipped.`;
// Same skip list and size limit as the page (site/js/app.js).
const SKIP = /\.(gif|png|jpe?g|svg|gds|gds2|oas|oasis|def|lef|db|enc|dat|bin|pdf|spef|sdf|v|vg)(\.gz)?$/i, MAX = 30e6;

function fail(msg) { process.stderr.write(msg + '\n'); process.exit(2); }

// Name files like the page does for a chosen folder: <folder name>/<path inside it>.
function read(p) {
  const out = [], root = path.resolve(p), top = path.basename(root);
  const add = (q, name) => {
    if (SKIP.test(name) || fs.statSync(q).size > MAX) return;
    const buf = fs.readFileSync(q);
    out.push({name, text: /\.gz$/i.test(name) ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8')});
  };
  const walk = (q, name) => {
    if (fs.statSync(q).isDirectory()) for (const n of fs.readdirSync(q).sort()) walk(path.join(q, n), name + '/' + n);
    else add(q, name);
  };
  try { fs.statSync(root).isDirectory() ? walk(root, top) : add(root, top); } catch (e) { fail('cannot read ' + p); }
  return out;
}

const KEY = c => c.startsWith('sta-') ? 'sta' : c.startsWith('pv-') ? 'pv' : c;
const label = it => L.CH[it.check] + (it.sub ? ' · ' + it.sub : '') + (/#\d+$/.test(it.key) ? ' ' + it.key.match(/#\d+$/)[0] : '');
const metric = it => (L.MT[KEY(it.check)] || (() => ''))(it.data);
const where = it => it.file + (it.line != null ? ':' + it.line : '');
const json = obj => console.log(JSON.stringify(obj, null, 2));
const pad = (s, n) => String(s).padEnd(n);

function check(args, o) {
  if (!args.length) fail(USAGE);
  const res = P.checklist(args.flatMap(read));
  const n = s => res.items.filter(i => i.status === s).length, fails = n('fail');
  if (o.json) { json({items: res.items.map(i => ({key: i.key, check: i.check, sub: i.sub || null, status: i.status, metric: metric(i), file: i.file, line: i.line ?? null})), unknown: res.unknown, fail: fails, review: n('review')}); return fails ? 1 : 0; }
  const w = Math.max(...res.items.map(i => label(i).length), 5);
  for (const i of res.items) console.log(`${pad(L.ST[i.status], 8)} ${pad(label(i), w)}  ${metric(i)}  ${where(i)}`);
  for (const u of res.unknown) console.log('not a known report: ' + u);
  console.log('\n' + (fails ? L.vFail(fails) : n('review') ? L.vReview(n('review')) : L.vPass(res.items.length)) + '. ' + L.vSub(res.items.length, new Set(res.items.map(i => i.file)).size));
  return fails ? 1 : 0;
}

function compare(args, o) {
  if (args.length !== 2) fail(USAGE);
  const [a, b] = args.map(p => P.checklist(read(p)).items);
  const rows = P.compare(a, b), slipped = rows.filter(r => r.regressed);
  const side = it => it ? `${L.ST[it.status]} ${metric(it)}`.trim() : '-';
  if (o.json) { json({rows: rows.map(r => ({key: r.key, check: r.check, change: r.change, regressed: r.regressed, a: r.a && {status: r.a.status, metric: metric(r.a), file: r.a.file}, b: r.b && {status: r.b.status, metric: metric(r.b), file: r.b.file}})), slipped: slipped.length}); return slipped.length ? 1 : 0; }
  const shown = rows.filter(r => r.change !== 'same'), w = Math.max(...shown.map(r => label(r.b || r.a).length), 5);
  for (const r of shown) console.log(`${pad(L.CHG[r.change], 10)} ${pad(label(r.b || r.a), w)}  A: ${side(r.a)}  B: ${side(r.b)}`);
  const cnt = c => rows.filter(r => r.change === c).length;
  console.log(`\n${slipped.length} slipped, ${cnt('better')} better, ${cnt('worse')} worse, ${cnt('same')} same.`);
  return slipped.length ? 1 : 0;
}

const argv = process.argv.slice(2), o = {json: false}, args = [];
for (const a of argv) {
  if (a === '--json') o.json = true;
  else if (a === '-h' || a === '--help') { console.log(USAGE); process.exit(0); }
  else if (a === '-V' || a === '--version') { console.log(require('./package.json').version); process.exit(0); }
  else if (a.startsWith('-')) fail('unknown option ' + a + '\n' + USAGE);
  else args.push(a);
}
const cmd = {check, compare}[args.shift()];
if (!cmd) fail(USAGE);
process.exit(cmd(args, o));
