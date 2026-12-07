# Ferry agent plugin

Three skills for Claude Code, Codex and Antigravity:

- `ferry-sandbox-checklist`: run the Paddle sandbox end-to-end test.
- `ferry-pricing-section`: build the `#pricing` section in `ferry-website`.
- `ferry-license-support`: resend keys, reset devices, mint offline tokens.

The skills live in `skills/`. Edit them there, then reinstall.

## Claude Code

```powershell
claude plugin marketplace add C:\toys\ferry-dev\ferry
claude plugin install ferry@ferry
```

After editing a skill: `claude plugin marketplace update ferry`, then `claude plugin update ferry@ferry`. Skills show as `/ferry:<skill>`.

## Codex and Antigravity

```powershell
node agent-plugin/install.mjs
```

Copies each `skills/ferry-*` folder to `~/.agents/skills/` (Codex) and `~/.gemini/config/skills/` (Antigravity), replacing earlier copies. Other skills in those folders are left alone. `--dry-run` shows what it would copy; `--target codex` or `--target antigravity` limits it to one agent. Re-run after editing a skill.

## Generic Paddle skills and MCP

Install Paddle's official plugin for checkout, webhook and sandbox-testing skills and the `paddle-sandbox` / `paddle-live` MCP servers:

```text
/plugin marketplace add anthropics/claude-plugins-community
/plugin install paddle@claude-community
```

Codex and Antigravity: `npx skills add https://developer.paddle.com/` and see https://developer.paddle.com/sdks/ai/paddle-mcp/ for MCP setup.
