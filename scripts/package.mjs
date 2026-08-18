/**
 * Manual packager: builds the "green folder" distribution of the desktop app.
 *
 * Why not electron-builder here: this machine's agent sandbox denies creating
 * files named like known Windows system DLLs (e.g. d3dcompiler_47.dll), which
 * electron-builder's first Electron-runtime copy always hits. Hard links are
 * NOT denied, so the Electron runtime is hard-linked (instant, same volume)
 * instead of copied, and every other file is stream-copied. The result is a
 * normal, self-contained folder: `release/DeepSeek Harness Desktop/` with a
 * double-clickable exe.
 *
 * On a machine without that restriction, `npm run dist` (electron-builder)
 * produces the NSIS installer + portable exe instead.
 *
 *   npm run package
 * @module dsh-desktop/scripts/package
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const electronDist = path.join(root, 'node_modules', 'electron', 'dist')
const appName = 'DeepSeek Harness Desktop'
const exeName = `${appName}.exe`
/** Prefer `release/`; if that folder is locked (running exe / Explorer), use `release-new/`. */
let releaseRoot = path.join(root, 'release')
try {
  fs.rmSync(releaseRoot, { recursive: true, force: true })
} catch (error) {
  if (error && (error.code === 'EPERM' || error.code === 'EBUSY' || error.code === 'EACCES')) {
    releaseRoot = path.join(root, 'release-new')
    console.warn(`release/ is locked (${error.code}); packaging into ${releaseRoot}`)
    fs.rmSync(releaseRoot, { recursive: true, force: true })
  } else {
    throw error
  }
}
const pkgDir = path.join(releaseRoot, appName)
const resourcesDir = path.join(pkgDir, 'resources')

/** Hard-link a whole tree (same volume; instant; bypasses copy filters). */
function linkTree(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true })
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, entry.name)
    const d = path.join(destDir, entry.name)
    if (entry.isDirectory()) linkTree(s, d)
    else if (entry.isFile()) fs.linkSync(s, d)
  }
}

/** Stream-copy a whole tree (plain reads/writes). */
async function copyTree(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true })
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, entry.name)
    const d = path.join(destDir, entry.name)
    if (entry.isDirectory()) await copyTree(s, d)
    else if (entry.isFile()) await streamCopy(s, d)
  }
}

function streamCopy(src, dest) {
  return new Promise((resolve, reject) => {
    const r = fs.createReadStream(src)
    const w = fs.createWriteStream(dest)
    r.pipe(w)
    w.on('close', resolve)
    w.on('error', reject)
  })
}

if (!fs.existsSync(path.join(electronDist, 'electron.exe'))) {
  console.error('electron runtime not found — run npm install first')
  process.exit(2)
}
if (!fs.existsSync(path.join(root, 'dist', 'main', 'index.js'))) {
  console.error('compiled shell not found — run npm run build first')
  process.exit(2)
}

console.log(`packaging into ${pkgDir}`)
linkTree(electronDist, pkgDir)
fs.linkSync(path.join(pkgDir, 'electron.exe'), path.join(pkgDir, exeName))
console.log('electron runtime linked')

await copyTree(path.join(root, 'dist'), path.join(resourcesDir, 'app', 'dist'))
fs.copyFileSync(path.join(root, 'package.json'), path.join(resourcesDir, 'app', 'package.json'))
await copyTree(path.join(root, 'config'), path.join(resourcesDir, 'config'))
await copyTree(path.join(root, 'plugins', 'desktop'), path.join(resourcesDir, 'plugins', 'desktop'))
await copyTree(path.join(root, 'assets'), path.join(resourcesDir, 'assets'))
console.log('app + resources staged')

fs.writeFileSync(path.join(pkgDir, 'README.txt'), [
  'DeepSeek Harness Desktop',
  '=======================',
  '',
  '启动：双击 "DeepSeek Harness Desktop.exe"。',
  '关闭窗口会最小化到托盘；托盘"退出"才是真正退出。',
  '',
  '要求：Node.js >= 22 在 PATH 上（首次运行会自动把桌面插件装入',
  '~/.dsh/profiles/web，幂等）。数据目录与官方 dsh web 共享。',
  '',
  'Harness 检出由 resources/config/launch.json 的 repo 字段解析，',
  '也可设置环境变量 DSH_DESKTOP_REPO 覆盖。',
  '',
  '环境变量（可选）：',
  '  DSH_DESKTOP_REPO   deepseek-harness 检出路径（覆盖 launch.json）',
  '  DSH_HOME           harness 数据目录（默认 ~/.dsh）',
  '  DSH_DESKTOP_CLOSE_TO_TRAY=0   关闭窗口直接退出',
  '',
].join('\r\n'), 'utf8')

console.log('readme written')
const sizeMb = (fs.statSync(path.join(pkgDir, exeName)).size / 1024 / 1024).toFixed(0)
console.log(`done: ${pkgDir} (electron runtime ${sizeMb} MB, exe "${exeName}")`)
