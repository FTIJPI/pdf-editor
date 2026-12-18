// PDF Editor server. AGPL-3.0-or-later. Serves the page in the visitor's language, and a pinned copy of the MuPDF engine.
// Files that people open never reach it.
import html from './site/index.html';
import app from './site/app.js';
import files from './site/files.js';
import engine from './site/engine.js';
import drive from './site/drive.js';
import ocr from './site/ocr.js';
import privacy from './site/privacy.html';
import text from './words.txt';
const NPM = 'https://cdn.jsdelivr.net/npm/', M = NPM + 'mupdf@1.28.6/dist/';
const LIB = { // path: [source, sha-256, type, encoding]
  'mupdf.js': [M + 'mupdf.js', '5d237eadcb9640584e0050f6f958e547887b7a54d80a04043e12be9420931076', 'text/javascript'],
  'mupdf-wasm.js': [M + 'mupdf-wasm.js', '44048fd1374dc17677947d8434338d0620f9e2581ab5f371904a931388dc531b', 'text/javascript'],
  'mupdf-wasm.wasm': [M + 'mupdf-wasm.wasm.br', 'bdab16b564e133e30c66585a164985615fad2dc4871cd91fd27845a2147fe66a', 'application/wasm', 'br'],
  // reading words in pictures: Tesseract (Apache-2.0)
  'tesseract.min.js': [NPM + 'tesseract.js@7.0.0/dist/tesseract.min.js', '000c27d9cd0def655f77b36c72a389c0ab13793aa31cb4d7aab56d09c0afbc7e', 'text/javascript'],
  'ocr-worker.js': [NPM + 'tesseract.js@7.0.0/dist/worker.min.js', '576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d', 'text/javascript'],
  'tesseract-core-simd-lstm.wasm.js': [NPM + 'tesseract.js-core@7.0.0/tesseract-core-simd-lstm.wasm.js', 'c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38', 'text/javascript'],
  'eng.traineddata.gz': [NPM + '@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz', '45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91', 'application/octet-stream'],
  'archivo.woff2': [NPM + '@fontsource-variable/archivo@5.3.1/files/archivo-latin-standard-normal.woff2', 'e3a28eade21a900c7155a247757f4b2834c07bb7ef07ad7efa55cebaac1e8f5e', 'font/woff2']
};
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0a6689"/><path d="M16 22v-6h32v6M32 16v32M25 48h14" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const MANIFEST = JSON.stringify({ name: 'PDF Editor', short_name: 'PDF Editor', id: '/', start_url: '/', display: 'standalone', background_color: '#dce5e8', theme_color: '#dce5e8', icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }], file_handlers: [{ action: '/', accept: { 'application/pdf': ['.pdf'], 'image/png': ['.png'], 'image/jpeg': ['.jpg', '.jpeg'] } }], launch_handler: { client_mode: 'focus-existing' } });
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; manifest-src 'self'; frame-src blob:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const JS = 'text/javascript', TXT = 'text/plain';
const FILES = { '/app.js': [app, JS], '/files.js': [files, JS], '/engine.js': [engine, JS], '/drive.js': [drive, JS], '/ocr.js': [ocr, JS], '/privacy': [privacy, 'text/html'], '/icon.svg': [ICON, 'image/svg+xml'], '/manifest.json': [MANIFEST, 'application/manifest+json'] };
export const hex = b => [...new Uint8Array(b)].map(v => v.toString(16).padStart(2, '0')).join(''), bytesOf = s => new TextEncoder().encode(s);

