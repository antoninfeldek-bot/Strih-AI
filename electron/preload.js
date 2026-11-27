// Most mezi stránkou a hlavním procesem
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const inv = (ch, ...a) => ipcRenderer.invoke(ch, ...a);
contextBridge.exposeInMainWorld('st', {
  info: () => inv('st:info'),
  open: () => inv('st:open'), probe: f => inv('st:probe', f), exists: f => inv('st:exists', f), relink: n => inv('st:relink', n),
  readProject: f => inv('st:readProject', f), saveProject: o => inv('st:saveProject', o), saveText: o => inv('st:saveText', o),
  autosave: d => inv('st:autosave', d), autoload: () => inv('st:autoload'), show: f => inv('st:show', f),
  wave: f => inv('st:wave', f),
  models: () => inv('st:models'), modelGet: id => inv('st:modelGet', id), onModel: cb => ipcRenderer.on('st:modelProgress', (e, d) => cb(d)),
  transcribe: o => inv('st:transcribe', o), cancel: () => inv('st:cancel'), onT: cb => ipcRenderer.on('st:tprogress', (e, d) => cb(d)),
  exportMedia: o => inv('st:exportMedia', o), onX: cb => ipcRenderer.on('st:xprogress', (e, d) => cb(d)),
  pathFor: f => { try { return webUtils.getPathForFile(f); } catch (e) { return ''; } },
  fileUrl: p => 'file://' + (p.startsWith('/') ? '' : '/') + p.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/').replace(/^\/([A-Za-z])%3A/, '/$1:'),
});
