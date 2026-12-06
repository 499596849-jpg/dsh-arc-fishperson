# 弧梦鱼人插件 V2.0

> 针对 **伪人插件**（[`dsh-douyin-browser-local`](https://github.com/LockyBee/dsh-douyin-agent) / 大肥鱼抖音助手）的
> **专项优化配套插件**，不是官方出品。感谢原作者 [@LockyBee](https://github.com/LockyBee) 的开源工作。
>
> 独立第三方项目：与伪人插件作者、DeepSeek、字节跳动、腾讯均无隶属、合作或背书关系；
> QQ 机器人使用 QQ 开放平台公开接口，不是腾讯合作项目。

## 这个插件解决什么

伪人插件负责在抖音上「过日子」：刷视频、记兴趣、回私信、出日报。
本插件不抢它的活，只补上游没做的三块：

1. **人格与记忆契约**——把人格卡、人格状态、共用记忆库用统一字段读写，多个插件不再各写各的；
2. **运行看门狗 13 项**——调度失败、锁残留、`needs_user` 暂停、直播卡换片、真实播放账本、
   token 盲区、兴趣停更、日报缺失、时段超限、记忆库可读性，一次查清并给修复建议；
3. **QQ 官方 QQbot 通道**——同一份人格卡与记忆，接到 QQ 开放平台的官方机器人（C2C 私聊 + 群 @ 被动回复）。

同时兼容 **XINHU 数字中枢 / 弧梦互通桥 / 弧梦小镇**。

## 主要能力

- 只读伪人插件人格卡；不修改上游任何文件
- 按契约读写共用 `shared.sqlite`：去重、脱敏、原子事务，`origin` 枚举兼容伪人插件
- 写记忆后导入 XINHU Hub 记忆区（失败静默）
- 伪人插件 1.5.0 对齐：`video-limits-v2`、`needs_user`、`lastSwitchDiagnostic`、`video-usage.json`
- QQ 官方 QQbot：AppID/AppSecret → access_token、WebSocket 网关、被动回复、许可名单、静默时段、每日预算、去重
- 发布工具：升级兼容检查、升级后验收、QQ 离线自检、发布前自检、确定性打包

## 安装

1. 解压 `dsh-arc-fishperson-2.0.0.zip`，得到内层 `dsh-arc-fishperson/` 目录。
2. DSH 插件管理：`plugin_manager: install_bundle  target = <插件目录>`。
3. 刷新/重启 DSH，插件页出现「弧梦鱼人插件 V2.0」。

前置：Windows、Node.js 22.13+、DSH 0.2.x、已安装伪人插件 `dsh-douyin-browser-local` 1.4.4+。

### 从旧预览版升级（0.1.x → 2.0.0）

先卸载旧包（旧包名 `dsh-xinhu-persona`），再装新版，避免出现两套工具：

```
plugin_manager: remove_bundle  target = dsh-xinhu-persona
```

配置目录沿用 `%DSH_HOME%/xinhu-persona`，旧配置继续生效。

### 卸载 / 回滚

```
plugin_manager: remove_bundle  target = dsh-arc-fishperson
```

删除 `%DSH_HOME%/xinhu-persona` 可清掉本地配置与 QQ 聊天记录。本插件不改伪人插件数据，回滚无需动伪人插件。

## 数据与隐私

- **读取**：人格卡、人格状态（只输出计数摘要）、共用记忆库、伪人插件 state（看门狗只读）。
- **发送**：QQ 回复时把人格/记忆摘要 + 最近 12 条对话 + 当前消息（≤1200 字）发给使用者配置的 DSH 模型；不额外上传。
- **本地保存**：`settings.json`、`qqbot/history.json`（每联系人最多 30 条明文）、`qqbot/state.json`、`ops/health.json`。
- **不读取**：浏览器登录资料、其他联系人私信正文；AppSecret 只在内存使用，不回显、不写日志。

详见 [README 的数据与隐私章节](README.md) 与 [SECURITY.md](SECURITY.md)。

## 验证

- 84 项单元测试全绿，发布前自检（语法/单测/打包/zip 校验）全过。
- 真实环境验证：伪人插件 1.5.0 下看门狗 13 项正常，能识别 `needs_user` 与直播卡换片诊断。

## 合规提示

- QQ 机器人需遵守 [QQ 开放平台](https://q.qq.com/) 的开发者条款与频率限制；默认只被动回复，
  名单外不回复，静默时段不回复，每日预算封顶。
- 抖音侧的自动化（刷视频、私信、评论）由第三方伪人插件实施，与本插件无关；使用前请自行评估平台规则与风险。
- 本项目不提供任何账号、凭据或代登录服务。

## 校验

Release 附件提供 `dsh-arc-fishperson-2.0.0.zip` 与同名 `.sha256` 校验文件；
Release 正文末尾也附实际 SHA256。

## License

MIT · 弧梦（XINHU）· 感谢上游 [dsh-douyin-agent](https://github.com/LockyBee/dsh-douyin-agent)（MIT）
