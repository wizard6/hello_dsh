/**
 * Splash page shown while the dsh host boots: centered status, spinner, and a
 * progress bar the main process drives through {@link setSplashStatus}.
 * @module dsh-desktop/main/splash
 */
import type { BrowserWindow } from 'electron'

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

/**
 * Build the data: URL document for the splash window.
 * @returns a `data:text/html;charset=utf-8,…` URL.
 */
export function splashDataUrl(): string {
  const html = `<!doctype html>
<html lang="zh-CN" style="height:100%">
<head>
<meta charset="utf-8">
<style>
  :root { color-scheme: dark; }
  html, body {
    width: 100%; height: 100%; margin: 0;
    background: #0f1115; color: #e6e6e6;
    font-family: "Segoe UI", system-ui, sans-serif;
  }
  body {
    min-height: 100vh; display: flex; align-items: center; justify-content: center;
    box-sizing: border-box; padding: 24px;
  }
  .card {
    width: min(420px, 100%);
    display: flex; flex-direction: column; align-items: center; gap: 18px;
    text-align: center;
  }
  .spinner {
    width: 40px; height: 40px; border-radius: 50%;
    border: 3px solid rgba(230,230,230,0.15);
    border-top-color: #4da3ff;
    animation: spin 0.85s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  .title {
    font-size: 16px; letter-spacing: 0.02em; line-height: 1.4;
    min-height: 1.4em;
  }
  .detail {
    font-size: 12px; color: #9aa3af; line-height: 1.45;
    min-height: 1.45em; max-width: 36em;
  }
  .bar {
    width: 100%; height: 6px; border-radius: 999px;
    background: rgba(255,255,255,0.08); overflow: hidden;
  }
  .fill {
    height: 100%; width: 0%;
    border-radius: inherit;
    background: linear-gradient(90deg, #2f6fed, #4da3ff);
    transition: width 0.35s ease;
  }
  .meta {
    font-size: 11px; color: #6b7280;
    font-variant-numeric: tabular-nums;
  }
</style>
</head>
<body>
  <div class="card">
    <div class="spinner" aria-hidden="true"></div>
    <div class="title" id="title">正在启动 DeepSeek Harness…</div>
    <div class="detail" id="detail">正在准备桌面环境</div>
    <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="5" id="bar">
      <div class="fill" id="fill"></div>
    </div>
    <div class="meta" id="meta">已用时 0s</div>
  </div>
<script>
(() => {
  const titleEl = document.getElementById('title');
  const detailEl = document.getElementById('detail');
  const fillEl = document.getElementById('fill');
  const barEl = document.getElementById('bar');
  const metaEl = document.getElementById('meta');
  const started = Date.now();
  let shown = 5;
  let target = 8;
  let creepCap = 88;
  let seq = 0;

  function render() {
    const pct = Math.max(0, Math.min(100, Math.round(shown)));
    fillEl.style.width = pct + '%';
    barEl.setAttribute('aria-valuenow', String(pct));
    metaEl.textContent = '已用时 ' + Math.floor((Date.now() - started) / 1000) + 's · ' + pct + '%';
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
