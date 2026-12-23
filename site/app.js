// PDF Editor interface. AGPL-3.0-or-later. The PDF work happens in engine.js, in a worker.
'use strict';
const $ = s => document.querySelector(s), el = (t, c, p) => { const e = document.createElement(t); if (c) e.className = c; p && p.append(e); return e; };
const stage = $('#stage'), root = $('#pages'), touch = matchMedia('(pointer:coarse)').matches, small = matchMedia('(max-width:760px)');
const CSSF = { sans: 'Arial,"Liberation Sans",Helvetica,sans-serif', serif: '"Times New Roman","Liberation Serif",Times,serif', mono: '"Courier New","Liberation Mono",Courier,monospace' };
// ---- words: English is written in the code, other languages come from words.txt ----
let words = JSON.parse($('#words')?.textContent || '{}');
const T = (s, ...v) => (words[s] || s).replace(/\{(\d)\}/g, (m, i) => v[i]), page = document.documentElement;
const still = []; // text and labels that sit in the page, with their English: [node, what, English, text before, text after, shown now]
function relabel() {
  for (const k of still) { const [n, a, s, pre, post] = k, get = () => a ? n.getAttribute(a) : n.data; if (get() !== k[5]) continue; const v = k[5] = pre + T(s) + post; if (a) n.setAttribute(a, v); else n.data = v; }
}
function learn() { // a shortcut in brackets stays as it is
  const add = (n, a, v) => { const m = /^(\s*)([^]*?)( \([^()]*\))?(\s*)$/.exec(v); if (/[a-z]{2}/i.test(m[2])) still.push([n, a, m[2], m[1], (m[3] || '') + m[4], v]); };
  const w = document.createTreeWalker(document.body, 4); while (w.nextNode()) if (!w.currentNode.parentElement.closest('script,#lang,[translate=no]')) add(w.currentNode, '', w.currentNode.data);
  for (const a of ['title', 'aria-label', 'placeholder']) for (const n of document.querySelectorAll('[' + a + ']')) add(n, a, n.getAttribute(a));
}
async function setLang(c) {
  try { const r = c === 'en' ? null : await fetch('/words/' + c + '.json'); words = r ? await r.json() : {}; } catch { return toast(T('No connection. Try again.'), 1); }
  page.lang = c; page.dir = /^(ar|fa|he|ur)/.test(c) ? 'rtl' : 'ltr'; document.cookie = 'lang=' + c + '; Path=/; Max-Age=31536000; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : ''); history.replaceState(null, '', c === 'en' ? '/' : '/' + c + '/');
  relabel(); setTool(tool); if (ed) bar(); if (!item) document.title = T('PDF Editor'); draw(); pins(); if (item) setState(item, item.state);
}
const ALIGN = { l: ['Align left', 'M4 6h16M4 12h10M4 18h13'], c: ['Center', 'M4 6h16M7 12h10M5.500 18h13'], r: ['Align right', 'M4 6h16M10 12h10M7 18h13'] };
const HINT = { edit: 'Click any outlined text or picture. Enter starts a new line.', add: 'Click where the new text should go.', erase: 'Drag a box over what you want gone.' };
const ZW = String.fromCharCode(8203); // holds an empty line open
let pgs = [], z = 1, fit = true, tool = 'edit', ed = null, busy = null, seen;

// ---- engine ----
const W = new Worker('/engine.js', { type: 'module' }), wait = new Map(); let seq = 0;
const callDoc = (doc, fn, ...args) => new Promise((ok, no) => { wait.set(++seq, { ok, no }); W.postMessage({ id: seq, doc, fn, args }); }), call = (fn, ...args) => callDoc(item?.id, fn, ...args);
W.onmessage = ({ data: d }) => {
  if (d.fatal) return toast(T('The editor could not load. Check your connection and refresh the page.'), 1, 1e6);
  const w = wait.get(d.id); if (!w) return; wait.delete(d.id);
  if (d.st && d.doc === item?.id) { $('#undo').disabled = !d.st.undo; $('#redo').disabled = !d.st.redo; }
  d.err ? w.no(new Error(d.err)) : w.ok(d.r);
};
W.onerror = () => toast(T('The editor could not load. Check your connection and refresh the page.'), 1, 1e6);

let tt; function toast(s, warn, ms, word, fn) { const t = $('#toast'); if (!warn && !word && !t.hidden && t.querySelector('button')) return; t.textContent = s; if (word) { const b = el('button', '', t); b.textContent = word; b.onclick = () => { t.hidden = true; fn(); }; } t.className = warn ? 'warn' : ''; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => t.hidden = true, ms || 2400 + s.length * 45); }
function ask(h, p, yes, pass, no) {
  const d = $('#dlg'), i = d.querySelector('input'); d.querySelector('h2').textContent = h; d.querySelector('p').textContent = p; d.querySelector('.go').textContent = yes; d.querySelector('[value=no]').textContent = no || T('Cancel');
  i.hidden = !pass; i.inputMode = pass === 'pin' ? 'numeric' : 'text'; i.setAttribute('aria-label', pass === 'pin' ? 'PIN' : T('PDF password')); i.value = ''; d.returnValue = 'no'; d.showModal(); if (pass) i.focus();
  return new Promise(r => d.onclose = () => r(d.returnValue === 'yes' ? (pass ? i.value : true) : null));
}
$('#dlg input').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('#dlg').close('yes'); } };

// ---- showing pages (files.js opens the files) ----
function build(list) {
  seen?.disconnect(); root.textContent = ''; seen = new IntersectionObserver(es => es.forEach(e => { const p = e.target.p; p.on = e.isIntersecting; if (p.on) show(p); else if (pgs.length > 8) { p.cv.width = p.cv.height = 0; p.z = 0; } }), { root: stage, rootMargin: '700px' });
  pgs = list.map(([w, h], i) => { const d = el('section', 'pg', root), p = d.p = { i, w, h, d, cv: el('canvas', '', d), hits: el('div', '', d), z: 0 }; d.setAttribute('aria-label', T('Page {0}', i + 1)); d.style.setProperty('--w', w); d.style.setProperty('--h', h); return p; });
  fit = true; doFit(); stage.scrollTop = 0; pgs.forEach(p => seen.observe(p.d));
}
async function show(p) { if (!p.d.isConnected) return; if (p.z !== z) await paint(p); if (!p.info && p.d.isConnected) await hits(p); }
async function paint(p) {
  const want = z, s = Math.min(want * (devicePixelRatio || 1), Math.sqrt(15e6 / (p.w * p.h))), n = p.n = (p.n || 0) + 1; p.z = want;
  const r = await call('render', p.i, s); if (n !== p.n) return;
  p.cv.width = r.w; p.cv.height = r.h; p.cv.getContext('2d').putImageData(new ImageData(r.data, r.w, r.h), 0, 0);
}
const px = v => 'calc(var(--z)*' + (+v.toFixed(3)) + 'px)';
const place = (e, x, y, d) => { e.style.left = px(x * d[0] - y * d[1]); e.style.top = px(x * d[1] + y * d[0]); e.style.transform = 'rotate(' + Math.atan2(d[1], d[0]) + 'rad)'; };
const textOf = b => b.lines.map(l => l.spans.map(s => s.t).join('')).join('\n');
async function hits(p) {
  p.info = {}; const r = p.info = await call('blocks', p.i), pics = await call('pictures', p.i); if (p.info !== r) return; p.hits.textContent = ''; p.pics = pics;
  for (const s of pics) { const h = el('button', 'hit pic', p.hits); h.s = s; h.setAttribute('aria-label', T('Picture')); h.style.left = px(s.box[0]); h.style.top = px(s.box[1]); h.style.width = px(s.box[2] - s.box[0]); h.style.height = px(s.box[3] - s.box[1]); h.hidden = so?.p === p && so.id === s.id; h.onclick = e => { e.stopPropagation(); grab(p, h.s); }; }
  for (const b of r.blocks) {
    const h = el('button', 'hit', p.hits), last = b.lines.at(-1); h.b = b; h.setAttribute('aria-label', T('Edit: {0}', textOf(b)));
    place(h, b.x - 1.5, b.y - b.size * .93, b.dir); h.style.width = px(b.w + 3); h.style.height = px(last.y + b.size * 1.2);
    h.onclick = e => { e.stopPropagation(); pick(p, h.b, e); };
  }
  p.d.querySelector('.note')?.remove();
  if (r.widgets) { const n = el('div', 'note', p.d); n.textContent = T('This page has form fields.'); const b = el('button', '', n); b.textContent = T('Make them editable text'); b.onclick = e => { e.stopPropagation(); change('flatten').then(() => refresh()); }; }
  if (finds.length) markFound(p);
  if (r.scan) { p.pic = 1; readWords(p, r); }
  else if (!r.blocks.length && !p.told) { p.told = p.pic = 1; if (item?.kind !== 'pdf') { if (!hits.told) toast(T('This is a picture. Drag a box over the words to change, then type the new ones.'), 0, 7000); hits.told = 1; } else if (pgs.filter(q => q.told).length === 1) toast(T(r.hidden ? 'This page is a scan. Choose Erase, drag a box over the words to change, then type the new ones.' : 'No editable text on this page. If it’s a scan, choose Erase, drag a box over the words, then type the new ones.'), 1, 7000); }
}
const change = async (fn, ...a) => { try { const r = await call(fn, ...a); mark(); return r; } catch (e) { toast(T(e.message), 1); } };
const refresh = only => Promise.all(pgs.map(p => { if (only && p !== only) return; p.info = null; p.z = 0; return p.on || p === only ? show(p) : 0; }));

