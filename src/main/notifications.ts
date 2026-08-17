/**
 * Native notifications: a thin wrapper over Electron's Notification so bridge
 * handlers stay small and testable.
 * @module dsh-desktop/main/notifications
 */
import { Notification } from 'electron'

export interface NotificationOptions {
  title: string
  body?: string
  iconPath?: string
}

/** Show a native notification; no-op when the OS does not support them. */
export function showNotification(options: NotificationOptions): void {
  if (!Notification.isSupported()) return
  const notification = new Notification({
    title: options.title,
    body: options.body ?? '',
    ...(options.iconPath ? { icon: options.iconPath } : {}),
    silent: false,
  })
  notification.show()
}
