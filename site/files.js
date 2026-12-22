// PDF Editor files. AGPL-3.0-or-later. Opens many files at once, remembers pinned folders, and saves changes back to them.
'use strict';
const EXT = /\.(pdf|png|jpe?g)$/i, kindOf = n => /\.pdf$/i.test(n) ? 'pdf' : /\.png$/i.test(n) ? 'png' : 'jpeg', MIME = { pdf: 'application/pdf', png: 'image/png', jpeg: 'image/jpeg' };
const plus = window.plus; // an optional add-on can bring its own file source (see README)
const canPin = !!window.showDirectoryPicker, side = $('#side'), known = new Map();
let Q = [], at = -1, item = null, uid = 0, here = null, up = [], want = null, running = null, aim = -1, paging = false;

// ---- small store on this device: pinned folders, and how files looked before the first save ----
const store = new Promise(ok => { try { const r = indexedDB.open('pdf-editor', 1); r.onupgradeneeded = () => { r.result.createObjectStore('pins', { keyPath: 'id' }); r.result.createObjectStore('orig', { keyPath: 'id' }); }; r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); } catch { ok(null); } });
async function kept(box, fn, write) { const d = await store; if (!d) return null; return new Promise(ok => { const t = d.transaction(box, write ? 'readwrite' : 'readonly'), r = fn(t.objectStore(box)); t.oncomplete = () => ok(r?.result ?? null); t.onerror = t.onabort = () => ok(null); }); }

