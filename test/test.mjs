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

// edit, undo, edit again: the page must show the new text at once (MuPDF used to hand back an undone font)
E.open(fs.readFileSync(here('files/label.pdf'))); E.commit(0, change(find('SAM SAMPLE'), 'ONE')); E.undo(); E.commit(0, change(find('SAM SAMPLE'), 'TWO')); ok('edit, undo, edit again shows the text', !!find('TWO'));

// pictures and pages
{ const d = new mu.PDFDocument(), px = new mu.Pixmap(mu.ColorSpace.DeviceRGB, [0, 0, 20, 10], false); px.clear(120); const im = d.addImage(new mu.Image(px)), f = d.addSimpleFont(new mu.Font('Helvetica'), 'Latin');
  for (const n of [1, 2]) d.insertPage(-1, d.addPage([0, 0, 300, 400], 0, { XObject: { A: im }, Font: { R: f } }, 'q 100 0 0 50 20 300 cm /A Do Q BT /R 12 Tf 20 200 Td (Page ' + n + ') Tj ET'));
  E.open(d.saveToBuffer('compress').asUint8Array().slice()); const P = E.pictures(0); ok('finds a picture', P.length === 1 && Math.round(P[0].box[0]) === 20 && Math.round(P[0].box[1]) === 50, JSON.stringify(P));
  const m = [0, 50, -100, 0, 200, 100]; E.setPicture(0, P[0].id, m); ok('moves and turns it', E.pictures(0).length === 1 && Math.round(E.pictures(0)[0].box[0]) === 100);
  E.undo(); E.setPicture(0, E.pictures(0)[0].id, [100, 0, 0, 50, 30, 60]); ok('undo, then move again', Math.round(E.pictures(0)[0].box[0]) === 30);
  E.addPicture(0, px.asPNG(), null); ok('adds a picture', E.pictures(0).length === 2); E.setPicture(0, E.pictures(0)[0].id, null); ok('deletes a picture', E.pictures(0).length === 1);
  ok('the text stays', E.blocks(0).blocks.length === 1);
  E.rotatePages([1], 90); E.duplicatePages([0]); E.arrangePages([2, 0, 1]); ok('pages turn, copy and move', E.info().pages.length === 3 && E.info().pages[0][0] === 400 && text(E.blocks(0).blocks[0]) === 'Page 2');
  E.blankPage(3); E.insertPages(0, fs.readFileSync(here('files/label.pdf'))); E.deletePages([1]); ok('pages are added and deleted', E.info().pages.length === 4);
  const sv = E.save(); for (let k = 0; k < 6; k++) E.undo(); ok('undo takes it all back', E.info().pages.length === 2 && E.pictures(0).length === 1);
  E.open(sv); ok('the saved file has it all', E.info().pages.length === 4 && E.pictures(1).length === 1); ok('pages can be saved apart', mu.Document.openDocument(E.extractPages([0, 2]), 'application/pdf').countPages() === 2);
  { E.open(sv); const P1 = E.pictures(1), q = P1[0], n = E.cropPicture(1, q.id, q.m, [.25, .25, .75, .75]); const c = E.pictures(1)[0]; ok('crops a picture', c.w === 10 && c.h === 5 && Math.abs((c.box[2] - c.box[0]) * 2 - (q.box[2] - q.box[0])) < .6, JSON.stringify(c));
    E.copyPicture(1, c.id, 0, [10, 0, 0, 5, 0, 0]); ok('copies a picture to another page', E.pictures(0).some(x => x.w === 10));
    const full = E.info().pages[1][0], t = E.trimBox(1); E.cropPages([1], 'trim'); ok('trims white edges', Math.abs(E.info().pages[1][0] - (t[2] - t[0])) < .6);
    E.cropPages([1], [0, 0, 100, 50]); ok('crops a page to a box', JSON.stringify(E.info().pages[1]) === '[100,50]'); E.cropPages([1], null); ok('removes the crop', Math.abs(E.info().pages[1][0] - full) < .6);
    E.undo(); ok('undo puts the crop back', JSON.stringify(E.info().pages[1]) === '[100,50]'); }
  E.open(fs.readFileSync(here('files/scan.pdf'))); const b = E.blocks(0); ok('a scan is known as one', b.scan && b.dpi > 140 && b.dpi < 160 && !b.blocks.length && !E.pictures(0).length, JSON.stringify([b.scan, b.dpi])); }

// the page scripts share one scope, so a name declared twice would stop a script from loading
{ const names = ['ocr', 'app', 'files', 'drive', 'desktop'].flatMap(f => [...fs.readFileSync(here('../site/' + f + '.js'), 'utf8').matchAll(/^(?:async )?function (\w+)/gm)].map(m => m[1])), twice = names.filter((n, i) => names.indexOf(n) !== i); ok('no function is declared twice across the page scripts', !twice.length, twice.join()); }
const { Script } = await import('node:vm'); for (const set of [['ocr', 'app', 'files'], ['ocr', 'app', 'drive', 'files']]) { let e = ''; try { new Script(set.map(f => fs.readFileSync(here('../site/' + f + '.js'), 'utf8').replace("'use strict';", '')).join('\n')); } catch (x) { e = x.message; } ok('no name clash: ' + set.join(' + '), !e, e); }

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
