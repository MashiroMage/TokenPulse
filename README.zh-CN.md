# Token Pulse

[English](README.md) | **简体中文**

面向 **Codex**、**Claude Code** 与 **Antigravity** 的轻量级本地 Token 用量与费用面板。零第三方依赖，纯 Node.js 驱动，只读取本机日志与缓存，将碎片化的会话记录整理为清晰的用量账单与趋势视图——完全运行于 `127.0.0.1`，不调用模型 API，也不上传任何数据。

## 核心亮点

- **三端视图统一呈现** — 在 `/codex`、`/claude` 与 `/antigravity` 之间无缝切换；未安装的客户端自动展示空状态，互不干扰。
- **零依赖轻量架构** — 仅依赖 **Node.js 22.13+**（内置 `http` 与 `node:sqlite`）与原生 HTML/JS，无需 `npm install` 或配置 API Key。
- **严谨的费用估算** — 基于官方 API Standard 单价，拆分普通输入、缓存读取、缓存写入（5 分钟 / 1 小时）与输出估算费用（USD）；未收录模型明确标记为**未计价**。
- **高效检索与分析** — 支持父子代理任务折叠、关键词搜索、按消耗或时间排序、Codex 供应商筛选、堆叠柱状趋势图，以及任务明细 / 周期汇总双模式 CSV 导出。
- **Claude 额度监控** — 读取 Claude 桌面端缓存，呈现 5 小时 / 7 天滚动额度（含 Cowork 专属 7 天）及近 7 天变化曲线。
- **持久化本地快照** — 定期将纯数值快照保存至 `data/`，即便原始日志被客户端清理，历史统计依然可追溯。
- **多语言与自适应主题** — 界面默认英文，右上角提供可扩展语言选择器（`English` / `简体中文`），自动适配系统浅色 / 深色模式。

## 快速开始

需要 **Node.js 22.13 或更新版本**。

- **Windows（后台启动）**：双击 [`start.cmd`](start.cmd) 启动隐藏后台服务并自动打开浏览器；需要关闭时点击网页右下角 **Stop Server / 停止服务**。
- **终端启动（Windows / macOS / Linux）**：

  ```bash
  node dashboard.cjs
  ```

  在浏览器打开终端显示的地址。首次启动或从旧默认端口范围升级时，Token Pulse 会从 `43265`–`43275` 选择端口。之后优先沿用上次成功绑定的端口。若这些端口均不可用，由系统分配空闲端口。按 `Ctrl+C` 停止前台服务。

> 服务严格监听 `127.0.0.1`，启用 `Host`/同源校验、`CSP` 与 `X-Frame-Options: DENY`。更新代码后请先停止旧实例再重启。

## 数据来源

| 页面 | 本机数据源 |
| --- | --- |
| **Codex** | `CODEX_HOME`（默认 `~/.codex`）：`sessions/`、`archived_sessions/` JSONL、`session_index.jsonl` 与 `state_*.sqlite` |
| **Claude Token** | `CLAUDE_CONFIG_DIR/projects`（默认 `~/.claude/projects`）及 Claude 桌面端会话 JSONL（含子代理） |
| **Claude 额度** | Claude 桌面端 `plan-usage-history.json`（5 小时 / 7 天 / Cowork 7 天已用百分比） |
| **Antigravity** | `ANTIGRAVITY_HOME`（默认 `~/.gemini/antigravity`）：`brain/*/.system_generated/logs/transcript.jsonl`、`conversation_summaries.db`、`annotations/*.pbtxt` |

> **Claude 页面仅显示额度、没有 Token 明细？**
> Cowork 与网页对话在云端运行，不在本地保存逐条日志，此时页面仅展示订阅额度。此外 Claude Code 默认清理 30 天前的旧日志，面板运行期间已采集的用量会保留在 `data/` 快照中。

## 统计口径与单价同步