// ---- where files come from ----
const sum = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].join();
const local = (id, dir) => ({
  id, title: dir.name, dir, dirs: new Map([['', dir]]),
  async list(ref) {
    const d = this.dirs.get(ref), folders = [], files = [];
    for await (const [name, h] of d.entries()) {
      if (name.startsWith('.')) continue;
      if (h.kind === 'directory') { const r = ref + '/' + name; this.dirs.set(r, h); folders.push({ ref: r, name }); } else if (EXT.test(name)) files.push(h);
    }
    const made = await Promise.all(files.map(async h => { const f = await h.getFile().catch(() => null); return f && keep(id + ref + '/' + h.name, { name: h.name, kind: kindOf(h.name), h, ref: ref + '/' + h.name, when: new Date(f.lastModified).toISOString(), src: this }); }));
    folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })); return { folders, files: made.filter(Boolean).sort(order) };
  },
  path(ref) { const p = [{ ref: '', name: dir.name }]; let r = ''; for (const n of ref.split('/').filter(Boolean)) { r += '/' + n; p.push({ ref: r, name: n }); } return p; },
  async read(it) { const f = await it.h.getFile(); it.edited = !!await kept('orig', o => o.getKey(it.key)); const b = new Uint8Array(await f.arrayBuffer()); it.m = f.lastModified; it.sum = await sum(b); return b; },
  async write(it, b) {
    const f = await it.h.getFile(); if (f.lastModified !== it.m && await sum(await f.arrayBuffer()) !== it.sum) { const e = new Error(T('Another app changed this file.')); e.conflict = true; throw e; }
    if (!await kept('orig', o => o.getKey(it.key))) { const was = await f.arrayBuffer(); await kept('orig', o => o.put({ id: it.key, at: Date.now(), b: was }), true); }
    if (await dir.requestPermission?.({ mode: 'readwrite' }) === 'denied') throw new Error(T('The browser isn’t allowed to save into this folder.'));
    const w = await it.h.createWritable(); await w.write(b); await w.close(); it.m = (await it.h.getFile()).lastModified; it.when = new Date(it.m).toISOString(); it.sum = await sum(b); it.edited = true; it.note = 'Saved'; it.place = this.dirs.get(this.home(it))?.name || dir.name;
  },
  home: it => it.ref.slice(0, it.ref.lastIndexOf('/')),
  async shift(it, ref, name) { // rename or move; browsers that can't do it directly get a checked copy, then the old file is removed
    const from = this.dirs.get(this.home(it)), to = this.dirs.get(ref), was = it.key, there = await to.getFileHandle(name).catch(() => null);
    if (there && !await there.isSameEntry(it.h)) throw new Error(T('“{0}” already exists in that folder.', name));
    let done = false; if (it.h.move) try { await it.h.move(to, name); done = true; } catch { /* use the copy below */ }
    if (!done) {
      if (there) throw new Error(T('This browser can’t change only capital letters in a name.'));
      const b = await (await it.h.getFile()).arrayBuffer(), h = await to.getFileHandle(name, { create: true }), w = await h.createWritable(); await w.write(b); await w.close();
      if (await sum(await (await h.getFile()).arrayBuffer()) !== await sum(b)) throw new Error(T('The copy didn’t match, so the original was left alone.')); await from.removeEntry(it.name); it.h = h;
    } else it.h = await to.getFileHandle(name);
    known.delete(was); it.name = name; it.ref = ref + '/' + name; it.key = id + it.ref; known.set(it.key, it); it.m = (await it.h.getFile()).lastModified;
    const o = await kept('orig', s => s.get(was)); if (o) { await kept('orig', s => s.put({ ...o, id: it.key }), true); await kept('orig', s => s.delete(was), true); }
  },
  rename(it, name) { return this.shift(it, this.home(it), name); },
  move(it, ref) { return this.shift(it, ref, it.name); },
  async folders() {
    const out = [{ ref: '', name: dir.name, path: '', deep: 0 }]; for (let i = 0; i < out.length && out.length < 600; i++) { if (out[i].deep > 5) continue; const p = out[i]; for await (const [n, h] of this.dirs.get(p.ref).entries()) if (h.kind === 'directory' && !n.startsWith('.')) { const r = p.ref + '/' + n; this.dirs.set(r, h); out.push({ ref: r, name: n, path: p.path ? p.path + ' / ' + p.name : p.name, deep: p.deep + 1 }); } }
    return out;
  },
  async original(it) { const o = await kept('orig', s => s.get(it.key)); if (!o) throw new Error(T('The original is no longer stored on this device.')); return new Uint8Array(o.b); }
});
const sortBy = () => { try { return localStorage.getItem('sort') || 'new'; } catch { return 'new'; } };
const loc = () => page.lang === 'en' ? 'en-US' : page.lang, day = (d, o) => d.toLocaleDateString(loc(), o), clock = d => d.toLocaleTimeString(loc(), { hour: 'numeric', minute: '2-digit' });
function dated(d) { // when a file was last modified, in this device's time
  const n = new Date(), y = new Date(n); y.setDate(n.getDate() - 1); const s = d.toDateString(), near = k => { const w = new Intl.RelativeTimeFormat(loc(), { numeric: 'auto' }).format(k, 'day'); return w[0].toLocaleUpperCase(loc()) + w.slice(1) + ', ' + clock(d); };
  return s === n.toDateString() ? near(0) : s === y.toDateString() ? near(-1) : d.getFullYear() === n.getFullYear() ? day(d, { month: 'short', day: 'numeric' }) + ', ' + clock(d) : day(d, { month: 'short', day: 'numeric', year: 'numeric' });
}
const order = (a, b) => sortBy() === 'name' ? a.name.localeCompare(b.name, undefined, { numeric: true }) : b.when.localeCompare(a.when);
function keep(key, o) { let it = known.get(key); if (it) Object.assign(it, o); else known.set(key, it = { id: ++uid, key, open: false, dirty: false, ver: 0, state: '', ...o }); return it; } // the same file keeps its undo history
const readItem = async it => { if (it.pre) { const p = it.pre; it.pre = null; const b = await p.catch(() => null); if (b) return b; } return it.src ? it.src.read(it) : new Uint8Array(await it.file.arrayBuffer()); };

