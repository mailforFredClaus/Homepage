#!/usr/bin/env python3
"""Turns a Claude Doc into one self-contained HTML page for the files/ folder.

The input is the doc's Word export (.docx). That export is the one that carries
everything: text, tables, code, formulas (as LaTeX), and each diagram as a
picture. The page that comes out needs no other file: styles, script, pictures
and formulas are all inside it.

    python3 tools/import-doc/convert.py "My doc.docx" "files/My doc.html"

Options:
    --top NAME        (repeatable) for a doc with tabs: a tab that sits at the
                      top level of the Contents list. Tabs after it are shown
                      under it. Without any --top, every tab is top level.
    --doc-link TITLE=FILE
                      (repeatable, in order) the doc has a link to another doc,
                      which Word export shows as the bare word "Doc". Replace
                      the next one with a link to FILE, shown as TITLE.
    --link OLD=NEW    (repeatable) point a link somewhere else, for example a
                      link back into Claude that should jump to a chapter here.

First run `npm install` in this folder (formula drawing and code colouring
come from two Node libraries; see render.mjs).
"""

import argparse
import base64
import html
import io
import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path
from urllib.parse import quote
from xml.etree import ElementTree as ET

HERE = Path(__file__).resolve().parent
W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
A = '{http://schemas.openxmlformats.org/drawingml/2006/main}'
WP = '{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}'
REL = '{http://schemas.openxmlformats.org/package/2006/relationships}'

# The line under the title: an optional subtitle, the date, then the author's
# handle. The handle is left out of the page.
BYLINE = re.compile(r'^((?:[^@]{1,80} · )?[A-Z][a-z]{2} \d{1,2}, \d{4})(?: · .*)?$')
esc = html.escape


def slug(text, taken, prefix=''):
    base = prefix + (re.sub(r'[^a-z0-9]+', '-', text.lower()).strip('-')[:60] or 'section')
    out, n = base, 2
    while out in taken:
        out, n = f'{base}-{n}', n + 1
    taken.add(out)
    return out


