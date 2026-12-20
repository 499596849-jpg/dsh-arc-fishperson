# 弧梦大肥鱼通用聊天插件 2.1.0 发布说明

## 这次是「DSH 0.3 / DeepSeek V4.1 1214」兼容 + 设置入口修复

DSH 升到 0.3.0-rc.2 后，旧包 `engines.dsh` 写的是 `<0.3.0-0`，插件会被 DSH 直接判为不兼容停用；同时旧版伪人插件 `dsh-douyin-browser-local@1.5.0` 也被停用，设置里自然看不到「刷抖音」。

2.1.0 做三件事：

1. 放宽 `engines.dsh` 到 `>=0.2.0-rc.2 <0.4.0-0`，DSH 0.2.x / 0.3.x 都能加载。
2. 兼容基线对齐 `dsh-douyin-browser-local@1.5.2`（DSH 0.3 请把伪人插件升到 1.5.2+，否则「刷抖音」入口仍会被上游 engines 挡住）。
3. 文档补充 DSH 0.3 下的设置入口检查与排障，功能、工具、配置结构不变。

## 安装 / 升级

- 下载 `dsh-arc-fishperson-2.1.0.zip`，解压得到内层 `dsh-arc-fishperson/` 目录；
- 在 DSH 插件管理里安装该目录（旧版 2.0.x 可先卸载，配置在 `$DSH_HOME/xinhu-persona/settings.json`，升级不覆盖）；
- 同时安装 / 升级 `dsh-douyin-browser-local` 到 **1.5.2+**，并把「数字中枢」插件升到 **1.0.5+**（含 UI 与设置入口）；
- 重启 DSH 后，设置页应能同时看到「数字中枢」与「刷抖音」。

## 验证

- 单元测试（原有 97 项 + 兼容基线更新）全绿；`scripts/preflight.mjs` 自检通过。
- 已核对 DSH 0.3.0-rc.2 的 `agentDefaultModel` / `llm` / `tools` 服务签名与本插件调用一致。
