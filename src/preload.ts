import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Bridge, State } from './types'
const bridge: Bridge = {
  call: (a) => ipcRenderer.invoke('desktop', a),
  on(fn) {
    const handle = (_: unknown, s: State) => fn(s)
    ipcRenderer.on('update', handle)
    return () => ipcRenderer.removeListener('update', handle)
  },
  filePath: (file) => webUtils.getPathForFile(file),
}
contextBridge.exposeInMainWorld('desktop', bridge)
