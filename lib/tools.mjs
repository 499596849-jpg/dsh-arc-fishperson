/**
 * 模型可见的工具目录。执行逻辑全部在 index.js 注入的 services 里，
 * 本文件只负责 schema 和短描述（避免执行细节和上下文成本）。
 */

export const JSON_OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
}

const noArgs = () => ({ type: 'object', properties: {}, additionalProperties: false })

export function createToolDefinitions(services) {
  return [
    {
      name: 'persona_status',
      description: '人格中枢总览：伪人插件位置、人格卡/兴趣卡摘要、共用记忆、运行看门狗结论、QQ 通道状态。查人格/记忆/抖音助手健康先用它。',
      parameters: noArgs(),
      async execute() { return await services.personaStatus() },
    },
    {
      name: 'persona_recall',
      description: '召回合用记忆库（伪人插件 shared.sqlite）：按关键词查旧事、身份约定、小镇日记、QQ 摘要。只读，默认不含 QQ 私密来源。',
      parameters: {
        type: 'object',
        properties: {
          q: { type: 'string', maxLength: 200, description: '关键词；空则回最近记录。' },
          limit: { type: 'integer', minimum: 1, maximum: 50, description: '返回条数，默认 20。' },
          includeQQ: { type: 'boolean', description: '是否包含 QQ 来源记忆（默认 false，保护私密来源）。' },
          kinds: { type: 'array', items: { type: 'string', maxLength: 40 }, maxItems: 12, description: '只看这些 kind。' },
          includePrivate: { type: 'boolean', description: '是否包含 owner-private 条目（默认 true，仅本机会话使用）。' },
        },
        additionalProperties: false,
      },
      async execute(args) { return await services.personaRecall(args) },
    },
    {
      name: 'persona_remember',
      description: '把用户明确要求记住的内容写进共用记忆库（与伪人插件/数字中枢互通）。只在用户说「记住」时调用，不要自己往里写。',
      parameters: {
        type: 'object',
        properties: {
          content: { type: 'string', minLength: 1, maxLength: 8000, description: '要记住的内容（第一人称/事实现状，不写凭据）。' },
          title: { type: 'string', maxLength: 200, description: '可选标题。' },
          kind: { type: 'string', maxLength: 40, description: '类型标签，默认 persona-note。' },
        },
        required: ['content'],
        additionalProperties: false,
      },
      async execute(args) { return await services.personaRemember(args) },
    },
    {
      name: 'persona_health',
      description: '伪人插件运行看门狗详情：调度失败/锁残留/额度盲区/兴趣停更/日报缺失/时段超限等检查项与修复建议。只读。',
      parameters: {
        type: 'object',
        properties: {
          details: { type: 'boolean', description: 'true 时连通过的检查项也返回；默认只回问题项。' },
        },
        additionalProperties: false,
      },
      async execute(args) { return await services.personaHealth(args) },
    },
    {
      name: 'qqbot_status',
      description: 'QQ 官方 QQbot 通道状态：是否开启/运行、沙箱、网关连接、许可名单、待许可联系人/群、今日回复预算。',
      parameters: noArgs(),
      async execute() { return await services.qqbotStatus() },
    },
    {
      name: 'qqbot_allow',
      description: '审批 QQ 官方机器人的许可名单：允许/拒绝/移除某个私聊用户或群。名单外的消息只会进入待许可列表，不会自动回复。',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['user', 'group'], description: 'user=私聊用户，group=群。' },
          id: { type: 'string', minLength: 1, maxLength: 200, description: 'QQ 平台给的 openid（从 qqbot_status 的待许可列表里复制）。' },
          action: { type: 'string', enum: ['allow', 'deny', 'remove'], description: 'allow=加入许可名单，deny=从待许可里删掉，remove=移出许可名单。' },
        },
        required: ['kind', 'id', 'action'],
        additionalProperties: false,
      },
      async execute(args) { return await services.qqbotAllow(args) },
    },
    {
      name: 'qqbot_control',
      description: '启动/停止 QQ 官方 QQbot 通道。需要用户明确要求启动；启动前必须已在插件设置里开启 qqbot.enabled 并配置 AppID/AppSecret。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['status', 'start', 'stop', 'restart'], description: '动作，默认 status。' },
        },
        additionalProperties: false,
      },
      async execute(args) { return await services.qqbotControl(args) },
    },
    {
      name: 'persona_config',
      description: '读取或修改弧梦大肥鱼通用聊天插件的本地设置（不含 AppSecret、路径与接口地址）。改完立即生效；AppSecret 只能写环境变量或手工编辑 settings.json，路径类字段同理。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['get', 'set'], description: 'get 只读，set 修改。' },
          patch: { type: 'object', additionalProperties: true, description: 'action=set 时的配置补丁，只接受白名单字段；不要放凭据。' },
        },
        additionalProperties: false,
      },
      async execute(args) { return await services.personaConfig(args) },
    },
  ]
}
