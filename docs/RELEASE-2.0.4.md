# 弧梦大肥鱼通用聊天插件 2.0.4 发布说明

## 这次是「Linux 真能跑」的方案

2.0.2 只是让本插件在 Linux 能装。这版补上最难的一段：**让上游伪人插件也在 Linux 跑起来**。

上游的问题只有三处：
1. `package.json` 写了 `os: ["win32"]` → Linux 装不上；
2. Playwright 启动写死 `channel: 'msedge'` → Linux 没有 Edge；
3. 浏览器探测只看 Windows Edge 路径 → Linux 自检报「浏览器安装失败」。

我们提供的适配器只改这三处，业务逻辑一行不动，Windows 分支原样保留：

```bash
# 下载上游 tgz（npm pack 不做平台校验）
npm pack dsh-douyin-browser-local@1.5.0 && tar -xzf dsh-douyin-browser-local-1.5.0.tgz

# 打补丁（自动备份，可回滚）
node scripts/linux-adapter.mjs --apply --path ./package

# 检查是否就绪
node scripts/linux-adapter.mjs --path ./package
```

补丁后把 `package/` 交给 DSH 插件管理安装，设置 `DOUYIN_BROWSER_EXECUTABLE=/usr/bin/chromium`，
重启 DSH 即可试跑。完整步骤（装 Chromium、依赖、登录、验证、回滚）见 `docs/LINUX.md`。

## 诚实说明

开发机是 Windows，**未在真实 Linux 机器上完整跑通**。补丁与文档按上游 1.5.0 源码逐行核对，
并有单元测试覆盖「检查 / 打补丁 / 重复幂等 / 回滚 / 缺目录降级」。真实环境的表现（浏览器事件、
登录风控、无窗口模式）需要你在 Linux 上验证；出问题先 `--revert` 回滚，再把日志发仓库 Issues。

已知限制：上游的媒体分析（语音转写/视频理解）写的是 Windows `python.exe`，Linux 需自行接 python3；
不影响观看/私信主流程。抖音自动化属第三方行为，请自行评估平台规则与账号风险。

## 其它

- 本插件在 Linux 不装上游也完整可用：QQ 官方通道、记忆契约、中枢/互通桥/小镇互通。
- 适配器是纯 Node 脚本，Windows 上也能跑（用来准备副本或测试），不会改 Windows 行为。

## 验证

- 97 项单元测试全绿（新增 4 项适配器测试）；发布前自检全过；打包确定性（同树两次 sha 相同）。
