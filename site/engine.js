// PDF text editor engine. Runs inside a Web Worker (see bottom) or Node (for tests).
// Built on MuPDF.js (c) Artifex, AGPL-3.0-or-later. This file: AGPL-3.0-or-later.
let mu, doc, orig, pic = null, pw = '', pages, reg, emb, hist, future, rec = null, tmp = false, nid = 1;
const FB = { sans: ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'],
  serif: ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'],
  mono: ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique'] };
const builtin = {}, hex = n => n.toString(16).padStart(4, '0'), num = n => +n.toFixed(4);
const mul = (a, b) => [a[0]*b[0]+a[1]*b[2], a[0]*b[1]+a[1]*b[3], a[2]*b[0]+a[3]*b[2], a[2]*b[1]+a[3]*b[3], a[4]*b[0]+a[5]*b[2]+b[4], a[4]*b[1]+a[5]*b[3]+b[5]];
const inv = m => { const d = m[0]*m[3]-m[1]*m[2]; return [m[3]/d, -m[1]/d, -m[2]/d, m[0]/d, (m[2]*m[5]-m[3]*m[4])/d, (m[1]*m[4]-m[0]*m[5])/d]; };
const median = a => a.slice().sort((x, y) => x - y)[a.length >> 1];
const near = (a, b, e) => Math.abs(a - b) <= e;

export function init(m) { mu = m; }

// Several files can be open at once. One is active; the others wait here with their own undo history.
const parked = new Map(); let active = null;
export function use(id) {
  if (id === active) return;
  if (doc) parked.set(active, { doc, orig, pic, pw, pages, reg, emb, hist, future, tmp });
  const s = parked.get(id) || { doc: null, orig: null, pic: null, pw: '', pages: new Map(), reg: new Map(), emb: new Map(), hist: [], future: [], tmp: false };
  parked.delete(id); ({ doc, orig, pic, pw, pages, reg, emb, hist, future, tmp } = s); active = id;
}
export function shut() { if (doc) { [...pages.keys()].forEach(drop); doc.destroy(); } doc = null; orig = pic = null; hist = []; future = []; pages = new Map(); reg = new Map(); emb = new Map(); tmp = false; }

export function open(bytes, password) {
  const d = mu.Document.openDocument(bytes, 'application/pdf');
  if (d.needsPassword() && !(password && d.authenticatePassword(password))) return { needsPassword: true, wrong: !!password };
  if (!d.isPDF()) throw new Error('This file is not a PDF.');
  if (doc) shut();
  doc = d; orig = bytes; pic = null; pw = password || ''; pages = new Map(); reg = new Map(); emb = new Map(); hist = []; future = []; tmp = false;
  doc.enableJournal();
  return info();
}
export function openImage(bytes, type) { // a picture becomes a one-page document of the same shape
  const im = new mu.Image(bytes), w = im.getWidth(), h = im.getHeight(), gray = im.getColorSpace()?.getNumberOfComponents() === 1;
  const k = near(h / w, 1.5, .05) ? 288 / w : near(w / h, 1.5, .05) ? 432 / w : 792 / Math.max(w, h), W = num(w * k), H = num(h * k); // 4x6 labels print at 4x6
  const d = new mu.PDFDocument(), ref = d.addImage(im);
  d.insertPage(-1, d.addPage([0, 0, W, H], 0, { XObject: { I: ref } }, 'q ' + W + ' 0 0 ' + H + ' 0 0 cm /I Do Q'));
  const r = open(d.saveToBuffer('compress').asUint8Array().slice()); d.destroy(); pic = { w, h, gray, type, src: bytes }; return r;
}
export function info() {
  const out = [], n = doc.countPages();
  for (let i = 0; i < n; i++) { const b = load(i).getBounds(); out.push([b[2] - b[0], b[3] - b[1]]); if (i > 20) drop(i); }
  return { pages: out };
}
const load = i => { if (!pages.has(i)) pages.set(i, { page: doc.loadPage(i) }); return pages.get(i).page; };
const drop = i => { const e = pages.get(i); if (e) { pages.delete(i); e.page.destroy?.(); } };

function fontOf(f) { // one registry entry per embedded font
  let r = reg.get(f.pointer);
  if (!r) {
    const name = f.getName().replace(/^[A-Z]{6}\+/, ''), l = name.toLowerCase();
    r = { id: f.pointer, font: f, name, gid: new Map(), ok: new Map(),
      fam: f.isMono() || /cour|mono|consol/.test(l) ? 'mono' : /sans|arial|helv/.test(l) ? 'sans' : f.isSerif() || /times|serif|georgia|roman|garamond|cambria/.test(l) ? 'serif' : 'sans',
      b: f.isBold() || /bold|black|heavy|semibd/.test(l), i: f.isItalic() || /ital|obli/.test(l) };
    reg.set(f.pointer, r);
  }
  return r;
}
function fallback(fam, b, i) {
  const n = FB[fam][(b ? 1 : 0) + (i ? 2 : 0)];
  return builtin[n] ||= { id: n, font: new mu.Font(n), name: n, gid: new Map(), ok: new Map() };
}
const cjk = () => builtin.cjk ||= { id: 'cjk', font: new mu.Font('zh-Hans'), name: 'Droid Sans Fallback', gid: new Map(), ok: new Map() };

function glyph(r, ch) { // glyph id, or 0 when the font has no real drawing for this character
  const cp = ch.codePointAt(0);
  if (r.gid.has(cp)) return r.gid.get(cp);
  let g = r.font.encodeCharacter(cp);
  if (g > 0 && !/\s/.test(ch) && typeof r.id === 'number') { // subset fonts can map to an empty glyph
    const t = new mu.Text(), px = new mu.Pixmap(mu.ColorSpace.DeviceGray, [0, 0, 48, 48], false); px.clear(255);
    t.showGlyph(r.font, [24, 0, 0, -24, 12, 32], g, cp);
    const dv = new mu.DrawDevice(mu.Matrix.identity, px); dv.fillText(t, mu.Matrix.identity, mu.ColorSpace.DeviceGray, [0], 1); dv.close();
    if (px.getPixels().every(v => v === 255)) g = 0;
  }
  r.gid.set(cp, g); return g;
}
const adv = (r, ch) => r.font.advanceGlyph(glyph(r, ch), 0);
const uni = (...c) => new RegExp('[' + String.fromCharCode(...c) + ']', 'g'), SPACES = uni(160, 8199, 8239), EMPTY = uni(8203, 65279);
const clean = s => s.replace(SPACES, ' ').replace(EMPTY, '');

function scan(i) { // every visible character on a page, in reading order
  const p = load(i), src = new Map(), key = (u, x, y) => u + '|' + Math.round(x * 5) + '|' + Math.round(y * 5);
  let hidden = 0;
  const grab = (vis) => (t, ctm, cs, color) => {
    let f; t.walk({ beginSpan(font) { f = vis && fontOf(font); }, showGlyph(_, trm, g, u) {
      const m = mul(trm, ctm); if (!vis) { hidden++; src.set('h' + key(u, m[4], m[5]), 1); return; }
      if (g >= 0 && u > 0 && !f.gid.has(u)) f.gid.set(u, g);
      src.set(key(u, m[4], m[5]), { n: cs.getNumberOfComponents(), c: Array.from(color) });
    } });
  };
  const vis = grab(true), hid = grab(false);
  p.runPageContents(new mu.Device({ fillText: vis, strokeText: (t, ss, ctm, cs, c) => vis(t, ctm, cs, c), ignoreText: hid }), mu.Matrix.identity);
  const lines = []; let blk = 0, L;
  p.toStructuredText('').walk({
    beginTextBlock() { blk++; },
    beginLine(b, w, dir) { L = { blk, dir, w, ch: [] }; lines.push(L); },
    onChar(c, o, font, size, q, color) {
      const u = c.codePointAt(0), k = key(u, o[0], o[1]), s = src.get(k), f = fontOf(font);
      if (!s && src.has('h' + k)) return;
      L.ch.push({ c, o, f, size, q, rgb: Array.from(color), raw: s, synth: !s });
    }
  });
  return { lines, hidden };
}

export function blocks(i) {
  const e = (load(i), pages.get(i)); if (e.blocks) return pub(e);
  const { lines: raw, hidden } = scan(i), segs = [];
  for (const L of raw) {
    if (L.w) continue; // vertical writing mode is left alone
    const [dx, dy] = L.dir, lx = o => o[0] * dx + o[1] * dy, ly = o => -o[0] * dy + o[1] * dx;
    let seg = null, end = 0, prev = null;
    const push = () => { if (seg) { while (seg.ch.length && seg.ch.at(-1).c.trim() === '') seg.ch.pop(); if (seg.ch.length) segs.push(seg); } seg = null; };
    for (const c of L.ch) {
      const x = lx(c.o), y = ly(c.o), blank = c.c.trim() === '';
      if (blank && !seg) continue;
      if (seg && !blank) {
        const gap = x - end, s = Math.min(c.size, prev.size);
        if (gap > 1.6 * s || gap < -1.5 * s || (gap > .12 * s && Math.abs(y - prev.y) > .04 * s && Math.abs(c.size - prev.size) > .3)) push();
      }
      if (!seg) seg = { blk: L.blk, dir: L.dir, ch: [], x, y };
      seg.ch.push({ ...c, x, y });
      if (!blank) { end = lx([c.q[2], c.q[3]]); prev = { size: c.size, y }; seg.end = end; }
    }
    push();
  }
  // group lines that read as one paragraph or address
  const out = [];
  for (const s of segs) {
    const cnt = new Map(); for (const c of s.ch) if (c.c.trim()) cnt.set(c.f, (cnt.get(c.f) || 0) + 1);
    s.font = [...cnt].sort((a, b) => b[1] - a[1])[0]?.[0]; s.size = Math.max(...s.ch.map(c => c.size));
    s.y = median(s.ch.filter(c => c.size > s.size * .85).map(c => c.y));
    const b = out.findLast(b => {
      const p = b.lines.at(-1), d = s.y - p.y;
      if (!near(s.dir[0], p.dir[0], .01) || !near(s.dir[1], p.dir[1], .01) || !near(s.size, p.size, p.size * .08)) return false;
      if (d < .8 * s.size || d > 1.9 * s.size) return false;
      if (b.lines.length > 1 && !near(d, p.y - b.lines.at(-2).y, s.size * .25)) return false;
      const al = near(s.x, p.x, .4 * s.size) || near(s.end, p.end, .4 * s.size) || near(s.x + s.end, p.x + p.end, .8 * s.size);
      return s.blk === p.blk ? s.x < p.end && s.end > p.x : al && s.font?.fam === p.font?.fam && s.font.b === p.font.b;
    });
    b ? b.lines.push(s) : out.push({ id: nid++, lines: [s] });
  }
  for (const b of out) {
    const A = b.lines, [x0, y0] = [Math.min(...A.map(l => l.x)), A[0].y]; b.dir = A[0].dir; b.styles = [];
    const x1 = Math.max(...A.map(l => l.end)), spread = f => { const v = A.map(f); return Math.max(...v) - Math.min(...v); };
    b.align = 'l';
    if (A.length > 1 && spread(l => l.x) > 1.5) { const r = spread(l => l.end), c = spread(l => l.x + l.end) / 2; if (c < 1.2 && c <= r) b.align = 'c'; else if (r < 1.2) b.align = 'r'; }
    b.x = x0; b.y = y0; b.w = x1 - x0; b.size = A[0].size;
    b.lead = A.length > 1 ? (A.at(-1).y - y0) / (A.length - 1) : b.size * 1.18;
    const ratios = [];
    for (const l of A) {
      l.spans = []; let nat = 0;
      for (const c of l.ch) {
        const blank = c.synth && !c.c.trim(), ps = l.spans.at(-1), rise = Math.abs(c.y - l.y) > .04 * c.size ? num(l.y - c.y) : 0;
        const col = c.raw || { n: 3, c: c.rgb };
        let st = blank && ps ? ps.s : b.styles.findIndex(t => t.font === c.f.id && near(t.size, c.size, .06) && t.rise === rise && t.raw.join() === col.c.map(num).join());
        if (st < 0) { st = b.styles.length; b.styles.push({ font: c.f.id, name: c.f.name, fam: c.f.fam, b: c.f.b, i: c.f.i, size: num(c.size), rise, raw: col.c.map(num), color: '#' + c.rgb.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('') }); }
        if (ps && ps.s === st) ps.t += c.c; else l.spans.push({ t: c.c, s: st });
        nat += adv(c.f, c.c) * c.size;
      }
      l.text = l.ch.map(c => c.c).join(''); if (nat > 0 && l.ch.length > 1) ratios.push((l.end - l.x) / nat);
    }
    b.tz = ratios.length ? Math.min(1.4, Math.max(.6, median(ratios))) : 1; if (near(b.tz, 1, .006)) b.tz = 1;
  }
  e.blocks = out; e.hidden = hidden; return pub(e);
}
const pub = e => ({ hidden: e.hidden, widgets: (e.widgets ??= e.page.getWidgets().length), blocks: e.blocks.map(b => ({ id: b.id, x: b.x, y: b.y, w: b.w, dir: b.dir, size: b.size, lead: b.lead, align: b.align, styles: b.styles,
  lines: b.lines.map(l => ({ x: l.x - b.x, y: l.y - b.y, w: l.end - l.x, spans: l.spans })) })) });

export function render(i, scale) {
  const p = load(i), m = mu.Matrix.scale(scale, scale), r = p.getBounds(), w = Math.round((r[2] - r[0]) * scale), h = Math.round((r[3] - r[1]) * scale);
  const px = new mu.Pixmap(mu.ColorSpace.DeviceRGB, [0, 0, w, h], true); px.clear(255);
  const dv = new mu.DrawDevice(mu.Matrix.identity, px); p.run(dv, mul([1, 0, 0, 1, -r[0], -r[1]], m)); dv.close();
  const data = new Uint8ClampedArray(px.getPixels()); px.destroy(); return { w, h, data };
}

export function sheet(i, dpi = 300) { // one page as a picture at its own size, for printing from the desktop app
  const p = load(i), r = p.getBounds(), w = r[2] - r[0], h = r[3] - r[1], k = Math.min(dpi / 72, 6000 / Math.max(w, h)), px = new mu.Pixmap(mu.ColorSpace.DeviceRGB, [0, 0, Math.round(w * k), Math.round(h * k)], false); px.clear(255);
  const dv = new mu.DrawDevice(mu.Matrix.identity, px); p.run(dv, mul([1, 0, 0, 1, -r[0], -r[1]], mu.Matrix.scale(k, k))); dv.close(); const png = px.asPNG().slice(); px.destroy(); return { png, w, h };
}

export function label(i) { // one page as a 4x6 inch, 300 dpi label, in pure black and white when the page is black and white
  const p = load(i), r = p.getBounds(), w = r[2] - r[0], h = r[3] - r[1], W = 1200, H = 1800, side = w > h * 1.02, a = side ? h : w, b = side ? w : h;
  let x = W / a, y = H / b; if (Math.abs(x / y - 1) > .04) x = y = Math.min(x, y); // fill the label when the page is label-shaped, otherwise fit it inside
  const base = side ? [0, 1, -1, 0, r[3], -r[0]] : [1, 0, 0, 1, -r[0], -r[1]], m = mul(base, [x, 0, 0, y, (W - a * x) / 2, (H - b * y) / 2]);
  const px = new mu.Pixmap(mu.ColorSpace.DeviceGray, [0, 0, W, H], false); px.clear(255);
  const dv = new mu.DrawDevice(mu.Matrix.identity, px); p.run(dv, m); dv.close();
  const d = px.getPixels(); let mid = 0; for (let k = 0; k < d.length; k++) if (d[k] > 60 && d[k] < 195) mid++;
  if (mid < d.length * .06 && !(pic && Math.min(pic.w, pic.h) < 600)) for (let k = 0; k < d.length; k++) d[k] = d[k] < 128 ? 0 : 255;
  const out = px.asPNG().slice(); px.destroy(); return out;
}

// ---- changing the page ----
const charKey = c => c.c + '|' + Math.round(c.o[0] * 4) + '|' + Math.round(c.o[1] * 4);
function strip(i, quads) {
  rec?.push(() => strip(i, quads));
  const p = load(i);
  for (const q of quads) {
    const a = p.createAnnotation('Redact'); a.setQuadPoints([q]);
    a.applyRedaction(0, mu.PDFPage.REDACT_IMAGE_NONE, mu.PDFPage.REDACT_LINE_ART_NONE, mu.PDFPage.REDACT_TEXT_REMOVE);
  }
  drop(i);
}
function removeLines(i, lines) { // really deletes the characters, then puts back anything that overlapped
  if (!lines.length) return;
  const all = scan(i).lines.flatMap(l => l.ch).filter(c => c.c.trim()), target = new Set(lines.flatMap(l => l.ch).filter(c => c.c.trim()).map(charKey));
  const left = () => scan(i).lines.flatMap(l => l.ch).filter(c => c.c.trim());
  let cur = all;
  for (const [lo, hi] of [[.12, .3], [.02, .5], [-.2, .8]]) {
    const live = new Set(cur.map(charKey)), quads = [];
    for (const l of lines) {
      const [dx, dy] = l.dir, run = l.ch.filter(c => c.c.trim() && live.has(charKey(c))); if (!run.length) continue;
      const P = (x, y) => [x * dx - y * dy, x * dy + y * dx], s = l.size, a = run[0].x + .02 * s, z = Math.max(a + .1 * s, l.end - .02 * s), yb = run[0].y;
      quads.push([...P(a, yb - hi * s), ...P(z, yb - hi * s), ...P(a, yb - lo * s), ...P(z, yb - lo * s)]);
    }
    if (!quads.length) break;
    strip(i, quads); cur = left();
    if (!cur.some(c => target.has(charKey(c)))) break;
  }
  const now = new Set(cur.map(charKey)), lost = all.filter(c => !target.has(charKey(c)) && !now.has(charKey(c)));
  if (lost.length) draw(i, lost.map(c => ({ r: c.f, t: c.c, size: c.size, raw: c.raw?.c || c.rgb, o: c.o, dir: dirOf(c), tz: 1 })));
  if (cur.some(c => target.has(charKey(c)))) throw new Error('This text is drawn in a way that can’t be edited. Use Erase, then Add text.');
}
const dirOf = c => { const x = c.q[2] - c.q[0], y = c.q[3] - c.q[1], n = Math.hypot(x, y) || 1; return [x / n, y / n]; };

function fontRes(r) {
  if (!emb.has(r.id)) emb.set(r.id, doc.addFont(r.font));
  return emb.get(r.id);
}
function canEmbed(r) { // some originals (Type 3 etc.) cannot be reused
  if (typeof r.id !== 'number') return true;
  if (r.usable === undefined) { try { fontRes(r); r.usable = true; } catch { r.usable = false; } }
  return r.usable;
}
function addContent(i, body, fonts) {
  const p = load(i), o = p.getObject();
  let res = o.getInheritable('Resources');
  if (!res || res.isNull()) { res = doc.newDictionary(); o.put('Resources', res); }
  else if (!o.get('Resources') || o.get('Resources').isNull()) o.put('Resources', res);
  let fd = res.get('Font'); if (!fd || fd.isNull()) { res.put('Font', doc.newDictionary()); fd = res.get('Font'); }
  for (const [n, f] of fonts) fd.put(n, f);
  const c = o.get('Contents'), arr = doc.newArray(); arr.push(doc.addStream('q\n', {}));
  if (c && c.isArray()) for (let k = 0; k < c.length; k++) arr.push(c.get(k)); else if (c && !c.isNull()) arr.push(c);
  arr.push(doc.addStream('\nQ\n' + body, {})); o.put('Contents', arr); drop(i);
}
const colorOp = c => c.map(num).join(' ') + (c.length === 1 ? ' g' : c.length === 4 ? ' k' : ' rg');
function draw(i, runs) {
  if (!runs.length) return;
  rec?.push(() => draw(i, runs));
  const back = inv(load(i).getTransform()), fonts = new Map(); let s = '';
  for (const r of runs) {
    const n = 'NVe' + String(r.r.id).replace(/\W/g, ''), [dx, dy] = r.dir; fonts.set(n, fontRes(r.r));
    const m = mul([dx, dy, dy, -dx, r.o[0], r.o[1]], back);
    s += 'q BT ' + colorOp(r.raw) + ' /' + n + ' ' + num(r.size) + ' Tf ' + num(r.tz * 100) + ' Tz ' + m.map(num).join(' ') + ' Tm <' + [...r.t].map(ch => hex(glyph(r.r, ch))).join('') + '> Tj ET Q\n';
  }
  addContent(i, s, fonts);
}
const rgb = h => [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16) / 255);

