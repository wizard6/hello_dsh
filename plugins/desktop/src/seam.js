/**
 * Desktop capability for DeepSeek Harness — Service Definition.
 *
 * The `desktop` service is the seam between harness plugins and the native
 * desktop shell. A provider (the Electron bridge) implements it by forwarding
 * to the shell over a local channel; consumers call `ctx.desktop` without
 * knowing which shell is attached. This module is pure: no Node imports, no
 * runtime dependencies, safe to import from any plugin.
 *
 * Contract (JSDoc-typed; the dsh plugin convention is Service Definition /
 * Service Provider / Consumer roles — this file is the Definition):
 *
 * @typedef {object} DesktopService
 * @property {(options: DesktopNotifyOptions) => Promise<void>} notify
 *   Request a native desktop notification. Resolves when the request is handed
 *   to the shell (the shell owns OS delivery); never rejects for display
 *   failures.
 * @property {() => Promise<void>} openMainWindow
 *   Ask the shell to show and focus its main window.
 * @property {() => Promise<void>} quit
 *   Ask the shell to shut down the whole desktop session (the shell stops the
 *   dsh host it supervises and exits).
 *
 * @typedef {object} DesktopNotifyOptions
 * @property {string} title
 * @property {string} [body]
 * @property {string} [tag]
 *   Optional deduplication tag: a later notification with the same tag
 *   replaces the earlier one where the OS supports it.
 */

/** The service key under which the desktop capability is provided and consumed. */
export const DESKTOP_SERVICE = 'desktop'

/**
 * A desktop service implementation that drops every request.
 *
 * Used by providers that are composed but not connected yet, and by tests.
 * @param {(message: string) => void} [log] - sink for the drop warning.
 * @returns {DesktopService}
 */
export function createNoopDesktop(log = () => {}) {
  return {
    notify: async () => {
      log('desktop: request dropped, shell not connected')
    },
    openMainWindow: async () => {
      log('desktop: request dropped, shell not connected')
    },
    quit: async () => {
      log('desktop: request dropped, shell not connected')
    },
  }
}
