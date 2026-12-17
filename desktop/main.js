// PDF Editor for the desktop. AGPL-3.0-or-later. Serves the same page as the website from inside the app, and works offline.
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, shell } from 'electron';
import fs from 'node:fs/promises'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
import { serve, desktop } from './app/worker.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), HOME = 'app://editor/', KINDS = /\.(pdf|png|jpe?g)$/i, LANGS = ['en', 'es', 'pt', 'fr', 'de', 'id', 'ru', 'ar', 'hi', 'zh', 'ja'];
if (process.env.PDF_EDITOR_DATA) app.setPath('userData', process.env.PDF_EDITOR_DATA); // the tests use a folder of their own
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();

// ---- which files the page may touch: only what the person opened, and what is inside folders they chose ----
const files = new Set(), roots = new Set(), SET = () => path.join(app.getPath('userData'), 'settings.json'); let settings = {};
const save = () => fs.writeFile(SET(), JSON.stringify({ ...settings, roots: [...roots] })).catch(() => {});
const inside = (p, r) => { const x = path.relative(r, p); return x === '' || (!x.startsWith('..') && !path.isAbsolute(x)); };
const may = p => { p = path.resolve(String(p)); if (files.has(p) || [...roots].some(r => inside(p, r))) return p; throw new Error('Open this file or its folder again.'); };
const about = async p => { const s = await fs.stat(p); return { path: p, name: path.basename(p), mtime: s.mtimeMs }; };
const grant = async list => { const out = []; for (const x of list) { const p = path.resolve(x); if (!KINDS.test(p)) continue; try { if (!(await fs.stat(p)).isFile()) continue; files.add(p); out.push(await about(p)); } catch {} } return out; };
const say = e => ({ EBUSY: 'Another app has this file open. Close it there, then try again.', EPERM: 'This file or folder is read-only, or another app has it open.', EACCES: 'This file or folder is read-only, or another app has it open.', EROFS: 'This disk is read-only.', ENOSPC: 'The disk is full.', ENOENT: 'This file was moved or deleted.' })[e.code] || e.message;
const on = (name, f) => ipcMain.handle(name, async (e, ...a) => { if (!e.senderFrame?.url.startsWith(HOME)) return { error: 'Not allowed' }; try { return await f(...a); } catch (x) { return { error: say(x), conflict: x.conflict }; } });

