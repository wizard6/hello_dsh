/**
 * Dockable toolbox window owned by the desktop shell.
 *
 * The UI is a local HTML document (`dist/renderer/toolbox.html`), not a page
 * from the harness web host. Loading the host URL used to race the SPA
 * fallback (same pathname before `desktop-toolbox` mounts), Chromium's HTTP
 * cache, and about:blank retries — leaving a chrome-less blank HWND.
 *
 * API traffic goes through the preload bridge (`window.dshToolbox`) → main
 * process → `net.fetch` against the live host. The current conversation
 * session id is read from the main window's localStorage by the main process.
 *
 * @module dsh-desktop/main/toolbox-window
 */
import { BrowserWindow, screen, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export interface ToolboxWindowControllerOptions {
  /** The sandboxed preload (title bar + toolbox IPC bridge). */
  preloadPath: string
  /** Canvas color matching the host theme. */
  shellBackground: () => string
  /** App icon path. */
  iconPath: string
  /** The main window the toolbox snaps to. */
  getMain: () => BrowserWindow | null
}

export interface ToolboxWindowController {
  toggle(): void
  open(): void
  close(): void
}

/** Resolve the shell-owned toolbox document next to the compiled main process. */
export function resolveToolboxPagePath(fromUrl = import.meta.url): string {
  return path.join(path.dirname(fileURLToPath(fromUrl)), '..', 'renderer', 'toolbox.html')
}

/**
 * Create the toolbox window controller.
 * @param options - see {@link ToolboxWindowControllerOptions}.
 */
export function createToolboxWindowController(options: ToolboxWindowControllerOptions): ToolboxWindowController {
  let win: BrowserWindow | null = null
  let attached = false

  function snap(): void {
    const main = options.getMain()
    if (main === null || win === null || win.isDestroyed()) return
    const bounds = main.getBounds()
    const width = Math.min(440, Math.max(320, Math.round(bounds.width * 0.28)))
    const height = Math.max(360, bounds.height)
    const display = screen.getDisplayMatching(bounds).workArea
    const rightRoom = (display.x + display.width) - (bounds.x + bounds.width)
    const leftRoom = bounds.x - display.x
    const snapLeft = rightRoom < width + 8 && leftRoom > rightRoom
    const x = snapLeft
      ? Math.max(display.x, bounds.x - width - 8)
      : Math.min(bounds.x + bounds.width + 8, display.x + display.width - width)
    win.setBounds({ x, y: bounds.y, width, height })
  }

  function attachFollow(): void {
    if (attached) return
    attached = true
    const main = options.getMain()
    if (main === null) return
    main.on('move', snap)
    main.on('resize', snap)
    main.on('hide', () => {
      if (win !== null && !win.isDestroyed()) win.hide()
    })
  }

  function showLoadError(detail: string): void {
    if (win === null || win.isDestroyed()) return
    const bg = options.shellBackground()
    const fg = bg === '#f4f6f9' ? '#1a1f27' : '#e8eaed'
    const safe = detail.replace(/[<>&]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[ch] ?? ch))
    const html = `<!doctype html><html><body data-dsh-toolbox="1" style="margin:0;padding:24px;font:14px/1.5 system-ui;background:${bg};color:${fg}">
<h1 style="font-size:16px;margin:0 0 8px">工具箱未能加载</h1>
<p style="margin:0;opacity:.85">${safe}</p>
</body></html>`
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).then(
      () => {
        if (win !== null && !win.isDestroyed()) {
          snap()
          win.show()
        }
      },
      () => {
        if (win !== null && !win.isDestroyed()) win.show()
      },
    )
  }

  function open(): void {
    attachFollow()
    if (win !== null && !win.isDestroyed()) {
      win.show()
      win.focus()
      snap()
      return
    }

    const pagePath = resolveToolboxPagePath()
    win = new BrowserWindow({
      width: 400,
      height: 900,
      minWidth: 300,
      minHeight: 360,
      title: '工具箱',
      frame: false,
      backgroundColor: options.shellBackground(),
      show: false,
      autoHideMenuBar: true,
      icon: options.iconPath,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        preload: options.preloadPath,
        backgroundThrottling: false,
      },
    })

    win.on('closed', () => { win = null })
    win.webContents.setWindowOpenHandler(({ url: target }) => {
      if (target.startsWith('http://') || target.startsWith('https://')) void shell.openExternal(target)
      return { action: 'deny' }
    })
    win.webContents.on('did-fail-load', (_event, _code, desc, _url, isMainFrame) => {
      if (!isMainFrame || win === null || win.isDestroyed()) return
      showLoadError(desc)
    })

    if (!fs.existsSync(pagePath)) {
      showLoadError(`缺少工具箱页面文件：${pagePath}`)
      return
    }
    void win.loadFile(pagePath).then(
      () => {
        if (win === null || win.isDestroyed()) return
        snap()
        win.show()
        win.focus()
      },
      (error: unknown) => {
        showLoadError(String(error))
        if (win !== null && !win.isDestroyed()) {
          snap()
          win.show()
        }
      },
    )
    snap()
  }

  function close(): void {
    if (win !== null && !win.isDestroyed()) win.close()
  }

  return {
    open,
    toggle: () => {
      if (win !== null && !win.isDestroyed() && win.isVisible()) close()
      else open()
    },
    close,
  }
}
