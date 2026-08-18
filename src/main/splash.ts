/**
 * Splash page shown while the dsh host boots: three rotating rings and status
 * copy the main process drives through {@link setSplashStatus}.
 * @module dsh-desktop/main/splash
 */
import type { BrowserWindow } from 'electron'
import { SHELL_BACKGROUNDS, type ShellThemeMode } from './shell-theme.js'

/** @deprecated Use {@link SHELL_BACKGROUNDS}.dark — kept for call-site clarity. */
export const SPLASH_BACKGROUND = SHELL_BACKGROUNDS.dark

/** One splash update from the main process. */
export interface SplashStatus {
  /** 0–100 progress; the page creeps forward slowly while a stage is active. */
  percent: number
  /** Primary status line (Chinese product copy). */
  title: string
  /** Optional secondary detail under the title. */
  detail?: string
  /** Monotonic update id so a late page-load callback cannot clobber newer stages. */
  seq?: number
}

/** Palette tokens for one resolved shell mode. */
function splashPalette(mode: ShellThemeMode): {
  background: string
  color: string
  detail: string
  barTrack: string
  barFill: string
  scheme: string
} {
  if (mode === 'light') {
    return {
      background: SHELL_BACKGROUNDS.light,
      color: '#1f2329',
      detail: '#5f6b7a',
      barTrack: 'rgba(0,0,0,0.08)',
      barFill: 'linear-gradient(90deg, #2f6fed, #4da3ff)',
      scheme: 'light',
    }
  }
  return {
    background: SHELL_BACKGROUNDS.dark,
    color: '#e6e6e6',
    detail: '#9aa3af',
    barTrack: 'rgba(255,255,255,0.08)',
    barFill: 'linear-gradient(90deg, #2f6fed, #4da3ff)',
    scheme: 'dark',
  }
}

/**
 * Build the data: URL document for the splash window.
 * @param mode - resolved shell theme (from Host settings / system).
 * @returns a `data:text/html;charset=utf-8,…` URL.
 */
export function splashDataUrl(mode: ShellThemeMode = 'dark'): string {
  const p = splashPalette(mode)
  const html = `<!doctype html>
<html lang="zh-CN" data-theme="${mode}" style="height:100%">
<head>
<meta charset="utf-8">
<style>
  :root { color-scheme: ${p.scheme}; }
  html, body {
    width: 100%; height: 100%; margin: 0;
    background: ${p.background}; color: ${p.color};
    font-family: "Segoe UI", system-ui, sans-serif;
  }
  body {
    min-height: 100vh; display: flex; align-items: center; justify-content: center;
    box-sizing: border-box; padding: 24px;
  }
  .card {
    width: min(420px, 100%);
    display: flex; flex-direction: column; align-items: center; gap: 22px;
    text-align: center;
  }
  .rings {
    position: relative;
    width: 72px; height: 72px;
  }
  .ring {
    position: absolute; inset: 0;
    border-radius: 50%;
    border: 2.5px solid transparent;
    box-sizing: border-box;
  }
  .ring-outer {
    inset: 0;
    border-top-color: #4da3ff;
    border-right-color: rgba(77,163,255,0.35);
    animation: spin-cw 1.35s linear infinite;
  }
  .ring-mid {
    inset: 10px;
    border-bottom-color: #7cc4ff;
    border-left-color: rgba(124,196,255,0.4);
    animation: spin-ccw 1.05s linear infinite;
  }
  .ring-inner {
    inset: 20px;
    border-top-color: #2f6fed;
    border-right-color: rgba(47,111,237,0.45);
    animation: spin-cw 0.8s linear infinite;
  }
  @keyframes spin-cw { to { transform: rotate(360deg); } }
  @keyframes spin-ccw { to { transform: rotate(-360deg); } }
  .title {
    font-size: 16px; letter-spacing: 0.02em; line-height: 1.4;
    min-height: 1.4em;
  }
  .detail {
    font-size: 12px; color: ${p.detail}; line-height: 1.45;
    min-height: 1.45em; max-width: 36em;
  }
  .bar {
    width: 100%; height: 6px; border-radius: 999px;
    background: ${p.barTrack}; overflow: hidden;
  }
  .fill {
    height: 100%; width: 0%;
    border-radius: inherit;
    background: ${p.barFill};
    transition: width 0.35s ease;
  }
</style>
</head>
<body data-dsh-shell-theme="${mode}">
  <div class="card">
    <div class="rings" aria-hidden="true">
      <div class="ring ring-outer"></div>
      <div class="ring ring-mid"></div>
      <div class="ring ring-inner"></div>
    </div>
    <div class="title" id="title">正在启动 DeepSeek Harness…</div>
    <div class="detail" id="detail">正在准备桌面环境</div>
    <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="5" id="bar">
      <div class="fill" id="fill"></div>
    </div>
  </div>
<script>
(() => {
  const titleEl = document.getElementById('title');
  const detailEl = document.getElementById('detail');
  const fillEl = document.getElementById('fill');
  const barEl = document.getElementById('bar');
  let shown = 5;
  let target = 8;
  let creepCap = 88;
  let seq = 0;

  function render() {
    const pct = Math.max(0, Math.min(100, Math.round(shown)));
    fillEl.style.width = pct + '%';
    barEl.setAttribute('aria-valuenow', String(pct));
  }

  window.__dshSplash = (status) => {
    if (!status || typeof status !== 'object') return;
    // Ignore stale/out-of-order updates from races with page load.
    const nextSeq = typeof status.seq === 'number' ? status.seq : (seq + 1);
    if (nextSeq < seq) return;
    seq = nextSeq;
    if (typeof status.title === 'string' && status.title) titleEl.textContent = status.title;
    if (typeof status.detail === 'string') detailEl.textContent = status.detail;
    else if (status.detail === null) detailEl.textContent = '';
    if (typeof status.percent === 'number' && Number.isFinite(status.percent)) {
      target = Math.max(target, Math.min(100, status.percent));
      // Host boot can take tens of seconds; keep creeping toward ~90% so the
      // bar does not look frozen at target+12 while work continues.
      const headroom = status.percent >= 90 ? 2 : 55;
      creepCap = Math.min(98, Math.max(target + headroom, target));
      if (shown < target) shown = target;
    }
    render();
  };

  setInterval(() => {
    if (shown < target) shown = Math.min(target, shown + 1.2);
    else if (shown < creepCap) shown = Math.min(creepCap, shown + 0.25);
    render();
  }, 200);
  render();
})();
</script>
</body>
</html>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

/**
 * Push a status update into the splash document.
 * @param win - the BrowserWindow showing the splash.
 * @param status - progress and copy.
 */
export async function setSplashStatus(win: BrowserWindow, status: SplashStatus): Promise<void> {
  if (win.isDestroyed()) return
  try {
    await win.webContents.executeJavaScript(
      `window.__dshSplash && window.__dshSplash(${JSON.stringify(status)})`,
      true,
    )
  } catch {
    // The page may still be loading or already navigated away to the UI.
  }
}
