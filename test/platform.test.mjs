import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8')

test('package.json 不再限制仅 Windows（Linux 可安装）', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(Boolean(pkg.os), false, 'os 字段应不存在：限制平台会让 Linux 装不上')
  assert.equal(typeof pkg.engines?.node, 'string')
  assert.equal(typeof pkg.engines?.dsh, 'string')
})

test('运行时代码没有 Windows 专属命令或写死盘符', () => {
  const files = [
    'index.js',
    ...fs.readdirSync(path.join(root, 'lib')).filter((name) => name.endsWith('.mjs')).map((name) => 'lib/' + name),
  ]
  for (const relative of files) {
    const text = read(relative)
    const windowsOnly = /cmd\s*\/c|mklink|powershell\.exe|[A-Za-z]:\\Users/i.exec(text)
    assert.equal(windowsOnly, null, `${relative} 含平台专属片段：${windowsOnly && windowsOnly[0]}`)
  }
})

test('路径处理依赖 node:path 与 home 目录（不写死盘符）', () => {
  const text = read('lib/paths.mjs')
  assert.match(text, /homedir\(\)/)
  assert.match(text, /path\.join/)
  assert.equal(/(^|[^A-Za-z])[A-Za-z]:\\/.test(text), false, 'paths.mjs 不应出现写死盘符')
})
