# 更新记录

## 2.3.1（2027-01-02）

- DSH 0.4.0-rc.2 兼容性复核：`engines.dsh` 已覆盖 0.4.0-rc.2；97 项测试通过，无功能改动。
- 对伪人插件的实测基线更新为 **1.5.5**（小镇 RC.2 兼容包，基于作者 1.5.4，仅 engines 增加 0.4.0-rc.2）；文档同步。
- 与数字中枢 1.0.6+、互通桥 0.2.0+、小镇插件保持原有互通。

## 2027-01-02 文档同步

- 伪人插件 `dsh-douyin-browser-local` 最新版为 **1.5.4**（2026-12-28，修复 DSH 0.4.0-rc.1 被 engines 版本声明跳过）；本插件 2.3.0 功能不变，兼容要求仍为 1.5.2+，建议直接用 1.5.4。

## 2.3.0（2027-01-01）

适配 DSH 0.4（已在 0.4.0-rc.2 实测）。

- `engines.dsh` 放宽到 `>=0.2.0-rc.2 <0.5.0-0`；DSH 0.4 不再把插件判为不兼容停用。
- 设置页语言注册改用 `ctx.effect(() => ctx.locale.register(NS, 'zh' / 'en', ...))`，DSH 0.4 下「通用聊天插件 / Arc Chat」中英切换正常。
- 版本号 2.3.0；功能、工具、配置结构不变，升级无需迁移数据；其余同 2.2.1。
- 文档补充：开源（MIT，GitHub `dsh-arc-fishperson`）与记忆评测自测成绩（见 README「开源与评测」与 `docs/benchmark-2.2.md`）。

## 2.2.1（2026-12-21）

- 修复 `persona_status` 偶发显示「Hub 不可达」：`/api/bridge/status` 首次查询工作区统计较慢（0.5-2s），原 900ms 超时太短；现 4s 超时并在失败时回退 `/api/status`，同时从 Hub 状态读取共用记忆路径。配合数字中枢 1.0.5（索引优化后 /api/bridge/status 约 0.6s）。
- 其余同 2.2.0。

## 2.2.0（2026-12-21）

DSH 内置化 + 双语 + 三家互通。

- 新增 `client.js`：在 DSH 设置页注册「通用聊天插件 / Arc Chat」页面，侧栏同步加入口；界面随 DSH 语言自动中英切换。
- 设置页提供打开数字中枢 / 记忆区快捷按钮，并列出 8 个工具与 14 项自检提示。
- 与数字中枢 1.0.5+、互通桥 0.2.0+、伪人插件 1.5.2+ 共用同一 Hub（4787）、共用记忆库与人格卡，零配置自动探测。
- 新增 `README.en.md` 英文说明；release 包附带。

## 2.1.0（2026-12-21）

适配 DSH 0.3.x / DeepSeek V4.1 1214。

- `engines.dsh` 从 `>=0.2.0-rc.2 <0.3.0-0` 放宽到 `>=0.2.0-rc.2 <0.4.0-0`，DSH 0.3.0-rc.2 不再把本插件判为不兼容停用。
- 兼容基线对齐伪人插件 **1.5.2**（DSH 0.3 必须 1.5.2+；1.5.0 会被 engines 停用，导致「设置 → 刷抖音」入口消失）。
- 文档补充：DSH 0.3 下加载顺序 / 设置页入口检查 / 版本不兼容时的表现。
- 功能、工具、配置结构不变；升级无需迁移数据。

## 2.0.4（2026-12-06）

Linux 真适配（实验性）：不止「插件本身能装」，还给出让上游伪人插件在 Linux 跑起来的方案。

- 新增 `lib/linux-adapter.mjs` + `scripts/linux-adapter.mjs`：
  - 给上游伪人插件目录打补丁：去掉 `package.json` 的 `os:win32`、把 Playwright 的
    `channel: 'msedge'` 改成可配置（Linux 用系统 Chromium）、浏览器探测函数支持 Linux 找 Chromium；
  - 自动备份 `.linux-bak`，`--revert` 一键回滚；`--check`/`--json` 只读检查就绪状态。
