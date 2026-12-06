// The home page: lists what's in files/, folder by folder, with search, and
// shows notes (Markdown, plain text, CSV) right on the page. Everything else
// (PDFs, pictures, Word files…) is handed to the browser to open.
//
// The list itself comes from files.json, which tools/build-index.mjs writes
// each time the site is published.

(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const FILES = 'files/';
  const CACHE = 'homepage-v1'; // same name as in sw.js

  let index = null;      // what files.json said
  let loadedAt = 0;
  let viewToken = 0;     // so a slow note doesn't land on top of a newer one
  let sort = 'name';
  try { if (localStorage.getItem('homepage.sort') === 'new') sort = 'new'; } catch { /* private mode */ }

  // ---------- small helpers ----------

  function el(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids) if (kid != null) node.append(kid);
    return node;
  }

  function svg(paths, cls) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    if (cls) s.setAttribute('class', cls);
    s.innerHTML = paths;
    return s;
  }

  const enc = path => path.split('/').map(encodeURIComponent).join('/');
  const fileUrl = path => FILES + enc(path);
  const folderHash = folder => '#/' + (folder ? enc(folder) + '/' : '');
  const baseName = path => path.slice(path.lastIndexOf('/') + 1);
  const dirName = path => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
  const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

  function ext(path) {
    const name = baseName(path);
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  }

  const KINDS = {
    pdf: ['pdf'],
    doc: ['doc', 'docx', 'rtf', 'odt', 'pages', 'epub'],
    sheet: ['xls', 'xlsx', 'xlsm', 'csv', 'tsv', 'ods', 'numbers'],
    slides: ['ppt', 'pptx', 'odp', 'key'],
    image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'heic', 'bmp', 'tif', 'tiff'],
    audio: ['mp3', 'm4a', 'wav', 'ogg', 'flac', 'aac'],
    video: ['mp4', 'mov', 'webm', 'mkv', 'm4v', 'avi'],
    archive: ['zip', '7z', 'rar', 'gz', 'tar', 'tgz'],
    note: ['md', 'markdown', 'txt'],
    code: ['json', 'xml', 'yml', 'yaml', 'toml', 'ini', 'log', 'html', 'htm', 'css', 'js', 'mjs', 'ts', 'py', 'sh', 'bat', 'ps1', 'sql'],
  };
  const KIND_OF = {};
  for (const [kind, exts] of Object.entries(KINDS)) for (const e of exts) KIND_OF[e] = kind;
  const kindOf = path => KIND_OF[ext(path)] || 'other';

  // Opened on this page rather than handed to the browser. Web pages (.html)
  // are left out on purpose: the browser shows those properly itself.
  const READ_HERE = new Set([...KINDS.note, ...KINDS.code, 'csv', 'tsv'].filter(e => e !== 'html' && e !== 'htm'));
  const readsHere = path => READ_HERE.has(ext(path));
  const THUMB = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif']);

  function sizeText(bytes) {
    if (bytes < 1000) return `${bytes} B`;
    const units = ['KB', 'MB', 'GB'];
    let n = bytes, u = -1;
    do { n /= 1000; u++; } while (n >= 999.5 && u < units.length - 1);
    return `${n < 10 ? n.toFixed(1).replace(/\.0$/, '') : Math.round(n)} ${units[u]}`;
  }

  function dateText(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // A web page is listed by its name alone; the badge already says what it is.
  const showName = path => baseName(path).replace(/\.html?$/i, '');
  const typeText = path => (ext(path) ? ext(path).toUpperCase() : 'File');
  const metaText = f => [typeText(f.path), sizeText(f.size), dateText(f.date)].filter(Boolean).join(' · ');

  // ---------- where we are ----------

  // "#/Taxes/2025/" is a folder; "#/Notes/list.md" is a note to read here.
  function route() {
    let path = location.hash.replace(/^#\/?/, '');
    try { path = path.split('/').map(decodeURIComponent).join('/'); } catch { path = ''; }
    if (path && !path.endsWith('/') && index && index.files.some(f => f.path === path)) return { file: path };
    return { folder: path.replace(/\/+$/, '') };
  }

  // ---------- the list ----------

  const ICON_GO = '<path d="m9.5 5 7 7-7 7"/>';
  const ICON_FOLDER = '<path d="M3 7.2C3 5.99 3.99 5 5.2 5h3.63c.6 0 1.17.24 1.58.67L11.7 7h7.1C20.01 7 21 7.99 21 9.2v7.6c0 1.21-.99 2.2-2.2 2.2H5.2C3.99 19 3 18.01 3 16.8z"/>';

  function badge(f) {
    const kind = kindOf(f.path);
    const b = el('div', { class: `badge ${kind}`, 'aria-hidden': 'true' });
    if (THUMB.has(ext(f.path)) && f.size <= 1500000) {
      const img = el('img', { src: fileUrl(f.path), alt: '', loading: 'lazy', decoding: 'async' });
      img.onerror = () => { b.textContent = typeText(f.path).slice(0, 4); };
      b.append(img);
    } else {
      b.textContent = ext(f.path) ? typeText(f.path).slice(0, 4) : '•••';
    }
    if (ext(f.path).length > 3) b.classList.add('long');
    return b;
  }

  function fileItem(f, showFolder) {
    const here = readsHere(f.path);
    const where = showFolder && dirName(f.path) ? dirName(f.path).replaceAll('/', ' › ') + ' · ' : '';
    return el('a', { class: 'item', href: here ? '#/' + enc(f.path) : fileUrl(f.path) },
      badge(f),
      el('div', null, el('h3', { text: showName(f.path) }), el('p', { text: where + metaText(f) })),
      svg(ICON_GO, 'go'));
  }

  function folderItem(folder, name, inside) {
    const newest = inside.reduce((a, f) => (f.date > a ? f.date : a), '');
    const count = `${inside.length} file${inside.length === 1 ? '' : 's'}`;
    const a = el('a', { class: 'item', href: folderHash(folder ? `${folder}/${name}` : name) },
      el('div', { class: 'badge folder', 'aria-hidden': 'true' }, svg(ICON_FOLDER)),
      el('div', null, el('h3', { text: name }), el('p', { text: [count, sort === 'new' ? dateText(newest) : ''].filter(Boolean).join(' · ') })),
      svg(ICON_GO, 'go'));
    a.dataset.newest = newest;
    return a;
  }

  function sortFiles(files) {
    return files.slice().sort(sort === 'new'
      ? (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : byName(a.path, b.path))
      : (a, b) => byName(showName(a.path), showName(b.path)) || byName(a.path, b.path));
  }

  function crumbs(folder, searching) {
    const nav = $('crumbs');
    nav.replaceChildren();
    if (searching) { nav.append(el('span', { class: 'here', text: 'Search results' })); return; }
    const parts = folder ? folder.split('/') : [];
    if (!parts.length) { nav.append(el('span', { class: 'here', text: 'All files' })); return; }
    nav.append(el('a', { href: '#/', text: 'All files' }));
    parts.forEach((part, i) => {
      nav.append(el('span', { class: 'sep', text: '›', 'aria-hidden': 'true' }));
      if (i === parts.length - 1) nav.append(el('span', { class: 'here', text: part }));
      else nav.append(el('a', { href: folderHash(parts.slice(0, i + 1).join('/')), text: part }));
    });
  }

  function empty(title, text) {
    return el('div', { class: 'empty' }, el('b', { text: title }), text);
  }

  function renderList(folder) {
    const list = $('list');
    const query = $('q').value.trim().toLowerCase();
    const words = query.split(/\s+/).filter(Boolean);
    crumbs(folder, words.length > 0);
    $('sortBtn').textContent = sort === 'new' ? 'Newest first' : 'A to Z';
    document.title = folder && !words.length ? `${baseName(folder)} · Homepage` : 'Homepage';

    if (!index) { list.replaceChildren(); return; }
    const rows = [];

    if (words.length) {
      const hits = index.files.filter(f => { const p = f.path.toLowerCase(); return words.every(w => p.includes(w)); });
      for (const f of sortFiles(hits)) rows.push(fileItem(f, true));
      if (!rows.length) rows.push(empty('Nothing found', `No file or folder name has “${$('q').value.trim()}” in it.`));
    } else {
      const prefix = folder ? folder + '/' : '';
      const here = [];
      const folders = new Map();
      for (const f of index.files) {
        if (!f.path.startsWith(prefix)) continue;
        const rest = f.path.slice(prefix.length);
        const slash = rest.indexOf('/');
        if (slash < 0) here.push(f);
        else {
          const name = rest.slice(0, slash);
          if (!folders.has(name)) folders.set(name, []);
          folders.get(name).push(f);
        }
      }
      const folderRows = [...folders].sort((a, b) => byName(a[0], b[0])).map(([name, inside]) => folderItem(folder, name, inside));
      if (sort === 'new') folderRows.sort((a, b) => (a.dataset.newest < b.dataset.newest ? 1 : a.dataset.newest > b.dataset.newest ? -1 : 0));
      rows.push(...folderRows);
      for (const f of sortFiles(here)) rows.push(fileItem(f, false));

      if (!rows.length) {
        if (folder) rows.push(empty('Nothing here', el('span', null, 'This folder is empty or has been moved. ', el('a', { href: '#/', text: 'Back to all files' }), '.')));
        else rows.push(empty('No files yet', index.repo ? 'Tap the + button to add your first one.' : 'Put something in the files folder and it will show up here.'));
      }
    }
    list.replaceChildren(...rows);
  }

  // ---------- reading a note ----------

  function parseTable(text, comma) {
    const rows = [];
    let row = [], cell = '', quoted = false;
    const sep = comma ? ',' : '\t';
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"' && cell === '' && comma) quoted = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); cell = '';
        rows.push(row); row = [];
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(v => v.trim() !== ''));
  }

  function tableNode(rows) {
    const table = el('table');
    rows.forEach((r, i) => {
      const tr = el('tr');
      for (const v of r) tr.append(el(i === 0 ? 'th' : 'td', { text: v }));
      table.append(tr);
    });
    return el('div', { class: 'tablewrap' }, table);
  }

  function markdownNode(text, path) {
    const body = el('div', { class: 'prose' });
    body.innerHTML = window.marked.parse(text, { gfm: true });
    const from = new URL(fileUrl(path), document.baseURI);
    const filesRoot = new URL(FILES, document.baseURI).href;

    // Links and pictures inside a note are written relative to the note itself.
    for (const img of body.querySelectorAll('img[src]')) {
      try { img.src = new URL(img.getAttribute('src'), from).href; } catch { /* leave it */ }
      img.loading = 'lazy';
    }
    for (const a of body.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href');
      if (href.startsWith('#')) { a.removeAttribute('href'); continue; }
      let url;
      try { url = new URL(href, from); } catch { continue; }
      if (url.href.startsWith(filesRoot)) {
        let inner = url.pathname.slice(new URL(filesRoot).pathname.length);
        try { inner = inner.split('/').map(decodeURIComponent).join('/'); } catch { /* keep as is */ }
        a.href = readsHere(inner) ? '#/' + enc(inner) : url.href;
      } else {
        a.href = url.href;
        a.target = '_blank';
        a.rel = 'noopener';
      }
    }
    for (const table of body.querySelectorAll('table')) {
      const wrap = el('div', { class: 'tablewrap' });
      table.replaceWith(wrap);
      wrap.append(table);
    }
    return body;
  }

  async function renderFile(path) {
    const token = ++viewToken;
    const f = index.files.find(x => x.path === path);
    const folder = dirName(path);
    const body = $('docBody');
    document.title = `${baseName(path)} · Homepage`;
    $('docName').textContent = baseName(path);
    $('docMeta').textContent = metaText(f);
    $('back').href = folderHash(folder);
    $('backText').textContent = folder ? baseName(folder) : 'All files';
    $('rawLink').href = fileUrl(path);
    const edit = $('editLink');
    edit.hidden = !index.repo;
    if (index.repo) edit.href = `https://github.com/${index.repo}/edit/${enc(index.branch)}/${FILES}${enc(path)}`;

    const say = msg => body.replaceChildren(el('p', { class: 'note-msg', text: msg }));
    if (f.size > 2000000) { say('This file is too big to show here. Use “Open file” instead.'); return; }
    say('Opening…');

    let text;
    try {
      const res = await fetch(fileUrl(path), { cache: 'no-cache' });
      if (!res.ok) throw new Error(res.status);
      text = await res.text();
    } catch {
      if (token === viewToken) say(navigator.onLine === false
        ? 'You’re offline, and this file hasn’t been opened on this device before.'
        : 'This file couldn’t be opened. It may have been moved or deleted.');
      return;
    }
    if (token !== viewToken) return;

    const e = ext(path);
    let node;
    if (e === 'md' || e === 'markdown') node = markdownNode(text, path);
    else if (e === 'csv' || e === 'tsv') {
      const rows = parseTable(text, e === 'csv');
      node = rows.length ? tableNode(rows) : el('p', { class: 'note-msg', text: 'This file is empty.' });
    } else if (!text.trim()) node = el('p', { class: 'note-msg', text: 'This file is empty.' });
    else node = el('pre', { class: e === 'txt' ? 'plain note' : 'plain', text });
    body.replaceChildren(node);
  }

  // ---------- putting it together ----------

  function render() {
    const r = route();
    const reading = !!r.file;
    $('browse').hidden = reading;
    $('hello').hidden = reading;
    $('viewer').hidden = !reading;
    $('addBtn').hidden = !(index && index.repo) || reading;
    if (reading) renderFile(r.file);
    else { viewToken++; renderList(r.folder); }
  }

  function status(cls, msg) {
    $('statusDot').className = `dot ${cls}`;
    $('statusText').textContent = msg;
  }

  // Forget saved copies of files that are no longer on the site.
  async function prune() {
    if (!('caches' in window) || !index) return;
    try {
      const cache = await caches.open(CACHE);
      const root = new URL(FILES, document.baseURI).href;
      const keep = new Set(index.files.map(f => new URL(fileUrl(f.path), document.baseURI).href));
      for (const req of await cache.keys()) {
        if (req.url.startsWith(root) && !keep.has(req.url.split(/[?#]/)[0])) await cache.delete(req);
      }
    } catch { /* not important */ }
  }

  async function load(quiet) {
    if (!quiet) status('busy', index ? 'Checking for new files…' : 'Loading your files…');
    try {
      const res = await fetch('files.json', { cache: 'no-cache' });
      if (!res.ok) throw Object.assign(new Error('missing'), { missing: res.status === 404 });
      const data = await res.json();
      if (!data || !Array.isArray(data.files)) throw new Error('bad list');
      index = data;
      loadedAt = Date.now();
      const n = index.files.length;
      const offline = navigator.onLine === false;
      status(offline ? 'off' : 'ok', offline
        ? 'Offline. Showing the files this device has seen before.'
        : `${n} file${n === 1 ? '' : 's'} · last updated ${dateText(index.built)}. Tap to check again.`);
      render();
      if (!offline) prune();
    } catch (err) {
      if (index) { status('off', 'Couldn’t check for new files. Tap to try again.'); return; }
      status('off', 'Couldn’t load the file list. Tap to try again.');
      $('list').replaceChildren(err.missing
        ? empty('Almost there', 'The file list hasn’t been built yet. On GitHub, open this repository’s Settings › Pages and set Source to “GitHub Actions”.')
        : empty('Can’t reach your files', 'Check your connection, then tap the message below to try again.'));
    }
  }

  // ---------- the "add" card ----------

  function openAdd() {
    const { folder = '' } = route();
    const base = `https://github.com/${index.repo}`;
    const at = `${enc(index.branch)}/${FILES}${folder ? enc(folder) + '/' : ''}`.replace(/\/$/, '');
    $('addWhere').replaceChildren('Into ', el('b', { text: folder ? folder.replaceAll('/', ' › ') : 'All files' }));
    $('uploadLink').href = `${base}/upload/${at}`;
    $('noteLink').href = `${base}/new/${at}?filename=${encodeURIComponent('New note.md')}`;
    $('manageLink').href = `${base}/tree/${at}`;
    $('addSheet').hidden = false;
    $('uploadLink').focus();
  }
  const closeAdd = () => { $('addSheet').hidden = true; };

  $('addBtn').addEventListener('click', openAdd);
  $('addClose').addEventListener('click', closeAdd);
  $('addSheet').addEventListener('click', e => { if (e.target === $('addSheet') || e.target.closest('a')) closeAdd(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAdd(); });

  // ---------- events ----------

  $('q').addEventListener('input', () => renderList(route().folder || ''));
  $('sortBtn').addEventListener('click', () => {
    sort = sort === 'new' ? 'name' : 'new';
    try { localStorage.setItem('homepage.sort', sort); } catch { /* private mode */ }
    renderList(route().folder || '');
  });
  $('status').addEventListener('click', () => load(false));

  addEventListener('hashchange', () => {
    $('q').value = '';
    render();
    scrollTo(0, 0);
  });

  // Coming back to the page (say, after uploading on GitHub) picks up changes.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - loadedAt > 30000) load(true);
  });
  addEventListener('online', () => load(true));
  addEventListener('offline', () => { if (index) status('off', 'Offline. Showing the files this device has seen before.'); });

  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (iOS && !standalone) $('install').hidden = false;

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  render();
  load(false);
})();
