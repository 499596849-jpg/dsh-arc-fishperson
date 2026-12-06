# 记忆契约 v1（弧梦大肥鱼通用聊天插件）

本契约定义**多个插件共用同一份伪人插件记忆库**时的写法。库文件由伪人插件
（`dsh-douyin-browser-local` 的 `qq-sync.mjs`）建表和维护；其他插件只能读写，不能改表结构。

## 1. 库与表

- 位置：伪人插件 `runtime-location.json` 里的 `memoryDbPath`（默认 `$DSH_HOME/douyin-browser/memory/shared.sqlite`，Windows 为 `%DSH_HOME%`；
  换机/换盘以记录为准）。
- 表：`memory_entries`（事实/记忆）、`qq_sync_state`（QQ 同步水位）、`memory_dependencies`（派生依赖）、
  `memory_source_times`（源更新时间）。
- `memory_entries` 列：

| 列 | 约定 |
| --- | --- |
| `kind` | 记忆类型。下文的命名空间规则；≤40 字 |
| `content` | 正文。≤8000 字；写前脱敏 |
| `source` | 写入方标识：`xinhu-persona` / `arc-town` / `dsh-bridge` / `qqbot` |
| `sources_json` | JSON 数组字符串，如 `["xinhu-persona"]` |
| `video_id` / `url` / `author` | 只给视频观察用；非视频写 NULL |
| `title` | 可选标题，≤200 字 |
| `metadata_json` | JSON 字符串，见第 3 节 |
| `created_at` / `updated_at` | 毫秒时间戳 |
| `origin` | 兼容枚举，见第 2 节 |
| `status` | `observed-video`（观看事实）/ `recorded-note`（笔记） |
| `external_key` | 去重键，唯一索引；见第 4 节 |

**禁止**：`ALTER TABLE`、建新表、改触发器、删别人的行。需要新字段时用 `metadata_json`。

## 2. `origin` 兼容策略

伪人插件的 `douyin_recall` 只接受 `video / qq / qq-history` 三种 origin；
互通桥默认过滤 `qq`/`qq-history`；小镇摘要只读非视频 kind。

| 写入场景 | `origin` | 说明 |
| --- | --- | --- |
| 可共享的记忆（身份、约定、偏好、日记、跨端摘要） | `video` | 兼容占位。真实来源写 `metadata.provenance`，隐私级别写 `metadata.privacy` |
| QQ 私聊/群聊原文镜像（将来由 qq 同步写入） | `qq` | 只在 QQ 侧与显式 `includeQQ` 时可见 |
| QQ 历史镜像 | `qq-history` | 同上 |

> 约定：`origin` 是**兼容枚举**，不是真实来源。真实来源永远看 `source` + `metadata.provenance`。

## 3. `metadata_json` 结构

```json
{
  "schema": 1,
  "system": "xinhu-persona",
  "provenance": "qqbot | dsh-chat | arc-town | bridge | douyin",
  "privacy": "shareable | owner-private | qq-private",
  "channel": "qq | douyin | dsh | town",
  "contactKind": "user | group | null",
  "sourceMemoryRefs": [12, 13]
}
```

- `privacy=shareable`：可被其他端摘要/召回。
- `privacy=owner-private`：只给主人自己看（例如配置心得），不注入外部通道。
- `privacy=qq-private`：只在 QQ 通道内使用，其他端必须过滤。
- `sourceMemoryRefs`：派生记忆引用来源 id（伪人插件会按它做失效清理，最多 64 个）。

## 4. 命名空间与去重键

`external_key` 必须全局唯一，格式 `<命名空间>:<摘要>`：

| 写入方 | 命名空间 | 示例 |
| --- | --- | --- |
| 弧梦大肥鱼通用聊天插件 | `xinhu-persona:`（命名空间沿用旧标识，兼容已写入数据） | `xinhu-persona:3f2a…` |
| 弧梦小镇 | `arc-town:` | `arc-town:diary:2026-12-06` |
| 弧梦互通桥 | `dsh-bridge:` | `dsh-bridge:3f2a…` |
| XINHU 中枢 | `hub-bridge:` | `hub-bridge:…` |
| QQ 官方通道 | `qqbot:` | `qqbot:user:<sha>` |
| 伪人插件 QQ 同步 | `<namespace>:memory:<id>` / `<namespace>:message:<id>` | 由 `qq_sync_state` 管理 |

写入方必须自己生成稳定键（同内容重复写不新增行）；已存在则跳过并返回已有 id。
不要碰其他命名空间的行：QQ 同步的清理只删自己命名空间下的 `external_key`。

## 5. kind 约定

| 前缀/值 | 含义 | 谁写 | 谁应读 |
| --- | --- | --- | --- |
| `video` | 抖音视频观察事实 | 伪人插件 | 伪人日报/兴趣 |
| `persona` / `preference` | 人格、偏好 | 伪人插件 | 人格上下文 |
| `persona-note` | 通用笔记 | 本插件 | 桥/中枢/QQ |
| `persona-diary` | 日记 | 本插件 | 桥/中枢/QQ |
| `town-policy` / `town-note` / `town-diary` | 小镇扮演与规则 | 小镇 | 小镇优先；外部摘要建议跳过 `town-*` |
| `qq-note` | QQ 聊天摘要（`shareToSharedMemory` 开启时） | 本插件 | 仅 `privacy != qq-private` 时 |
| `note` | 旧版通用笔记 | 互通桥 | 全部 |

**读取侧规则**：
- 伪人插件 `douyin_recall`：默认 `origin != qq/qq-history`。
- 小镇摘要：跳过 `video`、`town-*`，以及 `metadata.privacy=qq-private`。
- 中枢 facts 导入：只按配置的源目录（日报/共用记忆）导入，不直接读本契约新增行。

## 6. 写入流程（各端统一）

1. `content` 非空、≤8000 字，先脱敏（`sk-*`、`ghp_*`、`Bearer`、`api_key=`、`password=` 等）。
2. 计算 `external_key`；`INSERT` 前先查重。
3. `BEGIN IMMEDIATE` → `INSERT` → `COMMIT`；异常 `ROLLBACK`。
4. `busy_timeout=3000`。
5. 写成功后（可选）触发中枢 facts 刷新。

## 7. 兼容性检查

插件升级或伪人插件从 1.4.x 升到 1.5.x 后，跑一次契约检查：

```powershell
node --test test/memory.test.mjs
```

看门狗 `persona_health` 会同时检查：
- 记忆库能否打开、`memory_entries` 列是否完整；
- `video-policy.json` 时段数是否超过 1.5.0 的 16 段上限（超了 1.5.0 会拒绝启动）；
- 调度失败、锁残留、token 盲区、兴趣停更、日报缺失。

## 8. 已知边界

- 伪人插件 1.5.0 新增 `conversation-memory / memory-policy / memory-retrieval / qq-history-reader`，
  这些是它内部实现，本契约只保证**行级兼容**，不承诺调用它的内部模块。
- QQ 官方通道当前只写摘要（`qq-note`），不把聊天原文入库；原文留在 `xinhu-persona/qqbot/history.json`。
- 如果伪人插件将来修改表结构，`inspectDatabase` 会报 `warnings`，先看 `persona_health` 再写入。
