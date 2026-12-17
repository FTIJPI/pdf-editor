// Loads a Worker file in Node by turning its text imports into strings, so the tests run the same code Cloudflare does.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { pathToFileURL } from 'node:url';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfed-')); let n = 0;
export async function load(file) {
  let s = fs.readFileSync(file, 'utf8'); const at = path.dirname(file);
  s = s.replace(/^import (\w+) from '(\.[^']+)';$/gm, (m, name, p) => 'const ' + name + ' = ' + JSON.stringify(fs.readFileSync(path.join(at, p), 'utf8')) + ';');
  for (const [m, what, p] of s.matchAll(/^import (\{[^}]+\}) from '(\.[^']+worker\.js)';$/gm)) { const t = await load.file(path.join(at, p)); s = s.replace(m, () => 'import ' + what + " from '" + pathToFileURL(t) + "';"); }
  const out = path.join(dir, 'w' + n++ + '.mjs'); fs.writeFileSync(out, s); load.last = out; return import(pathToFileURL(out));
}
load.file = async f => { await load(f); return load.last; };
