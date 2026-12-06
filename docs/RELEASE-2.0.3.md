# 弧梦鱼人插件 2.0.3 发布说明

## 这次是「跟得上伪人插件」

以前只按 1.5.0 对齐，现在把「兼容 + 升级」做成一等能力：

- **版本探测与判定**：`lib/compat.mjs` 解析已安装的伪人插件版本，判定
  `missing`（未安装）/ `too-old`（< 1.4.4）/ `ok`（1.4.4–1.5.x）/ `untested`（1.6.x–1.x）/
  `unsupported`（>= 2.0）/ `unknown`。
- **状态可见**：`persona_status.integrations.douyinPlugin.compatibility` 直接给 level + 说明；
  看门狗新增 `douyin-version` 检查（总 14 项），统计行显示「伪人插件 vX」。
  未安装不报警（Linux 上不装伪人插件也能用 QQ 通道与记忆互通）。
- **通用兼容报告**：`node scripts/douyin-compat.mjs`，查安装版本、运行位置、
  state 关键文件（时段/调度/观看/用量/播放账本）、记忆库可读性，给升级建议；`--json` 可机读。
- **升级流程文档化**：升级前 `check-douyin-upgrade.mjs` → 装新版重启 → 升级后
  `verify-douyin-1.5.0.mjs`（1.5.0 专项）或 `douyin-compat.mjs`（通用）。

## 降级安全

所有新字段（`needs_user`、`video-usage.json`、`lastSwitchDiagnostic` 等）都是「有则读、无则降级」；
旧版伪人插件、完全未安装、未来 2.x 都不会让插件崩，只会让状态里多一条提醒。

## 验证

- 93 项单元测试全绿（新增版本判定与兼容报告测试）；发布前自检全过；打包确定性（同树两次 sha 相同）。
- 真机：本机伪人插件 1.5.0 → 判定 `ok`，看门狗第 2 项通过。

## 安装

同 2.0.2：解压 `dsh-arc-fishperson-2.0.3.zip`，把内层目录交给 `plugin_manager: install_bundle`。
从 2.0.x 升级直接替换目录/重装即可。