function op(name, i, fn) {
  doc.beginOperation(name); rec = [];
  try { const r = fn(); doc.endOperation(); hist.push({ i, rec }); future = []; rec = null; return r; }
  catch (e) { rec = null; doc.abandonOperation(); emb.clear(); for (const r of reg.values()) r.usable = undefined; drop(i); throw e; }
}
export function lift(i, id) { // temporarily take a block off the page so it can be typed over
  settle(); const b = pages.get(i).blocks.find(b => b.id === id), keep = pages.get(i).blocks;
  doc.beginOperation('lift'); tmp = { i, keep };
  try { removeLines(i, b.lines); } catch (e) { settle(); throw e; }
}
export function sample() { // a made-up label to try the editor on
  const d = new mu.PDFDocument(), f = n => d.addSimpleFont(new mu.Font(n), 'Latin'), T = [];
  const t = (b, z, x, y, s) => T.push('BT /' + (b ? 'B' : 'R') + ' ' + z + ' Tf ' + x + ' ' + y + ' Td (' + s + ') Tj ET'), line = (w, x, y, X, Y) => T.push(w + ' w ' + x + ' ' + y + ' m ' + X + ' ' + Y + ' l S');
  T.push('1 w .5 .5 287 431 re S'); line(1, 72, 357, 72, 432); line(1, 0, 357, 288, 357); line(1, 0, 334, 288, 334); line(3, 0, 156, 288, 156); line(3, 0, 48, 288, 48);
  t(1, 64, 11, 371, 'S'); t(1, 8, 86, 418, 'SAMPLE LABEL, NOT POSTAGE'); ['2026-01-01', '00000', '12 lbs 0 ozs', 'ZONE 5'].forEach((s, k) => t(0, 7, 86, 407 - k * 10.3, s));
  t(0, 13, 80, 341, 'SAMPLE SERVICE'); ['YOUR STORE LLC', '100 MAIN STREET', 'ANYTOWN IL 60000'].forEach((s, k) => t(0, 8, 7, 318 - k * 9.5, s));
  t(0, 8, 7, 242, 'SHIP TO:'); ['SAM SAMPLE JR', '200 W TEST AVE UNIT A', 'SAMPLETOWN MD 21000'].forEach((s, k) => t(0, 10, 47, 240 - k * 11.6, s));
  t(1, 12, 95, 141, 'SAMPLE ONLY'); t(1, 12, 62, 58, '0000 0000 0000 0000 0000 00');
  for (let x = 40, k = 1; x < 246; k = (k * 7 + 3) % 11) { const w = 1 + k % 3; T.push(x + ' 75 ' + w + ' 54 re f'); x += w + 1 + k % 2; }
  d.insertPage(-1, d.addPage([0, 0, 288, 432], 0, { Font: { R: f('Helvetica'), B: f('Helvetica-Bold') } }, T.join('\n')));
  return d.saveToBuffer('compress').asUint8Array().slice();
}
export function settle() {
  if (!tmp) return; const { i, keep } = tmp; tmp = false; doc.abandonOperation(); emb.clear(); for (const r of reg.values()) r.usable = undefined;
  drop(i); load(i); pages.get(i).blocks = keep;
}

