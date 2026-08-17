/**
 * Desktop capability — Consumer: turn-completion notifications.
 *
 * Subscribes to the global session event channel and asks `ctx.desktop` for a
 * native notification when a turn completes. Composed only while the desktop
 * service exists (declared `inject`), so the harness without a desktop shell
 * simply never loads this plugin.
 *
 * @module @dsh-desktop/desktop/notify
 */
import { DESKTOP_SERVICE } from './seam.js'

export const name = 'desktop-notify'

export const inject = [DESKTOP_SERVICE]

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx - cordis context with the
 *   desktop service injected as `ctx.desktop`.
 */
export function apply(ctx) {
  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'turn/end') return
    if (event.data?.reason?.kind !== 'completed') return
    const turn = event.data.turn
    const sessionId = session?.id ?? 'unknown'
    void ctx.desktop.notify({
      title: '任务完成',
      body: `会话 ${sessionId} 第 ${turn} 轮回答已完成`,
      tag: `turn-${sessionId}-${turn}`,
    })
  })
}
