window.__ModuleLoader__.load({
  id: 'dsh-arc-fishperson',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'dsh-arc-fishperson'
    const HUB_BASE = 'http://127.0.0.1:4787/'
    const ZH = {
      'settings.label': '通用聊天插件',
      'settings.title': '弧梦大肥鱼通用聊天插件 · Arc Chat',
      'settings.subtitle': '人格与记忆契约、运行看门狗、QQ 官方 QQbot 通道；与数字中枢 / 互通桥 / 小镇互通。零配置：自动探测人物卡、共用记忆与 Hub 1.0.5+。',
      'settings.openHub': '打开数字中枢',
      'settings.openMemory': '打开记忆区',
      'settings.tools': '工具：persona_status / persona_recall / persona_remember / persona_health / persona_config / qqbot_status / qqbot_allow / qqbot_control。',
      'settings.tip': '先跑 persona_health 看 14 项自检；刷抖音入口由伪人插件 1.5.2+ 提供，会和本页并排显示在设置里。',
      'settings.pair': '配套：数字中枢 1.0.5+、互通桥 0.2.0+、伪人插件 1.5.2+（DSH 0.3）。'
    }
    const EN = {
      'settings.label': 'Arc Chat',
      'settings.title': 'ArcDream Dafeiyu General Chat Plugin',
      'settings.subtitle': 'Persona & memory contract, runtime watchdog and official QQ bot channel; interoperates with Digital Hub, Arc Bridge and Arc Town. Zero config: auto-detects persona card, shared memory and Hub 1.0.5+.',
      'settings.openHub': 'Open Digital Hub',
      'settings.openMemory': 'Open memory',
      'settings.tools': 'Tools: persona_status / persona_recall / persona_remember / persona_health / persona_config / qqbot_status / qqbot_allow / qqbot_control.',
      'settings.tip': 'Run persona_health to see the 14 checks. The Douyin settings entry comes from the persona plugin 1.5.2+ and appears next to this page.',
      'settings.pair': 'Works with Digital Hub 1.0.5+, Arc Bridge 0.2.0+ and persona plugin 1.5.2+ (DSH 0.3).'
    }
    function openHub(mode) { try { window.open(HUB_BASE + '#' + (mode || ''), '_blank', 'noopener,noreferrer') } catch (error) {} }
    function ChatIcon({ size = 20, active = false }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true, style: { display: 'block', color: active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)' } },
        h('path', { d: 'M4 6h16v10H9l-5 4V6Zm4 4h8m-8 3h5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }
    function SettingsPanel() {
      const t = SettingsPanel.translate
      const pageStyle = { minHeight: '100%', padding: '28px 28px 48px', color: 'var(--dsw-alias-label-primary)', fontFamily: 'var(--dsw-font-family, "Microsoft YaHei", system-ui, sans-serif)' }
      const wrapStyle = { maxWidth: 760, margin: '0 auto' }
      const cardStyle = { border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 12, background: 'var(--dsw-alias-bg-layer-1)', padding: '18px 18px 16px', marginTop: 14 }
      const subStyle = { margin: '8px 0 0', color: 'var(--dsw-alias-label-secondary)', fontSize: 12, lineHeight: 1.75 }
      const btn = { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 7, background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-brand-primary)', padding: '7px 11px', fontSize: 12, cursor: 'pointer' }
      const primary = { ...btn, background: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-bg-base)', borderColor: 'transparent', fontWeight: 600 }
      return h('div', { style: pageStyle }, h('div', { style: wrapStyle },
        h('h1', { style: { margin: 0, fontSize: 22, letterSpacing: '.02em' } }, t('settings.title')),
        h('p', { style: subStyle }, t('settings.subtitle')),
        h('div', { style: cardStyle },
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
            h('button', { type: 'button', style: primary, onClick: function () { openHub('') } }, t('settings.openHub')),
            h('button', { type: 'button', style: btn, onClick: function () { openHub('memory') } }, t('settings.openMemory'))
          ),
          h('p', { style: { ...subStyle, marginTop: 16 } }, t('settings.tools')),
          h('p', { style: { ...subStyle, marginTop: 8 } }, t('settings.tip')),
          h('p', { style: { ...subStyle, marginTop: 8 } }, t('settings.pair'))
        )
      ))
    }
    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(function () { return ctx.locale.register(NS, 'zh', ZH) })
        ctx.effect(function () { return ctx.locale.register(NS, 'en', EN) })
        SettingsPanel.translate = ctx.locale.bind(NS)
        ctx.slots.inject('settings.section', function () {
          return ctx.slots.register({ name: 'settings.section', id: 'arc-fishperson', order: 22, label: function () { return SettingsPanel.translate('settings.label') } }, SettingsPanel)
        })
        ctx.slots.inject('sidebar.panellist', function () {
          return ctx.slots.register({ name: 'sidebar.panellist', id: 'arc-fishperson', order: 22, label: function () { return SettingsPanel.translate('settings.label') } }, ChatIcon)
        })
      },
    }
  },
})
