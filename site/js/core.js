// Reads Innovus, Tempus, Voltus and Pegasus sign-off reports into checklist items.
// Pass/fail limits come from the reports themselves; wording never seen before is "unknown".
(() => {
  const num = s => (s == null ? null : parseFloat(s));
  const lineOf = (lines, re, from = 0) => { for (let i = from; i < lines.length; i++) if (re.test(lines[i])) return i + 1; return 0; };
  const PG = /^(VDD|VSS|GND|VCC|VPWR|VGND|VDDA|VSSA)\w*$/i;  // shortcut: power net names by convention; add yours if they differ

  function detect(t) {
    if (/timeDesign Summary/.test(t)) return 'timeDesign';
    if (/\*\*\* Pegasus DRC SUMMARY/.test(t)) {
      const rules = t.match(/^RULECHECK \S+/gm) || [];
      return rules.length && rules.every(r => /^RULECHECK ANT/.test(r)) ? 'pvAnt' : 'pvDrc';
    }
    if (/^Rules in database: \d+, rules with results: \d+, results: \d+/m.test(t)) return 'pvSum';
    if (/Pegasus LVS COMPARISON/.test(t)) return 'lvs';
    if (/POWER NET REPORT/.test(t) && /IR DROP ANALYSIS/.test(t)) return 'irMain';
    if (/^Layer\s+\|\s+IR drop \(volt\)/m.test(t)) return 'irLayer';
    if (/Command:\s+verify_drc\b|^No DRC violations were found|Total Violations : \d+ Viols/m.test(t)) return 'verifyDrc';
    if (/verifyConnectivity|Verify Connectivity Report/.test(t)) return 'connectivity';
    if (/verifyProcessAntenna/.test(t)) return 'antenna';
    if (/report_constraint\b[^\n]*-all_violators/.test(t) || (/^(max_delay\/setup|min_delay\/hold)\s*$/m.test(t) && /^Check type : /m.test(t))) return 'violators';
    if (/Command:\s+checkPlace\b|^## Number of Unplaced Instances = \d+/m.test(t)) return 'checkPlace';
    if (/Verification Report/.test(t) && /^\s*\d+\.\s+Compare Results:/m.test(t)) return 'lec';
    if (/^Path \d+: (MET|VIOLATED) \w+ Check/m.test(t)) return 'tempus';
    if (/^Total Power:\s+[\d.]/m.test(t)) return 'power';
    return null;
  }

  // Each reader returns [{check, sub, status, line, data, value, better}]
  const R = {
    timeDesign(t, L) {
      const stage = (t.match(/Command:.*\btimeDesign\b.*?-(preCTS|postCTS|postRoute)\b/) || [])[1] || 'preCTS';
      const out = [], hi = lineOf(L, /^\|\s*(Setup|Hold) mode\s*\|/), isHold = hi && /Hold mode/.test(L[hi - 1]);
      if (hi) {
        const cells = s => s.split('|').slice(1, -1).map(x => x.trim());
        const head = cells(L[hi - 1]), mode = /Hold/.test(head[0]) ? 'hold' : 'setup', names = head.slice(1);
        const row = label => { const n = lineOf(L, new RegExp('^\\|\\s*' + label + '\\s*:\\|'), hi); return {n, v: n ? cells(L[n - 1]).slice(1) : []}; };
        const w = row('WNS \\(ns\\)'), tn = row('TNS \\(ns\\)'), vp = row('Violating Paths'), ap = row('All Paths');
        const groups = names.map((name, i) => ({name, wns: num(w.v[i]), tns: num(tn.v[i]), viol: num(vp.v[i]), all: num(ap.v[i])}));
        const g = groups[0], tiny = g.wns === 0 && /^-/.test(w.v[0]);
        out.push({check: mode, sub: stage, line: w.n, status: g.wns < 0 ? 'fail' : tiny ? 'review' : 'pass', data: {wns: g.wns, tns: g.tns, viol: g.viol, all: g.all, groups}, value: g.wns, better: 'higher'});
      }
      const dh = lineOf(L, /^\|\s*DRVs\s/);
      if (dh) {
        const rows = [];
        for (let i = dh; i < L.length && !/^\s*$/.test(L[i]); i++) {
          const m = L[i].match(/^\|\s*(max_\w+)\s*\|\s*(\d+)\s*\((\d+)\)\s*\|\s*(-?[\d.]+)/);
          if (m) rows.push({name: m[1], nets: +m[2], terms: +m[3], worst: num(m[4]), line: i + 1});
        }
        const bad = rows.filter(r => r.nets > 0);
        out.push({check: 'drv', sub: stage, line: bad.length ? bad[0].line : dh, status: bad.length ? 'fail' : 'pass', data: {bad: bad.map(({line, ...r}) => r)}, value: rows.reduce((s, r) => s + r.nets, 0), better: 'lower'});
      }
      const dn = lineOf(L, /^Density:\s*[\d.]+%/);
      if (dn && !isHold) out.push({check: 'density', sub: stage, line: dn, status: 'info', data: {density: num(L[dn - 1].match(/([\d.]+)%/)[1])}, value: num(L[dn - 1].match(/([\d.]+)%/)[1]), better: null});
      return out;
    },
    tempus(t, L) {
      let met = 0, violated = 0, worst = null, first = 0, firstBad = 0, check = 'setup';
      L.forEach((s, i) => {
        const m = s.match(/^Path \d+: (MET|VIOLATED) (\w+) Check/);
        if (!m) return;
        if (!first) { first = i + 1; check = m[2].toLowerCase(); }
        if (m[1] === 'MET') met++; else { violated++; if (!firstBad) firstBad = i + 1; }
        const sl = lineOf(L, /^\s*=?\s*Slack Time\s+-?[\d.]+/, i);
        if (sl) { const v = num(L[sl - 1].match(/(-?[\d.]+)\s*$/)[1]); if (worst == null || v < worst) worst = v; }
      });
      return [{check: 'sta-' + check, line: firstBad || first, status: violated ? 'fail' : 'pass', data: {met, violated, worst}, value: worst, better: 'higher'}];
    },
    violators(t, L) {
      // Sections are "max_delay/setup", "min_delay/hold" or "Check type : <name>"; a violation row ends in a negative slack (and a view name).
      const sections = [];
      let cur = null;
      L.forEach((s, i) => {
        const h = s.match(/^(max_delay\/setup|min_delay\/hold)\s*$/) || s.match(/^Check type : (\S+)/);
        if (h) { cur = {name: h[1], count: 0, line: i + 1}; sections.push(cur); return; }
        if (cur && (/\bVIOLATED\b/.test(s) || /\s-[\d.]+\s+\S+\s*$/.test(s) && /-?[\d.]+\s+-?[\d.]+\s+-[\d.]+\s+\S+\s*$/.test(s))) cur.count++;
      });
      const bad = sections.filter(x => x.count), total = bad.reduce((n, x) => n + x.count, 0);
      return [{check: 'viol', line: bad.length ? bad[0].line : 1, status: !sections.length ? 'unknown' : total ? 'fail' : 'pass', data: {sections: bad, total}, value: total, better: 'lower'}];
    },
    checkPlace(t, L) {
      const ul = lineOf(L, /Number of Unplaced Instances = \d+/), pl = lineOf(L, /Number of Placed Instances = \d+/), clean = lineOf(L, /No violations found/i);
      const unplaced = ul ? +L[ul - 1].match(/= (\d+)/)[1] : null, placed = pl ? +L[pl - 1].match(/= (\d+)/)[1] : null;
      // shortcut: no real report with violations seen yet; any "## ... viol... = N" line above zero counts, other wording stays "unknown".
      const vl = L.findIndex(s => /^##.*viol\w*\D*=\s*[1-9]/i.test(s)) + 1, viol = vl ? +L[vl - 1].match(/=\s*(\d+)/)[1] : 0;
      const status = unplaced || viol ? 'fail' : clean ? 'pass' : 'unknown';
      return [{check: 'place', line: vl || (unplaced ? ul : clean || ul || 1), status, data: {placed, unplaced, viol}, value: (unplaced || 0) + viol, better: 'lower'}];
    },
    lec(t, L) {
      const n = lineOf(L, /^\s*\d+\.\s+Compare Results:/), result = n ? (L[n - 1].match(/Compare Results:\s*([A-Z][A-Z:]*)/) || [])[1] || null : null;
      const status = result === 'PASS' ? 'pass' : /^FAIL/.test(result || '') ? 'fail' : result === 'ABORT' ? 'review' : 'unknown';
      return [{check: 'lec', line: n || 1, status, data: {result}, value: result}];
    },
    verifyDrc(t, L) {
      const tot = lineOf(L, /Total Violations : \d+ Viols/), clean = lineOf(L, /^No DRC violations were found/);
      const types = {};
      let firstV = 0;
      L.forEach((s, i) => { const m = s.match(/^([A-Z][A-Za-z ]*?)\s*: \(/); if (m && m[1] !== 'Bounds') { types[m[1]] = (types[m[1]] || 0) + 1; if (!firstV) firstV = i + 1; } });
      if (tot) { const total = +L[tot - 1].match(/(\d+) Viols/)[1]; return [{check: 'drc', line: firstV || tot, status: total ? 'fail' : 'pass', data: {total, types}, value: total, better: 'lower'}]; }
      if (clean) return [{check: 'drc', line: clean, status: 'pass', data: {total: 0, types}, value: 0, better: 'lower'}];
      return [{check: 'drc', line: 1, status: 'unknown', data: {}, value: null, better: 'lower'}];
    },
    connectivity(t, L) {
      const clean = lineOf(L, /Found no problems or warnings/);
      const probs = L.map(s => s.match(/^\s*(\d+) Problem\(s\)/)).filter(Boolean).reduce((s, m) => s + +m[1], 0);
      const nets = [...new Set(L.map(s => (s.match(/^Net (\S+):/) || [])[1]).filter(Boolean))];
      const first = lineOf(L, /^Net \S+:/) || lineOf(L, /Problem\(s\)/);
      if (clean && !probs) return [{check: 'conn', line: clean, status: 'pass', data: {problems: 0, nets}, value: 0, better: 'lower'}];
      if (!probs) return [{check: 'conn', line: 1, status: 'unknown', data: {nets}, value: null, better: 'lower'}];
      return [{check: 'conn', line: first, status: nets.length && nets.every(n => PG.test(n)) ? 'review' : 'fail', data: {problems: probs, nets}, value: probs, better: 'lower'}];
    },
    antenna(t, L) {
      const clean = lineOf(L, /No Violations Found/);
      if (clean) return [{check: 'antenna', line: clean, status: 'pass', data: {total: 0}, value: 0, better: 'lower'}];
      const n = lineOf(L, /Total.*?\d+\s*Viol/i);
      if (n) { const total = +L[n - 1].match(/(\d+)\s*Viol/i)[1]; return [{check: 'antenna', line: n, status: total ? 'fail' : 'pass', data: {total}, value: total, better: 'lower'}]; }
      return [{check: 'antenna', line: 1, status: 'unknown', data: {}, value: null, better: 'lower'}];
    },
    pvDrc(t, L, check = 'pv-drc') {
      const rules = [];
      L.forEach((s, i) => { const m = s.match(/^RULECHECK (\S+) \.+ Total Result\s+(\d+)/); if (m && +m[2]) rules.push({rule: m[1], count: +m[2], line: i + 1}); });
      rules.sort((x, y) => y.count - x.count);
      const tl = lineOf(L, /^Total DRC Results\s*:/), cl = lineOf(L, /^Total DRC RuleChecks\s*:/);
      const total = tl ? +L[tl - 1].match(/:\s*(\d+)/)[1] : rules.reduce((s, r) => s + r.count, 0);
      const checks = cl ? +L[cl - 1].match(/:\s*(\d+)/)[1] : (t.match(/^RULECHECK /gm) || []).length;
      return [{check, line: tl || 1, status: total ? 'fail' : 'pass', data: {total, checks, rules}, value: total, better: 'lower'}];
    },
    pvAnt(t, L) { return R.pvDrc(t, L, 'pv-ant'); },
    // Short Pegasus summary: a totals line, then 'results macro std rule: description' rows.
    pvSum(t, L, name) {
      const rules = [];
      L.forEach((s, i) => { const m = s.match(/^\s*(\d+)\s+\d+\s+\d+\s+(\S+?):/); if (m && +m[1]) rules.push({rule: m[2], count: +m[1], line: i + 1}); });
      rules.sort((x, y) => y.count - x.count);
      const m = t.match(/^Rules in database: (\d+), rules with results: \d+, results: (\d+)/m), tl = lineOf(L, /^Rules in database:/);
      // shortcut: with no rule listed, antenna versus DRC comes from the folder or file name.
      const ant = rules.length ? rules.every(r => /^ANT/i.test(r.rule)) : /(^|[\/_.])ant(enna)?([\/_.]|$)/i.test(name || '');
      return [{check: ant ? 'pv-ant' : 'pv-drc', line: tl, status: +m[2] ? 'fail' : 'pass', data: {total: +m[2], checks: +m[1], rules}, value: +m[2], better: 'lower'}];
    },
    lvs(t, L) {
      const rl = lineOf(L, /Run Result\s*:/), result = rl ? L[rl - 1].match(/Run Result\s*:\s*(\S+)/)[1] : null;
      const notes = L.slice(0, 40).map(s => (s.match(/\[(?:INFO|WARN\w*|ERROR)\]\s+(.*\S)/) || [])[1]).filter(Boolean);
      const mm = t.match(/Cells which mismatch\s*\|\s*(\d+)/);
      return [{check: 'lvs', line: rl || 1, status: !result ? 'unknown' : result === 'MATCH' ? 'pass' : 'fail', data: {result, notes, mismatch: mm ? +mm[1] : null}, value: result ? +(result === 'MATCH') : null, better: 'higher'}];
    },
    irMain(t, L) {
      const g = re => num((t.match(re) || [])[1]);
      const net = (t.match(/Power Net:\s*(\S+)/) || [])[1] || '?', voltage = g(/Voltage:\s*([\d.]+)/), threshold = g(/Threshold:\s*([\d.]+)/);
      const m = t.match(/Minimum, Average, Maximum IR drop:\s*([\d.]+)V\s+([\d.]+)V\s+([\d.]+)V/), min = m ? num(m[1]) : null;
      const vl = lineOf(L, /^Number of Violations:/), violations = vl ? +L[vl - 1].match(/(\d+)/)[1] : null;
      const drop = voltage != null && min != null ? +(voltage - min).toFixed(6) : null, limit = voltage != null && threshold != null ? +(voltage - threshold).toFixed(6) : null;
      return [{check: 'ir', sub: net, line: vl || 1, status: violations == null ? 'unknown' : violations ? 'fail' : 'pass', data: {net, voltage, threshold, min, avg: m ? num(m[2]) : null, violations, drop, limit}, value: drop, better: 'lower'}];
    },
    // A run log may print several layer tables (one per scenario): each table is its own item.
    irLayer(t, L, name) {
      const NET = /(?:^|[^a-z])(VDD|VSS|GND|VCC|VPWR|VGND)(?=[^a-z]|$)/i, tables = [];
      L.forEach((s, i) => {
        if (/^Layer\s+\|\s+IR drop \(volt\)/.test(s)) {
          let net;
          for (let j = i - 1; j >= 0 && !net && !/^Layer\s+\|/.test(L[j]); j--) { const m = /layerbased_ir/.test(L[j]) && L[j].match(/([A-Za-z]\w*)\.layerbased_ir/); if (m) net = m[1]; }
          if (!net) { const m = String(name || '').split('/').pop().match(NET); if (m) net = m[1].toUpperCase(); }
          tables.push({net, rows: []});
          return;
        }
        const c = s.split('|').map(x => x.trim());
        if (tables.length && c.length >= 4 && /^-?\d*\.?\d+(e[+-]?\d+)?$/i.test(c[1])) tables[tables.length - 1].rows.push({layer: c[0], drop: num(c[1]), elements: num(c[3]), line: i + 1});
      });
      return tables.filter(tb => tb.rows.length).map(({net, rows}) => {
        const worst = rows.reduce((w, r) => (!w || r.drop > w.drop ? r : w), null);
        return {check: 'ir-layer', line: worst.line, status: 'info', data: {net, worst: {layer: worst.layer, drop: worst.drop}, layers: rows.length}, value: worst.drop, better: 'lower'};
      });
    },
    power(t, L) {
      const g = re => num((t.match(re) || [])[1]);
      const tl = lineOf(L, /^Total Power:\s+[\d.]/), unit = ((t.match(/Power Units = (\S+)/) || [])[1] || '').replace(/^1(?=[a-zA-Z])/, '');
      const total = g(/^Total Power:\s+([\d.eE+-]+)/m);
      return [{check: 'power', line: tl, status: 'info', data: {internal: g(/Total Internal Power:\s+([\d.eE+-]+)/), switching: g(/Total Switching Power:\s+([\d.eE+-]+)/), leakage: g(/Total Leakage Power:\s+([\d.eE+-]+)/), total, unit}, value: total, better: null}];
    },
  };

  function checklist(files) {
    const items = [], unknown = [], seen = {};
    for (const f of files) {
      const kind = detect(f.text);
      if (!kind) { unknown.push(f.name); continue; }
      const L = f.text.replace(/\r/g, '').split('\n');
      for (const it of R[kind](f.text, L, kind === 'pvSum' || kind === 'irLayer' ? f.name : undefined)) {
        const base = it.check + (it.sub ? '@' + it.sub : '');
        seen[base] = (seen[base] || 0) + 1;
        items.push(Object.assign({key: seen[base] > 1 ? base + '#' + seen[base] : base, kind, file: f.name}, it));
      }
    }
    // Tempus is the sign-off number: with it in the run, a negative Innovus estimate is only worth a look.
    for (const it of items) if (it.kind === 'timeDesign' && it.status === 'fail' && /^(setup|hold)$/.test(it.check) && items.some(x => x.check === 'sta-' + it.check)) { it.status = 'review'; it.data.tempus = true; }
    return {items, unknown};
  }

  const RANK = {fail: 0, review: 1, unknown: 2, info: 3, pass: 4};
  // Repeated checks (several IR scenarios, base and unc STA) pair by their path inside the run, never by reading order.
  const base = i => i.key.replace(/#\d+$/, ''), inRun = f => f.includes('/') ? f.slice(f.indexOf('/') + 1) : f;
  function pairUp(A, B) {
    const pairs = [], left = new Set(B);
    for (const x of A) { const y = B.find(y => left.has(y) && base(y) === base(x) && inRun(y.file) === inRun(x.file)); if (y) left.delete(y); pairs.push([x, y]); }
    // Runs laid out differently: pair the leftovers by the closest path (shared name parts), best match first.
    // shortcut: a name-similarity heuristic; two equally close candidates are left apart rather than guessed.
    const parts = f => new Set(inRun(f).toLowerCase().replace(/\.(gz)$/, '').replace(/\.[a-z]+$/, '').split(/[\/_.\-]+/).filter(Boolean));
    const score = (x, y) => { const a = parts(x.file), b = parts(y.file); let n = 0; for (const t of a) if (b.has(t)) n++; return n / (a.size + b.size - n); };
    const cand = [];
    for (const p of pairs) if (!p[1]) for (const y of left) if (base(y) === base(p[0])) { const sc = score(p[0], y); if (sc > 0) cand.push({p, y, sc}); }
    cand.sort((u, v) => v.sc - u.sc);
    for (const c of cand) {
      if (c.p[1] || !left.has(c.y)) continue;
      if (cand.some(o => o !== c && o.sc === c.sc && (o.p === c.p || o.y === c.y) && !o.p[1] && left.has(o.y))) continue;
      c.p[1] = c.y; left.delete(c.y);
    }
    // A check with one report on each side still pairs when the file was renamed.
    for (const p of pairs) if (!p[1]) {
      const xs = pairs.filter(q => !q[1] && base(q[0]) === base(p[0])), ys = [...left].filter(y => base(y) === base(p[0]));
      if (xs.length === 1 && ys.length === 1) { p[1] = ys[0]; left.delete(ys[0]); }
    }
    return pairs.concat([...left].map(y => [undefined, y]));
  }
  function compare(A, B) {
    return pairUp(A, B).map(([x, y]) => {
      const key = (x || y).key;
      let change;
      if (!x) change = 'new';
      else if (!y) change = 'gone';
      else if (x.value === y.value && x.status === y.status) change = 'same';
      else if (x.value != null && y.value != null && x.better) change = (x.better === 'higher' ? y.value > x.value : y.value < x.value) ? 'better' : y.value === x.value ? 'same' : 'worse';
      else if (x.better === null) change = 'changed';
      else change = RANK[y.status] > RANK[x.status] ? 'better' : RANK[y.status] < RANK[x.status] ? 'worse' : 'same';
      const regressed = !!(x && y && RANK[y.status] < RANK[x.status]);
      return {key, check: (x || y).check, sub: (x || y).sub, a: x || null, b: y || null, change, regressed};
    });
  }

  const gunzip = bytes => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();

  globalThis.PSC = {detect, checklist, compare, gunzip};
})();