class Doc:
    def __init__(self, path, top=(), doc_links=(), links=()):
        self.zip = zipfile.ZipFile(path)
        self.body = ET.fromstring(self.zip.read('word/document.xml')).find(W + 'body')
        self.rels = {r.get('Id'): r.get('Target')
                     for r in ET.fromstring(self.zip.read('word/_rels/document.xml.rels')).iter(REL + 'Relationship')}
        self.formats = self.read_numbering()
        self.top = list(top)
        self.doc_links = list(doc_links)
        self.links = dict(links)  # addresses to swap for others
        self.tab_links = {}      # tab name -> its id, for turning mentions of a tab into links
        self.seen = []           # every piece of text read, in order (checked at the end)
        self.jobs = []           # formulas and code for render.mjs
        self.ids = set()
        self.list_counts = {}
        self.stats = {'pictures': 0, 'formulas': 0, 'code': 0, 'tables': 0, 'picture_bytes': 0}

    # ---------- reading the Word file ----------

    def read_numbering(self):
        """numId -> {level: 'ul' | 'ol'}"""
        if 'word/numbering.xml' not in self.zip.namelist():
            return {}
        root = ET.fromstring(self.zip.read('word/numbering.xml'))
        abstract = {}
        for a in root.iter(W + 'abstractNum'):
            levels = {}
            for lvl in a.iter(W + 'lvl'):
                fmt = lvl.find(W + 'numFmt')
                levels[int(lvl.get(W + 'ilvl'))] = 'ul' if fmt is None or fmt.get(W + 'val') == 'bullet' else 'ol'
            abstract[a.get(W + 'abstractNumId')] = levels
        return {n.get(W + 'numId'): abstract.get(n.find(W + 'abstractNumId').get(W + 'val'), {})
                for n in root.iter(W + 'num')}

    def take(self, t):
        text = t.text or ''
        self.seen.append(text)
        return text

    def inline(self, p, plain=False, heading=False):
        """The text of a paragraph as HTML (or, with plain=True, as bare text)."""
        pieces = []  # (formatting, text or ready-made html)

        def run(r, link=None):
            props = r.find(W + 'rPr')
            style = props.find(W + 'rStyle') if props is not None else None
            fmt = (
                link,
                style is not None and style.get(W + 'val') == 'CodeChar',
                props is not None and props.find(W + 'b') is not None,
                props is not None and props.find(W + 'i') is not None,
            )
            for node in r:
                if node.tag == W + 't':
                    pieces.append((fmt, self.take(node)))
                elif node.tag == W + 'br':
                    pieces.append((fmt, '\n'))
                elif node.tag == W + 'tab':
                    pieces.append((fmt, '\t'))

        for node in p:
            if node.tag == W + 'r':
                run(node)
            elif node.tag == W + 'hyperlink':
                target = self.rels.get(node.get(R + 'id'), '')
                target = self.links.pop(target, target) if target in self.links else target
                for r in node.iter(W + 'r'):
                    run(r, target or None)

        if plain:
            return ''.join(text for _, text in pieces)

        # A link to another doc arrives as a run holding just the word "Doc".
        for i, (fmt, text) in enumerate(pieces):
            if text == 'Doc' and fmt[0] is None and self.doc_links:
                title, file = self.doc_links.pop(0)
                pieces[i] = (('./' + quote(file),) + fmt[1:], title)

        merged = []
        for fmt, text in pieces:
            if merged and merged[-1][0] == fmt:
                merged[-1][1] += text
            else:
                merged.append([fmt, text])

        out, open_link = [], None
        for (link, code, bold, italic), text in merged:
            if link != open_link:
                if open_link:
                    out.append('</a>')
                if link:
                    outside = not link.startswith(('./', '#'))
                    out.append(f'<a href="{esc(link)}"' + (' target="_blank" rel="noopener">' if outside else '>'))
                open_link = link
            piece = esc(text, quote=False).replace('\n', '<br>')
            if not code and not link and not heading:
                piece = self.link_tabs(piece)
            if code:
                piece = f'<code>{piece}</code>'
            if italic:
                piece = f'<em>{piece}</em>'
            if bold:
                piece = f'<strong>{piece}</strong>'
            out.append(piece)
        if open_link:
            out.append('</a>')
        return ''.join(out).strip()

    def link_tabs(self, piece):
        """Where the text names another tab, make the name a link to it."""
        if not self.tab_links:
            return piece
        return self.tab_pattern.sub(lambda m: f'<a href="#{self.tab_links[html.unescape(m.group(0))]}">{m.group(0)}</a>', piece)

    def blocks(self, parent):
        """The paragraphs and tables under `parent`, as simple records."""
        out = []
        for node in parent:
            if node.tag == W + 'tbl':
                rows = []
                for tr in node.iter(W + 'tr'):
                    props = tr.find(W + 'trPr')
                    head = props is not None and props.find(W + 'tblHeader') is not None
                    rows.append((head, [self.blocks(tc) for tc in tr.findall(W + 'tc')]))
                out.append({'t': 'table', 'rows': rows})
                continue
            if node.tag != W + 'p':
                continue
            props = node.find(W + 'pPr')
            style = props.find(W + 'pStyle') if props is not None else None
            style = style.get(W + 'val') if style is not None else ''
            drawing = node.find('.//' + W + 'drawing')
            if drawing is not None:
                out.append(self.picture(drawing))
            elif style.startswith('Heading'):
                out.append({'t': 'h', 'level': int(style[7:]), 'node': node,
                            'text': ''.join(t.text or '' for t in node.iter(W + 't')).strip(),
                            'break': props.find(W + 'pageBreakBefore') is not None})
            elif style == 'Code':
                mark = node.find(W + 'bookmarkStart')
                lang = re.match(r'bongo_lang_(.+?)_\d+$', mark.get(W + 'name')) if mark is not None else None
                out.append({'t': 'code', 'lang': lang.group(1) if lang else '', 'src': self.inline(node, plain=True)})
            elif style == 'ListParagraph':
                num = props.find(W + 'numPr')
                out.append({'t': 'li', 'node': node,
                            'num': num.find(W + 'numId').get(W + 'val') if num is not None else '0',
                            'level': int(num.find(W + 'ilvl').get(W + 'val')) if num is not None else 0})
            else:
                out.append({'t': 'quote' if style == 'Quote' else 'p', 'node': node})
        return out

    def picture(self, drawing):
        blip = drawing.find('.//' + A + 'blip')
        data = self.zip.read('word/' + self.rels[blip.get(R + 'embed')])
        kind, width, height = 'png', None, None
        try:  # diagrams shrink a lot as WebP, with no loss
            from PIL import Image
            image = Image.open(io.BytesIO(data))
            width, height = image.size
            small = io.BytesIO()
            image.save(small, 'WEBP', lossless=True, method=6)
            if small.tell() < len(data):
                data, kind = small.getvalue(), 'webp'
        except ImportError:
            pass
        info = drawing.find('.//' + WP + 'docPr')
        self.stats['pictures'] += 1
        self.stats['picture_bytes'] += len(data)
        return {'t': 'img', 'alt': (info.get('descr') or '') if info is not None else '',
                'src': f'data:image/{kind};base64,' + base64.b64encode(data).decode(), 'w': width, 'h': height}

    # ---------- writing HTML ----------

    def job(self, kind, src, lang=''):
        self.jobs.append({'kind': kind, 'src': src, 'lang': lang})
        return f'\x00{len(self.jobs) - 1}\x00'

    def render(self, blocks, headings=None, in_cell=False):
        out, i = [], 0
        while i < len(blocks):
            b = blocks[i]
            kind = b['t']
            if kind == 'li':
                j = i
                while j < len(blocks) and blocks[j]['t'] == 'li':
                    j += 1
                out.append(self.render_list(blocks[i:j]))
                i = j
                continue
            if kind == 'h':
                ident = slug(b['text'], self.ids)
                if headings is not None:
                    headings.append((b['level'], ident, b['text']))
                out.append(f'<h{b["level"]} id="{ident}">{self.inline(b["node"], heading=True)}</h{b["level"]}>')
            elif kind == 'p':
                text = self.inline(b['node'])
                if text:
                    out.append(f'<p>{text}</p>')
            elif kind == 'quote':
                j, parts = i, []
                while j < len(blocks) and blocks[j]['t'] == 'quote':
                    parts.append(f'<p>{self.inline(blocks[j]["node"])}</p>')
                    j += 1
                out.append('<blockquote>' + ''.join(parts) + '</blockquote>')
                i = j
                continue
            elif kind == 'code':
                if b['lang'] == 'latex':
                    self.stats['formulas'] += 1
                    out.append(f'<div class="math" role="img" aria-label="{esc(b["src"])}">{self.job("tex", b["src"])}</div>')
                else:
                    self.stats['code'] += 1
                    out.append(f'<pre><code>{self.job("code", b["src"], b["lang"])}</code></pre>')
            elif kind == 'img':
                size = f' width="{b["w"]}" height="{b["h"]}"' if b['w'] else ''
                caption = ''
                nxt = blocks[i + 1] if i + 1 < len(blocks) else None
                if nxt and nxt['t'] == 'p' and b['alt'] and ''.join(t.text or '' for t in nxt['node'].iter(W + 't')).strip() == b['alt'].strip():
                    caption = f'<figcaption>{self.inline(nxt["node"])}</figcaption>'  # the line under a picture repeats its description
                    i += 1
                out.append(f'<figure><img src="{b["src"]}" alt="{esc(b["alt"])}"{size} loading="lazy" decoding="async">{caption}</figure>')
            elif kind == 'table':
                self.stats['tables'] += 1
                head, body = [], []
                for is_head, cells in b['rows']:
                    tag = 'th' if is_head else 'td'
                    row = '<tr>' + ''.join(f'<{tag}>{self.render(c, in_cell=True)}</{tag}>' for c in cells) + '</tr>'
                    (head if is_head else body).append(row)
                table = '<table>' + (f'<thead>{"".join(head)}</thead>' if head else '') + f'<tbody>{"".join(body)}</tbody></table>'
                out.append(f'<div class="scroll">{table}</div>')
            i += 1
        if in_cell and len(out) == 1 and out[0].startswith('<p>') and out[0].count('<p>') == 1:
            return out[0][3:-4]
        return '\n'.join(out)

    def render_list(self, items):
        out, stack, top = [], [], None  # stack holds the list tag open at each level

        def close(to):
            while len(stack) > to:
                out.append(f'</li></{stack.pop()}>')

        for item in items:
            level = min(item['level'], len(stack))  # never skip a level
            tag = self.formats.get(item['num'], {}).get(item['level'], 'ul')
            if level == 0 and stack and item['num'] != top:
                close(0)
            close(level + 1)
            if len(stack) == level + 1 and stack[level] != tag:
                close(level)
            if len(stack) == level + 1:
                out.append('</li>')
            else:
                start = ''
                if level == 0:
                    top = item['num']
                    if tag == 'ol' and self.list_counts.get(top):
                        start = f' start="{self.list_counts[top] + 1}"'
                out.append(f'<{tag}{start}>')
                stack.append(tag)
            if level == 0:
                self.list_counts[top] = self.list_counts.get(top, 0) + 1
            out.append(f'<li>{self.inline(item["node"])}')
        close(0)
        return ''.join(out)

    def finish(self, page):
        """Swap in the drawn formulas and coloured code."""
        if not self.jobs:
            return page
        done = subprocess.run(['node', str(HERE / 'render.mjs')], input=json.dumps(self.jobs),
                              capture_output=True, text=True, check=True)
        results = json.loads(done.stdout)
        failed = [self.jobs[i]['src'] for i, r in enumerate(results) if r is None]
        self.stats['formulas_not_drawn'] = len(failed)
        for src in failed:
            print('  could not draw:', src[:90], file=sys.stderr)

        def swap(m):
            i = int(m.group(1))
            return results[i] if results[i] is not None else f'<code>{esc(self.jobs[i]["src"])}</code>'
        return re.sub('\x00(\\d+)\x00', swap, page)

    # ---------- the whole page ----------

    def build(self):
        blocks = self.blocks(self.body)
        starts = [i for i, b in enumerate(blocks) if b['t'] == 'h' and b['level'] == 1 and b['break']]
        tabbed = bool(starts)
        date = ''

        def strip_byline(part):
            """Drop the 'date · author' line under the title; keep the date."""
            nonlocal date
            for i, b in enumerate(part[:3]):
                if b['t'] == 'p':
                    m = BYLINE.match(''.join(t.text or '' for t in b['node'].iter(W + 't')).strip())
                    if m:
                        date = date or m.group(1)
                        self.inline(b['node'], plain=True)  # read (so the check below counts it), not shown
                        del part[i]
                    return

        if not tabbed:
            strip_byline(blocks)
            title = next((b['text'] for b in blocks if b['t'] == 'h' and b['level'] == 1), 'Document')
            headings = []
            body = self.render(blocks, headings)
            if date:
                body = re.sub(r'(</h1>)', rf'\1\n<p class="meta">{esc(date)}</p>', body, count=1)
            toc = self.toc_sections(headings)
        else:
            parts = [blocks[a:b] for a, b in zip([0] + starts, starts + [len(blocks)])]
            tabs = []
            for part in parts:
                name = part[0]['text']
                # The tab's own name comes first; if the text then has its own title, show that instead.
                content = part[1:] if len(part) > 1 and part[1]['t'] == 'h' and part[1]['level'] == 1 else part
                if content is not part:
                    self.inline(part[0]['node'], plain=True)  # read (so the check below counts it), not shown
                tabs.append({'name': name, 'id': slug(name, self.ids, 'tab-'), 'blocks': content})
            self.tab_links = {t['name']: t['id'] for t in tabs if ' · ' in t['name']}
            if self.tab_links:
                names = sorted(self.tab_links, key=len, reverse=True)
                self.tab_pattern = re.compile('|'.join(re.escape(esc(n, quote=False)) for n in names))
            strip_byline(tabs[0]['blocks'])
            title = next((b['text'] for b in tabs[0]['blocks'] if b['t'] == 'h' and b['level'] == 1), tabs[0]['name'])

            sections = []
            for n, tab in enumerate(tabs):
                tab['headings'] = []
                inner = self.render(tab['blocks'], tab['headings'])
                if n == 0 and date:
                    inner = re.sub(r'(</h1>)', rf'\1\n<p class="meta">{esc(date)}</p>', inner, count=1)
                prev = tabs[n - 1] if n else None
                nxt = tabs[n + 1] if n + 1 < len(tabs) else None
                pager = '<nav class="pager">'
                pager += f'<a class="prev" href="#{prev["id"]}"><small>Previous</small>{esc(prev["name"])}</a>' if prev else '<span></span>'
                pager += f'<a class="next" href="#{nxt["id"]}"><small>Next</small>{esc(nxt["name"])}</a>' if nxt else '<span></span>'
                pager += '</nav>'
                on = ' on' if n == 0 else ''
                sections.append(f'<section class="tab{on}" id="{tab["id"]}" data-name="{esc(tab["name"])}">\n{inner}\n{pager}\n</section>')
            body = '\n'.join(sections)
            toc = self.toc_tabs(tabs)

        # Every piece of text in the Word file must have been read exactly once.
        expected = sorted(t.text or '' for t in self.body.iter(W + 't'))
        if expected != sorted(self.seen):
            raise SystemExit(f'Text was lost or repeated: the Word file has {len(expected)} pieces of text, the page read {len(self.seen)}.')
        if self.doc_links or self.links:
            raise SystemExit(f'Given but not used: {self.doc_links or self.links}')

        page = TEMPLATE.format(
            title=esc(title), css=(HERE / 'doc.css').read_text(), js=(HERE / 'doc.js').read_text(),
            body=body, toc=toc)
        self.stats['words'] = len(' '.join(expected).split())
        self.stats['tabs'] = len(starts) + 1 if tabbed else 0
        return title, self.finish(page)

    def toc_sections(self, headings):
        """Contents for a plain doc: its sections, with sub-sections when there aren't too many."""
        subs = sum(1 for level, _, _ in headings if level == 3)
        out, open_sub = [], False
        for level, ident, text in headings:
            if level == 2:
                if open_sub:
                    out.append('</ul>')
                    open_sub = False
                out.append(f'</li><li><a href="#{ident}">{esc(text)}</a>' if out else f'<li><a href="#{ident}">{esc(text)}</a>')
            elif level == 3 and subs <= 60 and out:
                if not open_sub:
                    out.append('<ul>')
                    open_sub = True
                out.append(f'<li><a href="#{ident}">{esc(text)}</a></li>')
        if open_sub:
            out.append('</ul>')
        return ''.join(out) + ('</li>' if out else '')

    def toc_tabs(self, tabs):
        """Contents for a doc with tabs: the tabs, and under the open one, its sections."""
        def entry(tab):
            inner = ''.join(f'<li><a href="#{i}">{esc(t)}</a></li>' for level, i, t in tab['headings'] if level == 2)
            sub = f'<ul data-for="{tab["id"]}" hidden>{inner}</ul>' if inner else ''
            return f'<a href="#{tab["id"]}" data-tab="{tab["id"]}">{esc(tab["name"])}</a>{sub}'

        if not self.top:
            return ''.join(f'<li>{entry(t)}</li>' for t in tabs)
        out, kids = [], []

        def flush():
            if kids:
                out.append('<ul>' + ''.join(f'<li>{k}</li>' for k in kids) + '</ul>')
                kids.clear()
        for tab in tabs:
            if tab['name'] in self.top:
                flush()
                out.append(('</li>' if out else '') + f'<li>{entry(tab)}')
            else:
                kids.append(entry(tab))
        flush()
        return ''.join(out) + '</li>'