async function lib(name, env) { // kept in KV after the first request, so the page doesn't depend on a CDN
  const [url, sha, type, enc] = LIB[name], key = name + ':' + sha;
  let body = await env.LIB.get(key, 'arrayBuffer');
  if (!body) {
    const r = await fetch(url); if (!r.ok) return new Response('Engine file unavailable', { status: 502 });
    body = await r.arrayBuffer(); if (hex(await crypto.subtle.digest('SHA-256', body)) !== sha) return new Response('Engine file failed its check', { status: 502 });
    await env.LIB.put(key, body);
  }
  const headers = { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' };
  if (enc) headers['content-encoding'] = enc;
  return new Response(body, { headers, encodeBody: enc ? 'manual' : 'automatic' });
}

// ---- languages: words.txt holds one block per language, line for line like the English one ----
const BOOK = new Map(); { let at; for (const l of text.split(/\r?\n/)) if (l[0] === '@') { const [c, ...n] = l.slice(1).split(' '); BOOK.set(c, at = { name: n.join(' '), lines: [] }); } else if (l && l[0] !== '#') at?.lines.push(l.replaceAll('\\n', '\n')); }
const EN = BOOK.get('en').lines, words = c => Object.fromEntries(c === 'en' ? [] : EN.map((k, i) => [k, BOOK.get(c).lines[i]]).filter(p => p[1]));
const safe = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function speaks(req) { // the last choice on this device, then the browser's own languages
  const c = /(?:^|;\s*)lang=([\w-]+)/.exec(req.headers.get('cookie') || '')?.[1]; if (BOOK.has(c)) return c;
  for (const l of (req.headers.get('accept-language') || '').split(',')) { const b = l.trim().split(/[-;]/)[0].toLowerCase(); if (BOOK.has(b)) return b; } return 'en';
}
// Settings a copy can have: DONATE_LINKS and DONATE_TO for the donate button; GOOGLE_CLIENT_ID and GOOGLE_API_KEY (both public values) for Google Drive
const HEART = '<svg viewBox="0 0 24 24"><path d="M12 20C5 15 3 12 3 8.500A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 9 1.500C21 12 19 15 12 20z"/></svg>';
const GCSP = CSP.replace("script-src 'self'", "script-src 'self' https://accounts.google.com/gsi/client https://apis.google.com").replace("connect-src 'self'", "connect-src 'self' https://www.googleapis.com https://accounts.google.com/gsi/").replace('frame-src blob:', 'frame-src blob: https://accounts.google.com https://docs.google.com').replace("style-src 'self'", "style-src 'self' https://accounts.google.com/gsi/style").replace('img-src', 'img-src https://*.googleusercontent.com https://ssl.gstatic.com');
function extras(env, add) {
  const g = !add.script && env.GOOGLE_CLIENT_ID && env.GOOGLE_API_KEY, ways = add.hidden ? [] : String(env.DONATE_LINKS || '').split(';').map(x => { const k = x.indexOf('='); return [x.slice(0, k).trim(), x.slice(k + 1).trim()]; }).filter(([n, u]) => n && /^https:\/\/[^\s"<>]+$/.test(u));
  return { give: ways.length ? JSON.stringify({ to: env.DONATE_TO || 'the people who run this site', ways }) : '', gid: g ? env.GOOGLE_CLIENT_ID : '', gkey: g ? env.GOOGLE_API_KEY : '' };
}
function pageIn(c, origin, add) {
  const w = words(c), t = s => safe(w[s] || s), url = k => origin + (k === 'en' ? '/' : '/' + k + '/'), all = [...BOOK.keys()];
  const put = { '<html lang="en">': '<html lang="' + c + '" dir="' + (c === 'ar' ? 'rtl' : 'ltr') + '"' + (add.mode ? ' data-mode="' + add.mode + '"' : '') + (add.gid ? ' data-gid="' + safe(add.gid) + '" data-gkey="' + safe(add.gkey) + '"' : '') + '>', '<title>PDF Editor</title>': '<title>' + t('PDF Editor') + '</title>', ['content="' + EN[1] + '"']: 'content="' + t(EN[1]) + '"',
    '<!--alt-->': add.hidden ? '<meta name="robots" content="noindex">' : '<link rel="canonical" href="' + url(c) + '">' + all.map(k => '<link rel="alternate" hreflang="' + k + '" href="' + url(k) + '">').join('') + '<link rel="alternate" hreflang="x-default" href="' + origin + '/">',
    '<!--langs-->': all.map(k => '<option value="' + k + '">' + BOOK.get(k).name + '</option>').join(''), '<!--words-->': '<script type="application/json" id="words">' + JSON.stringify(w).replaceAll('<', '\\u003c') + '</script>', '<!--give-->': add.give ? '<button class="give" data-do="give" data-give="' + safe(add.give) + '">' + HEART + '<span>Donate</span></button>' : '', '<!--drive-->': add.gid ? '<p>Google Drive is optional. The editor can open only the files you pick, and they go straight between Google and your browser.</p>' : '', '<!--plus-->': add.gid ? '<script src="/drive.js"></script>' : add.script ? '<script src="' + add.script + '"></script>' : '' };
  return Object.entries(put).reduce((h, [a, b]) => h.replace(a, () => b), html);
}

// add = { mode, script, files, headers, hidden }: what another server can put on top (see README)
export async function serve(req, env, add = {}) {
  const u = new URL(req.url), p = u.pathname; if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Not allowed', { status: 405 });
  if (p.startsWith('/lib/') && Object.hasOwn(LIB, p.slice(5))) return lib(p.slice(5), env);
  const base = { 'cache-control': 'no-cache', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
  if (p === '/robots.txt') return new Response('User-agent: *\n' + (add.hidden ? 'Disallow: /' : 'Allow: /') + '\n', { headers: { ...base, 'content-type': TXT } });
  const j = /^\/words\/([\w-]+)\.json$/.exec(p); if (j && BOOK.has(j[1])) return new Response(JSON.stringify(words(j[1])), { headers: { ...base, 'content-type': 'application/json; charset=utf-8' } });
  const l = /^\/([a-z]{2}(?:-[a-z]+)?)\/?$/i.exec(p), c = p === '/' ? speaks(req) : l && BOOK.has(l[1]) ? l[1] : null;
  if (c) { const x = { ...add, ...extras(env, add) }, h = new Headers({ ...base, ...(x.gid && { 'content-security-policy': GCSP, 'referrer-policy': 'strict-origin-when-cross-origin' }), 'cache-control': 'no-store', 'content-type': 'text/html; charset=utf-8', 'content-language': c, vary: 'Accept-Language, Cookie' }); for (const [k, v] of add.headers || []) h.append(k, v); return new Response(pageIn(c, u.origin, x), { headers: h }); }
  const f = FILES[p] || add.files?.[p]; return f ? new Response(f[0], { headers: { ...base, 'content-type': f[1] + '; charset=utf-8' } }) : new Response('Not found', { status: 404 });
}
export default { fetch: (req, env) => serve(req, env) };