- 新增 `docs/LINUX.md`：从装 Chromium、`npm pack` 解压上游、打补丁、装进 DSH、登录、验证到回滚的完整步骤。
- Windows 行为不变（补丁里保留 win32 分支）；本插件在 Linux 不装上游也能用 QQ 通道与记忆互通。
- 诚实标注：开发机为 Windows，补丁与文档按上游 1.5.0 源码静态/单元验证，未在真实 Linux 实机跑通。
- 新增 4 项适配器单元测试（检查/打补丁/重复幂等/回滚/缺目录降级），测试总数 93 → 97。

## 2.0.3（2026-12-06）

伪人插件版本兼容与升级支持：不再只认 1.5.0 一个版本。

- 新增 `lib/compat.mjs`：版本解析/比较 + 兼容判定
  （`missing` 未安装 / `too-old` <1.4.4 / `ok` 1.4.4–1.5.x / `untested` 1.6–1.x / `unsupported` >=2.0 / `unknown`）。
- `persona_status.integrations.douyinPlugin` 增加 `compatibility`（level/version/min/tested/note）。
- 看门狗新增 `douyin-version` 检查（总 14 项）：太旧/未实测/2.x 给提醒，未安装不打扰；
  统计行显示「伪人插件 vX」。
- 新增 `scripts/douyin-compat.mjs`：通用兼容报告（安装版本、兼容判定、state 关键文件字段、
  播放账本、记忆库可读性、升级建议），支持 `--json`；只读、退出码恒 0。
- README 增加版本兼容矩阵与升级流程（check → 装新版 → verify/douyin-compat）。
- 新字段全部可选：旧版本/未安装时自动降级，不影响 QQ 通道与记忆互通。

## 2.0.2（2026-12-06）

跨平台：Windows / Linux 都能装、都能跑。

- 移除 `package.json` 的 `os: ["win32"]` 限制；运行时只依赖 Node 内置模块，无平台专属调用。
- 文档分平台：配置路径改为 `$DSH_HOME`（Windows 写 `%DSH_HOME%`），
  环境变量给 Windows PowerShell / Linux bash 两种写法，开发命令改为通用 shell。
- 新增 `test/platform.test.mjs`：断言包不再限制平台、运行时代码无 `cmd /c`、`mklink`、`powershell.exe`、
  写死盘符；路径统一走 `node:path` 与 `os.homedir()`。
- Linux 说明：上游伪人插件目前仅 Windows，Linux 上不装它也能用 QQ 通道、记忆契约、
  中枢 / 互通桥 / 小镇互通；看门狗会提示未安装伪人插件（预期行为）。
- 功能与 2.0.1 相同。

## 2.0.1（2026-12-06）

打通三端记忆互通（QQ / 抖音 / 弧梦小镇），全部走同一份 `shared.sqlite` 与弧梦互通桥。

- 新增记忆来源统计：`persona_status` 的 `memory.bySource` 直接显示伪人插件（抖音）、
  互通桥（`dsh-bridge`）、小镇（`arc-town`）、本插件（`xinhu-persona`）各写了多少条，证明是同一份库。
- 本插件 `persona_recall` 能召回：抖音观察、小镇日记（`town-diary`）、桥写的 `note`、
  其它插件写的 `persona-note`；QQ 摘要默认只藏 `origin=qq`，用 `includeQQ` 可显式召回。
- 小镇侧同步修复（本地 arc-town 插件）：日记真正写回共用库（不再隔离），摘要可读 QQ 摘要与桥 note，
  视频观察与小镇自身回灌仍排除。
- 隐私边界不变：摘要层按 `privacy` 过滤，`qq-private` 不进人格摘要；QQ 是否跨端可读由各端开关控制。

## 2.0.0（2026-12-06，首个公开发布版）