// ---- opening and switching ----
function addFiles(list) {
  const ok = [...list].filter(f => EXT.test(f.name) || Object.values(MIME).includes(f.type)), bad = list.length - ok.length;
  if (bad) toast(T(ok.length ? '{0} of {1} files skipped. Only PDF, PNG and JPG files open here.' : 'Only PDF, PNG and JPG files open here.', bad, list.length), 1); if (!ok.length) return;
  const first = up.length; up.push(...ok.map(f => ({ id: ++uid, key: 'up' + uid, name: f.name, kind: EXT.test(f.name) ? kindOf(f.name) : f.type === 'application/pdf' ? 'pdf' : f.type === 'image/png' ? 'png' : 'jpeg', file: f, when: f.lastModified ? new Date(f.lastModified).toISOString() : '', open: false, dirty: false, ver: 0, state: '' })));
  here = null; Q = up; enter(); if (up.length > 1 && !small.matches) side.hidden = false; if (small.matches) side.hidden = true; draw(); return go(first);
}
function go(n, flip) { want = aim = n; paging = !!flip; return running ||= (async () => { while (want !== null) { const k = want; want = null; try { await openAt(k); } catch (e) { console.error(e); } } running = null; })(); }
const quiet = async () => { while (wait.size) await new Promise(r => setTimeout(r, 8)); };
async function openAt(n) {
  if (busy) await busy; if (ed) await finish(); if (so) await putDown(); act.sclose(); act.fclose(); const it = Q[n]; if (!it) return;
  if (item && item !== it && item.dirty && item.src) saveItem(item);
  if (!it.open && !it.pre) it.pre = readItem(it).catch(e => { it.bad = e; return null; });
  if (!it.open) { setState(it, 'opening'); }
  const pre = it.open ? null : await it.pre; it.pre = null; if (want !== null && want !== n) { if (pre) it.pre = Promise.resolve(pre); return; }
  seen?.disconnect(); root.textContent = ''; pgs = []; await quiet(); at = n; item = null; $('#empty').hidden = true; title(it);
  const fail = (m, locked) => { setState(it, ''); $('#empty').hidden = false; $('#empty p').textContent = m; $('#unlock').hidden = !locked; draw(); };
  if (it.open) { item = it; build((await call('info')).pages); }
  else {
    if (!pre) { const e = it.bad; it.bad = null; return fail(T(e?.message || 'This file could not be read.')); }
    try {
      let b = pre, r; if (it.kind === 'jpeg') b = await upright(b);
      const run = p => it.kind === 'pdf' ? callDoc(it.id, 'open', b, p) : callDoc(it.id, 'openImage', b, it.kind); r = await run();
      while (r.needsPassword) { const p = paging ? null : await ask(T('This PDF is locked'), r.wrong ? T('That password didn’t work. Try again.') : T('Enter the password for “{0}”.', it.name), T('Unlock'), 'pass'); if (p == null) { it.pre = Promise.resolve(b); return fail(T('“{0}” is locked.', it.name), 1); } r = await run(p); }
      it.open = true; item = it; build(r.pages);
    } catch (e) { console.error(e); return fail(T('“{0}” could not be opened. It may be damaged.', it.name)); }
  }
  it.used = Date.now(); $('#undo').disabled = $('#redo').disabled = true; const s = await call('state'); $('#undo').disabled = !s.undo; $('#redo').disabled = !s.redo;
  setTool('edit'); setState(it, it.state === 'opening' ? '' : it.state); draw().then(() => $('#list [aria-current]')?.scrollIntoView({ block: 'nearest' }));
  const next = Q[n + 1]; if (next && !next.open && !next.pre && next.kind) next.pre = readItem(next).catch(() => null); // so the next one opens at once
  const idle = [...new Set([...up, ...known.values()])].filter(x => x.open && !x.dirty && x !== it && !x.saving).sort((a, b) => a.used - b.used); // keep memory in check
  while (idle.length > 8) { const x = idle.shift(); x.open = false; callDoc(x.id, 'shut'); }
}
async function upright(b) { // phone photos store their rotation separately, so apply it first
  const m = await createImageBitmap(new Blob([b], { type: 'image/jpeg' })), c = document.createElement('canvas'); c.width = m.width; c.height = m.height; c.getContext('2d').drawImage(m, 0, 0);
  return new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', .95))).arrayBuffer());
}
function turn(d) { const n = (running ? aim : at) + d; if (Q[n]) go(n, 1); else toast(T(Q.length < 2 ? 'Open more files to switch between them.' : d > 0 ? 'That’s the last file.' : 'That’s the first file.')); }
function pageKey(d) { // through the pages first, then on to the next file
  const end = d > 0 ? stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 130 : stage.scrollTop <= 8;
  if (pgs.length < 2 || end) turn(d); else stage.scrollBy({ top: d * stage.clientHeight * .9 });
}

