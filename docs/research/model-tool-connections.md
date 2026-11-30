# 四种工具的官方模型连接能力

核对日期：2026-11-30。对应 [PaperMaster #50](https://github.com/Kstheme/PaperMaster/issues/50)。

四款工具都有官方非交互 Agent 入口，也都有输出增量文本、接续对话和中断运行的官方路径。能否沿用本机登录取决于**具体入口**。直接调用模型 API 时，由模型提供方验证请求并计费。调用已登录的本机工具时，由工具进程使用自己的认证和用量规则。云端 Agent API 又有独立的认证和会话。下文的“增量文本”指生成过程中可显示的文本片段，接口通常不会保证每个事件刚好包含一个 tokenizer token。

## Google Antigravity

- **本机登录与调用**：`agy -p` 是官方无界面入口，使用缓存的 Antigravity 登录。官方认证页说明本机 App、IDE 扩展和 CLI 共享登录。首次需要登录时，无终端的 `agy -p` 会返回认证错误。CLI 也支持企业 ADC，以及使用 `GEMINI_API_KEY` 直接路由到 Gemini API 的独立路径。模型可通过 `agy models` 查看并用 `--model` 选择。 [认证](https://antigravity.google/docs/install/) · [CLI 无界面模式](https://antigravity.google/docs/cli/headless/)
- **流式、多轮与取消**：`--output-format stream-json` 输出 NDJSON，其中 `step_update.text_delta` 是增量文本。用 `--continue` 或 `--conversation <id>` 在新进程中接续，或用 `--input-format stream-json` 在同一进程逐轮发送。无界面文档列出 `SIGINT` 对应的中断状态与 `--print-timeout`。官方变更日志还确认 `agy acp` 支持 `session/load` 和 `session/cancel`，可在 ACP 会话中中断当前轮。 [CLI 无界面模式](https://antigravity.google/docs/cli/headless/) · [官方变更日志](https://antigravity.google/docs/changelog/)
- **平台与独立 API**：CLI 有 macOS、Linux 和原生 Windows 构建。Python Antigravity SDK 的公开编程认证小节列出 Gemini API key、Gemini Enterprise/Vertex AI 和本地模型，并给出用 `conversation_id` 持久化会话的方法。认证页概述把 SDK 也列在统一认证层中，但编程认证小节没有给出用个人 App 登录初始化 Python Agent 的步骤，因此这条 SDK 路径仍待确认。Gemini 的托管 Antigravity Agent 则使用独立的 Interactions API，可流式返回、续接和取消后台 interaction。 [CLI 参考](https://antigravity.google/docs/cli/reference) · [认证](https://antigravity.google/docs/install/) · [SDK 会话持久化](https://antigravity.google/docs/sdk/lifecycle/) · [托管 Antigravity Agent](https://ai.google.dev/gemini-api/docs/antigravity-agent)

## Claude Code

- **本机登录与调用**：用户可登录原版 Claude Code CLI，并用 `claude -p` 在本机非交互运行。实际认证取决于 CLI 凭据优先级，例如配置的 API key 可优先于订阅登录。Anthropic 的合规说明允许终端用户用自己的订阅登录原版二进制；第三方产品直接提供 Claude.ai 登录、代用户使用个人计划凭据或额度受官方限制。第三方产品的官方 Agent SDK 集成走 API key 或支持的云提供方，除非已获 Anthropic 批准。直接模型调用另走 Claude Messages API。 [CLI 认证](https://code.claude.com/docs/en/authentication) · [合规说明](https://code.claude.com/docs/en/legal-and-compliance) · [Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) · [Messages API](https://platform.claude.com/docs/en/api/messages)
- **流式、多轮与取消**：CLI 用 `--output-format stream-json --verbose --include-partial-messages` 获取生成中的流事件，可从 `content_block_delta` 中读取文本。用 `--continue` 续最近对话，或 `--resume <session-id>` 恢复指定对话。TypeScript Agent SDK 在流式输入模式暴露 `Query.interrupt()`，也支持用 `AbortController` 取消查询。一次性 `-p` 的输出流本身没有 SDK 的中断方法。 [编程调用](https://code.claude.com/docs/en/headless) · [TypeScript SDK 参考](https://code.claude.com/docs/en/agent-sdk/typescript)
- **平台**：CLI 支持 macOS、Linux、原生 Windows 和 WSL。Claude Desktop、本机 CLI 和 Claude Code 云端会话的认证与恢复方式各有规定。CLI 的 `--resume` 查本机历史，云端会话使用官方云端入口及其恢复方式。 [安装与平台](https://code.claude.com/docs/en/setup) · [云端会话](https://code.claude.com/docs/en/claude-code-on-the-web)

## OpenCode

- **本机登录与调用**：OpenCode v2 的本机客户端默认发现或启动同一用户的共享后台服务，由它持有会话、配置和模型提供方连接。`opencode run` 可直接走该服务，也可用 `--server` 指向指定实例，或用 `--standalone` 使用私有服务。复用的是这个 OpenCode 实例已配置的提供方连接，具体可能是 API key，也可能是提供方文档列出的授权流程，例如在 OpenCode 内连接 ChatGPT Plus/Pro。自行调用模型时按对应提供方的接口认证。OpenCode 也支持配置 OpenAI 兼容端点。 [CLI 与共享服务](https://opencode.ai/docs/cli/) · [CLI 命令](https://opencode.ai/docs/cli/commands/) · [模型提供方](https://opencode.ai/docs/providers/)
- **流式、多轮与取消**：`opencode run --format json` 提供 NDJSON。需要按增量绘制文本时，v2 服务端会话事件流公开了 `session.text.delta`。CLI 通过 `--continue` 或 `--session <id>` 接续，HTTP 调用在同一个会话 ID 下继续提交消息。取消当前执行走 `POST /api/session/{sessionID}/interrupt`，对接收流使用 `AbortSignal` 只取消读取。v2 SDK 可连既有服务或用嵌入式服务。v1、v2 的服务端契约有变更，应按运行版本选文档。 [CLI 命令](https://opencode.ai/docs/cli/commands/) · [v2 API](https://opencode.ai/docs/api) · [v2 SDK](https://opencode.ai/docs/build/sdk/) · [v1 迁移说明](https://opencode.ai/docs/migrate-v1/)
- **平台**：官方 v2 CLI 提供 macOS、Linux 和原生 Windows 构建，Windows 有 x64 和 ARM64 下载。交互终端、桌面客户端和网页可用于人在环操作，共享服务的 HTTP API 用于程序访问。 [安装](https://opencode.ai/docs/) · [CLI 与共享服务](https://opencode.ai/docs/cli/)

## Cursor

- **本机登录与调用**：Cursor Agent CLI 支持自身的浏览器登录或 `CURSOR_API_KEY`，已登录的 CLI 可用 `agent -p`。可用 `agent models` 查看可用模型，并通过 `--model` 指定。ACP 同样支持已有 CLI 认证。官方文档对 CLI 的既有认证有明文说明，单独登录 Cursor 桌面编辑器是否足以让 CLI 可用仍未验证。TypeScript SDK 有独立认证，要求显式传 API key、设置 `CURSOR_API_KEY`，或用它自己的 `Cursor.auth.login()` 签发 key。Cursor Cloud Agents API 也用 Cursor key。编辑器的 BYOK 功能是给 Cursor 聊天模型配置提供方 key，直接模型 API 则使用提供方自己的接口和凭据。 [CLI 认证](https://cursor.com/docs/cli/reference/authentication) · [Headless CLI](https://cursor.com/docs/cli/headless) · [CLI 模型选项](https://cursor.com/changelog/cli-jan-08-2026) · [ACP](https://cursor.com/docs/cli/acp) · [TypeScript SDK](https://cursor.com/docs/sdk/typescript) · [Cloud Agents API](https://cursor.com/docs/cloud-agent/api/endpoints) · [BYOK](https://cursor.com/help/models-and-usage/api-keys)
- **流式、多轮与取消**：CLI 的 `--output-format stream-json` 默认按完整消息段发事件，要实时增量还应加 `--stream-partial-output`，并依据官方事件字段过滤重复的缓冲输出。CLI 可用 `--resume <thread-id>` 或 `--continue`。官方 ACP 提供 `session/update`、`session/load` 和 `session/cancel`。TypeScript SDK 提供 `run.stream()`、`Agent.resume()` 和 `run.cancel()`，覆盖本地与云端 SDK Agent。Cloud Agents REST API 另有 SSE、给同一 Agent 发后续消息及取消指定运行的接口。 [CLI 输出格式](https://cursor.com/docs/cli/reference/output-format) · [CLI 会话](https://cursor.com/docs/cli/using) · [ACP](https://cursor.com/docs/cli/acp) · [TypeScript SDK](https://cursor.com/docs/sdk/typescript) · [Cloud Agents API](https://cursor.com/docs/cloud-agent/api/endpoints)
- **平台**：CLI 官方安装页列出 macOS、Linux、WSL 和原生 Windows PowerShell 安装。TypeScript SDK 的本地运行还要求 Node.js 22.13+ 与平台沙箱辅助工具支持，云端模式运行在 Cursor 环境。 [CLI 安装](https://cursor.com/docs/cli/installation) · [TypeScript SDK](https://cursor.com/docs/sdk/typescript)

## 本机核对与文档差异

本次只运行无认证的版本及帮助命令。登录继承、实际流事件、跨进程恢复、取消后工具是否停止和计费均未做端到端验证。下表记录能从本机 Windows PowerShell 独立确认的范围。

| 工具 | 本地版本与帮助结果 | 与官方文档对照 |
| --- | --- | --- |
| Antigravity | `agy 1.5.13` 显示 `-p`、JSON 流输入/输出、`--conversation`、`--print-timeout` 和 `acp`。 | 入口与 [官方无界面文档](https://antigravity.google/docs/cli/headless/) 和 [变更日志](https://antigravity.google/docs/changelog/) 一致。 |
| Claude Code | `2.1.330` 显示 `--include-partial-messages`、`stream-json`、`--continue` 和 `--resume`。 | 参数与 [官方编程调用文档](https://code.claude.com/docs/en/headless) 一致。 |
| OpenCode | `2.4.1` 的 `run --help` 显示 `--format json`、`--continue`、`--session`、`--server` 和 `--standalone`。 | 与 [v2 官方命令文档](https://opencode.ai/docs/cli/commands/) 一致。服务端应按 [v2 契约](https://opencode.ai/docs/api) 使用 `interrupt`，升级前应检查 [v1 迁移说明](https://opencode.ai/docs/migrate-v1/)。 |
| Cursor | 当前 PowerShell 的 PATH 未找到 `agent` 或 `cursor-agent`。 | 原生 Windows 可用性来自 [官方安装页](https://cursor.com/docs/cli/installation)，本机未验证。 |

对 PaperMaster 而言，已有提供方 key 的用户可走直接模型 API。选择本机工具连接时，应由相应 CLI 或本地服务保管和使用凭据，并按入口采用各自的会话 ID、流事件和取消机制。尤其需要保留 Claude Code 对个人订阅登录与第三方 SDK 认证的边界，以及 Cursor CLI 登录与 SDK/API key 的区别。
