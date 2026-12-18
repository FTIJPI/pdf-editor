// Gathers the web editor into desktop/app, so the app works with no internet.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), top = path.join(here, '..'), out = path.join(here, 'app'), pack = (...p) => path.join(here, 'node_modules', ...p);
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(path.join(out, 'lib'), { recursive: true });
const text = p => JSON.stringify(fs.readFileSync(path.join(top, p), 'utf8'));
let s = fs.readFileSync(path.join(top, 'worker.js'), 'utf8').replace(/^import (\w+) from '\.\/([^']+)';\r?$/gm, (m, name, p) => 'const ' + name + ' = ' + text(p) + ';');
s += '\nexport const desktop = ' + text('site/desktop.js') + ';\n'; fs.writeFileSync(path.join(out, 'worker.mjs'), s);
const dist = pack('mupdf', 'dist'); for (const f of ['mupdf.js', 'mupdf-wasm.js', 'mupdf-wasm.wasm']) fs.copyFileSync(path.join(dist, f), path.join(out, 'lib', f));
fs.copyFileSync(pack('@fontsource-variable', 'archivo', 'files', 'archivo-latin-standard-normal.woff2'), path.join(out, 'lib', 'archivo.woff2'));
for (const [from, to] of [[['tesseract.js', 'dist', 'tesseract.min.js'], 'tesseract.min.js'], [['tesseract.js', 'dist', 'worker.min.js'], 'ocr-worker.js'], [['tesseract.js-core', 'tesseract-core-simd-lstm.wasm.js'], 'tesseract-core-simd-lstm.wasm.js'], [['@tesseract.js-data', 'eng', '4.0.0_best_int', 'eng.traineddata.gz'], 'eng.traineddata.gz']])
  fs.copyFileSync(pack(...from), path.join(out, 'lib', to)); // reading words in pictures, with no internet
fs.copyFileSync(pack('tesseract.js', 'LICENSE.md'), path.join(out, 'lib', 'tesseract-LICENSE.txt')); // Apache-2.0
fs.copyFileSync(path.join(top, 'LICENSE'), path.join(out, 'LICENSE.txt')); console.log('desktop/app is ready');