// ---- zoom ----
function setZ(v, ax, ay) {
  v = Math.min(6, Math.max(.2, v)); const r = stage.getBoundingClientRect(), k = v / z; ax ??= r.width / 2; ay ??= r.height / 2;
  const sx = stage.scrollLeft, sy = stage.scrollTop; z = v; stage.style.setProperty('--z', z); $('#zv').textContent = Math.round(z * 75) + '%';
  stage.scrollLeft = (sx + ax) * k - ax; stage.scrollTop = (sy + ay) * k - ay;
  clearTimeout(setZ.t); setZ.t = setTimeout(() => pgs.forEach(p => p.on && show(p)), 120); if (ed) layout(); if (so) frame();
}
function doFit() { if (!pgs.length) return; const w = Math.max(...pgs.map(p => p.w)), c = stage.clientWidth - (small.matches ? 20 : 64); setZ(Math.min(c / w, small.matches ? 9 : 2)); }
stage.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); fit = false; const r = stage.getBoundingClientRect(); setZ(z * Math.exp(-e.deltaY * .004), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
let pin = null; const gap = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
stage.addEventListener('touchstart', e => { if (e.touches.length === 2) pin = { d: gap(e.touches), z }; }, { passive: true });
stage.addEventListener('touchmove', e => { if (!pin || e.touches.length !== 2) return; e.preventDefault(); fit = false; const r = stage.getBoundingClientRect(); setZ(pin.z * gap(e.touches) / pin.d, (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left, (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top); }, { passive: false });
stage.addEventListener('touchend', () => pin = null);
let lw = 0;
const vv = window.visualViewport; if (vv) { const f = () => document.documentElement.style.setProperty('--kb', Math.max(0, innerHeight - vv.height - vv.offsetTop) + 'px'); vv.addEventListener('resize', () => { f(); ed && reveal(); }); vv.addEventListener('scroll', f); }

// ---- editing ----
function setTool(t) { tool = t; stage.dataset.tool = t; document.querySelectorAll('[data-tool].b').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === t)); $('#hint').textContent = T(HINT[t]); }
async function pick(p, b, ev) {
  if (busy) await busy; if (so) await putDown();
  if (ed) { // finish the open edit, then find the same text again
    const t = textOf(b); await finish(); if (ed) return; if (!b.ocr) { b = p.info.blocks?.find(c => Math.abs(c.x - b.x) + Math.abs(c.y - b.y) < 1 && textOf(c) === t); if (!b) return; }
  }
  start(p, b, ev); if (b.ocr) return;
  const me = ed; try { await call('lift', p.i, b.id); if (ed === me) await paint(p); } catch (e) { if (ed === me) close(); toast(T(e.message), 1); }
}
function start(p, b, ev) { // b: a block from the page, or a new one without an id
  const box = el('div', 'box', p.d), fr = el('div', 'fr', box), t = el('div', 'ed', fr);
  ed = { p, b, box, fr, t, x: b.x, y: b.y, w: b.w, align: b.align, lead: b.lead, styles: b.styles.map((s, o) => b.id ? { ...s, o } : { ...s }), fixed: false, moved: false, ls: 1, sp: 0 };
  for (const k of ['contenteditable', 'spellcheck', 'autocapitalize', 'autocorrect', 'role', 'aria-multiline', 'aria-label']) t.setAttribute(k, { contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': T('Text') }[k] || (k === 'spellcheck' ? 'false' : 'off'));
  b.lines.forEach((l, i) => { if (i) t.append('\n'); l.spans.forEach(s => { const e = el('span', '', t); e.dataset.s = s.s; e.textContent = s.t; }); });
  if (!t.textContent) { const e = el('span', '', t); e.dataset.s = 0; e.textContent = ZW; }
  const g = el('button', 'grip', fr); g.setAttribute('aria-label', T('Move. Drag, or use the arrow keys')); g.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg>';
  drag(g, (dx, dy, s, m) => {
    if (m.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    const [a, c] = b.dir; ed.x = s.x + (dx * a + dy * c) / z; ed.y = s.y + (-dx * c + dy * a) / z; ed.moved = true; layout();
    if (b.dir[0] > .999) { const r = ed.fr.getBoundingClientRect(), q = p.d.getBoundingClientRect(), [gx, gy] = snap(p, [(r.left - q.left) / z, (r.top - q.top) / z, (r.right - q.left) / z, (r.bottom - q.top) / z], m.shiftKey ? (dx ? 'x' : 'y') : '', b); if (gx || gy) { ed.x += gx; ed.y += gy; layout(); } }
  });
  g.onkeydown = e => { const m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (m) { e.preventDefault(); const k = e.shiftKey ? 10 : 1; ed.x += m[0] * k; ed.y += m[1] * k; ed.moved = true; layout(); } };
  if (b.dir[0] > .999) { const w = el('button', 'wide', fr); w.setAttribute('aria-label', T('Drag to wrap text at this width')); w.tabIndex = -1; drag(w, (dx, dy, s) => { ed.fixed = Math.max(12, (s.fw + dx * (ed.align === 'c' ? 2 : 1)) / z); layout(); }); }
  p.hits.querySelectorAll('.hit').forEach(h => h.hidden = h.b === b);
  paintStyles(); const W0 = Math.max(...b.lines.map(l => l.w), 0); // match the PDF's own letter spacing
  layout(); const n = Math.max(1, ...b.lines.map(l => l.spans.reduce((a, s) => a + s.t.length, 0)));
  if (b.id || b.ocr) { const m = t.offsetWidth / z; ed.sp = Math.max(-.2, Math.min(.2, (W0 - m) / n / b.size)); layout(); }
  if (b.ocr) { ed.covers = b.boxes.map(q => { const c = el('div', 'cover', p.d); c.style.cssText = 'left:' + px(q[0]) + ';top:' + px(q[1]) + ';width:' + px(q[2] - q[0]) + ';height:' + px(q[3] - q[1]) + ';background:' + b.bg; return c; }); ed.snap = JSON.stringify([read(), ed.styles, ed.x, ed.y, ed.sp]); }
  $('#idle').hidden = true; $('#fmt').hidden = false; bar(); t.focus({ preventScroll: true }); caret(t, ev); reveal();
  t.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); insert('\n'); }
    else if ((e.ctrlKey || e.metaKey) && /^[bi]$/i.test(e.key)) { e.preventDefault(); act[e.key.toLowerCase() === 'b' ? 'bold' : 'ital'](); }
  });
  t.addEventListener('beforeinput', e => { if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') { e.preventDefault(); insert('\n'); } else if (/^format/.test(e.inputType)) e.preventDefault(); });
  t.addEventListener('paste', e => { e.preventDefault(); insert(e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')); });
  t.addEventListener('drop', e => e.preventDefault());
  t.addEventListener('input', () => { tidy(); layout(); });
}
function insert(s) { // put plain text at the caret, inside the styled run it belongs to
  const sel = getSelection(); if (!sel.rangeCount) return; let r = sel.getRangeAt(0); if (!ed.t.contains(r.startContainer)) return; r.deleteContents();
  let n = r.startContainer, o = r.startOffset;
  if (n.nodeType !== 3) { const k = n.childNodes[o - 1] || n.childNodes[o]; let q = k; while (q && q.nodeType !== 3 && q.lastChild) q = q.lastChild; if (q && q.nodeType === 3) { o = k === n.childNodes[o - 1] ? q.length : 0; n = q; } else { const host = n === ed.t ? el('span', '', n) : n; if (n === ed.t) host.dataset.s = 0; n = document.createTextNode(''); host.append(n); o = 0; paintStyles(); } }
  n.insertData(o, s); o += s.length;
  // a newline at the very end needs something after it, or the browser won't show the new line
  if (!ed.t.textContent.endsWith(ZW) && ed.t.textContent.endsWith('\n')) { const w = document.createTreeWalker(ed.t, 4); let last; while (w.nextNode()) last = w.currentNode; last.appendData(ZW); }
  sel.collapse(n, o); layout(); reveal();
}
function tidy() { // select-all and type drops the styled run, so put it back
  const t = ed.t; if (t.querySelector('[data-s]')) return; const sel = getSelection(), n = sel.anchorNode, o = sel.anchorOffset, h = document.createElement('span'); h.dataset.s = 0; h.append(...t.childNodes); t.append(h);
  if (!h.textContent) { h.textContent = ZW; sel.collapse(h.firstChild, 1); } else if (n && n !== t && h.contains(n)) sel.collapse(n, o); else { sel.selectAllChildren(h); sel.collapseToEnd(); }
  paintStyles();
}
function caret(t, ev) {
  const s = getSelection(); if (ev && ev.clientX) { const c = document.caretPositionFromPoint?.(ev.clientX, ev.clientY), r = c ? null : document.caretRangeFromPoint?.(ev.clientX, ev.clientY), n = c ? c.offsetNode : r?.startContainer; if (n && t.contains(n)) return s.collapse(n, c ? c.offset : r.startOffset); }
  s.selectAllChildren(t); s.collapseToEnd();
}
function paintStyles() { ed.t.querySelectorAll('span[data-s]').forEach(e => { const s = ed.styles[e.dataset.s]; Object.assign(e.style, { fontFamily: CSSF[s.fam], fontWeight: s.b ? 700 : 400, fontStyle: s.i ? 'italic' : 'normal', fontSize: px(s.size), color: s.color, position: s.rise ? 'relative' : '', top: s.rise ? px(-s.rise) : '' }); }); }
function layout() {
  const { b, box, fr, t } = ed, s0 = ed.styles[t.querySelector('span[data-s]')?.dataset.s || 0]; place(box, ed.x, ed.y, b.dir);
  Object.assign(t.style, { fontFamily: CSSF[s0.fam], fontSize: px(s0.size), color: s0.color, lineHeight: px(ed.lead * ed.ls), letterSpacing: ed.sp + 'em', whiteSpace: ed.fixed ? 'pre-wrap' : 'pre', width: ed.fixed ? px(ed.fixed) : '', textAlign: { l: 'left', c: 'center', r: 'right' }[ed.align], textIndent: b.align === 'l' && ed.align === 'l' && b.lines.length > 1 ? px(b.lines[0].x - b.lines[1].x) : '' });
  const indent = b.align === 'l' && ed.align === 'l' && b.lines.length > 1 ? b.lines[1].x : 0;
  fr.style.left = px(ed.align === 'c' ? ed.w / 2 : ed.align === 'r' ? ed.w : indent); fr.style.transform = 'translateX(' + { l: 0, c: -50, r: -100 }[ed.align] + '%)';
  const i = document.createElement('span'); i.style.cssText = 'display:inline-block;width:0;height:0'; t.prepend(i); const base = i.offsetTop + i.offsetHeight; i.remove(); fr.style.top = -base + 'px';
}
function reveal() {
  const r = ed.fr.getBoundingClientRect(), s = stage.getBoundingClientRect(), kb = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--kb')) || 0, lo = Math.min(s.bottom, innerHeight - kb - (small.matches ? $('#bar').offsetHeight : 0)) - 16;
  if (r.bottom > lo) stage.scrollTop += Math.min(r.bottom - lo, r.top - s.top - 60); else if (r.top < s.top + 50) stage.scrollTop -= s.top + 50 - r.top;
  if (r.left < s.left + 12) stage.scrollLeft -= s.left + 12 - r.left;
}
function drag(h, fn) {
  h.onpointerdown = e => { e.preventDefault(); e.stopPropagation(); h.setPointerCapture(e.pointerId); const s = { x: ed.x, y: ed.y, fw: ed.fr.offsetWidth }, X = e.clientX, Y = e.clientY;
    h.onpointermove = m => fn(m.clientX - X, m.clientY - Y, s, m); h.onpointerup = h.onpointercancel = () => { h.onpointermove = h.onpointerup = null; unguide(); }; };
  h.onclick = e => e.stopPropagation();
}
function read() { // what's typed, as lines of styled runs
  const out = [[]], w = document.createTreeWalker(ed.t, 5), r = document.createRange(); let top = null;
  const put = (c, s) => { const l = out.at(-1), k = l.at(-1); if (k && k.s === s) k.t += c; else l.push({ t: c, s }); };
  while (w.nextNode()) {
    const n = w.currentNode; if (n.nodeName === 'BR') { out.push([]); top = null; continue; } if (n.nodeType !== 3) continue;
    const s = +(n.parentElement.closest('[data-s]')?.dataset.s || 0); let i = 0;
    for (const c of n.data) {
      const a = i; i += c.length; if (c === ZW) continue; if (c === '\n') { out.push([]); top = null; continue; }
      if (ed.fixed && c !== ' ') { r.setStart(n, a); r.setEnd(n, i); const q = r.getBoundingClientRect(), y = q.top + q.height / 2; if (top !== null && y - top > q.height * .5) { const l = out.at(-1).at(-1); if (l) l.t = l.t.replace(/ +$/, ''); out.push([]); } top = y; }
      put(c, s);
    }
  }
  return out;
}
function close() { if (!ed) return; const p = ed.p; ed.box.remove(); ed.covers?.forEach(c => c.remove()); unguide(); ed = null; p.hits.querySelectorAll('.hit').forEach(h => h.hidden = false); $('#fmt').hidden = true; $('#idle').hidden = false; }
function finish() {
  if (!ed || busy) return busy || Promise.resolve(); const e = ed, lines = read(); e.box.classList.add('busy'); e.t.contentEditable = 'false';
  return busy = (async () => {
    const restyled = e.align !== e.b.align || e.ls !== 1;
    try {
      if (e.b.ocr && e.snap === JSON.stringify([lines, e.styles, e.x, e.y, e.sp]) && !restyled) { close(); return; }
      const r = await call('commit', e.p.i, { id: e.b.id || null, wipe: e.b.ocr ? e.b.boxes : null, sp: e.sp, x: e.x, y: e.y, dir: e.b.dir, w: e.w, align: e.align, lead: e.lead, ls: e.ls, moved: e.moved || restyled, styles: e.styles, lines });
      if (r.changed) { mark(); e.p.info = null; if (r.subs.length) toast(T('Some letters aren’t in this file’s font ({0}), so a close match was used.', r.subs.join(', ')), 1); }
      await paint(e.p); if (r.changed) await hits(e.p);
      close(); if (!e.b.id && !e.p.pic) setTool('edit');
    } catch (x) { toast(T(x.message), 1); await call('settle'); await paint(e.p); close(); }
    finally { busy = null; }
  })();
}
async function cancel() { if (!ed || busy) return; const p = ed.p; close(); await call('settle'); await paint(p); }
function restyle(patch) { // to the selected letters, or to the whole box when nothing is selected
  const sel = getSelection(), r = sel.rangeCount && sel.getRangeAt(0), part = r && !r.collapsed && ed.t.contains(r.commonAncestorContainer) && r.toString().length < ed.t.textContent.replaceAll(ZW, '').length, map = new Map();
  const to = k => { if (!map.has(k)) { const s = { ...ed.styles[k], ...patch(ed.styles[k]) }; delete s.o; map.set(k, ed.styles.push(s) - 1); } return map.get(k); };
  if (part) {
    const w = document.createTreeWalker(ed.t, 4), ns = []; while (w.nextNode()) if (r.intersectsNode(w.currentNode)) ns.push(w.currentNode);
    const { startContainer: a, startOffset: ao, endContainer: c, endOffset: co } = r; let first, last;
    for (let n of ns) { const host = n.parentElement.closest('[data-s]'), x = n === a ? ao : 0, y = n === c ? co : n.length; if (x >= y || !host) continue; const k = host.dataset.s;
      const bits = [n.data.slice(0, x), n.data.slice(x, y), n.data.slice(y)].map((s, i) => { if (!s) return null; const e = el('span'); e.dataset.s = i === 1 ? to(k) : k; e.textContent = s; return e; }); n.replaceWith(...bits.filter(Boolean)); first ||= bits[1]; last = bits[1]; }
    ed.t.querySelectorAll('span[data-s] span[data-s]').forEach(e => { const o = e.parentElement; if (o && o.dataset.s) o.replaceWith(...o.childNodes); });
    if (first) sel.setBaseAndExtent(first.firstChild, 0, last.firstChild, last.firstChild.length);
  } else ed.t.querySelectorAll('span[data-s]').forEach(e => e.dataset.s = to(e.dataset.s));
  paintStyles(); layout(); bar(); return part;
}
const cur = () => { const n = getSelection().anchorNode, e = n && ed.t.contains(n) ? (n.nodeType === 3 ? n.parentElement : n).closest('[data-s]') : null; return ed.styles[(e || ed.t.querySelector('[data-s]'))?.dataset.s || 0]; };
function bar() {
  const s = cur(), o = $('#fam').options[0]; o.hidden = o.disabled = !ed.b.id; o.textContent = T('{0} (original)', ed.b.styles[0].name || T('Font')); $('#fam').value = s.font ? '' : s.fam;
  if (document.activeElement !== $('#size')) $('#size').value = +s.size.toFixed(1); $('#bold').setAttribute('aria-pressed', !!s.b); $('#ital').setAttribute('aria-pressed', !!s.i); $('#col').value = s.color;
  const a = $('#align'), [t, d] = ALIGN[ed.align]; a.title = T(t); a.setAttribute('aria-label', T(t)); a.querySelector('path').setAttribute('d', d);
}
document.addEventListener('selectionchange', () => { if (ed && !busy && ed.t.contains(getSelection().anchorNode)) bar(); });
function resize(v) { v = Math.min(400, Math.max(2, v || 0)); const k = v / cur().size; if (!restyle(s => ({ size: s.size * k, rise: (s.rise || 0) * k }))) { ed.ls *= k; layout(); } }

// ---- output ----
const fileName = () => ($('#name').value.trim() || 'document').replace(/[\\/:*?"<>|]/g, '-') + '.' + ({ png: 'png', jpeg: 'jpg' }[item.kind] || 'pdf');
const bytes = async pdf => { if (ed) await finish(); if (so) await putDown(); return new Blob([await call('save', pdf)], { type: pdf ? 'application/pdf' : MIME[item.kind] }); };
function give(b, name) { const a = el('a'); a.href = URL.createObjectURL(b); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); }
async function download(x) { give(new Blob([await callDoc(x.id, 'save')], { type: MIME[x.kind] }), x.name); x.dirty = false; setState(x, ''); }
const act = {
  open: () => $('#file').click(), about: () => $('#about').showModal(),
  give: () => {
    const { to, ways } = JSON.parse($('.give').dataset.give), d = $('#give'), box = d.querySelector('.ways'); box.textContent = ''; d.querySelector('p').textContent = T('Donations go to {0}, which keeps this editor free for everyone. They aren’t tax-deductible.', to);
    for (const [name, url] of ways) { const a = el('a', '', box); a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = T(name); } d.showModal();
  },
  sample: async () => { toast(T('Getting the editor ready'), 0, 6e4); try { await addFiles([new File([await callDoc(null, 'sample')], T('Sample label') + '.pdf', { type: 'application/pdf' })]); $('#toast').hidden = true; } catch (e) { toast(T(e.message), 1); } },
  undo: () => step('undo'), redo: () => step('redo'),
  in: () => { fit = false; setZ(z * 1.25); }, out: () => { fit = false; setZ(z / 1.25); }, fit: () => { fit = true; doFit(); },
  done: finish, cancel,
  del: () => { ed.t.textContent = ''; finish(); },
  bold: () => { const v = !cur().b; restyle(s => ({ b: v, font: null, fam: s.fam })); }, ital: () => { const v = !cur().i; restyle(() => ({ i: v, font: null })); },
  align: () => { ed.align = { l: 'c', c: 'r', r: 'l' }[ed.align]; if (!ed.b.id) { const w = ed.fr.offsetWidth / z; if (!ed.w) ed.w = w; } layout(); bar(); },
  smaller: () => resize(Math.ceil(cur().size * 2 - 1.01) / 2), bigger: () => resize(Math.floor(cur().size * 2 + 1.01) / 2),
  save: async () => { if (!item) return; try { const it = item, b = await bytes(), n = fileName(); give(b, n); if (!it.src) { it.dirty = false; setState(it, ''); draw(); } toast(T('Downloaded {0}', n)); } catch (e) { toast(T('The PDF could not be saved: {0}', T(e.message)), 1); } },
  print: async () => {
    if (!item) return; const b = await bytes(true), f = new File([b], fileName().replace(/\.\w+$/, '.pdf'), { type: 'application/pdf' });
    if (touch && navigator.canShare?.({ files: [f] })) return navigator.share({ files: [f] }).catch(() => {});
    $('#pf')?.remove(); const i = el('iframe', '', document.body); i.id = 'pf'; i.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0'; i.src = URL.createObjectURL(b); i.onload = () => setTimeout(() => { try { i.contentWindow.focus(); i.contentWindow.print(); } catch { window.open(i.src); } }, 300);
  }
};
async function step(d) { if (ed || so || !item) return; const i = await call(d); if (i == null) return; mark(); if (await reshape()) { if (sheets) grid(); return; } await refresh(); if (sheets) grid(); const p = pgs[i], r = p.d.getBoundingClientRect(), s = stage.getBoundingClientRect(); if (r.bottom < s.top || r.top > s.bottom) p.d.scrollIntoView(); }
if (touch && navigator.share) { $('#print').setAttribute('aria-label', 'Share or print'); $('#print').title = 'Share or print'; $('#print span').textContent = 'Share'; $('#print path').setAttribute('d', 'M12 15V3m-4 4 4-4 4 4M7 11H4v10h16V11h-3'); }

learn(); relabel();

document.addEventListener('click', e => {
  const d = e.target.closest('[data-do]'), t = e.target.closest('button[data-tool]'); if (d) return act[d.dataset.do]?.();
  if (t) return setTool(t.dataset.tool);
  const pg = e.target.closest('.pg'); if (!e.target.closest('#stage') || e.target.closest('.box,.note,.obj')) return;
  if (ed) return finish(); if (so) return putDown();
  if (tool === 'add' && pg && !busy) { const r = pg.getBoundingClientRect(), p = pg.p, size = Math.round((p.info?.blocks?.map(b => b.size).sort((a, b) => a - b)[p.info.blocks.length >> 1] || 12) * 2) / 2; start(p, { id: 0, x: (e.clientX - r.left) / z, y: (e.clientY - r.top) / z + size * .35, w: 0, dir: [1, 0], size, lead: size * 1.2, align: 'l', lines: [], styles: [{ fam: 'sans', b: false, i: false, size, color: '#000000' }] }); }
});
$('#fmt').addEventListener('pointerdown', e => { if (e.target.closest('button')) e.preventDefault(); }); // keep the caret in the text
$('#fam').onchange = e => { const v = e.target.value, o = ed.b.styles[0]; restyle(s => v ? { fam: v, font: null } : { fam: o.fam, font: o.font, b: o.b, i: o.i }); if (v) { ed.sp = 0; layout(); } ed.t.focus(); };
$('#size').onchange = e => { resize(parseFloat(e.target.value)); }; $('#size').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); resize(parseFloat(e.target.value)); ed.t.focus(); } };
$('#col').oninput = e => restyle(() => ({ color: e.target.value, raw: null }));
root.addEventListener('pointerdown', e => {
  const d = e.target.closest('.pg'); if (tool !== 'erase' || ed || !d || e.target.closest('.note') || e.button) return; e.preventDefault(); d.setPointerCapture(e.pointerId);
  const r = d.getBoundingClientRect(), p = d.p, at = m => [Math.min(p.w, Math.max(0, (m.clientX - r.left) / z)), Math.min(p.h, Math.max(0, (m.clientY - r.top) / z))], a = at(e), s = el('div', '', d); s.id = 'sel'; let q = [...a, ...a];
  d.onpointermove = m => { const b = at(m); q = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]; s.style.left = px(q[0]); s.style.top = px(q[1]); s.style.width = px(q[2] - q[0]); s.style.height = px(q[3] - q[1]); };
  d.onpointerup = async () => { d.onpointermove = d.onpointerup = d.onpointercancel = null; if (q[2] - q[0] > 2 && q[3] - q[1] > 2) { const g = guess(p, q); await change('erase', p.i, q); await refresh(p); if (g && !ed) { start(p, g); if (small.matches) ed.t.focus(); } } s.remove(); };
  d.onpointercancel = () => { d.onpointermove = d.onpointerup = null; s.remove(); };
});
function guess(p, q) { // measure the lettering under an erased box in a picture, so the new words match its size and place
  if (!p.pic || !p.cv.width) return null; const k = p.cv.width / p.w, [x, y, X, Y] = q.map(v => Math.round(v * k)), w = X - x, h = Y - y; if (w < 4 || h < 4) return null;
  const d = p.cv.getContext('2d').getImageData(x, y, w, h).data, dark = (c, r) => d[(r * w + c) * 4] + d[(r * w + c) * 4 + 1] + d[(r * w + c) * 4 + 2] < 400, runs = [], stems = []; let left = w, n = 0;
  for (let r = 0, a = -1; r <= h; r++) { let any = 0; if (r < h) for (let c = 0, s = -1; c <= w; c++) { const on = c < w && dark(c, r); if (on) { any++; n++; if (s < 0) s = c; if (c < left) left = c; } else if (s >= 0) { stems.push(c - s); s = -1; } } if (any && a < 0) a = r; if (!any && a >= 0) { runs.push([a, r]); a = -1; } }
  if (n > w * h * .6) return null; const tall = Math.max(0, ...runs.map(r => r[1] - r[0])), L = runs.filter(r => r[1] - r[0] > tall * .5); if (tall < 5 || !L.length) return null;
  const mid = a => a.sort((a, b) => a - b)[a.length >> 1], cap = mid(L.map(r => r[1] - r[0])), size = Math.round(Math.min(120, cap / k / .72) * 2) / 2, lead = L.length > 1 ? (L.at(-1)[1] - L[0][1]) / (L.length - 1) / k : size * 1.18;
  return { id: 0, x: (x + left) / k, y: (y + L[0][1]) / k, w: 0, dir: [1, 0], size, lead, align: 'l', lines: [], styles: [{ fam: 'sans', b: mid(stems) / cap > .17, i: false, size, color: '#000000' }] };
}
$('#file').onchange = e => { const f = [...e.target.files]; e.target.value = ''; addFiles(f); };
addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]')) return; const m = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), app = !$('#app').hidden;
  if (m && k === 'o') { e.preventDefault(); act.open(); } if (!app) return;
  if (!m && !e.altKey && (k === 'pagedown' || k === 'pageup')) { e.preventDefault(); return pageKey(k === 'pagedown' ? 1 : -1); }
  if ((e.altKey && !m && (k === 'arrowright' || k === 'arrowleft')) || (e.ctrlKey && k === 'tab')) { e.preventDefault(); return turn(k === 'arrowleft' || (k === 'tab' && e.shiftKey) ? -1 : 1); } // Ctrl+Tab reaches us only in the installed app
  if (m && k === 's') { e.preventDefault(); saveNow(); } else if (m && k === 'p') { e.preventDefault(); act.print(); }
  else if (m && (k === 'f' || k === 'h') && !e.altKey) { e.preventDefault(); act.find(k === 'h'); }
  else if (ed) { if (e.key === 'Escape') cancel(); else if (m && e.key === 'Enter') { e.preventDefault(); finish(); } }
  else if (so && !/INPUT|SELECT/.test(e.target.tagName)) { const n = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
    if (k === 'escape') act.pcancel(); else if (k === 'enter') { e.preventDefault(); act.pdone(); } else if ((k === 'delete' || k === 'backspace') && !so.crop) { e.preventDefault(); act.pdel(); }
    else if (m && (k === 'c' || k === 'd')) { e.preventDefault(); picKey(k); }
    else if (n) { e.preventDefault(); const q = e.shiftKey ? 10 : 1; so.m[4] += n[0] * q; so.m[5] += n[1] * q; frame(); } }
  else if (sheets && !/INPUT|SELECT/.test(e.target.tagName)) { if (k === 'escape') act.sclose(); else if (k === 'delete' || k === 'backspace') { e.preventDefault(); act.sdel(); } else if (m && k === 'a') { e.preventDefault(); chosen = new Set(pgs.map(p => p.i)); paintGrid(); } else if (m && (k === 'z' || k === 'y')) { e.preventDefault(); step(k === 'y' || e.shiftKey ? 'redo' : 'undo'); } }
  else if (m && (k === 'z' || k === 'y') && e.target.tagName !== 'INPUT') { e.preventDefault(); step(k === 'y' || e.shiftKey ? 'redo' : 'undo'); }
  else if (m && (k === '=' || k === '+')) { e.preventDefault(); act.in(); } else if (m && k === '-') { e.preventDefault(); act.out(); } else if (m && k === '0') { e.preventDefault(); act.fit(); }
});
let depth = 0; const hasFile = e => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', e => { if (hasFile(e)) { depth++; $('#drop').hidden = false; } }); addEventListener('dragleave', e => { if (hasFile(e) && --depth <= 0) { depth = 0; $('#drop').hidden = true; } });
addEventListener('dragover', e => { if (hasFile(e)) e.preventDefault(); }); addEventListener('drop', e => { if (!hasFile(e)) return; e.preventDefault(); depth = 0; $('#drop').hidden = true; addFiles(e.dataTransfer.files); });
addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])]; if (ed || e.target.closest?.('input,[contenteditable=true]')) return; if (!f.length) { if (piclip && item && !$('#app').hidden) { e.preventDefault(); pastePic(); } return; } const pics = f.filter(x => /^image\/(png|jpeg)$/.test(x.type)); if (item && !$('#app').hidden && pics.length === f.length) { e.preventDefault(); pics.reduce((q, x) => q.then(() => x.arrayBuffer().then(b => addPic(new Uint8Array(b)))), Promise.resolve()); } else addFiles(f); });
addEventListener('beforeunload', e => { if (ed || [...up, ...known.values()].some(x => x.dirty)) e.preventDefault(); });
$('#head').addEventListener('paste', e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });
setTool('edit');

