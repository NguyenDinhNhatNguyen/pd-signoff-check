// UI: checklist and run comparison, result table and the report viewer.
// Report text only ever reaches the page through text nodes, never as HTML.
(() => {
  const $ = id => document.getElementById(id);
  const store = {
    get: k => { try { return localStorage.getItem('psc-' + k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem('psc-' + k, v); } catch (e) {} },
  };
  const P = globalThis.PSC;
  const MODES = {check: ['run'], compare: ['A', 'B']};
  const STATUS = ['fail', 'review', 'unknown', 'pass', 'info'];
  const CHANGES = ['worse', 'better', 'changed', 'new', 'gone', 'same'];
  const GROUP = c => /^(setup|hold|sta-|viol)/.test(c) ? 'timing' : /^(ir|power)/.test(c) ? 'power' : 'physical';
  const KEY = c => c.startsWith('sta-') ? 'sta' : c.startsWith('pv-') ? 'pv' : c;
  // shortcut: skips layout databases and images by extension, and anything over 30 MB.
  const SKIP = /\.(gif|png|jpe?g|svg|gds|gds2|oas|oasis|def|lef|db|enc|dat|bin|pdf|spef|sdf|v|vg)(\.gz)?$/i, MAX = 30e6;

  let lang = store.get('lang') || ((navigator.language || '').startsWith('vi') ? 'vi' : 'en');
  let theme = store.get('theme') || 'auto', mode = store.get('mode');
  if (!TEXT[lang]) lang = 'vi';
  if (!MODES[mode]) mode = 'check';
  const files = {run: [], A: [], B: []};
  let res = null, demo = false, view = null, onlyChanged = false;

  const T = () => TEXT[lang];
  function h(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) if (k.startsWith('on')) e[k] = v; else if (v != null && v !== false) e.setAttribute(k, v);
    e.append(...kids.flat().filter(k => k != null && k !== ''));
    return e;
  }
  function copy(text, btn) {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(text).then(() => { const old = btn.textContent; btn.textContent = T().copied; setTimeout(() => { btn.textContent = old; }, 1200); }, () => {});
  }
  const mailto = subject => `mailto:${MAIL}?subject=${encodeURIComponent('[PD Signoff Check] ' + subject)}`;
  const label = it => T().CH[it.check] + (it.sub && !/^(VDD|VSS)$/.test(it.sub) ? ' · ' + it.sub : it.sub ? ' · ' + it.sub : '') + (/#\d+$/.test(it.key) ? ' ' + it.key.match(/#\d+$/)[0] : '');
  const metric = it => (T().MT[KEY(it.check)] || (() => ''))(it.data);
  const badge = (cls, text) => h('span', {class: 'st ' + cls}, text);

  // ---------- reading files and folders ----------
  async function readOne(f, name) {
    const buf = await f.arrayBuffer();
    return {name, text: /\.gz$/i.test(name) ? await P.gunzip(new Uint8Array(buf)) : new TextDecoder().decode(buf)};
  }
  async function readList(list) {
    const ok = [...list].filter(x => !SKIP.test(x.name) && x.file.size <= MAX);
    const out = await Promise.all(ok.map(x => readOne(x.file, x.name).catch(() => null)));
    return out.filter(Boolean);
  }
  const fromInput = fl => [...fl].map(f => ({file: f, name: f.webkitRelativePath || f.name}));
  async function fromDrop(dt) {
    const out = [], walk = async (entry, path) => {
      if (entry.isFile) out.push({file: await new Promise((ok, no) => entry.file(ok, no)), name: path + entry.name});
      else if (entry.isDirectory) {
        const reader = entry.createReader();
        for (let batch; (batch = await new Promise((ok, no) => reader.readEntries(ok, no))).length;) for (const e of batch) await walk(e, path + entry.name + '/');
      }
    };
    const entries = [...dt.items].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    if (!entries.length) return fromInput(dt.files);
    for (const e of entries) await walk(e, '');
    return out;
  }
  async function addFiles(s, list) {
    try {
      const add = await readList(list);
      if (demo) { for (const k in files) files[k] = []; demo = false; }
      files[s] = [...files[s].filter(o => !add.some(n => n.name === o.name)), ...add];
      drawInput(); analyze();
    } catch (e) { $('msg').textContent = T().badFile; }
  }
  window.hostLoad = p => { mode = p.mode || 'check'; for (const k in files) files[k] = p.slots[k] || []; demo = false; drawInput(); analyze(); };  // VS Code extension

  // ---------- input card ----------
  function drawTabs() {
    const L = T();
    $('tabs').replaceChildren(...Object.keys(MODES).map(m => h('button', {role: 'tab', 'aria-selected': m === mode, 'aria-controls': 'panel', onclick: () => { mode = m; store.set('mode', m); drawInput(); analyze(); }}, L.M[m])));
    $('panel').replaceChildren(
      h('div', {}, h('p', {style: 'margin:0'}, L.MD[mode]), h('details', {class: 'fmt'}, h('summary', {}, L.fmt), h('pre', {}, L.fmtList.join('\n')))),
      h('div', {}, h('b', {}, L.samples), h('div', {class: 'sbtns'}, h('button', {'aria-pressed': demo, onclick: loadDemo}, h('i', {class: 'dot'}), L.sampleBtn)), h('span', {class: 'small'}, L.sampleNote)));
  }
  function drawInput() {
    const L = T();
    drawTabs();
    $('slots').replaceChildren(...MODES[mode].map(s => {
      const pick = h('input', {type: 'file', multiple: '', hidden: '', onchange: async e => { await addFiles(s, fromInput(e.target.files)); e.target.value = ''; }});
      const dir = h('input', {type: 'file', multiple: '', webkitdirectory: '', hidden: '', onchange: async e => { await addFiles(s, fromInput(e.target.files)); e.target.value = ''; }});
      const many = files[s].length > 8;
      const slot = h('div', {class: 'slot'},
        h('div', {class: 'slothead'}, h('b', {}, L.S[s]), h('span', {class: 'row', style: 'gap:6px'}, h('button', {onclick: () => pick.click()}, L.open), h('button', {onclick: () => dir.click()}, L.openDir))), pick, dir,
        h('ul', {class: 'flist'}, ...(many ? [h('li', {style: 'padding-right:10px'}, L.nFiles(files[s].length))] : files[s].map(f => h('li', {}, f.name, h('button', {'aria-label': L.remove + ' ' + f.name, title: L.remove, onclick: () => { files[s] = files[s].filter(x => x !== f); demo = false; drawInput(); analyze(); }}, '×'))))),
        h('span', {class: 'small'}, L.SH[s]));
      slot.ondragover = e => { e.preventDefault(); slot.classList.add('over'); };
      slot.ondragleave = () => slot.classList.remove('over');
      slot.ondrop = async e => { slot.classList.remove('over'); if (e.dataTransfer.items.length) { e.preventDefault(); addFiles(s, await fromDrop(e.dataTransfer)); } };
      return slot;
    }));
  }
  function loadDemo() {
    Object.assign(files, {run: SAMPLES.A, A: SAMPLES.A, B: SAMPLES.B});
    demo = true; drawInput(); analyze();
  }

  // ---------- analysis ----------
  function analyze() {
    const need = MODES[mode].some(s => !files[s].length), all = MODES[mode].flatMap(s => files[s]);
    if (!all.length) { res = null; return render(); }
    res = {mode, files: all.length, need};
    if (!need) {
      if (mode === 'check') res.c = P.checklist(files.run);
      else { res.a = P.checklist(files.A); res.b = P.checklist(files.B); res.rows = P.compare(res.a.items, res.b.items); }
    }
    render();
  }

  // ---------- results ----------
  function setVerdict(cls, title, sub, chips = []) {
    $('verdict').className = 'verdict card ' + cls;
    $('verdict').replaceChildren(h('div', {class: 'vt'}, title), h('div', {class: 'vs'}, sub), chips.length ? h('div', {class: 'chips'}, ...chips) : '');
  }
  const chip = (label, value) => h('span', {class: 'chip'}, label, h('b', {}, value));
  const copyBtn = () => h('button', {onclick: e => copy(summary(), e.currentTarget)}, T().copySum);

  function render() {
    const L = T();
    for (const id of ['figs', 'notes', 'out']) $(id).replaceChildren();
    $('note').textContent = demo ? L.fromSample : '';
    const known = !res ? 0 : res.c ? res.files - res.c.unknown.length : res.a ? res.files - res.a.unknown.length - res.b.unknown.length : 0;
    $('msg').textContent = res ? L.read(res.files, known) : '';
    $('foot').hidden = !res || res.need;
    if (!res) return setVerdict('', L.begin, '');
    if (res.need) return setVerdict('warn', L.need[mode], '');
    if (mode === 'check') renderCheck(); else renderCompare();
  }
  function unknownNote(list) {
    if (list.length) $('notes').append(h('li', {}, h('details', {style: 'margin:0'}, h('summary', {}, T().unknownList(list.length)), h('span', {class: 'small'}, list.join(', ')))));
  }
  const openBtn = (items, i, src) => h('button', {class: 'rchip', onclick: () => openView(items, i, src)}, h('i', {}, T().openBtn), items[i].file + ':' + items[i].line);

  function renderCheck() {
    const L = T(), {items, unknown} = res.c, n = s => items.filter(i => i.status === s).length;
    unknownNote(unknown);
    if (!items.length) return setVerdict('warn', L.need.check, '');
    const sub = L.vSub(items.length, new Set(items.map(i => i.file)).size);
    const chips = [...STATUS.filter(n).map(s => chip(L.ST[s], n(s))), copyBtn()];
    if (n('fail')) setVerdict('bad', L.vFail(n('fail')), sub, chips);
    else if (n('review') || n('unknown')) setVerdict('warn', L.vReview(n('review') + n('unknown')), sub, chips);
    else setVerdict('good', L.vPass(items.filter(i => i.status !== 'info').length), sub, chips);
    const order = [...items].sort((a, b) => ['timing', 'physical', 'power'].indexOf(GROUP(a.check)) - ['timing', 'physical', 'power'].indexOf(GROUP(b.check)) || STATUS.indexOf(a.status) - STATUS.indexOf(b.status));
    const rows = [];
    let last = null;
    order.forEach((it, i) => {
      if (GROUP(it.check) !== last) { last = GROUP(it.check); rows.push(h('tr', {class: 'grp'}, h('td', {colspan: 4}, L.G[last]))); }
      rows.push(h('tr', {}, h('td', {}, label(it)), h('td', {}, badge(it.status, L.ST[it.status])), h('td', {class: 'm'}, metric(it)), h('td', {class: 'src'}, openBtn(order, i, files.run))));
    });
    $('out').append(h('div', {class: 'card tablecard'}, h('table', {class: 'ctable'}, h('thead', {}, h('tr', {}, h('th', {}, L.colItem), h('th', {}, L.colStatus), h('th', {}, L.colMetric), h('th', {}, L.colSource))), h('tbody', {}, rows))));
  }

  function renderCompare() {
    const L = T(), {rows} = res, n = c => rows.filter(r => r.change === c).length;
    unknownNote([...res.a.unknown.map(x => 'A: ' + x), ...res.b.unknown.map(x => 'B: ' + x)]);
    const sub = L.cSub(rows.length);
    const reg = rows.filter(r => r.regressed).length;
    const chips = [...CHANGES.filter(n).map(c => chip(L.CHG[c], n(c))), copyBtn()];
    if (reg) setVerdict('bad', L.cWorse(reg), sub, chips);
    else if (n('better')) setVerdict('good', L.cBetter(n('better')), sub, chips);
    else setVerdict('', L.cSame, sub, chips);
    const shown = rows.filter(r => !onlyChanged || r.change !== 'same').sort((a, b) => CHANGES.indexOf(a.change) - CHANGES.indexOf(b.change));
    const bItems = shown.map(r => r.b || r.a), src = r => (r.b ? files.B : files.A);
    const cb = h('input', {type: 'checkbox', id: 'onlyc', onchange: e => { onlyChanged = e.target.checked; render(); }});
    cb.checked = onlyChanged;
    const cell = it => it ? h('span', {}, badge(it.status, L.ST[it.status]), ' ', metric(it)) : '—';
    $('out').append(h('div', {class: 'card tablecard'}, h('div', {class: 'filter'}, cb, h('label', {for: 'onlyc'}, L.onlyChanged)),
      h('table', {class: 'ctable'}, h('thead', {}, h('tr', {}, h('th', {}, L.colItem), h('th', {}, L.colChange), h('th', {}, L.colA), h('th', {}, L.colB), h('th', {}, L.colSource))),
        h('tbody', {}, shown.map((r, i) => h('tr', {}, h('td', {}, label(r.b || r.a)), h('td', {}, badge(r.change, L.CHG[r.change])), h('td', {class: 'm'}, cell(r.a)), h('td', {class: 'm'}, cell(r.b)), h('td', {class: 'src'}, openBtn(bItems, i, src(r)))))))));
  }

  function summary() {
    const L = T();
    if (mode === 'check') return [$('verdict').querySelector('.vt').textContent, ...res.c.items.map(i => `${L.ST[i.status]}  ${label(i)}  ${metric(i)}  (${i.file}:${i.line})`)].join('\n');
    return [$('verdict').querySelector('.vt').textContent, ...res.rows.filter(r => r.change !== 'same').map(r => `${L.CHG[r.change]}  ${label(r.b || r.a)}  A: ${r.a ? metric(r.a) : '—'}  B: ${r.b ? metric(r.b) : '—'}`)].join('\n');
  }

  // ---------- viewer: checks, report text, explanation ----------
  function openView(items, sel, src) { view = {items, sel, src}; drawView(); $('viewer').showModal(); center(); }
  function center() { const box = $('vCode'), el = box.querySelector('.sel'); box.scrollTop = el ? Math.max(0, el.offsetTop - box.clientHeight / 3) : 0; box.scrollLeft = 0; }
  function drawView() {
    const L = T(), it = view.items[view.sel], f = view.src.find(x => x.name === it.file);
    const near = new Set((it.data.rules || []).map(r => r.line));
    $('vTitle').textContent = label(it); $('vSub').textContent = it.file + ':' + it.line;
    $('vHits').replaceChildren(...view.items.map((y, i) => h('li', {}, h('button', {'aria-current': i === view.sel, onclick: () => pick(i)}, h('b', {}, label(y)), badge(y.status, L.ST[y.status])))));
    const lines = f ? f.text.replace(/\r/g, '').split('\n') : [];
    $('vCode').replaceChildren(...lines.map((l, i) => h('div', {class: 'ln' + (i + 1 === it.line ? ' sel' : near.has(i + 1) ? ' near' : '')}, h('span', {}, i + 1), h('code', {}, l))));
    Object.assign($('vCode').dataset, {file: it.file, line: it.line});
    const [what, fix] = L.H[KEY(it.check)] || ['', ''];
    const extra = it.status === 'review' ? (it.data.tempus ? L.HR.tempus : it.check === 'conn' ? L.HR.conn : it.check === 'lec' ? L.HR.abort : L.HR.tiny) : it.status === 'unknown' ? L.HR.unknown : '';
    $('vExp').replaceChildren(
      h('p', {}, badge(it.status, L.ST[it.status]), ' ', metric(it)),
      extra ? h('p', {class: 'small'}, extra) : '',
      h('h4', {}, L.what), h('p', {style: 'margin:0'}, what),
      h('h4', {}, L.fix, ' ', h('span', {class: 'st'}, L.general)), h('p', {style: 'margin:0'}, fix),
      it.data.rules && it.data.rules.length ? h('ul', {}, it.data.rules.slice(0, 12).map(r => h('li', {}, h('a', {href: '#', onclick: e => { e.preventDefault(); jump(r.line); }}, r.rule), ' ' + r.count))) : '',
      it.data.notes && it.data.notes.length ? h('ul', {}, it.data.notes.map(x => h('li', {}, x))) : '',
      it.data.groups ? h('ul', {}, it.data.groups.map(g => h('li', {}, `${g.name}: WNS ${g.wns}, TNS ${g.tns}, ${g.viol}/${g.all}`))) : '');
  }
  function jump(line) { const el = $('vCode').children[line - 1]; if (el) { $('vCode').querySelectorAll('.sel').forEach(x => x.classList.remove('sel')); el.classList.add('sel'); center(); } }
  function pick(i) { view.sel = i; drawView(); center(); $('vHits').children[i].firstChild.focus(); }
  $('vHits').onkeydown = e => { const d = {ArrowDown: 1, ArrowUp: -1}[e.key]; if (!d) return; e.preventDefault(); if (view.items[view.sel + d]) pick(view.sel + d); };
  $('vClose').onclick = () => $('viewer').close();

  // ---------- controls, language, theme ----------
  document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && e.target.closest && e.target.closest('.tool')) { e.preventDefault(); $('go').click(); } });
  $('go').onclick = analyze;
  $('clear').onclick = () => { for (const k in files) files[k] = []; demo = false; drawInput(); analyze(); };
  function applyLang() {
    const L = T();
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-t]').forEach(e => { e.textContent = L[e.dataset.t]; });
    $('lvi').setAttribute('aria-pressed', lang === 'vi'); $('len').setAttribute('aria-pressed', lang === 'en');
    $('themes').setAttribute('aria-label', L.thLabel);
    $('themes').querySelectorAll('button').forEach(b => { b.title = L[b.dataset.th]; b.setAttribute('aria-label', L[b.dataset.th]); });
    $('mailAddr').textContent = MAIL; $('mailLink').href = mailto(L.help);
    drawInput(); render();
    if ($('viewer').open) drawView();
  }
  function applyTheme() {
    if (theme === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme;
    $('themes').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.th === theme));
  }
  for (const [id, l] of [['lvi', 'vi'], ['len', 'en']]) $(id).onclick = () => { lang = l; store.set('lang', l); applyLang(); };
  $('themes').querySelectorAll('button').forEach(b => { b.onclick = () => { theme = b.dataset.th; store.set('theme', theme); applyTheme(); }; });
  $('helpBtn').onclick = e => { const box = $('helpBox'); box.hidden = !box.hidden; e.currentTarget.setAttribute('aria-expanded', !box.hidden); };
  $('mailCopy').onclick = e => copy(MAIL, e.currentTarget);
  applyTheme(); applyLang();
})();