// ---- saving ----
function mark() {
  if (!item) return; item.dirty = true; item.ver++; setState(item, item.src ? 'changed' : 'local'); if (item.src) later(item); else if (!mark.told) { mark.told = 1; tell(T('These changes aren’t saved yet. Choose Download to keep them.'), 5000); } draw();
}
function tell(s, ms) { const t = $('#toast'); if (t.hidden || !(t.className === 'warn' || t.querySelector('button'))) toast(s, 0, ms); } // never covers a warning or an Undo button
function saidSaved(it) { if (item === it) tell(T(it.hand ? 'Saved to {0}' : 'Auto-saved to {0}', it.place), 2200); it.hand = false; }
async function saveNow() { // Ctrl+S: no waiting, and always an answer
  const it = item; if (!it) return; if (!it.src) return act.save(); it.hand = true; if (ed) await finish(); if (it.dirty) return saveItem(it); it.hand = false; tell(T('Everything is saved.'), 2200);
}
function later(it) { clearTimeout(it.t); it.t = setTimeout(() => saveItem(it), 1200); }
function saveItem(it) {
  if (!it.src || !it.open || !it.dirty) return it.saving || Promise.resolve(); clearTimeout(it.t); if (it.saving) return it.saving.then(() => saveItem(it));
  if (it === item && ed) return later(it); // wait until the typing is done
  return it.saving = (async () => {
    const v = it.ver; setState(it, 'saving');
    try { await it.src.write(it, await callDoc(it.id, 'save')); if (it.ver === v) { it.dirty = false; setState(it, 'saved'); saidSaved(it); } }
    catch (e) { it.conflict = e.conflict; it.why = e.message; it.hand = false; setState(it, 'failed'); if (!e.quiet) toast(T('“{0}” wasn’t saved.', it.name) + ' ' + T(e.message), 1); }
    finally { it.saving = null; if (it.dirty && it.ver !== v && it.state !== 'failed') later(it); draw(); }
  })();
}
const WORDS = { opening: 'Opening', renaming: 'Renaming', changed: 'Saving', saving: 'Saving', failed: 'Not saved. Try again', local: 'Not downloaded yet' };
function setState(it, s) { it.state = s; if (Q[at] !== it && item !== it) return; const b = $('#status'); b.className = s === 'saved' && it.late ? 'late' : s; b.textContent = T(s === 'saved' ? it.note || 'Saved' : WORDS[s] || (it.src ? 'Auto-save is on' : '')); b.hidden = !b.textContent; b.disabled = s !== 'failed'; }
$('#status').onclick = async () => {
  const it = item; if (!it || it.state !== 'failed') return; if (!it.conflict) return saveItem(it);
  if (await ask(T('This file changed'), T(it.why) + ' ' + T('Loading the newest version drops the edits you made here.'), T('Load newest'))) reload(it);
};
async function reload(it) { it.dirty = it.conflict = false; it.state = ''; it.pre = null; if (it.open) { await callDoc(it.id, 'shut'); it.open = false; } const n = Q.indexOf(it); if (n >= 0) go(n); }
async function restore() {
  const it = item; if (!it?.src || !await ask(T('Restore the original?'), T('This puts “{0}” back to the copy kept from before it was edited, and saves it.', it.name), T('Restore'))) return;
  try { if (ed) await cancel(); if (it.saving) await it.saving; clearTimeout(it.t); await it.src.write(it, await it.src.original(it)); await reload(it); toast(T('Original restored')); } catch (e) { toast(T(e.message), 1); }
}

