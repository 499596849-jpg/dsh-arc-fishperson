# Linux 部署指南（实验性）

> 目标：在 Linux 上跑「弧梦大肥鱼通用聊天插件 + 上游伪人插件（dsh-douyin-browser-local）」。
> 上游官方只支持 Windows（依赖 Microsoft Edge），我们用 `scripts/linux-adapter.mjs` 把它的
> **安装限制**和**浏览器层**改成 Chromium，业务逻辑不动，Windows 行为不变。
>
> **状态：实验性。** 开发机是 Windows，未在真实 Linux 机器上完整跑通过；按本文部署后请把
> 结果反馈到仓库 Issues。出问题先回滚（见文末）。

## 0. 前提

- Linux x64 / arm64，有图形环境（或 Xvfb）
- Node.js 22.13+（`node -v` 确认）
- DSH 0.2.x / 0.3.x（Host-only bundle 形态）
- 系统 Chromium / Chrome（见第 2 步）

## 1. 装弧梦大肥鱼通用聊天插件（本插件）

按 README 正常安装即可，本插件本身跨平台：

```bash
# 解压 dsh-arc-fishperson-<version>.zip 后，把内层目录交给 DSH 插件管理
plugin_manager: install_bundle  target = /home/<you>/dsh-arc-fishperson
```

## 2. 装 Chromium

Debian / Ubuntu：

```bash
sudo apt update
sudo apt install -y chromium chromium-driver
# 或：sudo apt install -y google-chrome-stable
```

Fedora / RHEL：

```bash
sudo dnf install -y chromium
```

Arch：

```bash
sudo pacman -S --needed chromium
```

如果 Chromium 不在 `/usr/bin/chromium`，后面用环境变量指定：

```bash
export DOUYIN_BROWSER_EXECUTABLE=/path/to/chrome-or-chromium
echo 'export DOUYIN_BROWSER_EXECUTABLE=/usr/bin/chromium' >> ~/.bashrc
```

## 3. 把伪人插件装到 Linux

上游在 npm 上标了 `os: ["win32"]`，直接 `npm install` 会被拒。用「先下载、再打补丁、最后装」的流程：

```bash
# 3.1 下载 tgz（npm pack 不做平台校验）
mkdir -p ~/douyin-upstream && cd ~/douyin-upstream
npm pack dsh-douyin-browser-local@1.5.0
tar -xzf dsh-douyin-browser-local-1.5.0.tgz      # 得到 package/

# 3.2 用本插件的适配器打 Linux 补丁（会备份原件，可回滚）
node /path/to/dsh-arc-fishperson/scripts/linux-adapter.mjs --apply --path ~/douyin-upstream/package

# 3.3 检查是否就绪
node /path/to/dsh-arc-fishperson/scripts/linux-adapter.mjs --path ~/douyin-upstream/package
```

补丁做三件事：去掉 `package.json` 的 `os` 限制、把 Playwright 的 `channel: 'msedge'` 改成可配置
（Linux 用系统 Chromium）、让浏览器探测函数在 Linux 找 Chromium。Windows 分支原样保留。

装进 DSH profile（二选一）：

```bash
# 方式 A：DSH 插件管理指向解压目录（补丁后 os 已移除，可以安装）
plugin_manager: install_bundle  target = /home/<you>/douyin-upstream/package

# 方式 B：手动放进 profile 的 node_modules（适合先验证）
cp -r ~/douyin-upstream/package ~/.dsh/profiles/desktop/node_modules/dsh-douyin-browser-local
```

## 4. 启动与登录

1. 重启 DSH。
2. 插件页确认「大肥鱼抖音助手」版本 1.5.0、已启用。
3. 首次运行需要本人登录抖音：专用浏览器会弹出/以 Chromium 打开，扫码登录。
4. 登录后回到设置页，配置观看时段、模型、人格卡等（与 Windows 相同）。

## 5. 验证

```bash
# 适配检查（Linux 下应显示：os 限制 无、补丁 已打、Chromium 可执行）
node /path/to/dsh-arc-fishperson/scripts/linux-adapter.mjs

# 本插件兼容报告
node /path/to/dsh-arc-fishperson/scripts/douyin-compat.mjs

# 在 DSH 里
persona_health          # 看 douyin-version 是否 ok、14 项检查
douyin_diagnostics      # 上游自检：浏览器、状态目录、Node/SQLite
```

## 6. 已知限制

- **未实机验证**：本指南与补丁按上游 1.5.0 源码写成，Windows 开发机只做了静态/单元验证。
  浏览器事件、登录风控、无窗口模式是否与 Windows 一致，需要在真 Linux 上确认。
- **媒体分析**（语音转写 / 视频理解）上游内部写的是 Windows 的 `python.exe` 路径；
  Linux 需要自行装 python3 并把 `media/` 模块指向它，或先不用该功能。不影响观看/私信主流程。
- **可见窗口模式**：Linux 用 Chromium 的 Playwright 启动，不是 Edge；窗口焦点/最小化相关行为
  与 Windows 可能不同，建议先用后台模式（background）验证观看。
- **平台规则风险**：抖音自动化属于第三方行为，请自行评估平台规则与账号风险。

## 7. 回滚

```bash
# 恢复上游原文件（用 .linux-bak 备份）
node /path/to/dsh-arc-fishperson/scripts/linux-adapter.mjs --revert --path ~/douyin-upstream/package

# 卸载：从 DSH 插件管理移除伪人插件，删除 ~/douyin-upstream 即可；本插件不受影响。
```

