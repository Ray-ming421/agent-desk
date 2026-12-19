# Agent Desk 本地工作台

三栏对话界面，支持多智能体选择、Codex / Claude Code / WorkBuddy 真实回复、上下文追问、流程编排和结果预览。

## 添加智能体与图片

- **公网版** 点击右上「API 配置」，或「＋ 添加智能体」直接选择模型、职责和 Key。角色名称仅用来组织分工。公网版把用户消息、已完成的回复、角色和步骤任务发送给所选模型，不会远程操纵本机 App。不同角色可以共享同一个底层模型。
- **图片** 可在输入框粘贴或按「＋ 图片」，一次最多 4 张 PNG、JPEG 或 WebP，每张最多 12 MB。发送前会缩放到最长边 1920 像素并转为 JPEG。使用支持图片的 API，例如 deepseek-flash。图片会发送给本轮所有执行者，发送后在当前浏览器 IndexedDB 保留，点击历史缩略图可重新附加。本地 CLI 目前只接收文字。
- **会员 / 本机 Agent** 提供文字复制和外部回复导入。ChatGPT 会员不含 API 额度。已获 Codex 权限的账号可在本机登录 Codex CLI 后使用本地版。导入的内容会标明手动来源。
- **本机 DSH** 下载 [最新版源码](https://github.com/Ray-ming421/agent-desk/archive/refs/heads/main.zip) 并解压，安装 Node.js 20+，在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 中启用 dsh 命令并完成模型配置。先确认终端运行 `dsh headless --help` 正常，再在项目目录运行 `npm start`，访问 http://127.0.0.1:4318/ ，点击「＋ 添加智能体 → DeepSeek Harness · DSH」。如命令在其他位置，可设置 AGENT_DESK_DSH_BIN 指向官方可执行文件。此模式使用 headless、read-only 和 never 参数，保留 DSH 自身配置及会话策略。请确认本机插件权限，避免发送机密资料。DSH 模型费用遵循本机配置。

- **对话工作区**（与智能体无关）每个对话有自己的工作区：顶部工具栏显示「⌂ 工作区：路径」，点击打开「对话工作区」弹窗，可输入绝对路径，也可以从主目录/子目录浏览选择；工作区对当前对话的所有智能体生效，不同对话互不影响。本地智能体（DSH 等）在该目录下执行任务。
- **DSH 会话与权限（真实执行）** 团队里有 DSH 角色时，输入框上方显示 DSH 条（`会话 · 权限 · DSH 设置`），点击设置：会话（新建 / 续聊已有 DSH 会话 ID）、权限模式（`workspace-write` 可执行命令与读写文件 / `read-only` 只读）；权限对整个对话生效，会话按 DSH 角色分别记录；审批策略固定 `never`（headless 无人工审批通道）。发送时 DSH 以当前对话工作区为 cwd，调用 `dsh headless --json --permission-mode … --approval-policy never -`，从事件流 `session` 事件捕获会话 ID 并在同一对话后续消息用 `--session-id` 复用；会话存放在 `$DSH_HOME/sessions`（默认 `~/.dsh/sessions`），与 DSH 桌面端共用、可互相看到；工具调用记录随回复展示并落审计日志 `.local/audit/dsh-YYYYMMDD.jsonl`。可用 `AGENT_DESK_DSH_WORKSPACES`（系统路径分隔符分隔）限制允许的工作区根目录；设置 `AGENT_DESK_DSH_ALLOW_FULL_ACCESS=1` 才开放 `danger-full-access`。注意 DSH headless 默认不使用 GUI 保存的登录态，模型 Key 需通过环境变量、工作区 `.env` 或 `~/.dsh/.env` 提供。

## 团队工作台 2.0

- 在输入框键入 @，用方向键和回车选择智能体。选择「所有人」可并行提问，有真实服务时只选已连接的服务。
- 在已完成的回复中选择文字，可审核、改写或追问选段。选段只限定任务范围，仍会共享对话历史。选段改写保留在聊天中。
- 选择「起草 → 审核 → 修订」，指定两位智能体，默认运行三次。勾选「审核后暂停」先运行两次，再由你选择意见。不同智能体可以使用同一个底层模型。
- 在「工作成果 → 审核」勾选建议，交回原作者后确认发送。审核按列表或行拆分。手动采纳时本轮修订输入会替换对应审核记录，只附上选中的建议，其他对话历史仍会保留。
- 每个对话维护一份文稿。点击「加入成果」保存为新版本，或手动编辑、导出 Markdown。切换到「版本」可以比较、恢复和审核指定版本。恢复会新增一版。内容仅保存在当前浏览器，重要成果请及时导出。
- 桌面可拖动左右边界，手机通过左上角菜单进入历史记录。

## 共享对话

默认单选，点击顶部智能体即可切换。选择「多人并行」可同时发送。所有执行者均会收到本对话的用户消息与已完成回复，切换服务商前请确认内容可以共享。

点击回复下方「交叉审核」，确认顶部审核者，可补充审核要求或直接发送。审核完成后点击「交回原作者完善」选择建议，再交回修改并发送。消息中的引用可跳回原文。需要指定问题时选择「引用追问」。

## 公网版（自带模型 Key，BYOK）

GitHub Pages 地址：https://ray-ming421.github.io/agent-desk/

点击「配置我的 API」，从按服务商分组的下拉框选择模型，地址自动匹配。粘贴该服务商的个人 Key 后保存。同一地址可显式复用 Key，跨地址切换会清空密钥输入。旧版非预设模型保留在「其他 · 自定义兼容接口」。可用性取决于服务商权限和浏览器跨域支持。密钥保存在当前浏览器的本地存储，仅在调用时发往选定接口，请勿在公共设备上保存。

- 公网版是纯静态站点：GitHub Pages 从 `main` 分支的 `docs/` 目录发布；更新前端后需同步 `cp dist/{index.html,app.js,bridge-client.js,style.css} docs/` 再提交。
- 仓库：https://github.com/Ray-ming421/agent-desk
- 浏览器需能直接访问所用模型 API（DeepSeek、OpenAI 已确认支持跨域）。

## 使用

1. 双击本目录的 `启动工作台.command`（macOS）、`启动工作台.cmd`（Windows）或 `启动工作台.sh`（Linux），或在本目录运行 `npm start`。
2. 打开 http://127.0.0.1:4318/ 。
3. 看到本地连接状态后，勾选顶部的 **Codex**、**Claude Code** 或 **WorkBuddy**，输入消息并按 Enter 发送（Shift+Enter 换行）。
4. 同一对话可继续追问；工作台会把本段对话的完整历史作为上下文传给 Claude Code。
5. 可用“停止生成”终止本轮；结束使用时在服务终端按 Ctrl+C。

环境要求：macOS / Linux / Windows 均可运行，Node.js 20+，终端中已可运行 `claude`，模型已经配置成功。无需 npm install，无第三方运行依赖。若 Claude 不在默认位置，可设置 `AGENT_DESK_CLAUDE_BIN` 为本机可执行文件路径后启动；Linux 上会顺带查找 `~/.local/bin`、`/usr/local/bin`、`/opt/homebrew/bin` 下的 `claude`、`codex`、`traecli`。

模型与认证沿用本机 Claude Code 配置（当前已验证 DeepSeek）。程序不会把 API Key 写进页面、源码或请求。修改模型配置后重启本地服务。

## 协作流程

点击“协作流程”，为每个步骤选择执行者、任务要求和上游结果。没有依赖关系的步骤可并行执行。上游失败或停止时，依赖它的步骤会跳过，不生成假回复。

目前 **Codex**、**Claude Code** 与 **WorkBuddy** 都已接入真实命令行。Codex 沿用现有 ChatGPT 登录，不读取或复制登录凭据；工作台维护独立的对话上下文，不继承当前 ChatGPT 聊天窗口的历史。WorkBuddy 使用已安装应用自带的 CodeBuddy CLI，沿用其现有账号与默认模型，且不会继承 Claude 的 DeepSeek 环境变量。ChatGPT 独立服务尚未接入，按当前选择暂不配置 OpenAI API。Codex 由现有登录真实调用，不能等同于 ChatGPT 网页版。

TRAE 支持桌面自动收发（macOS / Windows）。启动本地工作台前打开并登录 TRAE，显示聊天面板、清空输入框。macOS 需安装 Swift（Xcode Command Line Tools）并授予启动终端辅助功能权限，Windows 需 Node.js 20+、Windows PowerShell 和可访问的 TRAE 聊天控件。Windows 双击“启动工作台.cmd”，Linux 运行 `启动工作台.sh`。Linux 通过调试端口驱动 TRAE 桌面端（Chromium DevTools Protocol，不抢焦点）：`启动工作台.sh` 会检测 `127.0.0.1:9222`（可用 `AGENT_DESK_TRAE_CDP_PORT` 改端口），未开启时自动以 `--remote-debugging-port=9222` 启动 TRAE（已在运行的 TRAE 需按提示重启一次）；也可手动执行 `<TRAE 程序> --remote-debugging-port=9222`。若本机已完成 TRAE CLI 登录，则优先走 CLI。启动后若 Trae 卡片显示“桌面自动”，即可在一键协作里选作审核者。关闭“审核后暂停”即可连续执行。任务使用当前 TRAE 对话，建议首次准备一个专用空白会话。运行时保持桌面解锁、TRAE 窗口可用。Windows 控件适配尚待真机验证。超时会终止等待并保留失败状态，以免重复提交，已经发送的桌面任务可能继续执行。

如未检测到支持的控件，可使用桌面转交。选中 Trae 后发送，复制任务到 TRAE CN，粘贴回复即可交给其他智能体审核。自动模式需要已获权限的 TRAE CLI 登录，工作台在启动时检查 traecli login status。可通过 AGENT_DESK_TRAE_BIN 指定可执行文件，或使用 PATH 中的 traecli。

“添加智能体”里可以选择 **本地 Codex**、**本地 Claude Code** 或 **本地 WorkBuddy**，创建“方案制定者”“审核员”等不同角色，它们复用同一个本机模型接口。比如添加一个审核员，指定接入本地 Claude Code；流程中先让 Claude Code 出方案，再让审核员引用步骤 1 进行审核。复用同一个接口的角色使用同一底层配置，并不等同于独立的 GPT 模型。也可以让 Claude Code 出方案、WorkBuddy 审核，或者互换角色。

## 本地与在线版

原在线站点用于界面预览，并提供“打开本地工作台”的入口。它不会跨域访问你电脑或自动运行本地命令。真实调用需要使用上述本地地址并保持服务运行。

在线与本地是不同的浏览器存储空间，所以对话历史不会自动互通。现有对话可以通过“导出对话”保存为 Markdown。

## 执行范围

此版本调用 `codex exec --json`、`claude -p` 与 WorkBuddy 内置 `codebuddy -p` 的结构化输出，支持流式文本、停止、超时和失败状态。每次请求仅允许对话与方案审核；Claude Code 与 WorkBuddy 不开放文件修改、终端命令、MCP 或钩子执行。Codex 使用只读沙箱，并关闭 shell、unified exec、联网搜索和派生智能体；仅用于对话、方案与审核。既有终端 Claude 会话与配置不会被修改，本地工作台以完整历史维持自己的独立对话。

服务只监听 127.0.0.1，校验 Host、Origin 与本机 HttpOnly 会话 Cookie。不存在可从网页自选命令、密钥或工作目录的接口。凭证由各自本机客户端使用，不提取 WorkBuddy 桌面登录凭据。

运行时目录 `.local/` 不进入 Git 或发布包。对话保存在浏览器本地存储中。关闭浏览器前仍在执行的回复不会自动恢复；可以查看已有内容后重新发送。

## 验证与开发

- `npm test`：同源调用、跨域拒绝、错误传播、Unicode 流、超时和停止进程测试。
- `npm run check`：语法校验。
- `bridge/server.mjs`：同源 HTTP 服务与本地接口。
- `bridge/claude.mjs`：兼容 JSONL 的子进程管理与 Claude Code 调用。
- `bridge/workbuddy.mjs`：WorkBuddy 内置 CLI 调用与环境隔离。
- `bridge/codex.mjs`：Codex CLI 调用、JSONL 解析、错误和停止处理。
- `dist/bridge-client.js`：真实调用、停止与流程调度。
- `dist/app.js`：对话、智能体、模板和预览。

Claude Code 官方非交互接口说明：https://code.claude.com/docs/en/headless

WorkBuddy 内置 CLI 路径可通过 `AGENT_DESK_WORKBUDDY_SCRIPT` 指定，默认使用 `/Applications/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/bin/codebuddy`。WorkBuddy 应用更新后如出现错误，请重启本地工作台。Linux 版 WorkBuddy 不提供该内置 CLI，默认会显示未连接；如本机已单独安装 `codebuddy`，可设 `AGENT_DESK_WORKBUDDY_SCRIPT=/path/to/codebuddy` 后重启工作台。

Codex 路径可通过 `AGENT_DESK_CODEX_BIN` 指定；默认自动识别 ChatGPT 应用内置的 Codex CLI，也支持 PATH 中的 codex。若登录失效，请先在终端运行 `codex login`，再重启工作台。工作台不会提取或显示 Codex 的登录凭据。