// ---- the file list ----
const tongue = $('.lang'), heart = $('.give') || ''; // the language switch and donate button go where the person is
function enter() { $('#home').hidden = true; $('#app').hidden = false; $('.end p').before(heart, tongue); }
function title(it) { const i = $('#name'); renaming = null; i.value = it.name.replace(EXT, ''); i.readOnly = !!it.src; i.title = it.name; document.title = i.value; }
async function visit(src, ref, quietly) {
  enter(); side.hidden = false; $('#find').value = ''; more = false; here = { src, ref, path: [], folders: [], files: [], q: '', busy: true }; const me = here; draw();
  try { const r = await src.list(ref); if (here !== me) return; Object.assign(here, r, { path: src.path(ref), busy: false }); if (!item && !quietly) { $('#empty').hidden = false; $('#empty p').textContent = T('Pick a file from the list.'); $('#unlock').hidden = true; } draw(); return here; }
  catch (e) { if (here === me) { here = null; if (!item) { $('#app').hidden = true; $('#home').hidden = false; $('#home').prepend(tongue); $('#home footer').append(heart); } draw(); if (!e.quiet) toast(T(e.message), 1); } }
}
async function pickFolder() {
  if (!canPin) return toast(T('Folders need Chrome or Edge on a computer. You can still open several files at once.'), 1);
  let d; try { d = await window.showDirectoryPicker({ id: 'pdf', mode: 'readwrite' }); } catch (e) { if (e.name !== 'AbortError') toast(T('The browser couldn’t open that folder. Try a folder inside it.'), 1); return; }
  const all = await kept('pins', s => s.getAll()) || []; let id = null; for (const p of all) if (p.dir && await p.dir.isSameEntry(d).catch(() => false)) id = p.src;
  return visit(local(id || 'dir' + Date.now(), d), '');
}
async function openPin(p) {
  if (!p.dir) return plus?.open(p.ref);
  if (await p.dir.requestPermission?.({ mode: 'readwrite' }) === 'denied') return toast(T('The browser needs permission to open “{0}”.', p.name), 1);
  const s = local(p.src, p.dir); let d = p.dir, r = ''; try { for (const n of p.ref.split('/').filter(Boolean)) { d = await d.getDirectoryHandle(n); r += '/' + n; s.dirs.set(r, d); } } catch { return toast(T('“{0}” was moved or renamed. Open the folder again and pin it.', p.name), 1); }
  return visit(s, p.ref);
}
const pinId = () => here.src.id + '|' + here.ref;
async function pins() {
  const all = (await kept('pins', s => s.getAll()) || []).sort((a, b) => a.at - b.at); $('#pins').textContent = ''; $('#pinned').hidden = !all.length;
  for (const p of all) { const b = el('button', 'pin', $('#pins')); b.innerHTML = STAR; el('span', '', b).textContent = p.name; el('small', '', b).textContent = p.dir ? T('This computer') : plus.name; b.onclick = () => openPin(p); }
  return all;
}
const STAR = '<svg viewBox="0 0 24 24"><path d="m12 3 2.700 5.700 6.300.8-4.600 4.300 1.200 6.200L12 17l-5.600 3 1.200-6.200L3 9.500l6.300-.8z"/></svg>', DIR = '<svg viewBox="0 0 24 24"><path d="M3 6h6l2 3h10v10H3z"/></svg>';
async function togglePin() {
  const id = pinId(), has = await kept('pins', s => s.getKey(id)), last = here.path.at(-1); if (has) await kept('pins', s => s.delete(id), true); else await kept('pins', s => s.put({ id, src: here.src.id, dir: here.src.dir || null, ref: here.ref, name: last.name, at: Date.now() }), true);
  toast(T(has ? 'Unpinned' : 'Pinned. It’s on the start page.')); draw(); pins();
}
let drawing = 0, more = false, renaming = null;
async function draw() {
  const me = ++drawing, pinned = here && !here.busy && await kept('pins', s => s.getKey(pinId())); if (me !== drawing) return;
  $('#count').textContent = at >= 0 && Q.length ? T('{0} of {1}', at + 1, Q.length) : ''; $('#nav').hidden = Q.length < 2; document.body.classList.toggle('many', Q.length > 1);
  $('#move').hidden = $('#shift').hidden = !item?.src?.move; $('#restore').hidden = !(item?.src && item.edited); $('#all').hidden = here || up.filter(x => x.dirty).length < 2; plus?.drawn(); $('[data-do=save]').title = T('Download') + (item?.src ? '' : ' (Ctrl+S)');
  const list = $('#list'), top = list.scrollTop; list.textContent = ''; $('#crumb').hidden = !here; $('#find').hidden = !here && up.length < 8; const q = (here ? here.q : $('#find').value).toLowerCase().split(/\s+/).filter(Boolean), hit = n => q.every(t => n.toLowerCase().includes(t));
  if (here) {
    const c = $('#path'); c.textContent = ''; here.path.forEach((p, i) => { if (i) c.append(' / '); const b = el('button', '', c); b.textContent = p.name; b.onclick = () => visit(here.src, p.ref); }); if (here.busy) c.textContent = T('Opening');
    $('#star').hidden = here.busy; $('#star').setAttribute('aria-pressed', !!pinned); $('#star').title = T(pinned ? 'Unpin this folder' : 'Pin this folder'); $('#star').setAttribute('aria-label', $('#star').title); $('#sort').textContent = T(sortBy() === 'name' ? 'By name' : 'Newest first');
    const dirs = here.folders.filter(f => hit(f.name)), few = more || dirs.length < 9;
    if (!few) { const b = el('button', 'more', list); b.textContent = T('Show {0} folders', dirs.length); b.onclick = () => { more = true; draw(); }; }
    for (const f of few ? dirs : []) { const b = el('button', 'dir', list); b.innerHTML = DIR; el('span', '', b).textContent = f.name; if (f.n) el('small', '', b).textContent = f.n; b.onclick = () => visit(here.src, f.ref); }
  }
  const files = (here ? here.found || here.files : up), shown = here?.found ? files : files.filter(f => hit(f.name));
  for (const f of shown) { const b = el('button', 'file ' + f.state, list); if (f === Q[at]) b.setAttribute('aria-current', 'true'); const s = el('span', '', b), w = new Date(f.when || NaN); s.textContent = f.name; if (+w) { const t = el('time', '', s); t.dateTime = f.when; t.textContent = dated(w); t.title = T('Last modified {0}', day(w, { dateStyle: 'full' }) + ', ' + clock(w)); } if (f.state === 'failed' || f.state === 'local') el('small', '', b).textContent = T(f.state === 'failed' ? 'Not saved' : 'Edited'); else if (f.state === 'saved') el('small', '', b).textContent = T('Saved'); b.onclick = () => { Q = here ? shown : up; if (small.matches) side.hidden = true; go(Q.indexOf(f)); }; }
  if (here && !here.busy && !shown.length && !here.folders.some(f => hit(f.name))) el('p', '', list).textContent = T(q.length ? 'Nothing here matches.' : 'No PDF, PNG or JPG files in this folder.');
  if (here?.more && !here.found) { const b = el('button', 'more', list); b.textContent = T('Show more files'); b.onclick = async () => { const p = here, r = await p.src.list(p.ref, p.files.length).catch(e => toast(T(e.message), 1)); if (r && here === p) { p.files.push(...r.files); p.more = r.more; draw(); } }; }
  plus?.more(list, q);
  list.scrollTop = top;
}
$('#unlock').onclick = () => go(at);
$('#find').oninput = e => { if (here) { here.q = e.target.value; here.found = null; } draw(); plus?.typing(e.target.value); };
$('#find').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); plus?.find(); } };

