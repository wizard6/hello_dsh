/**
 * dsh-desktop entry: the Electron shell over the official DeepSeek Harness web
 * UI. Responsibilities are deliberately thin and shell-only — the harness
 * stays a plain `dsh --profile web` process and the desktop capabilities come
 * from dsh plugins (see plugins/desktop):
 *
 *  1. single-instance lock;
 *  2. bridge listener for the desktop plugin family (loopback TCP, JSON lines);
 *  3. ensure the desktop plugin is installed into the web profile;
 *  4. spawn + supervise the dsh host (`--profile web --patch <overlay> --port 0`);
 *  5. a BrowserWindow pointed at the readiness URL;
 *  6. tray + native notifications fed by bridge frames.
 *
 * dsh's repository is never modified; everything here composes over the public
 * CLI surface.
 * @module dsh-desktop/main
 */
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBridgeServer, type BridgeFrame } from './bridge-server.js'
import { resolveDshCommand } from './dsh-command.js'
import { showNotification } from './notifications.js'
import { ensureDesktopPlugin } from './profile.js'
import { resolveShellTheme, resolveSettingsPath, type ShellThemeMode } from './shell-theme.js'
import { setSplashStatus, splashDataUrl } from './splash.js'
import { DshSupervisor } from './supervisor.js'
import { createToolboxWindowController } from './toolbox-window.js'
import { createTray } from './tray.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const iconPath = resolveResource('assets/icon.png')
// The frameless title bar is injected by this preload (CommonJS: sandboxed
// preloads cannot be ESM). It ships next to the compiled main process.
const preloadPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'preload.cjs')
const toolboxPreloadPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'preload-toolbox.cjs')

/**
 * Handle the window-control channel from the injected title bar. The target
 * window is resolved from the sender, so the handler is independent of the
 * module-level window handle.
 * @param event - the IPC event carrying the sender webContents.
 * @param action - 'minimize' | 'maximize' | 'close'.
 */
function handleWindowControl(event: Electron.IpcMainEvent, action: string): void {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win) return
  switch (action) {
    case 'minimize':
      win.minimize()
      break
    case 'maximize':
      // The maximize button toggles full screen (taskbar stays available).
      toggleFullscreen(win)
      break
    case 'close':
      // The shell's close-to-tray policy lives in the window's 'close' event.
      win.close()
      break
    default:
      log(`ignoring unknown window-control action: ${action}`)
  }
}

/**
 * Resolve a bundled resource: prefer the packaged resources dir, fall back to
 * the repository layout (dev mode). Works under electron-builder layouts,
 * manual green-folder packages, and source runs alike.
 * @param relative - path relative to the resource root (e.g. `config/desktop-overlay.yml`).
 */
function resolveResource(relative: string): string {
  const packagedPath = path.join(process.resourcesPath, relative)
  return fs.existsSync(packagedPath) ? packagedPath : path.join(repoRoot, relative)
}

const overlayPath = resolveResource('config/desktop-overlay.yml')
const pluginDir = resolveResource('plugins/desktop')

const closeToTray = process.env.DSH_DESKTOP_CLOSE_TO_TRAY !== '0'

let mainWindow: BrowserWindow | null = null
let toolboxWindow: ReturnType<typeof createToolboxWindowController> | null = null
let tray: ReturnType<typeof createTray> | null = null
let supervisor: DshSupervisor | null = null
let bridge: Awaited<ReturnType<typeof createBridgeServer>> | null = null
let quitting = false
// Set while a tray "重启" relaunch is in flight. Distinct from `quitting`
// because the close handler must let the window close (close-to-tray would
// preventDefault and abort the quit), while the before-quit teardown must
// still run (stop dsh host, close bridge) before app.exit relaunches.
let restarting = false
// Full-screen mode toggled by the maximize button or F11 (plain full screen,
// not kiosk — the Windows taskbar stays available). Escape exits it.
let fullscreen = false
let dshUrl: string | null = null
/** Latest Host/OS-resolved shell theme for splash, window canvas, and preload. */
let shellThemeMode: ShellThemeMode = 'dark'
let shellBackground = '#0f1115'

const log = (message: string): void => {
  console.log(`[dsh-desktop] ${message}`)
}

function refreshShellTheme(): void {
  const snap = resolveShellTheme()
  shellThemeMode = snap.mode
  shellBackground = snap.background
  log(`shell theme: preference=${snap.preference} mode=${snap.mode}`)
}

