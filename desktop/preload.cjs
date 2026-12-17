// The only bridge between the page and the computer. Paths come from the person's own choices; main.js checks every one.
const { contextBridge, ipcRenderer: ipc, webUtils } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  sep: process.platform === 'win32' ? '\\' : '/', version: process.argv.find(a => a.startsWith('--app-version='))?.slice(14) || '',
  pick: () => ipc.invoke('pick'), pickFolder: () => ipc.invoke('pickFolder'), dropped: files => ipc.invoke('dropped', files.map(f => { try { return webUtils.getPathForFile(f); } catch { return ''; } }).filter(Boolean)),
  list: p => ipc.invoke('list', p), tree: p => ipc.invoke('tree', p), read: p => ipc.invoke('read', p), write: (p, b, m) => ipc.invoke('write', p, b, m), move: (a, b) => ipc.invoke('move', a, b), print: (pages, name) => ipc.invoke('print', pages, name),
  onOpen: f => { ipc.on('open', (e, l) => f(l)); ipc.send('ready'); }, onCommand: f => ipc.on('command', (e, c) => f(c)), onClosing: f => ipc.on('closing', async () => { let left = []; try { left = await f(); } catch { left = ['?']; } ipc.send('closed', left); })
});