let win = null, ready = false, sure = false, queue = []; const jobs = new Map();
on('pick', async () => { const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'PDF, PNG, JPG', extensions: ['pdf', 'png', 'jpg', 'jpeg'] }] }); return grant(r.filePaths); });
on('pickFolder', async () => { const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] }); if (!r.filePaths[0]) return ''; const p = path.resolve(r.filePaths[0]); roots.add(p); save(); return p; });
on('dropped', grant);
on('list', async p => {
  p = may(p); const folders = [], out = [];
  for (const d of await fs.readdir(p, { withFileTypes: true })) { if (d.name.startsWith('.')) continue; const f = path.join(p, d.name); if (d.isDirectory()) folders.push({ path: f, name: d.name }); else if (d.isFile() && KINDS.test(d.name)) try { out.push(await about(f)); } catch {} }
  return { folders: folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), files: out };
});
on('tree', async r => {
  r = may(r); const out = [{ path: r, name: path.basename(r) || r, up: '', deep: 0 }];
  for (let i = 0; i < out.length && out.length < 600; i++) { const p = out[i]; if (p.deep > 5) continue; for (const d of await fs.readdir(p.path, { withFileTypes: true }).catch(() => [])) if (d.isDirectory() && !d.name.startsWith('.')) out.push({ path: path.join(p.path, d.name), name: d.name, up: p.up ? p.up + ' / ' + p.name : p.name, deep: p.deep + 1 }); }
  return out;
});
on('read', async p => { p = may(p); const bytes = await fs.readFile(p); return { bytes: new Uint8Array(bytes), mtime: (await fs.stat(p)).mtimeMs }; });
on('write', async (p, bytes, seen) => { // a full copy goes beside the file first, then into the same file, so a crash can't lose it and Drive or Dropbox still see the same file
  p = may(p); const s = await fs.stat(p); if (Math.abs(s.mtimeMs - seen) > 2) throw Object.assign(new Error('Another app changed this file.'), { conflict: true });
  const t = path.join(path.dirname(p), '.' + path.basename(p) + '.' + crypto.randomUUID().slice(0, 8) + '.tmp');
  const put = async (to, how) => { const h = await fs.open(to, how, s.mode); try { if (how === 'r+') half = true; await h.writeFile(bytes); await h.truncate(bytes.length); await h.sync(); } finally { await h.close(); } }; let half = false;
  try { await put(t, 'w'); await put(p, 'r+'); } catch (e) { if (half) throw new Error('Saving stopped halfway. A full copy is beside the file: ' + path.basename(t)); await fs.rm(t, { force: true }).catch(() => {}); throw e; }
  await fs.rm(t, { force: true }).catch(() => {});
  return { mtime: (await fs.stat(p)).mtimeMs };
});
on('move', async (a, b) => {
  a = may(a); b = path.resolve(String(b)); if (path.dirname(a) !== path.dirname(b)) may(path.dirname(b)); if (!KINDS.test(b)) throw new Error('This name can’t be used.');
  const there = await fs.stat(b).catch(() => null), me = await fs.stat(a); if (there && !(there.ino === me.ino && there.dev === me.dev)) throw new Error('“' + path.basename(b) + '” already exists in that folder.');
  try { await fs.rename(a, b); } catch (e) { if (e.code !== 'EXDEV') throw e; await fs.copyFile(a, b, 1); await fs.rm(a); }
  if (files.delete(a)) files.add(b); return about(b);
});
on('print', async (pages, name) => { // pages are pictures at 300 dpi with their size in points
  const id = crypto.randomUUID(), w = new BrowserWindow({ show: false, parent: win, webPreferences: { sandbox: true } }); jobs.set(id, pages); w.webContents.on('page-title-updated', e => e.preventDefault()); w.setTitle(String(name));
  try {
    await w.loadURL(HOME + 'print/' + id); const p = pages[0], size = { width: Math.round(p.w / 72 * 25400), height: Math.round(p.h / 72 * 25400) };
    if (process.env.PDF_EDITOR_PRINT_TO) { await fs.writeFile(process.env.PDF_EDITOR_PRINT_TO, await w.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true })); return {}; }
    const why = await new Promise(ok => w.webContents.print({ silent: false, printBackground: true, margins: { marginType: 'none' }, pageSize: size, scaleFactor: 100 }, (done, r) => ok(done ? '' : r))); return why && !/cancel/i.test(why) ? { error: why } : {};
  } finally { jobs.delete(id); w.destroy(); }
});