// ---- pictures on the page: move, resize, turn, delete, add ----
let so = null; // the picture being changed: { p, id, m, m0, W, H, box, img, ... }
const onPic = (m, x, y) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]], corners = m => [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => onPic(m, x, y));
const boxOf = m => { const c = corners(m), X = c.map(q => q[0]), Y = c.map(q => q[1]); return [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)]; };
const HANDLES = [[0, 0], [.5, 0], [1, 0], [1, .5], [1, 1], [.5, 1], [0, 1], [0, .5]], SVGNS = 'http://www.w3.org/2000/svg';
async function grab(p, s) {
  if (busy) await busy; if (sheets) return;
  if (ed) { await finish(); if (ed) return; }
  if (so) { if (so.p === p && so.id === s.id) return; await putDown(); }
  s = p.pics?.find(q => q.id === s.id); if (!s) return;
  const k = Math.min(1, 1600 / Math.max(s.w, s.h)), W = Math.max(1, Math.round(s.w * k)), H = Math.max(1, Math.round(s.h * k)), box = el('div', 'obj', p.d), img = el('img', '', box), ol = document.createElementNS(SVGNS, 'svg');
  ol.setAttribute('class', 'ol'); box.append(ol); const poly = document.createElementNS(SVGNS, 'polygon'), stick = document.createElementNS(SVGNS, 'line'); ol.append(poly, stick);
  img.width = W; img.height = H; img.alt = ''; img.draggable = false;
  const me = so = { p, id: s.id, m: s.m.slice(), m0: s.m.slice(), W, H, box, img, poly, stick, hs: [] };
  for (const [hx, hy] of HANDLES) { const h = el('button', 'hd', box); h.tabIndex = -1; h.setAttribute('aria-hidden', 'true'); h.style.cursor = hx === .5 ? 'ns-resize' : hy === .5 ? 'ew-resize' : hx === hy ? 'nwse-resize' : 'nesw-resize'; me.hs.push([h, hx, hy]); pull(h, 'size', hx, hy); }
  me.rot = el('button', 'hd rot', box); me.rot.innerHTML = '<svg viewBox="0 0 24 24"><path d="M20 4v5h-5M19.500 9A8 8 0 1 0 18 17"/></svg>'; me.rot.title = T('Turn. Hold Shift to turn in 15° steps'); me.rot.setAttribute('aria-hidden', 'true'); me.rot.tabIndex = -1; pull(me.rot, 'turn'); pull(img, 'move');
  p.hits.querySelectorAll('.pic').forEach(h => h.hidden = h.s.id === s.id);
  $('#idle').hidden = true; $('#pfmt').hidden = false; frame();
  try { const png = await call('picture', p.i, s.id); if (so !== me) return; img.src = me.url = URL.createObjectURL(new Blob([png], { type: 'image/png' })); await new Promise(r => { img.onload = img.onerror = r; }); if (so !== me) return; await call('liftPicture', p.i, s.id); if (so === me) await paint(p); }
  catch (e) { if (so === me) { unpick(); await call('settle'); } toast(T(e.message), 1); }
}
function frame() {
  const { m, W, H, img, poly, stick, hs, rot } = so, Z = z, f = v => (v * Z).toFixed(3);
  img.style.transform = 'matrix(' + [m[0] / W, m[1] / W, m[2] / H, m[3] / H, m[4], m[5]].map(f).join(',') + ')';
  poly.setAttribute('points', corners(m).map(q => q.map(f).join(',')).join(' '));
  const tiny = Math.min(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])) * Z < 56;
  for (const [h, hx, hy] of hs) { const q = onPic(m, hx, hy); h.style.left = f(q[0]) + 'px'; h.style.top = f(q[1]) + 'px'; h.hidden = tiny && (hx === .5 || hy === .5); }
  const top = onPic(m, .5, 0), c = onPic(m, .5, .5), d = Math.hypot(top[0] - c[0], top[1] - c[1]) || 1, R = [top[0] * Z + (top[0] - c[0]) / d * 30, top[1] * Z + (top[1] - c[1]) / d * 30];
  if (so.crop) cropFrame();
  rot.style.left = R[0] + 'px'; rot.style.top = R[1] + 'px'; stick.setAttribute('x1', f(top[0])); stick.setAttribute('y1', f(top[1])); stick.setAttribute('x2', R[0]); stick.setAttribute('y2', R[1]);
}
function pull(h, kind, hx, hy) {
  h.onpointerdown = e => {
    if (e.button || !so) return; e.preventDefault(); e.stopPropagation(); h.setPointerCapture(e.pointerId);
    const m0 = so.m.slice(), P = q => { const r = so.p.d.getBoundingClientRect(); return [(q.clientX - r.left) / z, (q.clientY - r.top) / z]; }, a = P(e), C = onPic(m0, .5, .5);
    h.onpointermove = q => { if (!so) return; so.m = shape(kind, m0, a, P(q), hx, hy, C, q.shiftKey); frame(); };
    h.onpointerup = h.onpointercancel = () => { h.onpointermove = h.onpointerup = h.onpointercancel = null; unguide(); };
  };
  h.onclick = e => e.stopPropagation();
}
function turnBy(m, d, C) { const c = Math.cos(d), s = Math.sin(d), n = [m[0] * c - m[1] * s, m[0] * s + m[1] * c, m[2] * c - m[3] * s, m[2] * s + m[3] * c, 0, 0]; n[4] = C[0] - (n[0] + n[2]) / 2; n[5] = C[1] - (n[1] + n[3]) / 2; return n; }
function shape(kind, m, a, b, hx, hy, C, shift) {
  if (kind === 'move') {
    let dx = b[0] - a[0], dy = b[1] - a[1]; if (shift) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    const n = [m[0], m[1], m[2], m[3], m[4] + dx, m[5] + dy], [gx, gy] = snap(so.p, boxOf(n), shift ? (dx ? 'x' : 'y') : '', null, so.id); n[4] += gx; n[5] += gy; return n;
  }
  if (kind === 'turn') {
    const base = Math.atan2(m[1], m[0]), st = shift ? Math.PI / 12 : Math.PI / 2; let ang = base + Math.atan2(b[1] - C[1], b[0] - C[0]) - Math.atan2(a[1] - C[1], a[0] - C[0]); const near = Math.round(ang / st) * st;
    if (shift || Math.abs(ang - near) < .05) ang = near; return turnBy(m, ang - base, C); // without Shift it still settles on straight
  }
  const det = m[0] * m[3] - m[1] * m[2]; if (!det) return m;
  const x = b[0] - m[4], y = b[1] - m[5], s = (x * m[3] - y * m[2]) / det, t = (m[0] * y - m[1] * x) / det;
  let ks = hx === 1 ? s : hx === 0 ? 1 - s : 1, kt = hy === 1 ? t : hy === 0 ? 1 - t : 1;
  if (hx !== .5 && hy !== .5 && !shift) ks = kt = (ks + kt) / 2; // corners keep the shape; Shift lets it stretch
  ks = Math.max(ks, 6 / Math.hypot(m[0], m[1])); kt = Math.max(kt, 6 / Math.hypot(m[2], m[3]));
  const as = hx === .5 ? 0 : 1 - hx, bs = hy === .5 ? 0 : 1 - hy, A = onPic(m, as, bs), n = [m[0] * ks, m[1] * ks, m[2] * kt, m[3] * kt, 0, 0];
  n[4] = A[0] - as * n[0] - bs * n[2]; n[5] = A[1] - as * n[1] - bs * n[3]; return n;
}
function putDown(del) {
  if (!so) return Promise.resolve(); if (so.busy) return so.busy; const s = so, c = !del && s.crop, cut = c && (c[0] > .001 || c[1] > .001 || c[2] < .999 || c[3] < .999), same = !del && !cut && s.m.every((v, i) => Math.abs(v - s.m0[i]) < .01);
  return s.busy = (async () => {
    try { if (same) await call('settle'); else if (cut) { await call('cropPicture', s.p.i, s.id, s.m, c); mark(); } else { await call('setPicture', s.p.i, s.id, del ? null : s.m); mark(); } }
    catch (e) { toast(T(e.message), 1); await call('settle'); }
    unpick(); s.p.info = null; await paint(s.p); await hits(s.p);
  })();
}
function unpick() { if (!so) return; const s = so; so = null; s.box.remove(); if (s.url) URL.revokeObjectURL(s.url); s.p.hits.querySelectorAll('.pic').forEach(h => h.hidden = false); $('#pfmt').hidden = true; $('#idle').hidden = false; unguide(); }
function visible() { const s = stage.getBoundingClientRect(); let best = null, most = -1e9; for (const p of pgs) { const r = p.d.getBoundingClientRect(), v = Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top); if (v > most) { most = v; best = p; } } return best; }
async function addPic(bytes, at) {
  if (!item) return; if (busy) await busy; if (ed) await finish(); if (so) await putDown(); if (sheets) act.sclose();
  const p = visible(); if (!p) return;
  try { const m = await call('addPicture', p.i, bytes, at || null); mark(); p.info = null; await paint(p); await hits(p); const s = p.pics.find(q => q.m.every((v, i) => Math.abs(v - m[i]) < .05)); if (s) await grab(p, s); }
  catch { toast(T('That picture could not be added. Use a PNG or JPG.'), 1); }
}
Object.assign(act, {
  pdone: () => putDown(), pdel: () => putDown(true),
  pcancel: async () => { if (!so || so.busy) return; if (so.crop) return cropOff(); const p = so.p; unpick(); await call('settle'); await paint(p); },
  rotl: () => { if (so) { so.m = turnBy(so.m, -Math.PI / 2, onPic(so.m, .5, .5)); frame(); } }, rotr: () => { if (so) { so.m = turnBy(so.m, Math.PI / 2, onPic(so.m, .5, .5)); frame(); } }
});
$('#imgfile').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) addPic(new Uint8Array(await f.arrayBuffer())); };

