# 伪人插件 1.4.x → 1.5.0 升级说明（弧梦鱼人插件配套）

> 适用：已装 `dsh-douyin-browser-local`（1.4.x），要升到官方 1.5.0。
> 弧梦鱼人插件本身**不随升级变化**：它只读伪人插件公开写在 `runtime-location.json` 的位置。
>
> **平台说明**：上游伪人插件目前 `os: ["win32"]`，本说明里的 `state` junction 步骤是 Windows 专用。
> Linux 上不装伪人插件也能用本插件（QQ 通道 / 记忆契约 / 中枢·桥·小镇互通），跳过本文即可；
> 看门狗会提示「还没安装过伪人插件」，属预期。

## 为什么升

官方 1.4.5 → 1.5.0 的主要改进：

| 能力 | 升级后 |
| --- | --- |
| 观看控制 | 开关 + 每日时长 + 每日请求额度；每个允许时段自动开始一轮 |
| 播放恢复 | 残留锁自动归档；登录/验证完成后恢复自主观看 |
| 无窗口观看 | 支持后台无窗口模式 |
| 兴趣与人设 | 证据写满后继续写入；按停留、续看、快划更新 |
| 私信 | 修复已读不回；使用共用人格回复；按平台发送确认推进 |
| 群聊 | 仅在被 @ 或叫到响应昵称时回复；补载历史不再打断生成 |
| 分享/互动 | 多选分享串行执行；公开评论去重；点赞收藏可选且默认关 |
| 直播与图文 | 图文作品逐页；进直播间由模型决定停留或退出；直播卡片安全跳过 |

## 升级前必须做：配置兼容检查

1.5.0 把每日时段上限收回 **16 段**（旧版上限 32）。超过 16 段时 `validateVideoPolicy`
直接抛错，`policy()` 一挂，观看和设置页一起坏。

```powershell
cd <插件目录>
node scripts/check-douyin-upgrade.mjs
# 看是否有 ✗ 阻塞项

# 只生成合并提议（写 *_proposed.json，不改原文件）
node scripts/check-douyin-upgrade.mjs --proposal

# 或者：自动合并并写回（先把原文件备份成 video-policy.json.bak-<时间戳>）
node scripts/check-douyin-upgrade.mjs --apply
```

提议文件写到 `video-policy.json` 同目录的 `video-policy_proposed.json`。
**用哪套时段由使用者决定**：确认后手工替换，或在旧版设置页里先改成 ≤16 段再升级。

> 注意语义变化：旧 `sessionMinutes`（单轮时长）在 1.5.0 会被当成「每日总分钟」。
> 升级后请到「视频观看 → 高级选项」重新确认 **每日观看时长** 与 **每日请求次数**。

## 升级步骤

1. **先备份**（建议自建一个备份目录）：
   - 插件目录 `…\node_modules\dsh-douyin-browser-local` 全量
   - 伪人插件的 `state` 目录、`memory/shared.sqlite`、`memory/persona`
   - profile 的 `package.json` / `pnpm-lock.yaml` / `cordis.patch.yml` / `node_modules\.modules.yaml`
   - `%USERPROFILE%\.dsh\douyin-browser\runtime-location.json`
2. 确认 `check-douyin-upgrade.mjs` 没有阻塞项。
3. 完全退出 DSH。
4. 安装 1.5.0（桌面版走「应用 → 桌面插件」的 npm 包入口填 `dsh-douyin-browser-local@1.5.0`；
   或由插件管理用 `plugin_manager install_bundle` 指向 npm 包）。
5. **重建 `state` 目录链接**：旧安装里 `…\dsh-douyin-browser-local\state` 可能是指向
   伪人插件数据目录的 junction。pnpm 重装会删掉整个包目录，junction 一起没。
   数据本体在数据目录里安全，但要重新建链接，否则插件回落到包内空白 state：

   ```powershell
   $pkg = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-douyin-browser-local"
   cmd /c mklink /J "$pkg\state" "<伪人插件数据目录>"
   ```

   （如果 `runtime-location.json` 已经指定 `stateDir`，不建也能跑，但建议建，双保险。）
6. 重新打开 DSH，确认：
   - 插件页版本显示 1.5.0；
   - `persona_status` 里 `douyin.available=true`、路径没变；
   - `persona_health` 没有 `policy-over-limit` / `watch-failed`；
   - 设置页能打开「视频观看」，时段和额度正确。
7. 跑升级后验收（只读）：

```powershell
cd <插件目录>
node scripts/verify-douyin-1.5.0.mjs
```

全部 ✓ 或只剩提醒项，再正常使用。

## 升级后验收清单

- [ ] `dsh` 版本满足 1.5.0 的 engines（`>=0.2.0-rc.2 <0.2.1-0 || >=0.2.1-rc.2 <0.3.0-0`）
- [ ] `dsh-douyin-browser-local` 版本 = 1.5.0，`state` 链接已恢复
- [ ] `video-policy.json` 时段 ≤16，`enabled` / `dailyMinutes` / `dailyRequests` 符合预期
- [ ] 伪人插件自检（`douyin_diagnostics`）无阻塞错误
- [ ] `node scripts/verify-douyin-1.5.0.mjs` 没有失败项
- [ ] 当天产生一轮自主观看（`watch-schedule-runs.json` 有 started）
- [ ] 兴趣卡在观看跑起来后开始更新
- [ ] `persona_health` 状态 ok / 只剩已知 warn
- [ ] 私信许可名单为空时不自动回复（预期行为）
- [ ] QQ 通道未配置时保持 stopped，不影响抖音侧

## 回滚

1. 完全退出 DSH。
2. 用备份还原：
   - `…\node_modules\dsh-douyin-browser-local` ← 备份的插件目录
   - profile `package.json` / `pnpm-lock.yaml` ← 备份
   - 伪人插件 `state` 目录 ← 备份 `state/`
   - `memory\shared.sqlite`、`memory\persona` ← 备份 `memory/`
3. 重建 `state` junction（同升级步骤第 5 步）。
4. 打开 DSH，确认版本回到 1.4.x、时段恢复原状。
5. 如果升级期间产生过新记忆，先合并 `shared.sqlite` 再还原，别直接覆盖新数据。

## 已知限制

- 1.5.0 的「无窗口后台观看」依赖独立 Node 22.13+；DSH 桌面端自带 Node 24 满足。
- 群聊授权按稳定身份重新核对，旧分组授权记录可能不再被认，需要重新选。
- 1.5.0 移除自动续火花（`/spark/*` 返回 410），相关工具调用了只会被拒，不会发消息。
- 1.5.0 的 QQ 记忆读取（`qq-history-reader`）读的是它自己的 QQ 镜像库；
  弧梦鱼人插件的 QQ 官方通道是另一条链路，两者默认互不干扰。
- 本项目仅 Windows：配套的伪人插件依赖 Windows + Microsoft Edge。