// ---- the page ----
const TYPES = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };
async function answer(req) {
  const u = new URL(req.url), lib = /^\/lib\/([\w.-]+)$/.exec(u.pathname), job = /^\/print\/([\w-]+)(?:\/(\d+))?$/.exec(u.pathname);
  if (u.host !== 'editor') return new Response('', { status: 404 });
  if (lib) return new Response(await fs.readFile(path.join(here, 'app', 'lib', lib[1])), { headers: { 'content-type': TYPES[path.extname(lib[1])] || 'application/octet-stream' } });
  if (job) {
    const p = jobs.get(job[1]); if (!p) return new Response('', { status: 404 }); if (job[2]) return new Response(p[+job[2]].png, { headers: { 'content-type': 'image/png' } });
    return new Response('<!doctype html><meta charset="utf-8"><style>@page{size:' + p[0].w + 'pt ' + p[0].h + 'pt;margin:0}body{margin:0}img{display:block;width:' + p[0].w + 'pt;height:' + p[0].h + 'pt;object-fit:contain;break-after:page}img:last-child{break-after:auto}</style>' + p.map((x, i) => '<img src="/print/' + job[1] + '/' + i + '">').join(''), { headers: { 'content-type': 'text/html', 'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'" } });
  }
  return serve(new Request('https://editor' + u.pathname, { headers: { 'accept-language': 'en' } }), {}, { hidden: true, script: '/desktop.js', files: { '/desktop.js': [desktop, 'text/javascript'] } });
}
const lang = () => LANGS.includes(settings.lang) ? settings.lang : LANGS.find(l => app.getLocale().toLowerCase().startsWith(l)) || 'en', start = () => HOME + (lang() === 'en' ? '' : lang() + '/');
const web = u => { if (/^https:\/\//.test(u)) shell.openExternal(u); };
function hand() { if (ready && win && queue.length) { const q = queue; queue = []; grant(q).then(l => l.length && win.webContents.send('open', l)); if (win.isMinimized()) win.restore(); win.focus(); } }
const fromArgs = a => a.slice(1).filter(x => !x.startsWith('-') && KINDS.test(x));

function open() {
  const b = settings.size || {}; win = new BrowserWindow({ width: b.width || 1280, height: b.height || 860, minWidth: 380, minHeight: 480, backgroundColor: '#dce5e8', autoHideMenuBar: true, show: false, webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, additionalArguments: ['--app-version=' + app.getVersion()] } });
  win.once('ready-to-show', () => win.show()); ready = false; sure = false;
  const c = win.webContents; c.setWindowOpenHandler(({ url }) => { web(url); return { action: 'deny' }; });
  c.on('will-navigate', (e, url) => { if (url === HOME || LANGS.some(l => url === HOME + l + '/')) return; e.preventDefault(); web(url.startsWith(HOME) ? 'https://pdfeditor.nvliquidation.com/' + url.slice(HOME.length) : url); });
  c.on('did-navigate-in-page', (e, url) => { const l = new URL(url).pathname.split('/')[1] || 'en'; if (LANGS.includes(l)) { settings.lang = l; save(); } });
  win.on('close', e => { // edits still on their way to the disk are finished first
    if (!win.isMaximized() && !win.isFullScreen()) { const [width, height] = win.getSize(); settings.size = { width, height }; save(); }
    if (sure || !ready) return; e.preventDefault(); let done = false; const end = async left => {
      if (done) return; done = true; if (left.length) { const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Keep open', 'Close anyway'], defaultId: 0, cancelId: 0, message: 'Not everything is saved', detail: left.slice(0, 8).join('\n') }); if (r.response === 0) return; } sure = true; win.destroy();
    };
    ipcMain.removeAllListeners('closed'); ipcMain.once('closed', (x, left) => end(left)); c.send('closing'); setTimeout(() => end(['PDF Editor is still saving.']), 15000);
  });
  win.on('closed', () => { win = null; }); win.loadURL(start());
}
ipcMain.on('ready', () => { ready = true; hand(); });
app.on('second-instance', (e, argv, cwd) => { queue.push(...fromArgs(argv).map(p => path.resolve(cwd, p))); if (win) { win.show(); win.focus(); } hand(); });
app.on('open-file', (e, p) => { e.preventDefault(); queue.push(p); if (app.isReady() && !win) open(); hand(); });
app.on('window-all-closed', () => app.quit());
app.whenReady().then(async () => {
  settings = await fs.readFile(SET(), 'utf8').then(JSON.parse).catch(() => ({})); for (const r of settings.roots || []) roots.add(r); queue.push(...fromArgs(process.argv).map(p => path.resolve(p)));
  protocol.handle('app', r => answer(r).catch(() => new Response('', { status: 500 }))); session.defaultSession.setPermissionRequestHandler((c, what, ok) => ok(what === 'clipboard-sanitized-write'));
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (d, ok) => ok({ cancel: true })); // the page itself never goes online
  const go = c => () => win?.webContents.send('command', c);
  Menu.setApplicationMenu(process.platform !== 'darwin' ? null : Menu.buildFromTemplate([{ role: 'appMenu' }, { label: 'File', submenu: [{ label: 'Open…', accelerator: 'Cmd+O', click: go('open') }, { label: 'Open Folder…', click: go('folder') }, { type: 'separator' }, { label: 'Print…', accelerator: 'Cmd+P', click: go('print') }, { role: 'close' }] }, { role: 'editMenu' }, { role: 'windowMenu' }, { role: 'help', submenu: [{ label: 'Website', click: () => web('https://pdfeditor.nvliquidation.com/') }, { label: 'Check for Updates', click: () => web('https://github.com/FTIJPI/pdf-editor/releases') }] }]));
  open();
});
