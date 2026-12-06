#!/usr/bin/env node
/**
 * 发布前自检：语法 → 单测 → 打包 → 校验 zip 内容。
 *
 * 用法：node scripts/preflight.mjs
 * 退出码 0 = 可以发布；1 = 有问题，看 ✗ 行。
 * 只在本目录内读写；打包产物在 dist/。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`)
}
const run = (command, args, options = {}) => spawnSync(command, args, { cwd: root, encoding: 'utf8', ...options })

/* 1. 语法 */
const files = []
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['dist', 'node_modules', '.git'].includes(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full)
    else if (entry.name.endsWith('.mjs')) files.push(full)
  }
}
walk(root)
let syntaxFailures = 0
for (const file of files) {
  const result = run(process.execPath, ['--check', file])
  if (result.status !== 0) {
    syntaxFailures += 1
    console.log(`  ✗ 语法错误：${path.relative(root, file)}`)
    console.log(String(result.stderr || '').split('\n').slice(0, 4).join('\n'))
  }
}
check(`语法检查（${files.length} 个 mjs）`, syntaxFailures === 0, `${syntaxFailures} 个失败`)

/* 2. 单测 */
const tests = run(process.execPath, ['--test'])
const testSummary = String(tests.stdout || '').split('\n').filter((line) => /^ℹ (tests|pass|fail)/.test(line)).join(' · ')
check('单元测试', tests.status === 0, testSummary || `exit ${tests.status}`)
if (tests.status !== 0) console.log(String(tests.stdout || '').slice(-2000))

/* 3. 打包 */
const pack = run(process.execPath, ['scripts/pack.mjs'])
let packed = null
try { packed = JSON.parse(String(pack.stdout || '').trim()) } catch {}
check('打包', pack.status === 0 && packed && packed.ok === true, packed ? `${packed.files} 文件 / ${packed.bytes} B / sha ${String(packed.sha256).slice(0, 12)}` : '打包失败')
if (!packed) console.log(String(pack.stderr || pack.stdout || '').slice(-1500))

/* 4. 校验 zip 内容 */
if (packed && packed.ok) {
  const listing = run('tar', ['-tf', packed.zip])
  const entries = String(listing.stdout || '').split(/\r?\n/).filter(Boolean)
  check('zip 可读', listing.status === 0 && entries.length > 20, `${entries.length} 项`)
  const required = ['index.js', 'package.json', 'cordis.patch.yml', 'config.json', 'icon.svg', 'locale/zh.json', 'locale/en.json', 'README.md', 'CHANGELOG.md', 'SECURITY.md', 'LICENSE', 'docs/MEMORY-CONTRACT.md']
  const missing = required.filter((item) => !entries.some((entry) => entry.endsWith(item)))
  check('zip 必需文件齐全', missing.length === 0, missing.length ? `缺：${missing.join('、')}` : required.length + ' 项')
  const forbidden = entries.filter((entry) => /settings\.json$|node_modules|\.backup|\.tmp$|dist\/|\.gitignore$|\/test\//.test(entry))
  check('zip 无敏感/临时/测试文件', forbidden.length === 0, forbidden.slice(0, 5).join('、'))

  // sha256 校验文件必须与 zip 一致
  const shaText = fs.existsSync(packed.sha256File) ? fs.readFileSync(packed.sha256File, 'utf8').trim() : ''
  const expected = `${packed.sha256}  ${path.basename(packed.zip)}`
  check('sha256 文件与 zip 一致', shaText === expected, shaText ? shaText.slice(0, 16) : '缺失')

  // 可复现：同一棵树再打一次，sha 必须相同
  const again = run(process.execPath, ['scripts/pack.mjs'])
  let second = null
  try { second = JSON.parse(String(again.stdout || '').trim()) } catch {}
  check('打包可复现（同树两次 sha 相同）', Boolean(second && second.sha256 === packed.sha256), second ? `${String(second.sha256).slice(0, 12)} vs ${String(packed.sha256).slice(0, 12)}` : '第二次打包失败')

  const icon = fs.statSync(path.join(root, 'icon.svg'))
  check('图标大小合规', icon.size <= 256 * 1024, `${icon.size} B`)
}

/* 5. 清单 */
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
check('package.json 关键字段', Boolean(manifest.name && manifest.version && manifest.dsh?.bundle?.patch && manifest.exports?.['./icon'] && manifest.files?.length), `${manifest.name}@${manifest.version}`)
check('仓库元数据（repository/bugs/engines）', Boolean(manifest.repository?.url && manifest.bugs?.url && manifest.engines?.dsh && manifest.engines?.node), `${manifest.engines?.dsh || ''}`)
const locale = JSON.parse(fs.readFileSync(path.join(root, 'locale', 'zh.json'), 'utf8'))
check('中文元数据（标题/描述）', Boolean(locale.meta?.title && locale.meta?.description), locale.meta?.title)

/* 结论 */
const failed = results.filter((item) => !item.ok)
console.log(`\n结论：${failed.length ? `${failed.length} 项未通过，先别发布` : '全部通过，可以发布'}`)
if (packed && packed.ok) {
  console.log(`产物：${packed.zip}`)
  console.log(`sha256：${packed.sha256}`)
}
process.exit(failed.length ? 1 : 0)
