# 弧梦大肥鱼通用聊天插件 2.2.1 发布说明

- 修复 `persona_status` / 集成探测偶发报「Hub 不可达」：`/api/bridge/status` 首次统计较慢时原 900ms 超时太短；现改为 4s 超时并回退 `/api/status`，共用记忆路径同时从 Hub 状态读取。
- 配合数字中枢 1.0.5 索引优化：`/api/bridge/status` 约 0.6s、`/api/memory` 约 5ms。
- 其余同 2.2.0（DSH 内置设置页、中英双语、三家互通）。