// ---- renaming and moving ----
async function ready(it) { if (ed) await finish(); if (it.dirty) await saveItem(it); if (it.saving) await it.saving; if (it.dirty) throw new Error(T('The last edit isn’t saved yet.')); }
function rename() { const i = $('#name'); if (!item) return; if (item.src) { i.readOnly = false; renaming = item; } i.focus(); i.select(); }
async function renameTo(it, text) {
  const ext = (EXT.exec(it.name) || [''])[0], old = it.name, name = text.trim().replace(/\s+/g, ' ') + ext; if (!text.trim() || name === old) return title(it);
  if (!it.src.anyName && /[\\/:*?"<>|]/.test(name)) { title(it); return toast(T('File names can’t contain {0}', '\\ / : * ? " < > |'), 1); }
  const set = async (n, undo) => { try { await ready(it); setState(it, 'renaming'); const late = await it.src.rename(it, n); setState(it, ''); if (item === it) title(it); draw(); toast(late ? plus.slow : T(undo ? 'Renamed' : 'Name changed back'), 0, 6000, undo && !late ? T('Undo') : '', () => set(old)); } catch (e) { setState(it, ''); if (item === it) title(it); if (!e.quiet) toast(T('Not renamed.') + ' ' + T(e.message), 1); } };
  return set(name, 1);
}
$('#name').addEventListener('pointerdown', () => { if (item?.src && !renaming) { $('#name').readOnly = false; renaming = item; } });
$('#name').addEventListener('blur', e => { const it = renaming; renaming = null; if (it) { e.target.readOnly = true; renameTo(it, e.target.value); } });
$('#name').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } else if (e.key === 'Escape') { e.stopPropagation(); if (item) title(item); e.target.blur(); } });
const recent = (src, add) => { let a = []; try { a = JSON.parse(localStorage.getItem('to-' + src.id) || '[]'); if (add !== undefined) { a = [add, ...a.filter(x => x !== add)].slice(0, 6); localStorage.setItem('to-' + src.id, JSON.stringify(a)); } } catch {} return a; };
async function mover() {
  const it = item; if (!it) return; if (!it.src?.move) return toast(T('Open this file from a folder to move it.'), 1); if (ed) await finish();
  const d = $('#mover'), box = $('#tos'), inp = $('#to'), src = it.src, now = src.home(it); let all = null, sel = 0, shown = []; inp.value = ''; box.textContent = ''; el('p', '', box).textContent = T('Getting folders'); d.showModal(); inp.focus();
  const pick = f => { d.close(); moveTo(it, f); };
  const list = () => {
    const q = inp.value.toLowerCase().split(/\s+/).filter(Boolean), r = recent(src); box.textContent = '';
    shown = all.filter(f => f.ref !== now && q.every(t => (f.path + ' / ' + f.name).toLowerCase().includes(t))).sort((a, b) => { const i = r.indexOf(a.ref), j = r.indexOf(b.ref); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j) || a.deep - b.deep || a.name.localeCompare(b.name, undefined, { numeric: true }); }).slice(0, 80); sel = Math.min(sel, Math.max(0, shown.length - 1));
    shown.forEach((f, i) => { const b = el('button', '', box); b.type = 'button'; b.id = 'to' + i; b.tabIndex = -1; b.setAttribute('role', 'option'); b.setAttribute('aria-selected', i === sel); b.textContent = f.name; el('small', '', b).textContent = (r.includes(f.ref) ? T('Recent') + (f.path ? ', ' : '') : '') + f.path; b.onclick = () => pick(f); }); inp.setAttribute('aria-activedescendant', shown.length ? 'to' + sel : '');
    if (!shown.length) el('p', '', box).textContent = T('No folder matches.'); $('#to' + sel)?.scrollIntoView({ block: 'nearest' });
  };
  inp.oninput = () => { sel = 0; if (all) list(); }; inp.onkeydown = e => { const k = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (k && shown.length) { e.preventDefault(); sel = (sel + k + shown.length) % shown.length; list(); } else if (e.key === 'Enter') { e.preventDefault(); if (shown[sel]) pick(shown[sel]); } };
  try { all = await src.folders(); if (d.open) list(); } catch (e) { d.close(); if (!e.quiet) toast(T(e.message), 1); }
}
async function moveTo(it, f) {
  const src = it.src, was = src.home(it), n = Q.indexOf(it); toast(T('Moving to {0}', f.name), 0, 6e4);
  try {
    await ready(it); const late = await src.move(it, f.ref); recent(src, f.ref);
    for (const a of new Set([Q, here?.files, here?.found])) { const i = a ? a.indexOf(it) : -1; if (i >= 0) a.splice(i, 1); }
    if (item === it) { item = null; at = -1; if (Q.length) await go(Math.min(n, Q.length - 1)); else { seen?.disconnect(); root.textContent = ''; pgs = []; $('#name').value = ''; $('#status').hidden = true; $('#empty').hidden = false; $('#empty p').textContent = T('That was the last file here.'); $('#unlock').hidden = true; } } else at = Q.indexOf(item);
    draw(); toast(late ? plus.slow : T('Moved to {0}', f.name), 0, 8000, late ? '' : T('Undo'), async () => { try { await src.move(it, was); if (here?.src === src && here.ref === was) { here.files.push(it); here.files.sort(order); } Q = here?.files.includes(it) ? here.files : [it]; await go(Q.indexOf(it)); toast(T('Moved back')); } catch (e) { toast(T('Not moved back.') + ' ' + T(e.message), 1); } });
  } catch (e) { draw(); if (!e.quiet) toast(T('Not moved.') + ' ' + T(e.message), 1); }
}