function broadcastShellTheme(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.setBackgroundColor(shellBackground)
      win.webContents.send('dsh-shell-theme', shellThemeMode)
    }
  }
}

/**
 * Re-resolve the shell theme when the Host settings document changes while the
 * app runs. The web UI's Appearance row persists `ui-theme.preference` to
 * settings.yaml; without this watcher the shell (and the docked toolbox window)
 * would keep the startup theme until the OS theme flips — e.g. a web UI forced
 * to light while the OS stays dark leaves the toolbox with dark cards.
 * Watches the parent directory because the settings provider writes atomically
 * (temp file + rename), which a file-path watcher can miss on Windows.
 */
function watchThemeSettings(): void {
  const settingsPath = resolveSettingsPath()
  const dir = path.dirname(settingsPath)
  const base = path.basename(settingsPath)
  let timer: NodeJS.Timeout | null = null
  const apply = (): void => {
    const before = shellThemeMode
    refreshShellTheme()
    if (before !== shellThemeMode) broadcastShellTheme()
  }
  const schedule = (): void => {
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      apply()
    }, 300)
  }
  try {
    fs.watch(dir, (_event, filename) => {
      if (filename === base || filename === null) schedule()
    })
  } catch (error) {
    log(`settings theme watcher failed: ${String(error)}`)
  }
}

function showWindow(): void {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

/**
 * Toggle plain full-screen mode. Unlike kiosk, the Windows taskbar stays
 * reachable (it reappears at the screen edge); the injected title bar stays
 * visible so the window controls remain usable. Escape, F11, the maximize
 * button, and the tray menu all toggle it.
 * @param win - the window to toggle (defaults to the main window).
 */
function toggleFullscreen(win: BrowserWindow | null = mainWindow): void {
  if (!win || win.isDestroyed()) return
  fullscreen = !win.isFullScreen()
  win.setFullScreen(fullscreen)
  log(fullscreen ? 'fullscreen enabled' : 'fullscreen disabled')
}

function openInBrowser(): void {
  if (dshUrl) void shell.openExternal(dshUrl)
}

/**
 * Restart the whole desktop session: schedule a relaunch, then quit. The
 * before-quit handler performs the graceful teardown (stop dsh host, close
 * bridge) and calls app.exit, after which Electron starts the new instance.
 */
function restartApp(): void {
  if (quitting || restarting) return
  restarting = true
  app.relaunch()
  app.quit()
}

function handleBridgeFrame(frame: BridgeFrame): void {
  switch (frame.type) {
    case 'notify':
      showNotification({
        title: String(frame.title ?? 'DeepSeek Harness'),
        body: typeof frame.body === 'string' ? frame.body : undefined,
        iconPath,
      })
      break
    case 'openMainWindow':
      showWindow()
      break
    case 'quit':
      app.quit()
      break
    case 'ready':
      log(`bridge ready (host pid ${String(frame.pid ?? '?')}, ${String(frame.hostVersion ?? '')})`)
      break
    case 'log':
      log(`[host] ${String(frame.level ?? 'info')}: ${String(frame.message ?? '')}`)
      break
    default:
      log(`ignoring unknown bridge frame: ${JSON.stringify(frame)}`)
  }
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'DeepSeek Harness Desktop',
    // Frameless: the injected title bar (preload.cjs) owns the window chrome,
    // styled as a frosted-glass bar that follows the web theme.
    frame: false,
    // Match the Host/OS theme canvas so the first paint is not Electron's
    // default white (visible as a flash before the data: splash loads).
    backgroundColor: shellBackground,
    // Defer show until the first paint is ready; showing an empty HWND flashes white.
    show: false,
    autoHideMenuBar: true,
    icon: iconPath,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: preloadPath,
    },
  })
  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show()
  })
  // Keep the injected title bar's maximize/restore glyph in sync.
  const sendMaximized = (): void => {
    if (!win.isDestroyed()) win.webContents.send('window-maximized', win.isMaximized())
  }
  win.on('maximize', sendMaximized)
  win.on('unmaximize', sendMaximized)
  // Hide the title bar while the web UI is fullscreen (its own chrome covers
  // the viewport then; a floating bar would overlap it).
  win.on('enter-full-screen', () => {
    if (!win.isDestroyed()) win.webContents.send('window-fullscreen', true)
  })
  win.on('leave-full-screen', () => {
    if (!win.isDestroyed()) win.webContents.send('window-fullscreen', false)
  })
  // Full-screen shortcuts: F11 toggles it, Escape exits it. Both are
  // handled here so the toggle works even when the injected title bar (and
  // its buttons) is hidden by full-screen mode.
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F11') {
      toggleFullscreen(win)
      event.preventDefault()
    } else if (input.key === 'Escape' && win.isFullScreen()) {
      toggleFullscreen(win)
      event.preventDefault()
    }
  })
  // Show a local splash while the dsh host boots (progress + spinner).
  win.loadURL(splashDataUrl(shellThemeMode))

  // Anything that would open a new window goes to the user's default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  win.on('close', (event) => {
    if (closeToTray && !quitting && !restarting) {
      event.preventDefault()
      win.hide()
    }
  })
  win.on('closed', () => {
    mainWindow = null
  })
  return win
}

