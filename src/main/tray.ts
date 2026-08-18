/**
 * Tray lifecycle: icon, tooltip, and the shell's menu. The tray is the
 * desktop-native surface the web UI cannot own, so it lives in the shell;
 * its actions (show, open in browser, restart, quit) drive the window and
 * the supervisor.
 * @module dsh-desktop/main/tray
 */
import { Tray, Menu, nativeImage } from 'electron'
import fs from 'node:fs'

export interface TrayActions {
  onShow: () => void
  onOpenInBrowser: () => void
  onToggleFullscreen: () => void
  onToggleToolbox: () => void
  onRestart: () => void
  onQuit: () => void
}

/** Create the tray; the caller keeps the returned Tray alive. */
export function createTray(iconPath: string, actions: TrayActions): Tray {
  const image = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty()
  const tray = new Tray(image)
  tray.setToolTip('DeepSeek Harness Desktop')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示主窗口', click: actions.onShow },
      { label: '在浏览器中打开', click: actions.onOpenInBrowser },
      { label: '工具箱', click: actions.onToggleToolbox },
      { type: 'separator' },
      { label: '全屏  F11', click: actions.onToggleFullscreen },
      { type: 'separator' },
      { label: '重启', click: actions.onRestart },
      { label: '退出', click: actions.onQuit },
    ]),
  )
  tray.on('double-click', actions.onShow)
  return tray
}