// edit: {id|null, x, y, dir, lines:[[{t,s}]], styles:[{o?,font,fam,b,i,size,rise,raw?,color}], align, w, lead, ls, moved}
export function commit(i, ed) {
  settle(); load(i);
  const b = ed.id ? pages.get(i).blocks.find(b => b.id === ed.id) : null, subs = new Set();
  const lines = ed.lines.map(l => l.map(s => ({ ...s, t: clean(s.t).replace(/\t/g, '    ') })).filter(s => s.t));
  while (lines.length && !lines.at(-1).some(s => s.t.trim())) lines.pop();
  const same = k => b && !ed.moved && b.lines[k] && lines[k] && JSON.stringify(b.lines[k].spans.map(s => [s.t, s.s])) === JSON.stringify(lines[k].map(s => [s.t, ed.styles[s.s].o ?? 'x']));
  const keep = b ? b.lines.map((_, k) => same(k)) : [];
  if (b ? lines.length === b.lines.length && keep.every(Boolean) : !lines.length) return { changed: false };
  op(b ? 'Edit text' : 'Add text', i, () => {
    if (b) removeLines(i, b.lines.filter((_, k) => !keep[k]));
    const [dx, dy] = ed.dir, runs = [], base = ed.styles.find((_, k) => lines.some(l => l.some(s => s.s === k)));
    lines.forEach((l, k) => {
      if (keep[k] || !l.length) return;
      const o = b?.lines, last = o?.at(-1), ly = !o ? k * ed.lead : (k < o.length ? o[k].y - b.y : last.y - b.y + b.lead * (k - o.length + 1)) * ed.ls;
      const parts = []; let W = 0;
      for (const s of l) {
        const st = ed.styles[s.s], orig = st.font && reg.get(st.font), chars = [...s.t];
        let r = orig && canEmbed(orig) && chars.every(c => glyph(orig, c) > 0 || !(glyph(fallback(st.fam, st.b, st.i), c) > 0)) ? orig : null;
        if (!r) { r = fallback(st.fam, st.b, st.i); if (orig) subs.add(orig.name); }
        // Same width as the original lettering, even when a stand-in font is used.
        let tz = b && st.font ? b.tz : 1;
        if (b && st.font && r !== orig) { let A = 0, B = 0; for (const c of b.lines.flatMap(l => l.ch)) if (c.f === orig && c.c.trim() && glyph(r, c.c) > 0) { A += adv(orig, c.c); B += adv(r, c.c); } if (B) tz = Math.min(1.4, Math.max(.6, tz * A / B)); }
        let cur = null;
        for (const c of chars) {
          let f = r, ch = c; if (!(glyph(f, c) > 0)) { f = cjk(); if (!(glyph(f, c) > 0)) { f = r; ch = '?'; subs.add('“' + c + '”'); } }
          if (!cur || cur.r !== f) parts.push(cur = { r: f, t: '', size: st.size, rise: st.rise || 0, raw: st.raw || rgb(st.color), tz: f === r ? tz : 1, w: 0 });
          cur.t += ch; cur.w += adv(f, ch) * st.size * cur.tz;
        }
      }
      for (const p of parts) W += p.w;
      const indent = o && ed.align === 'l' && b.align === 'l' ? (o[Math.min(k, o.length - 1)].x - b.x) * ed.ls : 0;
      let x = ed.align === 'c' ? (ed.w - W) / 2 : ed.align === 'r' ? ed.w - W : indent;
      for (const p of parts) {
        const px = ed.x + x, py = ed.y + ly - p.rise;
        if (p.t.trim()) runs.push({ ...p, dir: ed.dir, o: [px * dx - py * dy, px * dy + py * dx] });
        x += p.w;
      }
    });
    draw(i, runs);
  });
  drop(i); return { changed: true, subs: [...subs] };
}

