// Writes files.json: the list of everything in files/ that the home page shows.
// GitHub runs this on every push (see .github/workflows/pages.yml), so there is
// normally no need to run it by hand. To preview on a computer:
//   node tools/build-index.mjs && node tools/serve.mjs

import { execFileSync } from 'node:child_process';
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FOLDER = 'files';

// Hidden files (.gitkeep, .DS_Store) and Windows clutter stay out of the list.
const skip = name => name.startsWith('.') || name === 'Thumbs.db' || name === 'desktop.ini';

function walk(dir, out = []) {
  let names;
  try { names = readdirSync(join(root, dir)); } catch { return out; }
  for (const name of names) {
    if (skip(name)) continue;
    const rel = `${dir}/${name}`;
    const st = statSync(join(root, rel));
    if (st.isDirectory()) walk(rel, out);
    else if (st.isFile()) out.push({ rel, size: st.size, mtime: st.mtime });
  }
  return out;
}

// When each file last changed, from git: a fresh checkout stamps every file
// with the time of the checkout, which says nothing.
function gitDates() {
  const dates = new Map();
  try {
    const log = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'log', '--format=%x01%cI', '--name-only', '-z', '--', FOLDER],
      { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    let date = null;
    for (const token of log.split(/[\0\n]/)) {
      if (!token) continue;
      if (token[0] === '\x01') date = token.slice(1);
      else if (date && !dates.has(token)) dates.set(token, date); // newest commit comes first
    }
  } catch { /* not a git checkout: fall back to the file's own time */ }
  return dates;
}

const dates = gitDates();
const files = walk(FOLDER)
  .map(f => ({
    path: f.rel.slice(FOLDER.length + 1),
    size: f.size,
    date: new Date(dates.get(f.rel) || f.mtime).toISOString(),
  }))
  .sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true, sensitivity: 'base' }));

const index = {
  repo: process.env.GITHUB_REPOSITORY || null,
  branch: process.env.GITHUB_REF_NAME || null,
  built: new Date().toISOString(),
  files,
};

writeFileSync(join(root, 'files.json'), JSON.stringify(index));
console.log(`files.json: ${files.length} file${files.length === 1 ? '' : 's'}`);
