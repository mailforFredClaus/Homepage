// Helper for convert.py. Reads a JSON list of jobs on stdin and writes the
// finished HTML for each on stdout:
//   {"kind": "tex",  "src": "..."}               -> an <svg> drawing of the formula
//   {"kind": "code", "src": "...", "lang": "cpp"} -> the code, coloured with <span>s

import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js';
import hljs from 'highlight.js';

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const page = mathjax.document('', {
  InputJax: new TeX({ packages: AllPackages }),
  OutputJax: new SVG({ fontCache: 'none' }),
});

const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ALIASES = { bat: 'dos', hlsl: 'glsl', text: null, latex: 'latex' };

function tex(src) {
  const node = page.convert(src, { display: true });
  const svg = adaptor.innerHTML(node);
  if (svg.includes('data-mjx-error')) return null; // convert.py falls back to showing the source
  return svg;
}

function code(src, lang) {
  const name = lang in ALIASES ? ALIASES[lang] : lang;
  if (name && hljs.getLanguage(name)) return hljs.highlight(src, { language: name, ignoreIllegals: true }).value;
  return escape(src);
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  const out = JSON.parse(input).map(job => (job.kind === 'tex' ? tex(job.src) : code(job.src, job.lang)));
  process.stdout.write(JSON.stringify(out));
});
