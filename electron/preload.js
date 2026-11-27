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
  llms: () => inv('st:llms'), llmGet: id => inv('st:llmGet', id), onLlmGet: cb => ipcRenderer.on('st:llmProgress', (e, d) => cb(d)),
  llm: o => inv('st:llm', o), llmCancel: () => inv('st:llmCancel'), onLlm: cb => ipcRenderer.on('st:llmStatus', (e, d) => cb(d)),
  keyGet: () => inv('st:keyGet'), keySet: k => inv('st:keySet', k),
  exportEdit: o => inv('st:exportEdit', o),
  exportMedia: o => inv('st:exportMedia', o), onX: cb => ipcRenderer.on('st:xprogress', (e, d) => cb(d)),
  pathFor: f => { try { return webUtils.getPathForFile(f); } catch (e) { return ''; } },
  fileUrl: p => require('url').pathToFileURL(p).href,
  proxy: f => inv('st:proxy', f), onP: cb => ipcRenderer.on('st:pprogress', (e, d) => cb(d)),
});