// ---- printing: a 4x6 inch, 300 dpi label unless the original size is chosen ----
const printPdf = act.print, paper = $('#paper'); try { paper.value = localStorage.getItem('paper') || 'label'; } catch {} if (!paper.value) paper.value = 'label';
paper.onchange = () => { try { localStorage.setItem('paper', paper.value); } catch {} };
async function print() {
  if (!item) return; if (paper.value !== 'label' || (touch && navigator.canShare)) return printPdf(); if (ed) await finish(); const it = item, n = pgs.length; toast(T('Getting the pages ready'), 0, 6e4);
  try {
    $('#pf')?.remove(); const f = el('iframe', '', document.body); f.id = 'pf'; f.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0'; const d = f.contentDocument; d.title = it.name.replace(EXT, '');
    const s = d.createElement('style'); s.textContent = '@page{size:4in 6in;margin:0}html,body{margin:0;padding:0;background:#fff}img{display:block;width:4in;height:6in;image-rendering:crisp-edges;break-after:page}img:last-child{break-after:auto}'; d.head.append(s);
    for (let i = 0; i < n; i++) { const m = d.createElement('img'); m.src = URL.createObjectURL(new Blob([await callDoc(it.id, 'label', i)], { type: 'image/png' })); d.body.append(m); await m.decode(); URL.revokeObjectURL(m.src); }
    $('#toast').hidden = true; f.contentWindow.focus(); f.contentWindow.print();
  } catch (e) { toast(T('This couldn’t be printed: {0}', T(e.message)), 1); }
}

addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]') || $('#app').hidden) return;
  if (e.key === 'F2') { e.preventDefault(); if (ed) finish().then(rename); else rename(); } else if ((e.ctrlKey || e.metaKey) && e.altKey && e.code === 'KeyM') { e.preventDefault(); mover(); }
});
Object.assign(act, { print, move: mover,
  files: () => { side.hidden = !side.hidden; draw(); }, hide: () => side.hidden = true, folder: pickFolder, star: togglePin, restore, prev: () => turn(-1), next: () => turn(1),
  sort: () => { try { localStorage.setItem('sort', sortBy() === 'name' ? 'new' : 'name'); } catch {} if (here) visit(here.src, here.ref, 1); },
  all: async () => { for (const x of up.filter(x => x.dirty)) { await download(x); await new Promise(r => setTimeout(r, 400)); } draw(); }
});
document.querySelectorAll('[data-pc]').forEach(b => b.hidden = !canPin);
new ResizeObserver(() => { if (stage.clientWidth !== lw) { lw = stage.clientWidth; if (fit && pgs.length) doFit(); } }).observe(stage);
pins();
window.launchQueue?.setConsumer(async l => { if (l.files?.length) addFiles(await Promise.all(l.files.map(f => f.getFile()))); });
$('#lang').value = page.lang; $('#lang').onchange = e => setLang(e.target.value);
plus?.start();
