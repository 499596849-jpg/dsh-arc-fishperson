# 发布与维护指南

弧梦大肥鱼通用聊天插件 V2.0 按 DSH Host-only bundle 打包。发布动作分四步。

## 1. 自检

```powershell
cd <插件目录>
node scripts/preflight.mjs
```

`preflight` 会跑：语法检查 → 全部单测 → 打包 → zip 内容校验（必需文件、敏感文件、图标、元数据）。
只有全部通过才发布。

## 2. 打包

```powershell
node scripts/pack.mjs
```

产物：`dist/dsh-arc-fishperson-<version>.zip` 与同名 `.zip.sha256`（由 `pack.mjs` 自动生成）。
打包是确定性的：同一份源码多次打包 SHA256 相同，便于发布核对。

## 3. GitHub Release

- 仓库：`499596849-jpg/dsh-arc-fishperson`
- tag：`v2.0.0`
- 资产：`dsh-arc-fishperson-2.0.0.zip` + `dsh-arc-fishperson-2.0.0.zip.sha256`
- Release 正文：取 `docs/RELEASE-2.0.0.md`，并在末尾补本次资产的实际 SHA256

升级说明必须写清：旧预览版包名是 `dsh-xinhu-persona`、Cordis 条目 id 是 `xinhu-persona`，
V2.0 改为 `dsh-arc-fishperson` / `arc-fishperson`；升级前先 `remove_bundle dsh-xinhu-persona`，否则可能残留两套工具。

Release 正文和 README 都需要明确：

- 本插件是**针对伪人插件（dsh-douyin-browser-local）的专项优化配套插件**，不是官方出品；
- 致谢原作者 [@LockyBee](https://github.com/LockyBee) 及其开源项目 [dsh-douyin-agent](https://github.com/LockyBee/dsh-douyin-agent)。

## 4. 同步说明

- 插件市场简介：`locale/zh.json` 的 `meta.title` / `meta.description`
- 安装与配置：`README.md`
- 从 1.4.x 升级伪人插件：`docs/UPGRADE-1.5.0.md`
- 记忆契约：`docs/MEMORY-CONTRACT.md`
- 更新记录：`CHANGELOG.md`

## 发布前检查清单

- [ ] `node --test test/*.test.mjs` 全绿
- [ ] 所有 `.mjs` 通过 `node --check`
- [ ] zip 内没有 `.backup`、`dist`、`node_modules`、真实 `settings.json`、任何 AppID/AppSecret
- [ ] README 的路径与字段名和代码一致
- [ ] `cordis.patch.yml` 的条目 id 与 package name 一致
- [ ] 在干净 profile 里用 `plugin_manager install_bundle` 指向解压目录，能激活并看到全部工具
- [ ] 未配置 QQ 时不发任何网络请求（QQ 通道默认 stopped）
- [ ] README 和 Release 正文都写明「第三方专项优化版」，并 @ 原作者

## 边界声明

- 本插件不修改 `dsh-douyin-browser-local` 的任何文件；只读它公开的 `runtime-location.json` 与 state/memory 文件。
- QQ 官方通道只做被动回复，不主动群发；名单外不回复；凭据由使用者自填，不随包分发。
- 抖音侧观看/私信/评论业务仍由伪人插件负责，本插件只观测和补缺口。
