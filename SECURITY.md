# 安全说明

## 报告问题

发现安全问题请通过 GitHub 仓库的 Issues 报告（如涉及可复现的敏感信息，请先用占位符描述，不要贴真实凭据）：

<https://github.com/499596849-jpg/dsh-arc-fishperson/issues>

## 安全边界

- 本插件不修改伪人插件（`dsh-douyin-browser-local`）的任何文件，只读它公开的运行位置与数据。
- 不读取浏览器登录资料、其他联系人私信正文；不主动发送 QQ 消息（只被动回复已许可对象）。
- QQ AppSecret 只在内存中使用，不写日志、不在工具输出里回显；建议用环境变量 `QQBOT_APP_SECRET`。
- 写入共用记忆前脱敏常见凭据；路径类配置只允许落在伪人插件 memory 目录内。
- QQ 接口地址只允许 `*.qq.com` 域名，防止 access_token 被发到任意主机。
- 工具不能修改路径、中枢地址和 QQ 接口地址，需要手工编辑 `settings.json`。

## 请勿提交

`settings.json`、AppSecret、cookie、QQ 登录凭据、私信内容、浏览器 profile 目录。
仓库 `.gitignore` 已排除 `settings.json`、`dist/`、`node_modules/`、`.backup/`。

## 支持范围

仅支持本仓库发布的代码。配套的伪人插件与 QQ 开放平台由各自提供方负责。
