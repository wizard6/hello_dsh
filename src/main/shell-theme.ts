/**
 * Resolve the desktop shell theme from Host settings + OS preference.
 * Matches ui-theme's light/dark/system semantics without importing the harness.
 * @module dsh-desktop/main/shell-theme
 */
import { nativeTheme } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** Resolved paint mode for the shell chrome and splash. */
export type ShellThemeMode = 'dark' | 'light'

/** Durable preference stored under `ui-theme.preference`. */
export type ShellThemePreference = 'dark' | 'light' | 'system'

/** Canvas colors aligned with the splash / web dark·light surfaces. */
export const SHELL_BACKGROUNDS: Record<ShellThemeMode, string> = {
  dark: '#0f1115',
  light: '#f4f6f9',
}

/**
 * Resolve `$DSH_HOME` the same way the harness does for settings.yaml.
 * @returns absolute home path.
 */
function resolveDshHome(): string {
  const fromEnv = process.env.DSH_HOME?.trim()
  if (fromEnv) {
    if (fromEnv.startsWith('~/') || fromEnv === '~') {
      return path.join(os.homedir(), fromEnv.slice(1).replace(/^\//, '').replace(/^\\/, ''))
    }
    return path.resolve(fromEnv)
  }
  return path.join(os.homedir(), '.dsh')
}

/**
 * Resolve the Host settings document path (`settings.yaml` under the harness
 * home). The shell watches this file so Appearance changes made in the web UI
 * re-resolve the shell theme while the app runs.
 * @returns absolute settings path.
 */
export function resolveSettingsPath(): string {
  return path.join(resolveDshHome(), 'settings.yaml')
}

/**
 * Read `ui-theme.preference` from the Host settings document when present.
 * @returns the preference, or `system` when missing / unreadable.
 */
export function readThemePreference(): ShellThemePreference {
  const settingsPath = resolveSettingsPath()
  try {
    const text = fs.readFileSync(settingsPath, 'utf8')
    // Prefer the ui-theme block; fall back to any preference: line if the file is tiny.
    const block = /(?:^|\n)ui-theme:\s*\n((?:[ \t]+.+\n)*)/m.exec(text)
    const scope = block?.[1] ?? text
    const match = /(?:^|\n)[ \t]*preference:\s*['"]?(light|dark|system)['"]?/m.exec(scope)
    if (match?.[1] === 'light' || match?.[1] === 'dark' || match?.[1] === 'system') {
      return match[1]
    }
  } catch {
    // Missing or unreadable settings — follow the OS like the product default.
  }
  return 'system'
}

/**
 * Resolve the preference to a concrete dark/light mode.
 * @param preference - durable preference (defaults to reading settings).
 * @returns paint mode.
 */
export function resolveShellThemeMode(
  preference: ShellThemePreference = readThemePreference(),
): ShellThemeMode {
  if (preference === 'dark') return 'dark'
  if (preference === 'light') return 'light'
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
}

/** Snapshot used by the window, splash, and preload. */
export interface ShellThemeSnapshot {
  preference: ShellThemePreference
  mode: ShellThemeMode
  background: string
}

/**
 * Full shell theme snapshot for the current process environment.
 * @returns preference, resolved mode, and canvas color.
 */
export function resolveShellTheme(): ShellThemeSnapshot {
  const preference = readThemePreference()
  const mode = resolveShellThemeMode(preference)
  return { preference, mode, background: SHELL_BACKGROUNDS[mode] }
}
