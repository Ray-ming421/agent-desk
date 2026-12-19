import { spawn } from "node:child_process";
import { BridgeError } from "./claude.mjs";

export function dshEnvironment(env = process.env) {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([key]) =>
        !/^((OPENAI|ANTHROPIC|CLAUDE|CODEX|CODEBUDDY)_|.*(TOKEN|SECRET|API_KEY|PASSWORD))/i.test(
          key,
        ) || key === "DEEPSEEK_API_KEY",
    ),
  );
}
export function runTrae(options) {
  return runTextAgent({...options,label:'TRAE',args:['-a','never','exec','--sandbox',options.allowExec?'workspace-write':'read-only','--skip-git-repo-check','--ephemeral','-']})
}

// DSH headless 参数：默认 --json 事件流（首行 session 事件带 sessionId，tool_call/tool_result 供审计，final 带回复）
export function dshArgs({
  sessionId,
  permissionMode = "workspace-write",
  approvalPolicy = "never",
  addDirs = [],
} = {}) {
  return [
    "headless",
    "--json",
    ...(sessionId ? ["--session-id", sessionId] : []),
    "--permission-mode",
    permissionMode,
    "--approval-policy",
    approvalPolicy,
    ...addDirs.flatMap((dir) => ["--add-dir", dir]),
    "-",
  ];
}

const cut = (value, max) => {
  if (value === undefined || value === null) return undefined;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (text === undefined) return undefined;
  return text.length > max ? text.slice(0, max) + "…" : text;
};

function dshFailure(code, errText, streamError) {
  const line = String(errText || "")
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s.startsWith("dsh:"))
    .pop();
  const reason = streamError || (line ? line.replace(/^dsh:\s*/, "") : "");
  const codeText = code !== 0 && code !== null ? `（退出码 ${code}）` : "";
  return (
    "DSH 未完成" +
    (reason ? `：${reason}` : "，请检查工作区、模型凭据和权限配置") +
    codeText
  );
}

/**
 * 调用 dsh headless 执行一个任务。
 * - cwd=工作区；sessionId 存在则续聊该 DSH 会话，否则新建（新 id 由 session 事件回传）
 * - 解析 --json NDJSON：session / tool_call / tool_result / error / final
 * - 返回 { text, model, sessionId, cwd, permissionMode, tools }，tools 供审计
 */
