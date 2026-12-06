# 弧梦鱼人插件 2.0.2 发布说明

## 这次是跨平台

2.0.1 只能装在 Windows（`package.json` 里写了 `os: ["win32"]`），这次去掉限制，Linux 也能装、能用。

- 运行时代码只依赖 Node 内置模块（`node:fs` / `node:path` / `node:os` / `node:sqlite`），没有 `cmd`、
  `mklink`、PowerShell 之类平台专属调用，也没有写死盘符。
- 文档分平台：配置路径用 `$DSH_HOME`（Windows 写 `%DSH_HOME%`），
  `QQBOT_APP_SECRET` 给了 PowerShell 和 bash 两种设置方式。
- 新增跨平台测试：断言包不再限制平台、运行时代码无 Windows 专属片段、路径走 `node:path` 与 `os.homedir()`。

## Linux 上能用什么

| 能力 | Linux |
| --- | --- |
| 人格 / 记忆契约（共用 `shared.sqlite`） | ✅ 可用 |
| QQ 官方 QQbot 通道（私聊 / 群 @ 被动回复） | ✅ 可用 |
| 中枢 / 互通桥 / 弧梦小镇互通 | ✅ 可用 |
| 抖音观看 / 兴趣 / 日报数据 | ⚠️ 需要上游伪人插件，它目前仅 Windows |

看门狗在 Linux 上会提示「还没安装过伪人插件」，这是预期，不影响 QQ 通道和记忆互通。

## 安装

同 2.0.1：解压 `dsh-arc-fishperson-2.0.2.zip`，把内层 `dsh-arc-fishperson/` 目录交给
`plugin_manager: install_bundle`。Windows 和 Linux 路径写法不同，用各自系统的绝对路径即可。

## 验证

- 87 项单元测试全绿（含新增跨平台断言）；发布前自检全过；打包确定性（同树两次 sha 相同）。
- 说明：开发机为 Windows，未在真实 Linux 机器上实跑；已用测试从代码与包元数据层面锁住平台无关性。
