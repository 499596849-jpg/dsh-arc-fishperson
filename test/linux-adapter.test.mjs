import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  PATCH_MARKER,
  applyLinuxPatch,
  inspectLinuxReadiness,
  revertLinuxPatch,
} from '../lib/linux-adapter.mjs'

const BROWSER_HOST_FIXTURE = [
  "import { chromium } from './playwright-runtime.mjs';",
  "async function readEdgeFileVersion(file) { return null }",
  "export async function probeEdgeInstallation({ env, candidates, exists, readVersion = readEdgeFileVersion } = {}) {",
  '  const file = findEdgeExecutable({ env, candidates, exists });',
  "  if (!file) return { installed: false, version: null, channel: 'msedge' };",
  '  let version = null; try { version = await readVersion(file); } catch {}',
  "  return { installed: true, version, channel: 'msedge' };",
  '}',
  'export async function runBrowserHost() {',
  '  const context = await chromium.launchPersistentContext(profile, {',
  "    channel: 'msedge', headless: mode === 'background', viewport: null,",
  '  });',
  '}',
  '',
].join('\n')

function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linux-adapter-'))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-douyin-browser-local',
    version: '1.5.0',
    os: ['win32'],
  }, null, 2))
  fs.writeFileSync(path.join(dir, 'browser-host.mjs'), BROWSER_HOST_FIXTURE)
  return dir
}

test('inspectLinuxReadiness：识别未打补丁的上游目录', () => {
  const dir = makeFixture()
  try {
    const report = inspectLinuxReadiness({ dir, env: {} })
    assert.equal(report.installed, true)
    assert.equal(report.version, '1.5.0')
    assert.equal(report.osRestricted, true)
    assert.equal(report.channelPatched, false)
    assert.equal(report.probePatched, false)
    assert.ok(report.issues.some((item) => item.includes('Chromium')))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('applyLinuxPatch：去 os 限制、改 channel、探测支持 Linux，并留备份', () => {
  const dir = makeFixture()
  try {
    const result = applyLinuxPatch({ dir })
    assert.equal(result.ok, true, result.error)
    assert.equal(result.changed.length, 2)
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    assert.equal(pkg.os, undefined)
    const host = fs.readFileSync(path.join(dir, 'browser-host.mjs'), 'utf8')
    assert.ok(host.includes(PATCH_MARKER))
    assert.ok(host.includes('findLinuxBrowser'))
    assert.ok(host.includes('channel: \'msedge\'')) // Windows 分支保留
    assert.ok(fs.existsSync(path.join(dir, 'package.json.linux-bak')))
    assert.ok(fs.existsSync(path.join(dir, 'browser-host.mjs.linux-bak')))
    assert.ok(fs.existsSync(path.join(dir, 'LINUX-PATCH.txt')))

    const report = inspectLinuxReadiness({ dir, env: {} })
    assert.equal(report.osRestricted, false)
    assert.equal(report.channelPatched, true)
    assert.equal(report.probePatched, true)

    // 重复 apply 不重复改
    const again = applyLinuxPatch({ dir })
    assert.equal(again.ok, true)
    assert.equal(again.changed.length, 0)
    assert.ok(again.skipped.some((item) => item.includes('已打过补丁')))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('revertLinuxPatch：还原原文并清掉备份', () => {
  const dir = makeFixture()
  try {
    applyLinuxPatch({ dir })
    const result = revertLinuxPatch({ dir })
    assert.equal(result.ok, true, result.error)
    assert.deepEqual(result.restored.sort(), ['browser-host.mjs', 'package.json'])
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    assert.deepEqual(pkg.os, ['win32'])
    assert.equal(fs.readFileSync(path.join(dir, 'browser-host.mjs'), 'utf8'), BROWSER_HOST_FIXTURE)
    assert.equal(fs.existsSync(path.join(dir, 'package.json.linux-bak')), false)
    assert.equal(fs.existsSync(path.join(dir, 'LINUX-PATCH.txt')), false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('applyLinuxPatch：目录不存在时返回错误不抛', () => {
  const result = applyLinuxPatch({ dir: path.join(os.tmpdir(), 'definitely-missing-' + Date.now()) })
  assert.equal(result.ok, false)
  assert.match(String(result.error), /目录不存在/)
})