- **Token 核算与去重**：`总 Token = 输入 + 输出`（推理/思考计入输出），按 **UTC+8**（`Asia/Singapore`）划分日期。Claude 按消息/请求 ID 对分叉会话去重；Antigravity 按 `step_index` 去重（忽略 `chunks` 与 `transcript_full.jsonl`），未标注模型的上下文压缩（CHECKPOINT）步骤计入同一对话中最近使用的模型；Codex 单独统计子代理用量，不重复计算复制的父会话历史，依据 `last_token_usage` 修正修订回退，并对真正的计数器重置分段累加。
- **Codex 供应商识别**：`供应商/模型` 按首个 `/` 拆分（例如 `vendor/gpt-6.1-sol` 归入 `vendor` 并按 `gpt-6.1-sol` 计价），同时兼容 `google/models/gemini-4-hydrogen` 等命名。官方别名 `codex` → `openai`、`vertex` / `google-vertex` → `google` 自动归并；无前缀时沿用会话或 SQLite 元数据，缺失则归为未标注。
- **Antigravity 供应商**按模型 ID 的前缀筛选，无前缀的记录归入 `Antigravity`。`agentrouter/gemini-4-carbon:high`、`claude-opus-5-5-high` 等带推理档位的模型按基础模型的官方单价估算。
- **新模型单价更新** *（默认完全离线）*：
  - **面板按需同步**：点击 **Models & Cost / 模型与费用** 旁的 **Sync Rates / 同步单价**，从 LiteLLM 公开价格库（失败时回退 OpenRouter `/api/v1/models`）拉取内置表尚未收录的新发布官方模型至 `data/custom-rates.json`；内置核价条目始终优先。
  - **每周自动更新**：[`.github/workflows/sync-rates.yml`](.github/workflows/sync-rates.yml) 每周检查新模型并运行 `node --test`，测试通过后自动提交更新至默认分支。

## 隐私与留存

`data/` 快照**仅保存时间戳、模型 ID、数值统计与基础任务元数据**，不保存对话正文、提示词、工具输出、Cookie 或任何登录凭据。由于任务标题和目录路径仍可能包含项目上下文，`.gitignore` 已忽略 `data/`、日志、SQLite 与 CSV 文件，请勿公开分享快照或真实导出结果。

Codex 从历史位置续写时，面板根据 `history_base` 分别计算各分支的增量。中断前已完成的请求仍计入原日期，分支共享的历史只计一次。上下文压缩有独立的 `token_usage_record` 且累计值未增加时，按该请求的时间和模型补计。

Codex 会保留已读取的数值记录，旧分卷清理后不会把用量挪到新日期。旧版汇总快照仍可读取，但升级前已删除的日志无法补回逐条记录。

## 项目结构

```text
dashboard.cjs           # 本地 HTTP 服务、路由与后台扫描
usage-core.cjs          # Codex JSONL 解析与快照存储
metadata.cjs            # Codex SQLite 元数据读取
claude-usage.cjs        # Claude Code JSONL 解析与去重
claude-desktop.cjs      # Claude 桌面端会话与额度缓存读取
antigravity-usage.cjs   # Antigravity transcript 与元数据读取
pricing.js              # OpenAI / Gemini 单价表与供应商规范化
claude-pricing.js       # Claude 单价表（含 5 分钟 / 1 小时缓存写入）
antigravity-pricing.js  # Antigravity 推理/思考后缀归一化
rates-sync.cjs          # 公开价格源解析、本地同步与仓库更新脚本
periods.js              # 日 / 周 / 月周期与环比计算
index.html & app.js     # 前端界面、SVG 图表、多语言与 CSV 导出
start.cmd & start.ps1   # Windows 一键后台启动脚本
*.test.cjs              # Node 内置测试套件
```

## 开发与测试

```bash
node --test
```

[GitHub Actions](.github/workflows/test.yml) 会在 Ubuntu 与 Windows 的 Node.js 22 上运行全部测试。反馈统计或计价问题时，请附上客户端版本、模型 ID、日期、预期与实际数值，以及脱敏后的合成日志样例。