TEMPLATE = '''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#b8d0f5">
<title>{title}</title>
<style>
{css}</style>
</head>
<body data-title="{title}">
<div class="shell">
<div class="bar">
<a class="pill back" href="../"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 5-7 7 7 7"/></svg>Homepage</a>
<span class="grow"></span>
<button class="pill toc-open" type="button">Contents</button>
</div>
<main class="page">
{body}
</main>
<nav class="toc" aria-label="Contents">
<div class="toc-head"><b>Contents</b><button class="toc-close" type="button" aria-label="Close contents">&times;</button></div>
<ul>{toc}</ul>
</nav>
</div>
<div class="shade" hidden></div>
<script>
{js}</script>
</body>
</html>
'''


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('docx')
    ap.add_argument('html')
    ap.add_argument('--top', action='append', default=[])
    ap.add_argument('--doc-link', action='append', default=[])
    ap.add_argument('--link', action='append', default=[])
    args = ap.parse_args()
    doc = Doc(args.docx, top=args.top, doc_links=[tuple(x.split('=', 1)) for x in args.doc_link],
              links=[tuple(x.rsplit('=', 1)) for x in args.link])
    title, page = doc.build()
    Path(args.html).write_text(page, encoding='utf-8')
    print(f'{Path(args.html).name}: {len(page.encode()) / 1e6:.2f} MB', json.dumps(doc.stats))


if __name__ == '__main__':
    main()
