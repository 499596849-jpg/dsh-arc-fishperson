#!/usr/bin/env node
/**
 * 伪人插件 Linux 适配器（实验性）。
 *
 * 用法：
 *   node scripts/linux-adapter.mjs                     # 检查当前环境/上游安装状态
 *   node scripts/linux-adapter.mjs --json              # 机器可读
 *   node scripts/linux-adapter.mjs --apply --path <伪人插件目录>   # 打 Linux 补丁（先备份）
 *   node scripts/linux-adapter.mjs --revert --path <伪人插件目录>  # 回滚补丁
 *
 * 补丁内容：去掉 package.json 的 os:win32；browser-host.mjs 的浏览器 channel 改为可配置
 * （Linux 用系统 Chromium），浏览器探测支持 Linux。业务代码不动，Windows 行为不变。
 */
import { defaultDouyinDir, inspectLinuxReadiness, applyLinuxPatch, revertLinuxPatch } from '../lib/linux-adapter.mjs'

const args = process.argv.slice(2)
const json = args.includes('--json')
const apply = args.includes('--apply')
const revert = args.includes('--revert')
const pathIndex = args.indexOf('--path')
const dir = pathIndex >= 0 ? args[pathIndex + 1] : defaultDouyinDir()

function printReport(report) {
  console.log('【伪人插件 Linux 适配检查】')
  console.log(`平台：${report.platform}（node ${report.node}）`)
  console.log(`伪人插件目录：${report.dir}`)
  console.log(`安装：${report.installed ? `是（v${report.version || '?'}）` : '否'}`)
  console.log(`os 限制：${report.osRestricted ? '有（Linux 装不上，需要补丁）' : '无'}`)
  console.log(`浏览器 channel 补丁：${report.channelPatched ? '已打' : '未打'}`)
  console.log(`浏览器探测补丁：${report.probePatched ? '已打' : '未打'}`)
  console.log(`可用 Chromium/Chrome：${report.browserExecutable || '没找到（可设 DOUYIN_BROWSER_EXECUTABLE）'}`)
  if (report.issues.length) {
    console.log('问题：')
    for (const issue of report.issues) console.log(`  - ${issue}`)
  }
  console.log(`结论：${report.ready ? '已就绪，可以试跑' : '还没就绪，按提示处理'}`)
  if (!apply && !revert) {
    console.log('\n下一步：')
    console.log('  1. 先按 docs/LINUX.md 把伪人插件装到 Linux（npm pack 解压或 --force 安装）。')
    console.log('  2. node scripts/linux-adapter.mjs --apply --path <伪人插件目录>')
    console.log('  3. export DOUYIN_BROWSER_EXECUTABLE=/usr/bin/chromium（或你系统的 Chrome 路径）')
    console.log('  4. 重启 DSH，用 douyin_diagnostics / persona_health 验证。')
  }
}

if (apply && revert) {
  console.error('--apply 和 --revert 不能同时使用。')
  process.exit(2)
}

if (json) {
  const payload = apply
    ? applyLinuxPatch({ dir })
    : revert
      ? revertLinuxPatch({ dir })
      : inspectLinuxReadiness({ dir })
  console.log(JSON.stringify(payload, null, 2))
  process.exit(payload.ok === false && !('issues' in payload) ? 1 : 0)
}

if (apply) {
  if (process.platform !== 'linux') console.log('提示：当前不是 Linux，仍会打补丁（方便准备副本/测试），不影响 Windows 行为。')
  const result = applyLinuxPatch({ dir })
  if (!result.ok) {
    console.error(`补丁失败：${result.error}`)
    process.exit(1)
  }
  console.log('已打 Linux 补丁：')
  for (const item of result.changed) console.log(`  ✓ ${item}`)
  for (const item of result.skipped) console.log(`  - ${item}`)
  console.log(`备份：${result.backups.join('、') || '无'}`)
  console.log('\n下一步：')
  console.log('  1. export DOUYIN_BROWSER_EXECUTABLE=/usr/bin/chromium（或你的 Chrome 路径）')
  console.log('  2. 安装 Chromium 运行依赖（视发行版：libnss3 libatk-bridge2.0-0 libgtk-3-0 等）')
  console.log('  3. 重启 DSH，跑 douyin_diagnostics / persona_health')
  console.log('  4. 出问题回滚：node scripts/linux-adapter.mjs --revert --path <目录>')
  process.exit(0)
}

if (revert) {
  const result = revertLinuxPatch({ dir })
  if (!result.ok) {
    console.error(`回滚失败：${result.error}`)
    process.exit(1)
  }
  console.log(`已回滚：${result.restored.join('、') || '无（没有备份）'}`)
  if (result.missing.length) console.log(`没有备份、保持原样：${result.missing.join('、')}`)
  process.exit(0)
}

printReport(inspectLinuxReadiness({ dir }))
process.exit(0)