export function erase(i, r) {
  settle();
  const px = render(i, 1), hits = new Map(), at = (x, y) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= px.w || y >= px.h) return; const k = (y * px.w + x) * 4, c = px.data[k] + ',' + px.data[k + 1] + ',' + px.data[k + 2]; hits.set(c, (hits.get(c) || 0) + 1); };
  for (let x = r[0]; x <= r[2]; x++) { at(x, r[1] - 1); at(x, r[3] + 1); } for (let y = r[1]; y <= r[3]; y++) { at(r[0] - 1, y); at(r[2] + 1, y); }
  const bg = ([...hits].sort((a, b) => b[1] - a[1])[0]?.[0] || '255,255,255').split(',').map(v => num(v / 255));
  op('Erase', i, () => wipe(i, r, bg));
}
function wipe(i, r, bg) {
    rec?.push(() => wipe(i, r, bg));
    const p = load(i), a = p.createAnnotation('Redact'); a.setRect(r);
    a.applyRedaction(0, mu.PDFPage.REDACT_IMAGE_PIXELS, mu.PDFPage.REDACT_LINE_ART_REMOVE_IF_COVERED, mu.PDFPage.REDACT_TEXT_REMOVE); drop(i);
    const m = inv(load(i).getTransform()), c = [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]].map(([x, y]) => num(x * m[0] + y * m[2] + m[4]) + ' ' + num(x * m[1] + y * m[3] + m[5]));
    addContent(i, 'q ' + colorOp(bg) + ' ' + c[0] + ' m ' + c.slice(1).join(' l ') + ' l h f Q\n', []);
}
const bake = () => { rec?.push(bake); doc.bake(true, true); };
export function flatten() { settle(); op('Flatten', 0, bake); pages.forEach((_, k) => drop(k)); }

