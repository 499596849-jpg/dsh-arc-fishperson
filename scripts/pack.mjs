/**
 * 按 package.json 的 files 白名单打发布包（zip），并生成同名 .sha256。
 * 产物：dist/dsh-arc-fishperson-<version>.zip 与 .zip.sha256
 *
 * 不依赖 PowerShell / tar / 外部工具；确定性打包：同一份源码多次打包 SHA256 相同。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { writeZip } from './zip.mjs'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(String(pkg.version || ''))) throw new Error(`版本号不合法：${pkg.version}`)
const dist = path.join(root, 'dist')
const target = path.join(dist, `${pkg.name}-${pkg.version}.zip`)
const shaFile = `${target}.sha256`
if (!path.resolve(target).startsWith(path.resolve(dist) + path.sep)) throw new Error('打包目标不在 dist 目录内，已拒绝。')

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-fishperson-pack-'))
const packaged = path.join(stage, pkg.name)

function copyFile(source, destination) {
  fs.mkdirSync(path.dirname(destination), { recursive: true })
  fs.copyFileSync(source, destination)
}

function copyDir(source, destination) {
  fs.mkdirSync(destination, { recursive: true })
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name)
    const to = path.join(destination, entry.name)
    if (entry.isDirectory()) copyDir(from, to)
    else if (entry.isFile()) copyFile(from, to)
  }
}

function globToRegex(pattern) {
  return new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`)
}

function copyBySpecs(specs) {
  for (const spec of specs) {
    const relative = String(spec).replace(/\\/g, '/')
    if (relative.includes('*')) {
      const dir = path.join(root, path.dirname(relative))
      const regex = globToRegex(path.basename(relative))
      if (!fs.existsSync(dir)) continue
      for (const name of fs.readdirSync(dir)) {
        if (!regex.test(name)) continue
        const source = path.join(dir, name)
        if (fs.statSync(source).isFile()) copyFile(source, path.join(packaged, path.dirname(relative), name))
      }
      continue
    }
    const clean = relative.replace(/\/+$/, '')
    const source = path.join(root, clean)
    if (!fs.existsSync(source)) continue
    if (fs.statSync(source).isDirectory()) copyDir(source, path.join(packaged, clean))
    else if (fs.statSync(source).isFile()) copyFile(source, path.join(packaged, clean))
  }
}

const REQUIRED = ['index.js', 'package.json', 'cordis.patch.yml', 'config.json', 'lib', 'locale', 'icon.svg', 'README.md', 'CHANGELOG.md', 'SECURITY.md', 'LICENSE', 'docs']
const specs = Array.isArray(pkg.files) && pkg.files.length ? pkg.files : [...REQUIRED]
copyBySpecs(specs)
// package.json 是 npm 默认包含项，files 白名单里通常不写，这里显式补上。
copyFile(path.join(root, 'package.json'), path.join(packaged, 'package.json'))

for (const item of REQUIRED) {
  if (!fs.existsSync(path.join(packaged, item))) throw new Error(`发布包缺少必需文件：${item}`)
}

fs.rmSync(target, { force: true })
fs.rmSync(shaFile, { force: true })
fs.mkdirSync(dist, { recursive: true })
const result = writeZip(packaged, target, { rootName: pkg.name })
const sha256 = crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex')
fs.writeFileSync(shaFile, `${sha256}  ${path.basename(target)}\n`, 'utf8')
fs.rmSync(stage, { recursive: true, force: true })

console.log(JSON.stringify({
  ok: true,
  name: pkg.name,
  version: pkg.version,
  zip: target,
  sha256File: shaFile,
  bytes: result.bytes,
  files: result.entries,
  sha256,
}, null, 2))