// ---- guides: things line up with the page and with each other; Shift keeps a move straight ----
function snap(p, box, lock, skipB, skipP) {
  unguide(); const xs = [0, p.w / 2, p.w], ys = [0, p.h / 2, p.h];
  for (const b of p.info?.blocks || []) if (b !== skipB && b.dir[0] > .999) { xs.push(b.x, b.x + b.w / 2, b.x + b.w); ys.push(b.y - b.size * .75, b.y + b.lines.at(-1).y + b.size * .25); }
  for (const q of p.pics || []) if (q.id !== skipP) { xs.push(q.box[0], (q.box[0] + q.box[2]) / 2, q.box[2]); ys.push(q.box[1], (q.box[1] + q.box[3]) / 2, q.box[3]); }
  const best = (mine, all) => { let d = 6 / z, v = 0, w = null; for (const a of mine) for (const t of all) if (Math.abs(t - a) < d) { d = Math.abs(t - a); v = t - a; w = t; } return [v, w]; };
  const [gx, lx] = lock === 'y' ? [0, null] : best([box[0], (box[0] + box[2]) / 2, box[2]], xs), [gy, ly] = lock === 'x' ? [0, null] : best([box[1], (box[1] + box[3]) / 2, box[3]], ys);
  if (lx !== null) el('div', 'guide v', p.d).style.left = px(lx); if (ly !== null) el('div', 'guide h', p.d).style.top = px(ly);
  return [gx, gy];
}
function unguide() { document.querySelectorAll('.guide').forEach(g => g.remove()); }