async function main(): Promise<void> {
  const gotLock = app.requestSingleInstanceLock()
  if (!gotLock) {
    app.quit()
    return
  }
  app.on('second-instance', () => showWindow())

  await app.whenReady()
  refreshShellTheme()
  watchThemeSettings()
  nativeTheme.on('updated', () => {
    const before = shellThemeMode
    refreshShellTheme()
    if (before !== shellThemeMode) broadcastShellTheme()
  })

  const dsh = resolveDshCommand()
  log(`dsh command: ${dsh.command} ${dsh.args.join(' ')}` + (dsh.cwd ? ` (cwd: ${dsh.cwd})` : ''))
  // Never fall through to a global `dsh` on PATH for packaged/dev desktop: that
  // install may predate local Windows junction fixes and surfaces EPERM dialogs.
  if (dsh.command === 'dsh' && dsh.cwd === undefined) {
    dialog.showErrorBox(
      'dsh-desktop',
      '未找到 deepseek-harness 检出。\n\n'
      + '请在 resources/config/launch.json 中设置 repo，'
      + '或设置环境变量 DSH_DESKTOP_REPO。\n'
      + '不要依赖 PATH 上的全局 dsh（易触发 Windows symlink EPERM）。',
    )
    app.quit()
    return
  }
  if (!fs.existsSync(overlayPath)) {
    dialog.showErrorBox('dsh-desktop', `desktop overlay not found: ${overlayPath}`)
    app.quit()
    return
  }

  bridge = await createBridgeServer(log)
  bridge.onMessage(handleBridgeFrame)

  ipcMain.on('window-control', handleWindowControl)
  ipcMain.on('dsh-shell-theme', (event) => {
    event.returnValue = shellThemeMode
  })

  // Show the splash before the slower host steps so the window is not blank.
  mainWindow = createMainWindow()
  toolboxWindow = createToolboxWindowController({
    preloadPath: toolboxPreloadPath,
    shellBackground: () => shellBackground,
    iconPath,
    getMain: () => mainWindow,
  })

  /** Toolbox API paths the shell may proxy (never arbitrary host URLs). */
  const TOOLBOX_API_PREFIX = '/api/dsh-desktop/toolbox'

  ipcMain.handle('dsh-toolbox-session-id', async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return ''
    try {
      const sid = await mainWindow.webContents.executeJavaScript(
        `(() => {
          try {
            const parsed = JSON.parse(localStorage.getItem('dsh.sessions.current') || 'null')
            return typeof parsed?.sessionId === 'string' ? parsed.sessionId : ''
          } catch { return '' }
        })()`,
        true,
      )
      return typeof sid === 'string' ? sid : ''
    } catch {
      return ''
    }
  })

  ipcMain.handle('dsh-toolbox-request', async (_event, payload: unknown) => {
    const request = payload && typeof payload === 'object' ? payload as {
      method?: unknown
      path?: unknown
      headers?: unknown
      body?: unknown
    } : {}
    const method = typeof request.method === 'string' ? request.method.toUpperCase() : 'GET'
    const apiPath = typeof request.path === 'string' ? request.path : ''
    if (!apiPath.startsWith(TOOLBOX_API_PREFIX)) {
      return { ok: false, error: `refusing non-toolbox path: ${apiPath || '(empty)'}` }
    }
    if (dshUrl === null) {
      return { ok: false, error: '宿主尚未就绪' }
    }
    const url = `${dshUrl.replace(/\/$/, '')}${apiPath}`
    try {
      const init: RequestInit = { method }
      if (request.headers && typeof request.headers === 'object') {
        init.headers = request.headers as Record<string, string>
      }
      if (typeof request.body === 'string') init.body = request.body
      const response = await net.fetch(url, init)
      const text = await response.text()
      try {
        return JSON.parse(text) as unknown
      } catch {
        return { ok: false, error: `非 JSON 响应（HTTP ${String(response.status)}）` }
      }
    } catch (error) {
      return { ok: false, error: String(error) }
    }
  })

  try {
    tray = createTray(iconPath, {
      onShow: showWindow,
      onOpenInBrowser: openInBrowser,
      onToggleFullscreen: () => toggleFullscreen(),
      onToggleToolbox: () => toolboxWindow?.toggle(),
      onRestart: restartApp,
      onQuit: () => app.quit(),
    })
  } catch (error) {
    console.error(`[dsh-desktop] tray creation failed: ${String(error)}`)
    dialog.showErrorBox('dsh-desktop', `托盘创建失败：${String(error)}`)
    app.quit()
    return
  }

  let splashSeq = 0
  const splash = (percent: number, title: string, detail?: string): void => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    splashSeq += 1
    void setSplashStatus(mainWindow, { percent, title, detail, seq: splashSeq })
  }

  // Wait until the splash document is interactive so the first status is not dropped.
  await new Promise<void>((resolve) => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      resolve()
      return
    }
    if (!mainWindow.webContents.isLoading()) {
      resolve()
      return
    }
    mainWindow.webContents.once('did-finish-load', () => resolve())
  })
  splash(10, '正在启动 DeepSeek Harness…', '桌面壳已就绪')

  try {
    splash(18, '正在启动 DeepSeek Harness…', '正在检查桌面插件')
    await ensureDesktopPlugin({
      command: dsh.command,
      launcherArgs: dsh.args,
      cwd: dsh.cwd,
      pluginDir,
      log,
    })
  } catch (error) {
    console.error(`[dsh-desktop] plugin install failed: ${String(error)}`)
    dialog.showErrorBox('dsh-desktop', `无法安装桌面插件：${String(error)}`)
    app.quit()
    return
  }

  supervisor = new DshSupervisor({
    command: dsh.command,
    launcherArgs: dsh.args,
    cwd: dsh.cwd,
    env: process.env,
    overlayPath,
    bridgePort: bridge.port,
    log,
  })
  supervisor.on('exit', (code, signal) => {
    log(`dsh host exited (code ${String(code)}, signal ${String(signal)})`)
    if (!quitting) {
      tray?.setToolTip('DeepSeek Harness Desktop — dsh 已停止')
      dialog.showErrorBox('dsh-desktop', `dsh 宿主进程意外退出（code ${String(code)}）。\n\n${supervisor?.stderr.slice(-1500) ?? ''}`)
    }
  })

  try {
    splash(35, '正在启动 DeepSeek Harness…', '正在启动 Harness 宿主')
    const url = await supervisor.start()
    dshUrl = url
    log(`dsh web ready at ${url}`)
    tray?.setToolTip(`DeepSeek Harness Desktop — ${url}`)
    splash(92, '正在启动 DeepSeek Harness…', '宿主已就绪，正在加载界面')
    if (mainWindow) {
      // Keep the themed canvas while the splash document is replaced by the UI.
      refreshShellTheme()
      mainWindow.setBackgroundColor(shellBackground)
      await mainWindow.loadURL(url)
      mainWindow.webContents.session.setPermissionRequestHandler((webContents, permission, callback) => {
        callback(permission === 'notifications' || permission === 'fullscreen')
      })
      toolboxWindow?.open()
    }
  } catch (error) {
    console.error(`[dsh-desktop] dsh startup failed: ${String(error)}`)
    console.error(`[dsh-desktop] dsh stderr tail:\n${supervisor?.stderr ?? ''}`)
    dialog.showErrorBox('dsh-desktop', `dsh 启动失败：${String(error)}\n\n${supervisor?.stderr.slice(-1500) ?? ''}`)
    app.quit()
  }

  app.on('before-quit', (event) => {
    if (quitting) return
    quitting = true
    event.preventDefault()
    void (async () => {
      await supervisor?.stop()
      await bridge?.close()
      app.exit(0)
    })()
  })
}

void main()
