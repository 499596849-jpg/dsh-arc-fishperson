# 弧梦鱼人插件 2.0.1 发布说明

## 这次修的是「记忆互通」

上一版每个来源各记各的，小镇日记写完就隔离、QQ 摘要三方摘要级全排除。这版把链路接回同一份 `shared.sqlite`：

- **小镇日记写回**：`kind=town-diary`、`source=arc-town`、`origin=video`，带 `external_key` 去重；
  抖音 `douyin_recall`、互通桥 `bridge_recall`、本插件 `persona_recall` 都能看到。
- **小镇摘要放宽**：可读本插件共享记忆、桥写的 `note`、QQ 摘要（`qq-note`）；
  仍排除抖音观察（太吵）、小镇自身回灌、QQ 原话（`qq-chat`）。
- **本插件召回**：能读抖音观察、小镇日记、桥 note、其它插件 `persona-note`；
  QQ 摘要默认藏 `origin=qq`，`includeQQ=true` 显式召回。
- **来源可见**：`persona_status` 的 `memory.bySource` 显示 `douyin / xinhu-persona / dsh-bridge / arc-town` 分布。

## 隐私边界（不变）

- 摘要层按 `privacy` 过滤：`qq-private` / `owner-private` 不进人格摘要。
- QQ 原话（`qq-chat`）不进小镇摘要；QQ 摘要是否进其它端，由各端开关决定。
- 抖音侧能否读 QQ 记忆，取决于伪人插件自己的「QQ 跨应用共享」开关（它自己的策略）。

## 验证

- 三端互通验证脚本：21/21 通过（真实库副本模拟插件/小镇/桥三方写入与召回）。
- 84 项单元测试全绿；发布前自检全过；打包确定性（同树两次 sha 相同）。

## 安装

同 2.0.0：解压后指向 `dsh-arc-fishperson/` 目录安装；旧配置继续生效。
从 2.0.0 升级直接替换目录即可。
