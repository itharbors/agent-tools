---
name: notify-ctl
description: >-
  Send human-in-the-loop notifications from AI agents via the notify-ctl CLI across local OS desktop notifications, Feishu/Lark, DingTalk, WeCom, Slack, Discord, Telegram (with screenshot attachment), and generic webhooks.
  Use this skill to ping the user when a long background job finishes or when the agent hits a CAPTCHA, 2FA login, payment, or high-risk approval gate.
---

# notify-ctl — Human-in-the-Loop Agent Notifications

CLI: `notify-ctl` (or `./bin/notify-ctl` inside this skill directory).
Zero external npm dependencies; includes built-in HMAC-SHA256 signing for Feishu/Lark and DingTalk bots and local profile storage (`~/.agent-tools/notify-profiles.json`).

## Commands

```bash
# Send using default saved profile (falls back to native OS desktop notification if none configured)
notify-ctl send "CI passed and v0.4.0 is live!" --title "Deploy Complete" --level success

# Send directly to Feishu / DingTalk / WeCom / Slack / Discord / Webhook
notify-ctl send "Waiting for 2FA approval in Chrome" --title "Action Needed" --level warn \
  --channel feishu --url "https://open.feishu.cn/open-apis/bot/v2/hook/..." [--secret "..."]

# Send a Telegram alert with an attached screenshot
notify-ctl send "Please confirm order total" --channel telegram \
  --bot-token "$TELEGRAM_BOT_TOKEN" --chat-id "$TELEGRAM_CHAT_ID" --image /tmp/checkout.png

# Save a reusable profile once (`chmod 600` locally)
notify-ctl profile set team --channel feishu --url "https://open.feishu.cn/..." --secret "..."
notify-ctl profile list
```
