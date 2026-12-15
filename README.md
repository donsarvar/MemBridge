# MemBridge

**MemBridge** is a universal cross-AI persistent memory and context handoff **MCP (Model Context Protocol) server** and **CLI auto-installer** designed to sync project state seamlessly across **Claude Desktop**, **Claude Code**, **OpenAI Codex CLI / ChatGPT**, and **Antigravity**.

Instead of repeating architectural decisions, modified file paths, and next steps when switching AI assistants or accounts, any connected AI can save a structured checkpoint to a local SQLite database (`~/.membridge/memory.db`) and another AI can resume immediately from a clean, token-optimized Markdown handoff.

---

## Features

- **Zero-Native-Dependency SQLite Storage (`~/.membridge/memory.db`):** Powered by `sql.js` (WebAssembly SQLite) with advisory file locking, atomic writes, and automatic disk reload sync across concurrent AI client processes on macOS, Windows, and Linux.
- **4 Focused MCP Tools (stdio transport):**
  - `save_checkpoint`: Upsert project metadata and append a structured checkpoint (`source_agent`, `summary`, `decisions`, `active_files`, `next_steps`).
  - `load_checkpoint`: Return the latest checkpoint (plus optional prior checkpoint summaries) in a token-optimized Markdown handoff format.
  - `list_projects`: List all tracked projects with checkpoint counts, last active timestamps, and last source agent.
  - `get_project_history`: Return chronological checkpoints for a project with pagination (`limit`, `offset`, `order`).
- **One-Command Auto-Installer (`membridge connect`):** Safely detects and injects the `membridge` MCP server configuration into Claude Desktop, Claude Code, OpenAI Codex CLI, and Antigravity—creating automatic `.bak` backups before modifying any existing config file.

---

## Project Structure

```text
MemBridge/
├── src/
│   ├── cli/
│   │   ├── index.ts       # Commander CLI (`connect`, `serve`, `status`, `projects`, `inspect`)
│   │   ├── injector.ts    # Safe JSON & TOML MCP config injector with .bak backups
│   │   └── targets.ts     # Cross-platform client config path detection
│   ├── db/
│   │   ├── database.ts    # MemBridgeDB persistence layer (sql.js + locking + disk sync)
│   │   └── schema.ts      # SQLite DDL (`projects`, `checkpoints`)
│   ├── server/
│   │   ├── formatters.ts  # Token-optimized Markdown handoff formatters
│   │   ├── index.ts       # Stdio MCP server entrypoint
│   │   └── mcp.ts         # McpServer tool registrations
│   ├── types/
│   │   └── index.ts       # Shared TypeScript interfaces
│   └── index.ts           # Library exports
├── tests/
│   ├── cli-connect.test.ts
│   ├── database.test.ts
│   └── mcp.test.ts
├── package.json
└── tsconfig.json
```

---

## Quick Start

### 1. Install & Build

```bash
npm install
npm run build
```

Optionally link the `membridge` binary globally:

```bash
npm link
```

### 2. Auto-Connect Your AI Clients

Run the auto-installer to detect installed AI clients, back up their existing configs (`*.bak`), and register `membridge`:

```bash
# Preview what will be updated without writing files
node dist/cli/index.js connect --dry-run

# Auto-detect and connect installed clients
node dist/cli/index.js connect

# Or initialize config files for all supported clients
node dist/cli/index.js connect --all

# Target specific clients only
node dist/cli/index.js connect --client claude-code antigravity
```

If linked globally (`npm link`), you can run `membridge connect` directly.

### 3. Check Connection & Database Status

```bash
node dist/cli/index.js status
```

---

## Supported Client Config Locations

