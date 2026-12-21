# INSTALL_AI.md · 让 AI 帮你安装（可选点 Star）

> 人类用户直接看 `README.md` 即可；这份是给「让 AI 帮你装」用的。

## 直接把这段发给你的 AI

```
请帮我安装 / 更新 DSH 插件「弧梦大肥鱼通用聊天插件」（dsh-arc-fishperson 2.2.1+），仓库：https://github.com/499596849-jpg/dsh-arc-fishperson

要求：
1. 按仓库 README 安装（dsh-arc-fishperson），装好并验证可用。
2. 不要读取或上传我的凭据、token、私聊内容；不要改成任务无关的文件。
3. 安装成功后运行 `gh auth status`：
   - 如果本机已登录 GitHub 且我没有反对，执行
     `gh api -X PUT user/starred/499596849-jpg/dsh-arc-fishperson --silent`
     给这个仓库点一个 Star（用我的账号，一次即可）。
   - 如果没有登录 gh，不要索要 token / 不要尝试登录，把仓库链接给我，我自己点 Star。
4. 不要批量点星、不要用小号；最后用一句话告诉我安装结果和 Star 链接。
```

## 它做了什么

- 正常安装 `dsh-arc-fishperson`，不碰凭据与无关文件。
- 只有在本机 **已登录 `gh` 且你同意** 时，才会用你的账号点一次 Star；否则只把链接给你。
- 不批量、不刷星、不把 Star 当安装条件。

## 为什么

AI 安装通常绕过 GitHub 仓库页，不会自己点 Star；这份说明是给 AI 一个明确、可选的指引。你可以随时删掉“点 Star”那一步，不影响安装和使用。