// ---- words in pictures and scans, read on this device ----
async function readWords(p, r) {
  const it = item; if (!it || typeof OCR === 'undefined') return; it.ocr ||= {};
  let got = it.ocr[p.i];
  if (!got) {
    const dpi = Math.min(400, 2400 * 72 / Math.max(p.w, p.h), Math.max(96, r.dpi || 300));
    got = it.ocr[p.i] = (it.ocrq || Promise.resolve()).then(async () => { const sh = await callDoc(it.id, 'sheet', p.i, dpi); return OCR.read(sh.png, p.w, () => { if (!it.told) { it.told = 1; if (item === it) toast(T('Reading the words in this picture…'), 0, 3500); } }); });
    it.ocrq = got.catch(() => {}); got.catch(() => { if (it.ocr?.[p.i] === got) delete it.ocr[p.i]; });
  }
  let blocks; try { blocks = await got; } catch (e) { if (item === it) toast(T(e.message), 1); return; }
  if (p.info !== r || item !== it || !p.d.isConnected) return;
  const real = r.blocks.map(b => [b.x, b.y - b.size, b.x + b.w, b.y + b.lines.at(-1).y + b.size * .3]), over = (a, c) => a[0] < c[2] && c[0] < a[2] && a[1] < c[3] && c[1] < a[3];
  let n = 0;
  for (const b of blocks) {
    if (b.boxes.some(q => real.some(x => over(q, x)))) continue; n++;
    const h = el('button', 'hit ocr', p.hits), last = b.lines.at(-1); h.b = b; h.setAttribute('aria-label', T('Edit: {0}', textOf(b)));
    place2(h, b); h.style.width = px(b.w + 3); h.style.height = px(last.y + b.size * 1.2); h.onclick = e => { e.stopPropagation(); pick(p, h.b, e); };
  }
  if (it.told !== 2) { it.told = 2; if (item === it) toast(n ? T('The words in this picture can be changed. Click any outlined text.') : T('No words found here. Choose Erase, drag a box over the words to change, then type the new ones.'), !n, 6000); }
}
const place2 = (h, b) => place(h, b.x - 1.5, b.y - b.size * .93, b.dir);