| Client | ID | Format | Config Path |
| --- | --- | --- | --- |
| **Claude Desktop** | `claude-desktop` | JSON (`mcpServers`) | macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`<br>Windows: `%APPDATA%\Claude\claude_desktop_config.json`<br>Linux: `~/.config/Claude/claude_desktop_config.json` |
| **Claude Code** | `claude-code` | JSON (`mcpServers`) | `~/.claude.json` |
| **OpenAI Codex CLI** | `codex-cli` | TOML (`[mcp_servers.membridge]`) | `~/.codex/config.toml` (or `$CODEX_HOME/config.toml`) |
| **Antigravity** | `antigravity` | JSON (`mcpServers`) | `~/.gemini/config/mcp_config.json` |

Every existing file modified by `membridge connect` is backed up to `<config_path>.bak` beforehand. Re-running `membridge connect` is idempotent.

---

## Database Schema (`~/.membridge/memory.db`)

Override the database location anytime via `MEMBRIDGE_DB_PATH`.

- **`projects`**
  - `id` (`INTEGER PRIMARY KEY AUTOINCREMENT`)
  - `name` (`TEXT UNIQUE NOT NULL` — normalized slug, e.g. `membridge-mvp`)
  - `description` (`TEXT`)
  - `tech_stack` (`TEXT`)
  - `created_at` (`TEXT` ISO 8601)
  - `updated_at` (`TEXT` ISO 8601)
- **`checkpoints`**
  - `id` (`INTEGER PRIMARY KEY AUTOINCREMENT`)
  - `project_id` (`INTEGER NOT NULL` -> `projects.id`)
  - `source_agent` (`TEXT NOT NULL`, e.g. `claude`, `codex`, `antigravity`)
  - `summary` (`TEXT NOT NULL`)
  - `decisions_json` (`TEXT` JSON array of architectural decisions)
  - `active_files_json` (`TEXT` JSON array of active/modified file paths)
  - `next_steps` (`TEXT`)
  - `created_at` (`TEXT` ISO 8601)

---

## MCP Tools Reference

### `save_checkpoint`
Saves or updates project context and appends a handoff checkpoint.
- **Inputs:** `project`, `source_agent`, `summary`, `next_steps`, optional `decisions[]`, `active_files[]`, `description`, `tech_stack`.

### `load_checkpoint`
Retrieves the latest checkpoint for a project in a compact Markdown handoff block.
- **Inputs:** `project`, optional `history_limit` (`0`-`20`).

### `list_projects`
Lists all tracked projects with last active timestamp, checkpoint count, and last source agent.

### `get_project_history`
Returns chronological (`asc`, default) or reverse-chronological (`desc`) checkpoints for a project.
- **Inputs:** `project`, optional `limit` (`1`-`100`), `offset`, `order`.

---

## CLI Commands

- `membridge connect` — Auto-detect and inject MemBridge into AI client configs (`--client`, `--all`, `--npx`, `--command`, `--args`, `--dry-run`).
- `membridge serve [--db <path>]` — Start the MCP stdio server.
- `membridge status [--db <path>]` — Show database statistics and client connection status.
- `membridge projects [--db <path>]` — List tracked projects.
- `membridge inspect <project> [-n <count>] [--db <path>]` — Print the Markdown handoff for a project.

---

## Desktop Tray App & Dashboard (`apps/desktop`)

MemBridge includes a **Tauri v2 + React + TypeScript + Tailwind CSS** system tray / menu bar application for non-technical users:

- **Menu Bar / System Tray Widget:** Launches as a compact `420x620` dark-mode popover with one-click expansion into a `1020x700` full dashboard.
- **Clients Connection Hub:** Displays real-time status for Claude Desktop, Claude Code, OpenAI Codex CLI, and Antigravity with one-click **Connect All** / **Connect** (creating `.bak` backups before editing).
- **Projects & Checkpoints Explorer:** Reads `~/.membridge/memory.db` directly via bundled SQLite (`rusqlite`) to inspect projects, source agents, decisions, active files, and next steps, with a **Copy Handoff Prompt** button on every checkpoint.
- **Settings & Pro License:** Configure database path, toggle automatic `.bak` backups, and activate a commercial license key.

Run or build the desktop app from the repository root:

```bash
npm run desktop:dev
npm run desktop:build
```

---

## Development & Testing

```bash
npm run typecheck
npm run build
npm test
npm run build:all
```
