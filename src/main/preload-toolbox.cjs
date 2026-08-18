/**
 * Preload for the shell-owned toolbox window only.
 *
 * Must not be used on the main web UI: exposing a bridge there is unnecessary
 * and a throw would abort the shared title-bar script, leaving a blank HWND.
 * Expose before requiring the title-bar preload so page scripts can see
 * `window.dshToolbox` as soon as they run.
 * @module dsh-desktop/main/preload-toolbox
 */
'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('dshToolbox', {
  request: (payload) => ipcRenderer.invoke('dsh-toolbox-request', payload),
  getSessionId: () => ipcRenderer.invoke('dsh-toolbox-session-id'),
})

require('./preload.cjs')