弧梦大肥鱼通用聊天插件 V2.0，针对伪人插件（`dsh-douyin-browser-local`）的专项优化配套插件，非官方出品。
感谢原作者 [@LockyBee](https://github.com/LockyBee) 的开源项目 [dsh-douyin-agent](https://github.com/LockyBee/dsh-douyin-agent)。

- 兼容伪人插件 1.5.0：`video-limits-v2`、`needs_user`、`lastSwitchDiagnostic`、`video-usage.json`。
- 人格与记忆契约：只读人格卡；按固定字段读写共用 `shared.sqlite`，去重/脱敏/事务。
- 运行看门狗 13 项：时段、调度、锁、观看暂停、换片诊断、播放账本、token 盲区、兴趣停更、日报、记忆库。
- QQ 官方 QQbot 通道：AppID/AppSecret、WebSocket 网关、C2C/群 @ 被动回复、许可名单、静默时段、每日预算、去重。
- 兼容 XINHU 数字中枢 / 弧梦互通桥 / 弧梦小镇。
- 发布工具：升级兼容检查、升级后验收、QQ 离线自检、发布前自检、确定性打包。
- 8 个工具：`persona_status / persona_recall / persona_remember / persona_health / qqbot_status / qqbot_allow / qqbot_control / persona_config`。
- 不修改伪人插件任何文件；不读浏览器登录资料与私信正文。

## 0.1.1（2026-12-06，内部迭代版）

对齐伪人插件官方 1.5.0 的实际行为，升级后不再「看不懂新状态」。

- 看门狗从 10 项扩到 13 项：
  - `watch-needs-user`：识别 1.5.0 的 `needs_user`（需人工验证/处理），区分 `verify` 与其它暂停原因。
  - `watch-switch`：读取 `lastSwitchDiagnostic`，认出「直播卡片换片未确认」并给对应建议，不再当成普通失败。
  - `usage-video-ledger`：读取 1.5.0 新增的 `video-usage.json` 真实播放时长账本（今日秒数/天数/活跃租约）。
- `watch-state` 采集扩展：`phase`、`lastErrorCode`、`recovery`、`switchFailure`（tool/stage/reasonCode/候选数/歧义）。
- 调度统计兼容 1.5.0 的 `acknowledged` 回执状态。
- `persona_health` 统计行增加「观看状态 + 今日播放秒数」。
- `verify-douyin-1.5.0.mjs` 升级后验收同步扩展：needs_user、换片诊断、真实播放账本三项。
- 兼容旧版：1.4.x 没有这些文件/字段时自动降级为不提示或提醒，不会报错。

## 0.1.0（2026-12-06）

首个内部版本，供发布前验证。

- 人格层：只读伪人插件共用人格卡；读人格学习状态只输出摘要；QQ/DSH 提示词拼装。
- 记忆契约：`shared.sqlite` 契约读写（召回/写入/摘要/健康检查），去重、脱敏、原子事务；兼容 `origin` 枚举。
- 兼容层：XINHU 数字中枢 facts 刷新、互通桥同名库互不冲突、小镇摘要读取规则。
- 运行看门狗：调度失败、锁残留、额度盲区、兴趣停更、日报缺失、时段超限（1.5.0 上限 16）检查。
- QQ 官方 QQbot 通道：AppID/AppSecret → access_token、WebSocket 网关、C2C/群 @、被动回复、许可名单、静默时段、每日预算、去重；`qqbot.apiBase` 可配（默认生产域名，可切沙箱域名）。
- 升级工具：`check-douyin-upgrade.mjs`（`--proposal` 只出提议、`--apply` 先备份再合并时段）、`verify-douyin-1.5.0.mjs`（升级后只读验收）。
- 自检与发布：`qqbot-selftest.mjs`（QQ 通道离线自检，不联网）、`preflight.mjs`（语法+单测+打包+zip 校验一键跑）。
- 打包可复现：自带确定性 ZIP 写入器（`scripts/zip.mjs`），不依赖 tar / PowerShell，同一份源码多次打包得到同一个 SHA256。
- `persona_status` 新增兼容面探测：中枢可达性/是否共用同一记忆库、互通桥/小镇/伪人插件安装版本。
- 看门狗提醒可选注入系统提示（`ops.attachHealthNote`，默认关）。
- 工具：`persona_status / persona_recall / persona_remember / persona_health / qqbot_status / qqbot_allow / qqbot_control / persona_config`。
- 不修改伪人插件文件；不读浏览器登录资料与私信正文。
