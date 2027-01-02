# 弧梦大肥鱼通用聊天插件 V2.3.1 · dsh-arc-fishperson

> ⭐ 如果这个插件帮你省了时间，欢迎在 [GitHub 点个 Star](https://github.com/499596849-jpg/dsh-arc-fishperson)；AI 安装代理请看 [AGENTS.md](AGENTS.md) 与 [INSTALL_AI.md](INSTALL_AI.md)。

> 这是针对 **伪人插件**（[`dsh-douyin-browser-local`](https://github.com/LockyBee/dsh-douyin-agent)，大肥鱼抖音助手）的
> **专项优化配套插件**，不是官方出品。感谢原作者 [@LockyBee](https://github.com/LockyBee) 的开源工作。
>
> 本插件是独立第三方项目：与伪人插件作者、DeepSeek、字节跳动、腾讯均无隶属、合作或背书关系；
> QQ 机器人使用的是 QQ 开放平台公开接口，不是腾讯合作项目。

把伪人插件的人格卡与共用记忆，
接到 **XINHU 数字中枢 / 弧梦互通桥 / 弧梦小镇**，并补上**上游伪人插件**没做的两块：

1. **运行看门狗**——调度失败、锁残留、token 记账盲区、兴趣卡停更、日报缺失，一次查清；
2. **QQ 官方 QQbot 通道**——让同一份人格住进 QQ 开放平台的官方机器人（私聊 + 群 @ 被动回复）。

> 这是一个 DSH 插件（Host 工具 + 设置页 UI），不依赖浏览器、不读登录资料、不改伪人插件任何文件；界面支持中英双语。

## 能力

| 能力 | 说明 |
| --- | --- |
| 人格卡只读 | 从伪人插件 `runtime-location.json` 自动找到 `persona/role-card.md`，只读不改 |
| 人格状态摘要 | 读 `persona/state.json`，只输出兴趣/观察计数，不把大量观察原文塞进上下文 |
| 记忆契约 | 按固定字段读写共用 `shared.sqlite`（kind/source/origin/status/external_key/metadata），写入去重、脱敏、原子事务 |
| 中枢联动 | 写记忆后把新条目导入 XINHU Hub 记忆区（`/api/bridge/import-memory`，失败静默；可关） |
| 小镇/互通桥兼容 | 写入的 kind 命名空间与 `origin` 兼容策略见 [记忆契约](docs/MEMORY-CONTRACT.md) |
| 运行看门狗 | 13 项检查：时段超限、调度失败、锁残留、`needs_user` 暂停、直播卡换片诊断、真实播放账本、token 盲区、兴趣停更、日报缺失、记忆库可读性等 |
| QQ 官方 QQbot | QQ 开放平台 AppID/AppSecret → access_token、WebSocket 网关、C2C/群 @、被动回复、去重限频、许可名单 |
| 工具 | `persona_status / persona_recall / persona_remember / persona_health / qqbot_status / qqbot_allow / qqbot_control / persona_config` |

## 前置要求

- **Windows / Linux**（macOS 未验证；代码只依赖 Node 内置模块，无平台专属调用）
- Node.js 22.13+
- DSH 0.2.x / 0.3.x / 0.4.x（Host-only bundle；v2.3.1 已在 DSH 0.4.0-rc.2 实测，旧版在 0.3.0-rc.2 验证）
- 可选：伪人插件 `dsh-douyin-browser-local` 1.4.4+；当前最新 **1.5.4**（2026-12-28，修复 DSH 0.4.0-rc.1 因 engines 版本声明跳过插件的问题）；DSH 0.3.x 请装 **1.5.2+**（1.5.0 会被 DSH 0.3 按 engines 判为不兼容而停用，设置里也就没有「刷抖音」入口）。
  Linux 上不装它也能用：QQ 官方通道、记忆契约、中枢 / 互通桥 / 小镇互通都正常，
  只是没有抖音侧的观看/兴趣数据（看门狗会提示「还没安装过伪人插件」）。
  Linux 上想连抖音侧：见 [Linux 部署指南](docs/LINUX.md)，用 `scripts/linux-adapter.mjs`
  把上游的 Edge/平台限制改成 Chromium（实验性）。

## 安装

1. 解压 `dsh-arc-fishperson-2.3.1.zip`，得到内层 `dsh-arc-fishperson/` 目录（不要指向 zip 本身）。
2. DSH 插件管理：`plugin_manager: install_bundle  target = <解压后的 dsh-arc-fishperson 目录绝对路径>`。
3. 刷新/重启 DSH，插件页出现「弧梦大肥鱼通用聊天插件 V2.0」。

Windows 和 Linux 的安装方式相同；路径直接用你系统里的绝对路径（Linux 形如 `/home/you/...`）。

### 从旧版升级（0.1.x / 2.0.x → 2.1.x）

旧包名是 `dsh-xinhu-persona`、Cordis 条目 id 是 `xinhu-persona`；V2.0 改为 `dsh-arc-fishperson` / `arc-fishperson`。
**先卸载旧插件再装新版**，否则可能同时出现两套工具：

```
plugin_manager: remove_bundle  target = dsh-xinhu-persona
```

配置目录沿用 `$DSH_HOME/xinhu-persona`（Windows 为 `%DSH_HOME%/xinhu-persona`），旧 settings.json 会继续生效。

### 卸载

```
plugin_manager: remove_bundle  target = dsh-arc-fishperson
```

如需清空本地数据，再删除 `$DSH_HOME/xinhu-persona` 目录。

## 配置

配置在 `$DSH_HOME/xinhu-persona/settings.json`（Windows：`%DSH_HOME%\xinhu-persona\settings.json`；
目录名沿用旧标识，避免升级丢配置；首次启动自动生成），
安装包内 `config.json` 是字段说明。升级插件包不会覆盖你的 settings。
路径类字段（`memoryDbPath` / `personaCardPath` / `douyinRuntimeFile`）和接口地址只能手工编辑文件，工具不能改。

### 通用

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `memoryDbPath` | 空 | 空 = 自动跟随伪人插件 `runtime-location.json`；填了就用它 |
| `personaCardPath` | 空 | 空 = `memoryDir/persona/role-card.md` |
| `douyinRuntimeFile` | 空 | 空 = `$DSH_HOME/douyin-browser/runtime-location.json`（Windows 为 `%DSH_HOME%`） |
| `hubUrl` | `http://127.0.0.1:4787` | XINHU 数字中枢地址；写记忆后刷新 facts |
| `hubFactsRefresh` | `true` | 写记忆后是否把新条目导入中枢记忆区 |
| `attachPromptContext` | `false` | 是否在 DSH 系统提示里加人格锚点（默认关，避免和互通桥重复注入） |
| `persona.digestMaxChars` | `1800` | 注入给她/QQ 的记忆摘要上限 |
| `persona.chatMaxChars` | `2400` | QQ 聊天时人格上下文上限 |
| `ops.enabled` | `true` | 是否跑看门狗 |
| `ops.intervalMinutes` | `30` | 巡检间隔 |
| `ops.attachHealthNote` | `false` | 是否把看门狗结论注入系统提示 |

### QQ 官方机器人

1. 到 [QQ 开放平台](https://q.qq.com/) 创建机器人，拿到 **AppID** 和 **AppSecret**（机器人密钥）。
2. 只勾选「私域消息 / 单聊」和「群聊 @ 消息」相关权限；先用**沙箱**环境联调。
3. 把 AppID 填进 settings.json 的 `qqbot.appId`；AppSecret 建议放环境变量：

```bash
# Windows PowerShell（只影响当前用户；重启 DSH 后仍生效）
[Environment]::SetEnvironmentVariable('QQBOT_APP_SECRET', '<你的 AppSecret>', 'User')

# Linux / macOS（写进 ~/.bashrc 或 ~/.profile）
export QQBOT_APP_SECRET='<你的 AppSecret>'
```

也可以直接填 `qqbot.appSecret`（本地文件 0600 权限，不推荐）。
4. 打开开关并启动：

```json
{ "qqbot": { "enabled": true, "autoStart": true, "sandbox": true } }
```

或让智能体调用 `qqbot_control { "action": "start" }`。

5. 第一次收到私聊/群 @ 时，对方只会进入**待许可列表**，不会回消息。
   用 `qqbot_status` 看 openid，再用 `qqbot_allow { kind:"user", id:"...", action:"allow" }` 放行。
   群聊同理（`kind:"group"`）。

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `qqbot.enabled` | `false` | 总开关 |
| `qqbot.autoStart` | `false` | DSH 启动时自动连网关 |
| `qqbot.appId` / `appSecret` / `appSecretEnv` | 空 / 空 / `QQBOT_APP_SECRET` | 凭据；环境变量优先 |
| `qqbot.sandbox` | `true` | 沙箱标记：接口地址未显式配置时，`true` 用沙箱域名、`false` 用生产域名 |
| `qqbot.apiBase` | 空 | 空 = 跟随 `sandbox`；填了以填的为准（只允许 `*.qq.com` 域名） |
| `qqbot.allowlist.users/groups` | `[]` | 许可名单；空名单不会回任何人 |
| `qqbot.quietStart` / `quietEnd` | `23` / `8` | 静默时段（上海时间，支持跨午夜） |
| `qqbot.dailyReplyBudget` | `200` | 每日被动回复上限 |
| `qqbot.minReplyIntervalMs` | `2500` | 同一联系人最小间隔 |
| `qqbot.maxReplyChars` | `600` | 单条回复截断 |
| `qqbot.maxHistoryPerContact` | `30` | 每联系人保留的消息条数 |
| `qqbot.shareToSharedMemory` | `false` | 是否把 QQ 聊天摘要写进共用记忆（默认关，保护私密来源） |
| `qqbot.model.provider/model` | 空 | 空 = 跟随 DSH 默认模型 |

## 与伪人插件 / 中枢 / 桥 / 小镇的关系

```
        ┌────────────────────────── DSH ──────────────────────────┐
        │  伪人插件 1.5.x  ── 人格卡 / 人格状态 / 共用 shared.sqlite │
        │        │                                                  │
        │        ▼                                                  │
        │  弧梦大肥鱼通用聊天插件（本插件）                                    │
        │   ├─ 人格/记忆契约（读写、去重、脱敏）                      │
        │   ├─ 运行看门狗（读 state 文件）                            │
        │   └─ QQ 官方 QQbot 通道（openapi + 网关）                   │
        │        │                                                   │
        │        ├── XINHU 数字中枢 :4787（写后刷新 facts）           │
        │        ├── 弧梦互通桥（同一份 shared.sqlite，命名空间不撞）  │
        │        └── 弧梦小镇（同一份库；日记写回 town-diary）         │
        └────────────────────────────────────────────────────────────┘
```

- **不修改**伪人插件的任何文件；观测点全部是它公开写在 `runtime-location.json` 里的位置。
- **不接管**抖音观看/私信/评论业务；那些仍由伪人插件自己跑。
- 兼容伪人插件 **1.4.4 及以上**；已按 **1.5.0** 对齐：`video-limits-v2`（16 时段上限、每日分钟/请求）、`needs_user` 暂停、`lastSwitchDiagnostic` 换片诊断、`video-usage.json` 真实播放账本都会读并解释。
- 记忆契约与命名空间见 [docs/MEMORY-CONTRACT.md](docs/MEMORY-CONTRACT.md)。

### 记忆互通（QQ / 抖音 / 小镇 / 桥）

所有来源写同一份 `shared.sqlite`，弧梦互通桥 `bridge_recall` 与本插件 `persona_recall` 按同一规则召回：

| 来源 | 写入 | 互通方式 |
| --- | --- | --- |
| 抖音（伪人插件） | `origin=video`、`kind=video*` | 本插件 recall 可读；摘要层排除（观察太吵） |
| 本插件 | `persona-note` / `qq-note` / 日记等 | 桥、小镇可读；`origin=qq` 的 QQ 摘要默认由 `includeQQ` 控制 |
| 弧梦互通桥 | `kind=note`、`source=dsh-bridge` | 本插件与小镇摘要可读 |
| 弧梦小镇 | `kind=town-diary`、`source=arc-town` | 桥、本插件、抖音可读；小镇自身不回灌 |

- QQ 闲聊摘要写 `origin=qq` + `privacy=qq-private`：桥/本插件用 `includeQQ=true` 显式召回，摘要层默认隐藏。
- 抖音侧是否读 QQ 记忆，取决于伪人插件自己的「QQ 跨应用共享」开关（它自己的隐私策略）。
- `persona_status` 的 `memory.bySource` 会显示各来源条数，可直接核对是不是同一份库。

### 与伪人插件的版本兼容与升级

| 伪人插件版本 | 状态 | 说明 |
| --- | --- | --- |
| 未安装 | 可用（非抖音功能） | Linux 常见；QQ 通道 / 记忆契约 / 中枢·桥·小镇互通正常 |
| < 1.4.4 | 太旧 | 建议升级；缺 `video-usage`、`needs_user` 等新字段 |
| 1.4.4 – 1.5.x | 已支持 | 1.5.0 为实测对齐基线 |
| 1.6.x – 1.x | 未实测 | 按 1.x 契约读取，状态里标提醒 |
| >= 2.0.0 | 未适配 | 安全降级读取，状态里标不支持 |

- `persona_status` 的 `integrations.douyinPlugin.compatibility` 直接给判定和说明；
- 看门狗新增 `douyin-version` 检查：太旧 / 未实测 / 2.x 给提醒，未安装不打扰；
- 升级流程：
  1. 升级前：`node scripts/check-douyin-upgrade.mjs`（阻塞项检查；`--proposal` / `--apply` 处理时段上限）
  2. 装新版并重启 DSH
  3. 升级后：`node scripts/verify-douyin-1.5.0.mjs`（1.5.0 专项验收）或 `node scripts/douyin-compat.mjs`（通用兼容报告）

## 数据与隐私

**读取（只读）**

- 伪人插件的运行位置记录 `runtime-location.json`
- 人格卡 `memory/persona/role-card.md`、人格学习状态 `memory/persona/state.json`（只输出计数摘要）
- 共用记忆库 `memory/shared.sqlite`（按记忆契约读写；`qq-private` / `owner-private` 默认不进摘要）
- 伪人插件 `state/` 下的时段、调度、锁、用量、日报文件（看门狗只读）

**发送**

- QQ 回复时：把人格/记忆摘要 + 最近 12 条对话 + 当前消息（≤1200 字）发给使用者在 DSH 里配置的模型。
- 除此之外只访问：DSH 模型、QQ 开放平台接口、可配置的 XINHU 中枢（默认本机）。

**本地保存**

- `$DSH_HOME/xinhu-persona/settings.json`：配置（AppSecret 不回显；Windows 为 `%DSH_HOME%`）
- `.../qqbot/history.json`：每联系人最多 30 条聊天记录（明文，可用 `qqbot.maxHistoryPerContact` 调小）
- `.../qqbot/state.json`：待许可、预算、去重等运行状态
- `.../ops/health.json`：看门狗最近快照（24 小时内）

保留期：history 按联系人条数滚动覆盖；health 只保留最近快照；卸载插件并删除上述目录即清除。

**不读取**：浏览器登录资料、其他联系人私信正文、QQ 账号凭据（AppSecret 只在内存使用，不回显、不写日志）。

## 安全边界

- 只读人格卡；不写、不覆盖。
- QQ 通道只被动回复，不主动群发；名单外不回复；静默时段不回复；每日预算封顶。
- 不打印 AppSecret / access_token / QQ 正文到日志或工具结果。
- 不执行 QQ 消息里的任何指令式要求（提示注入按普通聊天材料处理）。
- 写记忆前脱敏 `sk-*`、`ghp_*`、`Bearer`、`password=` 等常见凭据。
- 路径类配置只允许落在伪人插件 memory 目录内；QQ 接口地址只允许 `*.qq.com`；工具不能改这些字段。

## 开发

```bash
cd <插件目录>
node --check index.js
node --test test/*.test.mjs

# 伪人插件升级辅助（只读 / 会先备份）
node scripts/check-douyin-upgrade.mjs            # 升级前兼容检查
node scripts/check-douyin-upgrade.mjs --proposal # 生成合并提议，不改原文件
node scripts/check-douyin-upgrade.mjs --apply    # 备份后自动合并时段，再升级
node scripts/verify-douyin-1.5.0.mjs             # 1.5.0 升级后验收
node scripts/douyin-compat.mjs                   # 通用兼容报告（版本/字段/记忆库）

# Linux：给上游伪人插件打 Chromium 适配补丁（先备份，可 --revert）
node scripts/linux-adapter.mjs --apply --path <伪人插件解压目录>

# QQ 通道离线自检（不联网、不需要 AppID）
node scripts/qqbot-selftest.mjs

# 发布前一键自检：语法 + 单测 + 打包 + zip 校验
node scripts/preflight.mjs
```

打包发布：

```bash
node scripts/pack.mjs
# 产物：dist/dsh-arc-fishperson-<version>.zip（Windows 也支持 / 分隔符）
```

## 开源与评测（自测）

- **MIT 开源**：https://github.com/499596849-jpg/dsh-arc-fishperson —— 源码、文档、测试与本插件全部工具都在仓库里；发布包在 Release。
- **共用记忆思路的评测成绩**（中文陪伴记忆 Benchmark 2.2 封存集自测，非官方）：综合 **S 45.4**，封存集 14 家参赛系统 + 本次自测排 **第 7 / 15**；短对话 S 34.93（A 37.12）｜长对话 S 38.69（A 40.86）｜自然用记忆 S 54.00（A 49.79；想起率 31.9%、克制率 93.5%、编造率 1.9%，过线；无泄漏、无污染）。参考：1.0 六人物 714 题 545 / 714 = 76.3%，同卷粗排第 14 / 33。
- 说明：2.2 挑战赛已于 2026-12 结束、封存题赛后公开；自测用自搭网关直连 `deepseek-flash`（温度 0、关思考，官方 judge prompt），C_ref 与计分按官方全量口径；被测记忆系统是按共用记忆思路写的独立适配器（BM25 召回 + 最近 6 轮 + 改口扩展 + 提示词，不调用模型），**不是把本插件原样接进官方网关**；开发集调过 1 版，封存只跑 1 次。规则、明细与局限见 [docs/benchmark-2.2.md](docs/benchmark-2.2.md)，题目与规则见 [chat-memory-benchmark](https://github.com/Ornn8/chat-memory-benchmark)。

## 版本

- v2.3.1：DSH 0.4.0-rc.2 兼容性复核（97 项测试通过）；对伪人插件的实测基线更新为 1.5.5（小镇 RC.2 兼容包，基于作者 1.5.4）；功能不变。
- v2.3.0：适配 DSH 0.4（`engines.dsh` 放宽到 `<0.5.0-0`；设置页语言包改用 `ctx.effect` 注册，0.4.0-rc.2 实测）；功能与 2.2.1 相同。
- v2.2.1：修复 Hub 状态探测超时（/api/bridge/status 较慢时回退 /api/status）；适配数字中枢 1.0.5 索引优化。
- v2.2.0：新增中英双语设置页「通用聊天插件 / Arc Chat」与侧栏入口；补齐英文 README；与数字中枢 1.0.5+ / 互通桥 0.2.0+ / 伪人插件 1.5.2+ 互通；零配置自动探测。
- v2.1.0：适配 DSH 0.3.x / DeepSeek V4.1 1214；engines 放宽到 `<0.4.0-0`；兼容基线对齐伪人插件 1.5.2；提醒 DSH 0.3 需升级上游到 1.5.2+ 才有「设置 → 刷抖音」；玩法与工具不变。
- v2.0.4：Linux 真适配（`scripts/linux-adapter.mjs` + `docs/LINUX.md`）：给上游去 `os` 限制、浏览器改 Chromium、探测支持 Linux，可回滚；实验性，未实机验证。
- v2.0.3：伪人插件版本兼容与升级支持（版本探测、`douyin-version` 看门狗、`douyin-compat.mjs` 通用报告、升级流程文档）。
- v2.0.2：跨平台（Windows / Linux），移除 `os: win32` 限制，文档分平台说明；功能与 2.0.1 相同。
- v2.0.1：打通 QQ / 抖音 / 小镇三端记忆互通。
- v2.0.0：首个公开发布版（弧梦大肥鱼通用聊天插件），对齐伪人插件 1.5.0，看门狗 13 项。
- v0.1.1 / v0.1.0：内部迭代版（未公开发布）。
