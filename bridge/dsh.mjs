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
  return runTextAgent({...options,label:'TRAE',args:['-a','never','exec','--sandbox','read-only','--skip-git-repo-check','--ephemeral','-']})
}
export function runDsh(options) {
  return runTextAgent({...options,label:'DSH',args:['headless','--permission-mode','read-only','--approval-policy','never','-']})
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
        env: label==="DSH"?dshEnvironment():Object.fromEntries(Object.entries(dshEnvironment()).filter(([key])=>key!=="DEEPSEEK_API_KEY")),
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
