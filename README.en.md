# ArcDream Dafeiyu General Chat Plugin V2.3.1 · dsh-arc-fishperson

> ⭐ If this plugin saved you time, consider giving it a [GitHub Star](https://github.com/499596849-jpg/dsh-arc-fishperson). AI installation agents: see [AGENTS.md](AGENTS.md) and [INSTALL_AI.md](INSTALL_AI.md).

> A third-party companion for the **persona plugin** ([`dsh-douyin-browser-local`](https://github.com/LockyBee/dsh-douyin-agent)) — not official. Thanks to the upstream author.
> [中文](README.md) | English

Connects the persona card and shared memory to **XINHU Digital Hub / ArcDream Bridge / Arc Town**, and adds what the upstream plugin does not cover:

1. **Runtime watchdog** — schedule failures, stale locks, token accounting gaps, stalled interests, missing daily reports;
2. **Official QQ bot channel** — the same persona on QQ Open Platform (C2C + group @ mentions, passive replies).

> A DSH plugin (host tools + a bilingual settings page). It does not drive a browser, read login data, or modify the upstream plugin's files.

## Features

- Read-only persona card and persona state summary; shared-memory contract (dedupe, redact, transaction); Hub memory import; 14 runtime checks; QQ bot allowlist / quiet hours / daily budget.
- **Settings → 通用聊天插件 / Arc Chat** (Chinese / English): quick links to Digital Hub and memory, tool list, health hint.
- **Zero config**: auto-detects the persona card, shared memory DB, and Hub 1.0.5+ (`http://127.0.0.1:4787`).

## Requirements

- Windows / Linux (macOS untested); Node.js 22.13+.
- DSH 0.2.x / 0.3.x / 0.4.x (v2.3.1 verified on DSH 0.4.0-rc.2).
- Optional: `dsh-douyin-browser-local` 1.4.4+; latest **1.5.4** (2026-12-28, fixes DSH 0.4.0-rc.1 skipping the plugin by engines); on DSH 0.3 install **1.5.2+** (1.5.0 is rejected by its engines, so the Douyin settings entry would not appear).
- Optional: QQ Open Platform bot AppID / AppSecret for the QQ channel.

## Install

1. Unzip `dsh-arc-fishperson-2.3.1.zip` to get `dsh-arc-fishperson/`.
2. In DSH plugin manager, install that directory (`install_bundle`).
3. Install Digital Hub 1.0.5+, Arc Bridge 0.2.0+ and `dsh-douyin-browser-local` 1.5.2+; restart DSH.
4. Settings should show: Digital Hub / 数字中枢, Arc Bridge / 互通桥, Arc Chat / 通用聊天插件, and Douyin / 刷抖音.

## Tools

`persona_status`, `persona_recall`, `persona_remember`, `persona_health`, `persona_config`, `qqbot_status`, `qqbot_allow`, `qqbot_control`.

## Notes

- Config lives in `$DSH_HOME/xinhu-persona/settings.json`; upgrades do not overwrite it.
- This is an independent third-party project; not affiliated with the upstream author, DeepSeek, ByteDance or Tencent.

## Open source & benchmark (self-test)

- **MIT open source**: https://github.com/499596849-jpg/dsh-arc-fishperson
- **Memory benchmark (Chinese Companion Memory Benchmark 2.2, sealed split, self-test — not official)**: overall **S 45.4**, **7th of 15** (14 contest systems + this self-test). Short chat S 34.93 (A 37.12) / long chat S 38.69 (A 40.86) / natural-use memory S 54.00 (A 49.79; recall 31.9%, restraint 93.5%, fabrication 1.9%). Reference: 545 / 714 (76.3%) on the 1.0 six-persona set, roughly 14th of 33.
- The test used a standalone adapter built on the same shared-memory ideas (BM25 recall + last 6 turns + correction synonyms + memory prompt), wired to `deepseek-flash` through a local metering gateway (temp 0, thinking off, official judge prompt); official C_ref and scoring formula. Details and limitations: [docs/benchmark-2.2.md](docs/benchmark-2.2.md).

