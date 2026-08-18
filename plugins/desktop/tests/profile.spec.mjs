import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { bundledPluginVersion, desktopPluginInstalled, resolveDshHome, webProfileDir } from '../../../dist/main/profile.js'

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-profile-'))
}

function writeInstalled(home, version) {
  const dir = path.join(webProfileDir(home), 'node_modules', '@dsh-desktop', 'desktop')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: '@dsh-desktop/desktop', version }))
}

test('resolveDshHome: honors DSH_HOME, else ~/.dsh', () => {
  assert.equal(resolveDshHome({ DSH_HOME: 'C:\\custom' }), 'C:\\custom')
  assert.equal(resolveDshHome({ DSH_HOME: '  ' }), path.join(os.homedir(), '.dsh'))
  assert.equal(resolveDshHome({}), path.join(os.homedir(), '.dsh'))
})

test('bundledPluginVersion: reads the manifest version, empty when unreadable', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-plugin-'))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '0.1.1' }))
  assert.equal(bundledPluginVersion(dir), '0.1.1')
  assert.equal(bundledPluginVersion(path.join(dir, 'missing')), '')
})

test('desktopPluginInstalled: matches the bundled version, reinstalls on drift', () => {
  const home = tempHome()
  try {
    assert.equal(desktopPluginInstalled(home, '0.1.1'), false)
    writeInstalled(home, '0.1.0')
    assert.equal(desktopPluginInstalled(home, '0.1.1'), false) // stale version → reinstall
    writeInstalled(home, '0.1.1')
    assert.equal(desktopPluginInstalled(home, '0.1.1'), true)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('desktopPluginInstalled: a junction to the bundled dir is current even when versions differ', () => {
  const home = tempHome()
  const bundled = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-bundled-'))
  try {
    fs.writeFileSync(path.join(bundled, 'package.json'), JSON.stringify({ version: '0.1.2' }))
    const dest = path.join(webProfileDir(home), 'node_modules', '@dsh-desktop')
    fs.mkdirSync(dest, { recursive: true })
    fs.symlinkSync(bundled, path.join(dest, 'desktop'), process.platform === 'win32' ? 'junction' : 'dir')
    assert.equal(desktopPluginInstalled(home, '0.1.1', bundled), true)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
    fs.rmSync(bundled, { recursive: true, force: true })
  }
})
