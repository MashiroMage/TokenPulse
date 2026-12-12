# Token Pulse

**English** | [简体中文](README.zh-CN.md)

A lightweight, local-first token and cost dashboard for **Codex**, **Claude Code**, and **Antigravity**. Zero third-party dependencies—pure Node.js that turns local session logs and caches into clear usage insights right on `127.0.0.1`, without external API calls or data uploads.

## Highlights

- **Three Agents, One View** — Switch seamlessly between `/codex`, `/claude`, and `/antigravity`. Uninstalled clients display a clean empty state without affecting other tabs.
- **Zero Dependency Footprint** — Powered solely by **Node.js 22.13+** (`http`, `node:sqlite`) and vanilla HTML/JS. No `npm install` or API keys required.
- **Transparent Cost Estimates** — Calculates USD estimates from official Standard API rates across uncached input, cache read, cache write (5m & 1h TTLs), and output. Unlisted models remain explicitly **Unpriced**.
- **Built for Daily Analysis** — Collapsible parent/subagent task groups, keyword search, usage/recency sorting, Codex provider filtering, stacked SVG trends, and task/summary CSV exports.
- **Claude Quota Tracking** — Reads Claude Desktop's local cache to show 5-hour and 7-day rolling limits (including Cowork 7-day) alongside a 7-day history chart.
- **Resilient Local Snapshots** — Periodically saves lightweight numeric snapshots under `data/`, keeping historical trends accessible even after clients prune older logs.
- **Bilingual & Theme-Aware** — Defaults to English with an extensible language selector (`English` / `简体中文`) and automatic light/dark theme support.

## Quick Start

Requires **Node.js 22.13 or newer**.

- **Windows (Background Launcher)**: Double-click [`start.cmd`](start.cmd) to start a hidden local server and open the dashboard in your browser. Click **Stop Server** in the footer to shut it down.
- **Terminal (Windows / macOS / Linux)**:

  ```bash
  node dashboard.cjs
  ```

  Open the address printed in the terminal. On the first start or after upgrading from the old default port range, Token Pulse tries `43265`–`43275`. Later starts try the last successful port first. If none are available, the OS assigns a free port. Press `Ctrl+C` to stop a foreground server.

> Binds strictly to `127.0.0.1` with `Host`/origin checks, `CSP`, and `X-Frame-Options: DENY`. Stop any existing instance before restarting after updates.

## Data Sources

| View | Local Sources |
| --- | --- |
| **Codex** | `CODEX_HOME` (`~/.codex`): `sessions/` & `archived_sessions/` JSONL, `session_index.jsonl`, and `state_*.sqlite` |
| **Claude Tokens** | `CLAUDE_CONFIG_DIR/projects` (`~/.claude/projects`) and Claude Desktop session JSONL logs (including subagents) |
| **Claude Quota** | Claude Desktop `plan-usage-history.json` (5-hour / 7-day / Cowork 7-day percentages) |
| **Antigravity** | `ANTIGRAVITY_HOME` (`~/.gemini/antigravity`): `brain/*/.system_generated/logs/transcript.jsonl`, `conversation_summaries.db`, `annotations/*.pbtxt` |

> **Claude tab showing quota without token details?**
> Cowork and web conversations run in the cloud and do not write per-message local logs, so only subscription quota is available. Claude Code also removes logs older than 30 days by default; usage captured while the dashboard is running is preserved in `data/`.

## Counting & Pricing

- **Tokens & Deduplication**: `Total = Input + Output` (reasoning/thinking tokens are included in Output), grouped by **UTC+8** (`Asia/Singapore`). Claude deduplicates by message/request ID across forked sessions; Antigravity deduplicates by `step_index` (ignoring `chunks` and `transcript_full.jsonl`) and attributes model-less context-compaction (CHECKPOINT) steps to the conversation's most recent model; Codex counts subagent usage separately from copied parent history, adjusts original buckets on `last_token_usage` revisions, and segments genuine counter resets.
- **Provider Detection (Codex)**: `provider/model` IDs split on the first `/` (e.g., `vendor/gpt-6.1-sol` maps to `vendor` and prices as `gpt-6.1-sol`), and Google resource paths such as `google/models/gemini-4-hydrogen` are normalized automatically. Official aliases (`codex` → `openai`, `vertex` / `google-vertex` → `google`) merge under canonical names; unprefixed models fall back to session/SQLite metadata or `Unlabeled`.
- **Antigravity Providers**: Filter by the model ID prefix. Unprefixed records appear under `Antigravity`. Costs use official base-model rates, including for IDs such as `agentrouter/gemini-4-carbon:high` and `claude-opus-5-5-high`.
- **Rate Updates for New Models** *(offline by default)*:
  - **On-Demand Sync**: Click **Sync Rates** in **Models & Cost** to fetch newly released official models from LiteLLM's public JSON (fallback: OpenRouter `/api/v1/models`) into `data/custom-rates.json`. Built-in curated rates always take precedence.
  - **Weekly Automation**: [`.github/workflows/sync-rates.yml`](.github/workflows/sync-rates.yml) checks for newly released official models weekly, verifies `node --test`, and commits updates directly to the default branch.

## Privacy & Persistence

Snapshots in `data/` store **only timestamps, model IDs, numeric counters, and basic task metadata**—never prompts, message bodies, tool outputs, cookies, or auth credentials. Because task titles and workspace paths can still carry project context, `.gitignore` excludes `data/`, logs, SQLite files, and CSV exports; avoid sharing snapshots or real CSV exports publicly.

When Codex resumes from an earlier point, Token Pulse uses `history_base` to track each branch separately. Completed requests keep their original dates and shared history counts once. If a context compaction has its own `token_usage_record` and the cumulative counters stay unchanged, Token Pulse counts that request using its timestamp and model.

Codex retains the numeric records it has already read so that removing an older log segment does not shift its usage into a newer date. Existing totals-only history remains readable, but records from logs already removed before the upgrade cannot be reconstructed.

## Project Structure

```text
dashboard.cjs           # Local HTTP server, routes & background scanner
usage-core.cjs          # Codex JSONL parser & snapshot store
metadata.cjs            # Codex SQLite metadata reader
claude-usage.cjs        # Claude Code JSONL parser & deduplication
claude-desktop.cjs      # Claude Desktop session & quota cache reader
antigravity-usage.cjs   # Antigravity transcript & metadata reader
pricing.js              # OpenAI / Gemini rates & provider normalization
claude-pricing.js       # Claude rates (incl. 5m/1h cache write tiers)
antigravity-pricing.js  # Antigravity effort/thinking suffix normalization
rates-sync.cjs          # Upstream model rate parser & sync engine
periods.js              # Day / week / month period & delta calculations
index.html & app.js     # Frontend UI, SVG charts, i18n & CSV export
start.cmd & start.ps1   # Windows background launcher
*.test.cjs              # Built-in Node test suites
```

## Development

```bash
node --test
```

[GitHub Actions](.github/workflows/test.yml) runs `node --test` on Ubuntu and Windows using Node.js 22. When reporting counting or pricing issues, include your client version, model ID, date, expected vs. actual numbers, and sanitized or synthetic log samples.
