// Behaviour for an imported document. convert.py copies this into every page.
// It does three things: the Back button, the Contents panel, and (for a
// document with chapters) showing one chapter at a time.

(() => {
  const $ = sel => document.querySelector(sel);
  const all = sel => [...document.querySelectorAll(sel)];
  document.documentElement.classList.add('js');

  // Back goes to the Homepage folder this file sits in, wherever that is.
  const back = $('.back');
  const at = location.pathname.lastIndexOf('/files/');
  if (back && at >= 0) {
    const folder = location.pathname.slice(at + 7).split('/').slice(0, -1).join('/');
    back.href = location.pathname.slice(0, at + 1) + '#/' + (folder ? folder + '/' : '');
  }

  // Contents panel
  const toc = $('.toc');
  const shade = $('.shade');
  const openToc = on => {
    toc.classList.toggle('open', on);
    shade.hidden = !on;
    if (on) { const cur = toc.querySelector('a.on'); if (cur) cur.scrollIntoView({ block: 'center' }); }
  };
  $('.toc-open').addEventListener('click', () => openToc(true));
  $('.toc-close').addEventListener('click', () => openToc(false));
  shade.addEventListener('click', () => openToc(false));
  toc.addEventListener('click', e => { if (e.target.closest('a')) openToc(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') openToc(false); });

  // Chapters
  const tabs = all('.tab');
  const memory = 'homepage.doc.' + location.pathname;
  const remember = id => { try { localStorage.setItem(memory, id); } catch { /* private mode */ } };
  const recall = () => { try { return localStorage.getItem(memory); } catch { return null; } };

  function show(tab) {
    for (const t of tabs) t.classList.toggle('on', t === tab);
    for (const a of all('.toc a[data-tab]')) a.classList.toggle('on', a.dataset.tab === tab.id);
    for (const ul of all('.toc ul[data-for]')) ul.hidden = ul.dataset.for !== tab.id;
    document.title = (tab.dataset.name ? tab.dataset.name + ' · ' : '') + document.body.dataset.title;
    remember(tab.id);
  }

  function go(jump) {
    let id = '';
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { /* odd link */ }
    const target = id && document.getElementById(id);
    if (tabs.length) {
      const tab = (target && target.closest('.tab')) || (!id && document.getElementById(recall() || '')) || tabs[0];
      show(tab);
      if (!jump) return;
      if (target && target !== tab) target.scrollIntoView();
      else scrollTo(0, 0);
    }
  }

  addEventListener('hashchange', () => go(true));
  go(!!location.hash);

  // Highlight the section being read, in the Contents list.
  const links = all('.toc a[href^="#"]:not([data-tab])')
    .map(a => [document.getElementById(decodeURIComponent(a.getAttribute('href').slice(1))), a])
    .filter(([heading]) => heading);
  let queued = false;
  const mark = () => {
    queued = false;
    let current = null;
    for (const [heading, a] of links) {
      if (heading.offsetParent && heading.getBoundingClientRect().top < 140) current = a;
    }
    for (const [, a] of links) a.classList.toggle('on', a === current);
  };
  if (links.length) {
    addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(mark); } }, { passive: true });
    addEventListener('hashchange', mark);
    mark();
  }
})();