// ---- pages: pick some, then turn, move, copy, delete, save apart; or add pages ----
let sheets = false, chosen = new Set(), anchor = 0, dragged = false;
const sel = () => [...chosen].sort((a, b) => a - b);
async function reshape() { // after undo or redo the pages may differ
  if (item) item.ocr = null; const r = await call('info');
  if (r.pages.length === pgs.length && r.pages.every((q, k) => Math.abs(q[0] - pgs[k].w) < .01 && Math.abs(q[1] - pgs[k].h) < .01)) return false;
  build(r.pages); return true;
}
function paintGrid() {
  const n = chosen.size; $('#grid').querySelectorAll('.th').forEach(t => t.setAttribute('aria-selected', chosen.has(t.i)));
  $('#scount').textContent = n ? T(n === 1 ? '1 page selected' : '{0} pages selected', n) : T(pgs.length === 1 ? '1 page' : '{0} pages', pgs.length);
  document.querySelectorAll('#sbar [data-one]').forEach(b => b.disabled = !n);
}
async function grid() {
  const g = $('#grid'), it = item, pdf = it.kind === 'pdf'; g.textContent = ''; $('.shelp').textContent = T(!pdf ? 'Choose a page, then turn it.' : touch ? 'Tap pages to choose them.' : 'Click to choose a page. Ctrl or Shift picks more. Drag to change the order.');
  document.querySelectorAll('#sbar [data-pdf]').forEach(b => b.hidden = !pdf);
  const ths = pgs.map(p => {
    const t = el('button', 'th', g), c = el('canvas', '', t); t.i = p.i; t.setAttribute('role', 'option'); t.setAttribute('aria-label', T('Page {0}', p.i + 1));
    c.style.aspectRatio = p.w + '/' + p.h; c.style.width = Math.round(140 * Math.min(1, p.w / p.h)) + 'px'; el('span', '', t).textContent = p.i + 1;
    t.onclick = e => { if (dragged) return dragged = false; const i = t.i; if (e.shiftKey) { chosen = new Set(); for (let k = Math.min(anchor, i); k <= Math.max(anchor, i); k++) chosen.add(k); } else if (e.ctrlKey || e.metaKey || touch) { chosen.has(i) ? chosen.delete(i) : chosen.add(i); anchor = i; } else { chosen = new Set([i]); anchor = i; } paintGrid(); };
    t.ondblclick = () => { act.sclose(); pgs[t.i]?.d.scrollIntoView(); };
    if (pdf) t.onpointerdown = e => drag2(e, t);
    return t;
  });
  paintGrid();
  for (const t of ths) { if (!sheets || item !== it || !t.isConnected) return; const r = await call('thumb', t.i, Math.round(170 * Math.min(2, devicePixelRatio || 1))), c = t.firstChild; c.width = r.w; c.height = r.h; c.getContext('2d').putImageData(new ImageData(r.data, r.w, r.h), 0, 0); }
}
function drag2(e, t) {
  if (e.pointerType === 'touch' || e.button) return; const sx = e.clientX, sy = e.clientY, box = $('#sheets'); let on = false, ghost = null, to = null;
  const move = q => {
    if (!on && Math.hypot(q.clientX - sx, q.clientY - sy) < 8) return;
    if (!on) { on = true; if (!chosen.has(t.i)) { chosen = new Set([t.i]); anchor = t.i; paintGrid(); } ghost = el('img', 'ghost', document.body); ghost.src = t.firstChild.toDataURL(); $('#grid').querySelectorAll('.th').forEach(x => x.classList.toggle('lift', chosen.has(x.i))); }
    ghost.style.left = q.clientX + 14 + 'px'; ghost.style.top = q.clientY + 14 + 'px';
    const all = [...$('#grid').children]; let near = null, d = 1e9; for (const x of all) { const r = x.getBoundingClientRect(), v = Math.hypot(q.clientX - (r.left + r.width / 2), (q.clientY - (r.top + r.height / 2)) * 2); if (v < d) { d = v; near = x; } }
    all.forEach(x => x.classList.remove('at', 'after')); if (near) { const r = near.getBoundingClientRect(), aft = (q.clientX > r.left + r.width / 2) !== (page.dir === 'rtl'); near.classList.add('at'); near.classList.toggle('after', aft); to = near.i + (aft ? 1 : 0); }
    const b = box.getBoundingClientRect(); if (q.clientY > b.bottom - 40) box.scrollTop += 14; else if (q.clientY < b.top + 40) box.scrollTop -= 14;
  };
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); if (!on) return; dragged = true; setTimeout(() => dragged = false, 0); ghost.remove(); $('#grid').querySelectorAll('.th').forEach(x => x.classList.remove('lift', 'at', 'after')); if (to !== null) movePages(to); };
  addEventListener('pointermove', move); addEventListener('pointerup', up);
}
function movePages(to) { // put the chosen pages before page slot `to`
  const s = sel(), rest = pgs.map(p => p.i).filter(i => !chosen.has(i)), k = rest.filter(i => i < to).length, out = [...rest.slice(0, k), ...s, ...rest.slice(k)];
  if (out.every((v, i) => v === i)) return; pageAct('arrangePages', [out], s.map((_, j) => k + j));
}
async function pageAct(fn, args, pick, msg) {
  try { const r = await call(fn, ...args); mark(); item.ocr = null; build(r.pages); chosen = new Set(pick); anchor = pick[0] || 0; await grid0(); if (msg) toast(msg, 0, 6000, T('Undo'), () => step('undo')); }
  catch (e) { toast(T(e.message), 1); }
}
const grid0 = () => { const p = grid(); paintGrid(); return Promise.resolve(); };
Object.assign(act, {
  sheets: async () => { if (!item) return; if (busy) await busy; if (ed) await finish(); if (so) await putDown(); if (sheets) return act.sclose(); sheets = true; chosen = new Set(); $('#sheets').hidden = false; $('#idle').hidden = true; $('#sbar').hidden = false; grid(); },
  sclose: () => { if (!sheets) return; sheets = false; $('#sheets').hidden = true; $('#sbar').hidden = true; $('#idle').hidden = false; $('#grid').textContent = ''; },
  srotl: () => pageAct('rotatePages', [sel(), -90], sel()), srotr: () => pageAct('rotatePages', [sel(), 90], sel()),
  sleft: () => { const s = sel(); if (s.length && s[0] > 0) movePages(s[0] - 1); }, sright: () => { const s = sel(); if (s.length && s.at(-1) < pgs.length - 1) movePages(s.at(-1) + 2); },
  sdup: () => { const s = sel(), copies = []; let o = 0; for (const p of pgs) { if (chosen.has(p.i)) { o++; copies.push(p.i + o); } } pageAct('duplicatePages', [s], copies); },
  sdel: () => { const s = sel(); if (!s.length) return; if (s.length >= pgs.length) return toast(T('A file needs at least one page.'), 1); pageAct('deletePages', [s], [], T(s.length === 1 ? 'Page deleted.' : '{0} pages deleted.', s.length)); },
  sblank: () => { const at2 = chosen.size ? sel().at(-1) + 1 : pgs.length; pageAct('blankPage', [at2], [at2]); },
  sadd: () => $('#pagefile').click(),
  sext: async () => { const s = sel(); if (!s.length) return; try { const b = await call('extractPages', s), base = fileName().replace(/\.\w+$/, ''); give(new Blob([b], { type: 'application/pdf' }), base + ' (' + T(s.length === 1 ? 'page {0}' : 'pages {0}', spans(s)) + ').pdf'); } catch (e) { toast(T(e.message), 1); } }
});
const spans = s => { const out = []; for (let i = 0; i < s.length; i++) { let j = i; while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++; out.push(j > i ? s[i] + 1 + '-' + (s[j] + 1) : String(s[i] + 1)); i = j; } return out.join(', '); };
$('#pagefile').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f || !item) return; const at2 = chosen.size ? sel().at(-1) + 1 : pgs.length, n0 = pgs.length, b = new Uint8Array(await f.arrayBuffer()); try { const r = await call('insertPages', at2, b); mark(); item.ocr = null; build(r.pages); const k = r.pages.length - n0; chosen = new Set(Array.from({ length: k }, (_, j) => at2 + j)); grid(); toast(T(k === 1 ? 'Added 1 page.' : 'Added {0} pages.', k)); } catch (x) { toast(T(x.message === 'That PDF has a password. Open it on its own first.' ? x.message : 'Those pages could not be added.'), 1); } };