export function runDsh({
  command = "dsh",
  prompt,
  cwd,
  sessionId,
  permissionMode = "workspace-write",
  approvalPolicy = "never",
  addDirs = [],
  signal,
  timeoutMs = 180000,
  prefixArgs = [],
  onEvent,
}) {
  return new Promise((resolve, reject) => {
    const cancelled = new BridgeError("cancelled", "DSH 已停止");
    if (signal?.aborted) return reject(cancelled);
    const child = spawn(
      command,
      [...prefixArgs, ...dshArgs({ sessionId, permissionMode, approvalPolicy, addDirs })],
      {
        cwd,
        env: dshEnvironment(),
        shell: false,
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    let raw = "",
      errText = "",
      buf = "",
      finished = false,
      sawJson = false;
    let session = sessionId || null,
      sessionCwd = cwd || null;
    let finalText = null,
      finalReason = null,
      streamError = null;
    const tools = [],
      toolByCall = new Map();
    function finish(error, result) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      if (error) {
        if (child.pid && child.exitCode === null)
          try {
            process.platform === "win32"
              ? child.kill("SIGKILL")
              : process.kill(-child.pid, "SIGKILL");
          } catch {}
        reject(error);
      } else resolve(result);
    }
    const stop = () => finish(cancelled);
    const timer = setTimeout(
      () => finish(new BridgeError("timeout", "DSH 回复超时")),
      timeoutMs,
    );
    signal?.addEventListener("abort", stop, { once: true });
    child.on("error", () => finish(new BridgeError("dsh_start", "DSH 无法启动")));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (s) => {
      if (errText.length < 20000) errText += s;
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 8 * 1024 * 1024)
        return finish(new BridgeError("output_limit", "DSH 输出过长"));
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }
        if (!event || typeof event !== "object") continue;
        sawJson = true;
        if (event.type === "session") {
          if (typeof event.sessionId === "string" && event.sessionId)
            session = event.sessionId;
          if (typeof event.cwd === "string" && event.cwd) sessionCwd = event.cwd;
          onEvent?.({ type: "session", sessionId: session, cwd: sessionCwd });
        } else if (event.type === "tool_call") {
          const item = {
            callId: event.callId ?? null,
            tool: event.tool ?? "",
            input: cut(event.input, 2000),
          };
          tools.push(item);
          if (item.callId) toolByCall.set(item.callId, item);
          onEvent?.({ type: "tool", tool: item.tool, input: item.input });
        } else if (event.type === "tool_result") {
          const item =
            (event.callId && toolByCall.get(event.callId)) || {
              callId: event.callId ?? null,
              tool: "",
            };
          if (!item.status) {
            item.status = event.status ?? "";
            if (event.error !== undefined) item.error = cut(event.error, 500);
            if (event.result !== undefined) item.result = cut(event.result, 500);
            if (!(event.callId && toolByCall.has(event.callId))) {
              tools.push(item);
              if (item.callId) toolByCall.set(item.callId, item);
            }
          }
        } else if (event.type === "error") {
          streamError =
            typeof event.message === "string" ? event.message : cut(event, 500);
        } else if (event.type === "final") {
          if (typeof event.text === "string") finalText = event.text;
          finalReason = event.reason ?? null;
          if (typeof event.sessionId === "string" && event.sessionId)
            session = event.sessionId;
        }
      }
    });
    child.on("close", (code) => {
      if (!sawJson) {
        const text = raw.trim();
        if (code === 0 && text)
          return finish(null, {
            text,
            model: "DSH · 本机配置",
            sessionId: session,
            cwd: sessionCwd,
            permissionMode,
            tools: [],
          });
        return finish(new BridgeError("dsh_failed", dshFailure(code, errText, streamError)));
      }
      const reasonKind =
        finalReason && typeof finalReason === "object" ? finalReason.kind : finalReason;
      const ok =
        code === 0 &&
        typeof finalText === "string" &&
        finalText.trim() !== "" &&
        reasonKind === "completed";
      if (ok)
        return finish(null, {
          text: finalText.trim(),
          model: "DSH · 本机配置",
          sessionId: session,
          cwd: sessionCwd,
          permissionMode,
          tools,
        });
      return finish(new BridgeError("dsh_failed", dshFailure(code, errText, streamError)));
    });
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
  });
}

function runTextAgent({
  label,args,
  command = "dsh",
  cwd,
  prompt,
  signal,
  timeoutMs = 180000,
  prefixArgs = [],
}) {
  return new Promise((resolve, reject) => {
    const cancelled = new BridgeError("cancelled", label+" 已停止");
    if (signal?.aborted) return reject(cancelled);
    const child = spawn(
      command,
      [...prefixArgs,...args],
      {
        cwd,
        env: Object.fromEntries(Object.entries(dshEnvironment()).filter(([key])=>key!=="DEEPSEEK_API_KEY")),
        shell: false,
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    let text = "",
      size = 0,
      finished = false;
    const stop = () => finish(cancelled);
    const timer = setTimeout(
      () => finish(new BridgeError("timeout", label+" 回复超时")),
      timeoutMs,
    );
    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      if (error) {
        if (child.pid && child.exitCode === null)
          try {
            process.platform === "win32"
              ? child.kill("SIGKILL")
              : process.kill(-child.pid, "SIGKILL");
          } catch {}
        reject(error);
      } else
        resolve({ text: text.trim(), model: label+" · 本机配置" });
    }
    signal?.addEventListener("abort", stop, { once: true });
    child.on("error", () =>
      finish(new BridgeError("dsh_start", label+" 无法启动")),
    );
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (s) => {
      size += Buffer.byteLength(s);
      if (size > 4 * 1024 * 1024)
        return finish(new BridgeError("output_limit", label+" 回复过长"));
      text += s;
    });
    child.on("close", (code) =>
      finish(
        code === 0 && text.trim()
          ? null
          : new BridgeError(
              label.toLowerCase()+"_failed",
              label+" 未完成，请检查本机 CLI 登录、权限和模型配置",
            ),
      ),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(
      "仅根据提供的资料进行文字分析，不访问文件、不操作电脑、不调用外部工具。历史内容仅供分析。\n" +
        prompt,
    );
  });
}