const step = (from, to, f) => { settle(); if (!from.length) return null; const h = from.pop(), i = h.i; to.push(h); f(); emb.clear(); for (const r of reg.values()) r.usable = undefined; [...pages.keys()].forEach(drop); return i; };
export const undo = () => step(hist, future, () => doc.undo());
export const redo = () => step(future, hist, () => doc.redo());
export const state = () => ({ undo: hist.length, redo: future.length });

export function save(asPdf) { // pictures go back to the same kind of picture, at their original size, unless a PDF is asked for
  if (!hist.length) { settle(); return (pic && !asPdf ? pic.src : orig).slice(); }
  // Saving the open document breaks MuPDF's undo history, so replay the edits on a fresh copy and save that.
  settle();
  const live = { doc, pages, emb }, copy = mu.Document.openDocument(orig, 'application/pdf');
  if (copy.needsPassword()) copy.authenticatePassword(pw);
  try {
    doc = copy; pages = new Map(); emb = new Map();
    for (const h of hist) for (const f of h.rec) f();
    if (hist.length) try { copy.subsetFonts(); } catch { /* full fonts are fine, only larger */ }
    if (pic && !asPdf) {
      const p = load(0), b = p.getBounds(), px = new mu.Pixmap(pic.gray ? mu.ColorSpace.DeviceGray : mu.ColorSpace.DeviceRGB, [0, 0, pic.w, pic.h], false); px.clear(255);
      const dv = new mu.DrawDevice(mu.Matrix.identity, px); p.run(dv, [pic.w / (b[2] - b[0]), 0, 0, pic.h / (b[3] - b[1]), 0, 0]); dv.close();
      return (pic.type === 'jpeg' ? px.asJPEG(93, false) : px.asPNG()).slice();
    }
    return copy.saveToBuffer('garbage=compact,compress').asUint8Array().slice();
  } finally { [...pages.keys()].forEach(drop); ({ doc, pages, emb } = live); }
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  const api = { open, openImage, info, state, shut, sample, label, sheet, blocks, render, lift, settle, commit, erase, flatten, undo, redo, save };
  const ready = import('/lib/mupdf.js').then(init); ready.then(() => postMessage({ ready: 1 }), e => postMessage({ fatal: String(e) }));
  let q = ready;
  onmessage = ({ data: { id, doc: d, fn, args } }) => { q = q.catch(() => {}).then(() => {
    try { if (d != null) use(d); const r = api[fn](...args), buf = r?.data?.buffer || (r instanceof Uint8Array ? r.buffer : null); postMessage({ id, doc: d, r, st: doc ? state() : null }, buf ? [buf] : []); }
    catch (e) { postMessage({ id, doc: d, err: e.message || String(e), st: doc ? state() : null }); }
  }); };
}