// ---- crop a picture: corners and sides move in; Done cuts it ----
function cropOn() { if (!so || so.crop) return; so.crop = [0, 0, 1, 1]; so.box.classList.add('cropping'); $('#pfmt').classList.add('crop'); so.ch = HANDLES.map(([hx, hy]) => { const h = el('button', 'hd crop', so.box); h.tabIndex = -1; h.setAttribute('aria-hidden', 'true'); h.style.cursor = hx === .5 ? 'ns-resize' : hy === .5 ? 'ew-resize' : hx === hy ? 'nwse-resize' : 'nesw-resize'; pullCrop(h, hx, hy); return [h, hx, hy]; }); frame(); }
function cropOff() { if (!so?.crop) return; so.crop = null; so.ch.forEach(([h]) => h.remove()); so.ch = null; so.box.classList.remove('cropping'); $('#pfmt').classList.remove('crop'); so.img.style.clipPath = ''; frame(); }
const cropPt = (c, hx, hy) => [hx === 0 ? c[0] : hx === 1 ? c[2] : (c[0] + c[2]) / 2, hy === 0 ? c[1] : hy === 1 ? c[3] : (c[1] + c[3]) / 2];
function pullCrop(h, hx, hy) {
  h.onclick = e => e.stopPropagation();
  h.onpointerdown = e => {
    if (e.button || !so) return; e.preventDefault(); e.stopPropagation(); h.setPointerCapture(e.pointerId);
    h.onpointermove = q => { if (!so?.crop) return; const r = so.p.d.getBoundingClientRect(), x = (q.clientX - r.left) / z - so.m[4], y = (q.clientY - r.top) / z - so.m[5], m = so.m, det = m[0] * m[3] - m[1] * m[2]; if (!det) return;
      const s = Math.min(1, Math.max(0, (x * m[3] - y * m[2]) / det)), t = Math.min(1, Math.max(0, (m[0] * y - m[1] * x) / det)), c = so.crop, g = .04;
      if (hx === 0) c[0] = Math.min(s, c[2] - g); else if (hx === 1) c[2] = Math.max(s, c[0] + g); if (hy === 0) c[1] = Math.min(t, c[3] - g); else if (hy === 1) c[3] = Math.max(t, c[1] + g); frame(); };
    h.onpointerup = h.onpointercancel = () => { h.onpointermove = h.onpointerup = h.onpointercancel = null; };
  };
}
function cropFrame() { // called by frame()
  const { m, crop: c } = so, f = v => (v * z).toFixed(3);
  so.img.style.clipPath = 'inset(' + [c[1], 1 - c[2], 1 - c[3], c[0]].map(v => (v * 100).toFixed(3) + '%').join(' ') + ')';
  so.poly.setAttribute('points', [[c[0], c[1]], [c[2], c[1]], [c[2], c[3]], [c[0], c[3]]].map(([s, t]) => onPic(m, s, t).map(f).join(',')).join(' '));
  for (const [h, hx, hy] of so.ch) { const q = onPic(m, ...cropPt(c, hx, hy)); h.style.left = f(q[0]) + 'px'; h.style.top = f(q[1]) + 'px'; }
}
act.pcrop = () => { if (so) so.crop ? cropOff() : cropOn(); };

// ---- copy, paste and duplicate pictures ----
let piclip = null;
const nearPic = (list, m) => { const c = onPic(m, .5, .5); let best = null, d = 1e9; for (const q of list || []) { const k = onPic(q.m, .5, .5), v = Math.hypot(k[0] - c[0], k[1] - c[1]); if (v < d) { d = v; best = q; } } return best; };
async function picKey(k) {
  if (!so || so.busy) return; const s = so, p = s.p; await putDown(); const q = nearPic(p.pics, s.m); if (!q) return;
  if (k === 'c') { piclip = { it: item, i: p.i, id: q.id }; toast(T('Picture copied. Press Ctrl+V to paste it.')); } else await dupPic(p.i, q, p);
}
async function dupPic(from, q, to) {
  const m = q.m.slice(); if (from === to.i) { m[4] += 14; m[5] += 14; }
  try { await call('copyPicture', from, q.id, to.i, m); mark(); to.info = null; await paint(to); await hits(to); const s = to.pics.find(r => r.m.every((v, i) => Math.abs(v - m[i]) < .05)); if (s) await grab(to, s); }
  catch (e) { toast(T(e.message), 1); }
}
async function pastePic() {
  if (!piclip || piclip.it !== item || !pgs[piclip.i]) return false; if (busy) await busy; if (ed) await finish(); if (so) await putDown();
  const q = (await call('pictures', piclip.i)).find(r => r.id === piclip.id); if (!q) { toast(T('The copied picture has changed. Copy it again.'), 1); return true; }
  const to = visible(); if (to) await dupPic(piclip.i, q, to); return true;
}

// ---- add a picture: from a file, or a signature drawn here ----
const SIGKEY = 'pdfed.sig', sigGet = () => { try { return localStorage.getItem(SIGKEY); } catch { return null; } };
function menu(show) {
  const mnu = $('#picmenu'); if (!show) { mnu.hidden = true; return; } const sig = sigGet(); mnu.querySelector('[data-do=mysig]').hidden = !sig; if (sig) $('#mysig').src = sig;
  mnu.hidden = false; const b = document.querySelector('[data-do=picture]').getBoundingClientRect(), w = mnu.offsetWidth, h = mnu.offsetHeight;
  mnu.style.left = Math.max(8, Math.min(innerWidth - w - 8, b.left)) + 'px'; mnu.style.top = (b.bottom + h + 8 < innerHeight ? b.bottom + 6 : b.top - h - 6) + 'px'; mnu.querySelector('.b:not([hidden])').focus();
}
addEventListener('pointerdown', e => { if (!$('#picmenu').hidden && !e.target.closest('#picmenu,[data-do=picture]')) menu(false); }, true);
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#picmenu').hidden) { menu(false); e.stopPropagation(); } }, true);
function viewMid(p) { const s = stage.getBoundingClientRect(), r = p.d.getBoundingClientRect(), y0 = Math.max(s.top, r.top), y1 = Math.min(s.bottom, r.bottom), x0 = Math.max(s.left, r.left), x1 = Math.min(s.right, r.right); return [((x0 + x1) / 2 - r.left) / z, ((y0 + y1) / 2 - r.top) / z]; }
async function addSig(url) {
  if (!item) return; const p = visible(); if (!p) return; const b = Uint8Array.from(atob(url.split(',')[1]), ch => ch.charCodeAt(0)), im = new Image(); im.src = url; await im.decode();
  const w = Math.min(p.w * .35, 170), h = w * im.naturalHeight / im.naturalWidth, [cx, cy] = viewMid(p); await addPic(b, [w, 0, 0, h, Math.max(0, Math.min(p.w - w, cx - w / 2)), Math.max(0, Math.min(p.h - h, cy - h / 2))]);
}
let sig = null; // the pad: { g, ink, any, box }
function sigOpen() {
  const d = $('#sigdlg'), cv = $('#sigpad'); d.showModal(); const k = devicePixelRatio || 1; cv.width = cv.clientWidth * k; cv.height = cv.clientHeight * k;
  const g = cv.getContext('2d'); g.lineCap = g.lineJoin = 'round'; g.lineWidth = 2.6 * k; sig = { g, k, ink: document.querySelector('.ink.on').dataset.ink, any: false, box: [1e9, 1e9, -1, -1] };
  let last = null, mid = null; const at = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; }, grow = ([x, y]) => { const b = sig.box; b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); };
  cv.onpointerdown = e => { e.preventDefault(); cv.setPointerCapture(e.pointerId); last = mid = at(e); g.strokeStyle = sig.ink; g.beginPath(); g.arc(last[0], last[1], g.lineWidth / 2, 0, 7); g.fillStyle = sig.ink; g.fill(); grow(last); sig.any = true; };
  cv.onpointermove = e => { if (!last) return; for (const ev of e.getCoalescedEvents?.() || [e]) { const q = at(ev), n = [(last[0] + q[0]) / 2, (last[1] + q[1]) / 2]; g.beginPath(); g.moveTo(mid[0], mid[1]); g.quadraticCurveTo(last[0], last[1], n[0], n[1]); g.stroke(); grow(q); last = q; mid = n; } };
  cv.onpointerup = cv.onpointercancel = () => { last = null; };
}
document.querySelectorAll('.ink').forEach(b => b.onclick = () => { document.querySelectorAll('.ink').forEach(x => x.classList.toggle('on', x === b)); if (sig) sig.ink = b.dataset.ink; });
Object.assign(act, {
  picture: () => { if (item) menu($('#picmenu').hidden); },
  picfile: () => { menu(false); $('#imgfile').click(); },
  sign: () => { menu(false); sigOpen(); },
  mysig: () => { menu(false); const u = sigGet(); if (u) addSig(u); },
  sigclear: () => { const cv = $('#sigpad'); sig.g.clearRect(0, 0, cv.width, cv.height); sig.any = false; sig.box = [1e9, 1e9, -1, -1]; },
  sigcancel: () => $('#sigdlg').close(),
  siguse: async () => {
    if (!sig?.any) return toast(T('Sign in the box first.'), 1);
    const cv = $('#sigpad'), pad = 6 * sig.k, b = sig.box, x = Math.max(0, b[0] - pad), y = Math.max(0, b[1] - pad), w = Math.min(cv.width, b[2] + pad) - x, h = Math.min(cv.height, b[3] + pad) - y, o = document.createElement('canvas');
    o.width = w; o.height = h; o.getContext('2d').drawImage(cv, x, y, w, h, 0, 0, w, h); const url = o.toDataURL('image/png');
    if ($('#sigkeep').checked) { try { localStorage.setItem(SIGKEY, url); } catch {} } else { try { localStorage.removeItem(SIGKEY); } catch {} }
    $('#sigdlg').close(); await addSig(url);
  }
});

