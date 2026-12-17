// npm test: the editing engine, the language file and the server, without a browser.
import fs from 'node:fs'; import * as mu from 'mupdf'; import * as E from '../site/engine.js'; import { load } from './load.mjs';
let bad = 0; const ok = (name, pass, info = '') => { if (!pass) bad++; console.log((pass ? 'ok    ' : 'FAIL  ') + name, pass ? '' : info); };
const here = p => new URL(p, import.meta.url), text = b => b.lines.map(l => l.spans.map(s => s.t).join('')).join('\n'), all = () => E.blocks(0).blocks.map(text).sort().join('##'), find = s => E.blocks(0).blocks.find(b => text(b).includes(s));
const change = (b, t) => ({ id: b.id, x: b.x, y: b.y, w: b.w, dir: b.dir, align: b.align, lead: b.lead, ls: 1, moved: false, styles: b.styles.map((s, k) => ({ ...s, o: k })), lines: t.split('\n').map(l => [{ t: l, s: 0 }]) });

// the engine
E.init(mu); E.open(fs.readFileSync(here('files/label.pdf'))); const before = all(), next = 'SAM SAMPLE\n200 W TEST AVE\nUNIT A\nSAMPLETOWN MD 21000-0000';
E.commit(0, change(find('SAM SAMPLE'), next)); ok('text changes and lines break', find('SAM SAMPLE') && text(find('SAM SAMPLE')) === next, all());
const saved = E.save(); E.undo(); ok('undo brings everything back', all() === before, all()); E.redo(); ok('redo', !!find('UNIT A\nSAMP'));
E.open(saved); ok('the saved file holds the change', !!find('UNIT A\nSAMP')); ok('the old text is really gone', !all().includes('AVE UNIT A'));
ok('a 4x6 label prints at 300 dpi', (() => { const b = Buffer.from(E.label(0)); return b.readUInt32BE(16) === 1200 && b.readUInt32BE(20) === 1800; })());

// the page scripts share one scope, so a name declared twice would stop a script from loading
const { Script } = await import('node:vm'); for (const set of [['app', 'files'], ['app', 'drive', 'files']]) { let e = ''; try { new Script(set.map(f => fs.readFileSync(here('../site/' + f + '.js'), 'utf8').replace("'use strict';", '')).join('\n')); } catch (x) { e = x.message; } ok('no name clash: ' + set.join(' + '), !e, e); }

// the languages
const book = new Map(); let at; fs.readFileSync(here('../words.txt'), 'utf8').split(/\r?\n/).forEach((l, i) => { if (l[0] === '@') book.set(l.slice(1).split(' ')[0], at = []); else if (l && l[0] !== '#') at.push([l, i + 1]); });
const en = book.get('en'), marks = s => (s.match(/\{\d\}|\\n/g) || []).sort().join();
for (const [c, l] of book) { const off = l.findIndex((x, i) => !en[i] || marks(x[0]) !== marks(en[i][0])); ok('words: ' + c, l.length === en.length && off < 0, off >= 0 ? 'line ' + l[off][1] + ': ' + l[off][0] : l.length + ' lines, English has ' + en.length); }

// the server
const w = (await load(new URL('../worker.js', import.meta.url).pathname)).default, get = async (p, headers = {}, env = {}) => { const r = await w.fetch(new Request('https://example.com' + p, { headers }), env); return [r.status, await r.text(), r.headers]; };
for (const c of book.keys()) { const [s, h] = await get(c === 'en' ? '/' : '/' + c + '/'); ok('page: ' + c, s === 200 && h.includes('<html lang="' + c + '"') && !h.includes('<!--')); }
ok('the browser’s language is used', (await get('/', { 'accept-language': 'pt-BR,pt;q=0.9' }))[1].includes('<html lang="pt"')); ok('a saved choice wins', (await get('/', { 'accept-language': 'pt', cookie: 'lang=ja' }))[1].includes('<html lang="ja"'));
ok('unknown pages are 404', (await get('/api/x'))[0] === 404 && (await get('/xx/'))[0] === 404); ok('security headers', (await get('/'))[2].get('content-security-policy').includes("default-src 'none'"));
const plain = await get('/'), full = await get('/', {}, { DONATE_LINKS: 'PayPal=https://example.org/give?a=1; More ways to pay=https://example.org/', DONATE_TO: 'Example', GOOGLE_CLIENT_ID: '123-a.apps.googleusercontent.com', GOOGLE_API_KEY: 'k' });
ok('extras stay off until they are set', !/drive\.js|class="give"|data-gid/.test(plain[1]) && !plain[2].get('content-security-policy').includes('google')); ok('extras show when they are set', /drive\.js/.test(full[1]) && full[1].includes('https://example.org/give?a=1') && full[2].get('content-security-policy').includes('https://apis.google.com'));
ok('only https donation links', !(await get('/', {}, { DONATE_LINKS: 'X=javascript:alert(1);=https://a.b;Y=http://a.b' }))[1].includes('class="give"'));
console.log(bad ? bad + ' failed' : 'all passed'); process.exit(bad ? 1 : 0);
