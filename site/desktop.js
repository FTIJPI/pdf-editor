// The desktop app's own file access. AGPL-3.0-or-later. Loaded only inside the app (see desktop/).
// Files open by their real path, and every edit saves back into the same file.
'use strict';
const D = window.desktop, sep = D.sep, dirOf = p => p.slice(0, p.lastIndexOf(sep)) || sep, nameOf = p => p.slice(p.lastIndexOf(sep) + 1), must = async r => { const j = await r; if (j?.error) { const e = new Error(j.error); e.conflict = j.conflict; throw e; } return j; };
const disk = {
  id: 'disk', root: '',
  item(f) { return keep('disk/' + f.path, { name: f.name, kind: kindOf(f.name), ref: f.path, when: new Date(f.mtime).toISOString(), src: this }); },
  async list(ref) { const j = await must(D.list(ref)); return { folders: j.folders.map(f => ({ ref: f.path, name: f.name })), files: j.files.map(f => this.item(f)).sort(order) }; },
  path(ref) { const p = []; for (let r = ref; ; r = dirOf(r)) { p.unshift({ ref: r, name: nameOf(r) || r }); if (r === this.root || r === dirOf(r)) return p; } },
  home: it => dirOf(it.ref),
  async read(it) { const j = await must(D.read(it.ref)); it.m = j.mtime; it.edited = !!await kept('orig', o => o.getKey(it.key)); it.first = it.edited ? null : j.bytes.slice(); return j.bytes; },
  async write(it, b) {
    if (it.first) { await kept('orig', o => o.put({ id: it.key, at: Date.now(), b: it.first.buffer }), true); it.first = null; }
    const j = await must(D.write(it.ref, b, it.m)); it.m = j.mtime; it.when = new Date(j.mtime).toISOString(); it.edited = true; it.note = 'Saved'; it.place = nameOf(dirOf(it.ref)) || it.ref;
  },
  async shift(it, to) { const was = it.key, j = await must(D.move(it.ref, to)); known.delete(was); it.ref = j.path; it.name = nameOf(j.path); it.key = 'disk/' + j.path; it.m = j.mtime; known.set(it.key, it); const o = await kept('orig', s => s.get(was)); if (o) { await kept('orig', s => s.put({ ...o, id: it.key }), true); await kept('orig', s => s.delete(was), true); } },
  rename(it, name) { return this.shift(it, dirOf(it.ref) + sep + name); },
  move(it, ref) { return this.shift(it, ref + (ref.endsWith(sep) ? '' : sep) + it.name); },
  async folders() { return (await must(D.tree(this.root))).map(f => ({ ref: f.path, name: f.name, path: f.up, deep: f.deep })); },
  async original(it) { const o = await kept('orig', s => s.get(it.key)); if (!o) throw new Error('The original is no longer stored on this device.'); return new Uint8Array(o.b); }
};
const loose = { ...disk, move: undefined }; // a file opened by itself has no folder tree to move around in
function openPaths(list) {
  if (!list.length) return; const got = list.map(f => known.get('disk/' + f.path) || loose.item(f)); for (const it of got) if (!up.includes(it)) up.push(it);
  here = null; Q = up; enter(); side.hidden = small.matches || up.length < 2; draw(); go(up.indexOf(got[0]));
}
async function openRoot(dir) { if (dir) { disk.root = dir; await visit(disk, dir); } }
async function printPages() {
  if (!item) return; if (ed) await finish(); const it = item, n = pgs.length, label = $('#paper').value === 'label'; toast(T('Getting the pages ready'), 0, 6e4);
  try { const pages = []; for (let i = 0; i < n; i++) pages.push(label ? { png: await callDoc(it.id, 'label', i), w: 288, h: 432 } : await callDoc(it.id, 'sheet', i)); $('#toast').hidden = true; await must(D.print(pages, it.name)); } catch (e) { toast(T('This couldn’t be printed: {0}', T(e.message)), 1); }
}
window.plus = {
  name: '', open: openRoot, find() {}, drawn() {}, more() {}, typing() {},
  start() {
    this.name = T('This computer'); Object.assign(act, { open: async () => openPaths(await D.pick()), folder: async () => openRoot(await D.pickFolder()), print: printPages });
    const web = addFiles; addFiles = async list => { const a = [...list], p = await D.dropped(a); if (p.length) openPaths(p); if (p.length < a.length) web(a.filter(f => !p.some(x => x.name === f.name))); };
    document.querySelector('#about .set').insertAdjacentHTML('beforebegin', '<p translate="no">PDF Editor ' + D.version + ' <a href="https://github.com/FTIJPI/pdf-editor/releases" target="_blank" rel="noopener">github.com/FTIJPI/pdf-editor/releases</a></p>');
    D.onCommand(c => act[c]?.()); D.onOpen(openPaths);
    D.onClosing(async () => { // save everything before the window goes away
      try { if (ed) await finish(); } catch {} const all = () => [...new Set([...up, ...known.values()])]; for (const it of all()) if (it.dirty && it.src) await saveItem(it); return all().filter(it => it.dirty).map(it => it.name);
    });
  }
};
