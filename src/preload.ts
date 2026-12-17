import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge } from './shared'
const bridge: Bridge = {
  state: () => ipcRenderer.invoke('state'),
  head: (id) => ipcRenderer.invoke('head', id),
  patch: (id) => ipcRenderer.invoke('patch', id),
  log: (id) => ipcRenderer.invoke('log', id),
  act: (action) => ipcRenderer.invoke('act', action),
  subscribe: (cb) => {
    const listener = () => cb()
    ipcRenderer.on('changed', listener)
    return () => {
      ipcRenderer.off('changed', listener)
    }
  },
}
contextBridge.exposeInMainWorld('fanca', bridge)
