---
name: term-ctl
description: >-
  Manage persistent interactive terminal (PTY) sessions and background daemon processes across macOS, Linux, and Windows via the local term-ctl CLI.
  Use this skill whenever you need to run interactive CLI programs (ssh, python/node/sqlite REPLs, interactive wizard prompts) or watch long-running dev servers incrementally without hanging a one-shot shell command.
---

# term-ctl — Persistent Interactive Terminal & Daemon Controller

CLI: `term-ctl` (or `./bin/term-ctl` inside this skill directory).
Uses a real OS pseudo-terminal (`pty`) on macOS & Linux (so interactive prompts flush without line-buffering) and clean stream daemons on Windows. Strips noisy ANSI escape codes automatically unless `--raw` is passed.

## Typical Interactive REPL / SSH Loop

```bash
# 1. Start an interactive session
term-ctl start --name py "python3 -i"

# 2. Wait for the interactive prompt (matches partial prompt lines without trailing newline!)
term-ctl wait --name py --text ">>>"

# 3. Send input and read incremental output using `--since <nextLine>`
term-ctl send --name py "print(21 * 2)"
term-ctl wait --name py --text "42"
term-ctl read --name py --tail 20

# 4. Send control keys (ctrl+c, ctrl+d, enter, tab, esc, up, down) or stop cleanly
term-ctl key --name py ctrl+d
term-ctl stop --name py
```

## Watching a Background Dev Server

```bash
term-ctl start --name web --cwd ./app "npm run dev"
term-ctl wait --name web --text "Local:" --timeout-ms 20000
term-ctl read --name web --grep "error|warn" --tail 50
term-ctl list
term-ctl stop --all-sessions
```