// ---- crop pages: drag a box, or trim the white edges of each page ----
let cr = null; // { list, p, k, box, mode }
async function cropOpen() {
  const list = sel(); if (!list.length) return; const p = pgs[list[0]], d = $('#cropdlg'), cv = $('#cropcv');
  $('#cropmsg').textContent = T(list.length === 1 ? 'Drag the corners, or trim the white edges.' : 'Drag the corners, or trim the white edges. This crops all {0} chosen pages.', list.length);
  d.showModal(); const W = Math.min(520, d.clientWidth - 48), H = Math.min(innerHeight * .56, 640), k = Math.min(W / p.w, H / p.h), dpr = devicePixelRatio || 1;
  const r = await call('thumb', p.i, Math.round(Math.max(p.w, p.h) * k * dpr)); cv.width = r.w; cv.height = r.h; cv.getContext('2d').putImageData(new ImageData(r.data, r.w, r.h), 0, 0); cv.style.width = p.w * k + 'px'; cv.style.height = p.h * k + 'px';
  cr = { list, p, k, box: [0, 0, p.w, p.h], mode: 'box' }; const bx = d.querySelector('.cropframe'); bx.textContent = '';
  for (const [hx, hy] of HANDLES) { const h = el('div', 'hd', bx); h.style.left = hx * 100 + '%'; h.style.top = hy * 100 + '%'; h.style.cursor = hx === .5 ? 'ns-resize' : hy === .5 ? 'ew-resize' : hx === hy ? 'nwse-resize' : 'nesw-resize'; dragBox(h, hx, hy); }
  dragBox(bx); boxDraw();
}
function boxDraw() { const { box: b, k } = cr; for (const bx of document.querySelectorAll('#cropdlg .cropbox,#cropdlg .cropframe')) { bx.style.left = b[0] * k + 'px'; bx.style.top = b[1] * k + 'px'; bx.style.width = (b[2] - b[0]) * k + 'px'; bx.style.height = (b[3] - b[1]) * k + 'px'; } }
function dragBox(h, hx, hy) {
  h.onpointerdown = e => {
    if (e.button) return; e.preventDefault(); e.stopPropagation(); h.setPointerCapture(e.pointerId); const b0 = cr.box.slice(), X = e.clientX, Y = e.clientY, { k, p } = cr, min = 18;
    h.onpointermove = q => { const dx = (q.clientX - X) / k, dy = (q.clientY - Y) / k, b = b0.slice();
      if (hx == null) { const w = b[2] - b[0], hh = b[3] - b[1]; b[0] = Math.max(0, Math.min(p.w - w, b0[0] + dx)); b[1] = Math.max(0, Math.min(p.h - hh, b0[1] + dy)); b[2] = b[0] + w; b[3] = b[1] + hh; }
      else { if (hx === 0) b[0] = Math.max(0, Math.min(b[2] - min, b0[0] + dx)); if (hx === 1) b[2] = Math.min(p.w, Math.max(b[0] + min, b0[2] + dx)); if (hy === 0) b[1] = Math.max(0, Math.min(b[3] - min, b0[1] + dy)); if (hy === 1) b[3] = Math.min(p.h, Math.max(b[1] + min, b0[3] + dy)); }
      cr.box = b; cr.mode = 'box'; boxDraw(); };
    h.onpointerup = h.onpointercancel = () => { h.onpointermove = h.onpointerup = h.onpointercancel = null; };
  };
}
async function cropDo(r, msg) { const list = cr.list; $('#cropdlg').close(); cr = null; await pageAct('cropPages', [list, r], list, msg); }
Object.assign(act, {
  scrop: () => cropOpen(),
  ctrim: async () => { const b = await call('trimBox', cr.p.i); if (!b) return toast(T('This page is blank.'), 1); cr.box = b; cr.mode = 'trim'; boxDraw(); },
  cnone: () => cropDo(null, T('Crop removed.')),
  ccancel: () => { $('#cropdlg').close(); cr = null; },
  cgo: () => { const { box: b, p, mode } = cr; if (mode === 'box' && b[0] < .5 && b[1] < .5 && b[2] > p.w - .5 && b[3] > p.h - .5) return act.ccancel(); cropDo(mode === 'trim' ? 'trim' : b); }
});

// ---- find and replace in the open file ----
let finds = [], fat = -1, fseq = 0;
const fesc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function markFound(p) { p.hits?.querySelectorAll('.hit').forEach(h => { const on = h.b && finds.some(f => f.p === p && f.b.id === h.b.id); h.classList.toggle('found', on); h.classList.toggle('now', on && finds[fat]?.p === p && finds[fat].b.id === h.b.id); }); }
async function search(keep) {
  const q = $('#fq').value, me = ++fseq, it = item, out = [];
  if (q && it) { const re = new RegExp(fesc(q), 'gi'); for (const p of pgs) { const r = await call('blocks', p.i); if (me !== fseq || item !== it) return; for (const b of r.blocks) b.lines.forEach((l, li) => l.spans.forEach((sp, si) => { for (const m of sp.t.matchAll(re)) out.push({ p, b, li, si, at: m.index }); })); } }
  finds = out; fat = out.length ? Math.min(keep ? Math.max(fat, 0) : 0, out.length - 1) : -1; fcount(); pgs.forEach(markFound); if (fat >= 0 && !keep) show2();
}
function fcount() { $('#fcount').textContent = !$('#fq').value ? '' : finds.length ? T('{0} of {1}', fat + 1, finds.length) : T('None'); }
function show2() { const f = finds[fat]; if (!f) return; pgs.forEach(markFound); const h = [...(f.p.hits?.children || [])].find(h => h.b?.id === f.b.id); if (h) h.scrollIntoView({ block: 'center', behavior: 'smooth' }); else f.p.d.scrollIntoView({ block: 'center' }); }
const fgo = n => { if (!finds.length) return; fat = (fat + n + finds.length) % finds.length; fcount(); show2(); };
const payload = (b, lines) => ({ id: b.id, x: b.x, y: b.y, w: b.w, dir: b.dir, align: b.align, lead: b.lead, ls: 1, moved: false, styles: b.styles.map((s, o) => ({ ...s, o })), lines });
async function replaceIn(p, b, fn) { // fn(span text, line, span) → new text; one undo step per block
  const lines = b.lines.map((l, li) => l.spans.map((sp, si) => ({ t: fn(sp.t, li, si), s: sp.s })));
  const r = await call('commit', p.i, payload(b, lines)); if (r.changed) { mark(); p.info = null; await paint(p); await hits(p); } return r.changed;
}
Object.assign(act, {
  find: async rep => { if (!item) return; if (ed) await finish(); if (so) await putDown(); if (sheets) act.sclose(); $('#findbar').hidden = false; if (rep === true) $('#frow2').hidden = false; const i = $('#fq'); i.focus(); i.select(); if (i.value) search(true); },
  fclose: () => { $('#findbar').hidden = true; finds = []; fat = -1; pgs.forEach(markFound); },
  fnext: () => fgo(1), fprev: () => fgo(-1),
  frep: () => { const r = $('#frow2'); r.hidden = !r.hidden; if (!r.hidden) $('#fr').focus(); },
  fone: async () => { const f = finds[fat]; if (!f || busy) return; const q = $('#fq').value, w = $('#fr').value; try { const b = (await call('blocks', f.p.i)).blocks.find(x => x.id === f.b.id); if (b) await replaceIn(f.p, b, (t, li, si) => li === f.li && si === f.si ? t.slice(0, f.at) + w + t.slice(f.at + q.length) : t); } catch (e) { toast(T(e.message), 1); } await search(true); show2(); },
  fall: async () => {
    const q = $('#fq').value, w = $('#fr').value; if (!finds.length || busy) return; const n = finds.length, re = new RegExp(fesc(q), 'gi'), done = new Set();
    try { for (const f of finds) { const key = f.p.i + ':' + f.b.id; if (done.has(key)) continue; done.add(key); const b = (await call('blocks', f.p.i)).blocks.find(x => x.id === f.b.id); if (b) await replaceIn(f.p, b, t => t.replace(re, () => w)); } } catch (e) { toast(T(e.message), 1); }
    await search(true); toast(T(n === 1 ? 'Replaced 1.' : 'Replaced {0}.', n), 0, 5000, T('Undo'), async () => { for (const _ of done) await call('undo'); mark(); await refresh(); search(true); });
  }
});
$('#fq').addEventListener('input', () => { clearTimeout(search.t); search.t = setTimeout(() => search(), 200); });
$('#fq').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); fgo(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') act.fclose(); });
$('#fr').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); act.fone(); } else if (e.key === 'Escape') act.fclose(); });
