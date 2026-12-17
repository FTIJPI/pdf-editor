// Optional Google Drive for anyone's own copy. AGPL-3.0-or-later. Loaded only when the server has a Google client ID.
// The browser talks to Google directly. The editor can reach only the files a person picks (the drive.file permission).
'use strict';
const GOOGLE = { id: page.dataset.gid, key: page.dataset.gkey, api: 'https://www.googleapis.com/', scope: 'https://www.googleapis.com/auth/drive.file', token: '', until: 0 }, META = 'id,name,mimeType,modifiedTime,headRevisionId';
const bring = src => new Promise((ok, no) => { const s = el('script', '', document.head); s.onload = ok; s.onerror = () => { s.remove(); no(new Error('Google Drive didn’t answer. Try again.')); }; s.src = src; });
let google; const ready2 = () => google ||= Promise.all([bring('https://accounts.google.com/gsi/client'), bring('https://apis.google.com/js/api.js').then(() => new Promise(ok => gapi.load('picker', ok)))]).catch(e => { google = null; throw e; });
async function access() { // a Google sign-in lasts an hour; a new one needs a click, or the browser blocks its window
  if (GOOGLE.token && Date.now() < GOOGLE.until) return GOOGLE.token; const no = () => new Error('Sign in to Google to continue.');
  if (GOOGLE.until && navigator.userActivation && !navigator.userActivation.isActive) throw no(); await ready2();
  return new Promise((ok, fail) => window.google.accounts.oauth2.initTokenClient({ client_id: GOOGLE.id, scope: GOOGLE.scope, error_callback: () => fail(no()),
    callback: r => { if (!r.access_token) return fail(no()); GOOGLE.token = r.access_token; GOOGLE.until = Date.now() + (r.expires_in - 60) * 1000; ok(GOOGLE.token); } }).requestAccessToken({ prompt: '' }));
}
async function ask4(path, opt = {}) {
  const r = await fetch(GOOGLE.api + path + (path.includes('?') ? '&' : '?') + 'supportsAllDrives=true', { ...opt, headers: { ...opt.headers, authorization: 'Bearer ' + await access() } }).catch(e => { throw e.message === 'Sign in to Google to continue.' ? e : new Error('Google Drive didn’t answer. Try again.'); });
  if (r.status === 401) { GOOGLE.token = ''; throw new Error('Sign in to Google to continue.'); } if (!r.ok) throw new Error('Google Drive didn’t answer. Try again.'); return r;
}
const gdrive = {
  id: 'gdrive', anyName: true,
  item(f) { return keep('gdrive/' + f.id, { name: f.name, kind: f.mimeType === 'application/pdf' ? 'pdf' : f.mimeType === 'image/png' ? 'png' : 'jpeg', ref: f.id, when: f.modifiedTime || '', src: this }); },
  async read(it) { const m = await (await ask4('drive/v3/files/' + it.ref + '?fields=' + META)).json(), b = new Uint8Array(await (await ask4('drive/v3/files/' + it.ref + '?alt=media')).arrayBuffer()); it.rev = m.headRevisionId; it.when = m.modifiedTime; it.edited = !!await kept('orig', o => o.getKey(it.key)); it.first = it.edited ? null : b.slice(); return b; },
  async write(it, b) {
    const now = await (await ask4('drive/v3/files/' + it.ref + '?fields=' + META)).json(); if (now.headRevisionId !== it.rev) { const e = new Error('Another app changed this file.'); e.conflict = true; throw e; }
    if (it.first) { await kept('orig', o => o.put({ id: it.key, at: Date.now(), b: it.first.buffer }), true); it.first = null; }
    const m = await (await ask4('upload/drive/v3/files/' + it.ref + '?uploadType=media&fields=' + META, { method: 'PATCH', headers: { 'content-type': MIME[it.kind] }, body: b })).json(); it.rev = m.headRevisionId; it.when = m.modifiedTime; it.edited = true; it.note = 'Saved'; it.place = 'Google Drive';
  },
  async rename(it, name) { const m = await (await ask4('drive/v3/files/' + it.ref + '?fields=' + META, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })).json(); it.name = m.name; },
  async original(it) { const o = await kept('orig', s => s.get(it.key)); if (!o) throw new Error('The original is no longer stored on this device.'); return new Uint8Array(o.b); }
};
async function pickDrive() {
  let t; try { t = await access(); } catch (e) { return toast(T(e.message), 1); } const P = window.google.picker, view = new P.DocsView().setIncludeFolders(true).setMimeTypes(Object.values(MIME).join());
  new P.PickerBuilder().setAppId(GOOGLE.id.split('-')[0]).setOAuthToken(t).setDeveloperKey(GOOGLE.key).setOrigin(location.origin).setLocale(page.lang).enableFeature(P.Feature.MULTISELECT_ENABLED).enableFeature(P.Feature.SUPPORT_DRIVES).addView(view).setCallback(r => {
    if (r.action !== P.Action.PICKED) return; const got = r.docs.map(d => gdrive.item({ id: d.id, name: d.name, mimeType: d.mimeType, modifiedTime: d.lastEditedUtc ? new Date(d.lastEditedUtc).toISOString() : '' }));
    for (const it of got) if (!up.includes(it)) up.push(it); here = null; Q = up; enter(); side.hidden = small.matches || up.length < 2; draw(); go(up.indexOf(got[0]));
  }).build().setVisible(true);
}
document.querySelector('.cta').insertAdjacentHTML('beforeend', '<button class="b alt" data-do="gdrive" translate="no">Google Drive</button>');
document.querySelector('.src .x').insertAdjacentHTML('beforebegin', '<button class="b" data-do="gdrive" translate="no">Drive</button>');
Object.assign(act, { gdrive: pickDrive });
window.plus = { name: 'Google Drive', open() {}, find() {}, drawn() {}, more() {}, typing() {}, start() {} };
