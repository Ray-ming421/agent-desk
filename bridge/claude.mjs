import { spawn } from 'node:child_process';
export class BridgeError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
export function runClaude({ prompt, cwd, command = 'claude', prefixArgs = [], env = process.env, signal, onEvent = () => {}, timeoutMs = 180000 }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new BridgeError('cancelled', '已停止生成'));
    const args = [...prefixArgs, '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--tools', '', '--permission-mode', 'dontAsk', '--no-session-persistence', '--system-prompt', '你是 Agent Desk 的中文对话与方案审核助手。根据输入中的对话历史回答最后一个问题，并遵循当前步骤的任务要求。此会话不提供工具，只返回面向用户的文本答案。记住信息意味着使用输入历史中的内容，不要尝试读取或写入任何文件。不要输出工具调用标记、DSML 或伪造工具结果。', '--disable-slash-commands', '--setting-sources', 'user', '--settings', '{"disableAllHooks":true}', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'];
    // Never interpolate a prompt or credential into a shell command.
    const child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], shell: false, detached: process.platform !== 'win32' });
    let buffer = '', text = '', model = '', result = null, partial = false, size = 0, settled = false, forceTimer;
    const kill = () => { try { process.platform === 'win32' ? child.kill('SIGTERM') : process.kill(-child.pid, 'SIGTERM'); } catch {} forceTimer = setTimeout(() => { try { process.platform === 'win32' ? child.kill('SIGKILL') : process.kill(-child.pid, 'SIGKILL'); } catch {} }, 1500); forceTimer.unref(); };
    const finish = (error) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); if (error) { kill(); reject(error); } else resolve({ text, model }); };
    const abort = () => finish(new BridgeError('cancelled', '已停止生成'));
    const timer = setTimeout(() => finish(new BridgeError('timeout', 'Claude Code 响应超时，请稍后重试')), timeoutMs);
    signal?.addEventListener('abort', abort, { once: true });
    const line = raw => {
      let event; try { event = JSON.parse(raw); } catch { return; }
      if (event.type === 'system' && event.subtype === 'init') { model = event.model || ''; onEvent({ type: 'meta', model }); }
      const delta = event.type === 'stream_event' && event.event?.type === 'content_block_delta' ? event.event.delta : null;
      if (delta?.type === 'text_delta') { partial = true; text += delta.text || ''; onEvent({ type: 'text', text }); }
      if (event.type === 'assistant' && !partial) { const value = event.message?.content?.filter(c => c.type === 'text').map(c => c.text).join('\n'); if (value) { text = value; onEvent({ type: 'text', text }); } }
      if (event.type === 'result') { result = event; if (!event.is_error && typeof event.result === 'string') { text = event.result; onEvent({ type: 'text', text }); } }
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { if (settled) return; size += Buffer.byteLength(chunk); if (size > 4 * 1024 * 1024) return finish(new BridgeError('output_limit', '回复过长，请缩小任务范围')); buffer += chunk.toString(); let i; while ((i = buffer.indexOf('\n')) !== -1) { line(buffer.slice(0, i)); buffer = buffer.slice(i + 1); } });
    // stderr may contain configuration or credentials. Do not return or persist it.
    child.stderr.on('data', () => {});
    child.stdin.on('error', () => {});
    child.on('error', error => finish(new BridgeError(error.code === 'ENOENT' ? 'cli_missing' : 'cli_start', error.code === 'ENOENT' ? '找不到 claude 命令，请先安装 Claude Code 或设置 AGENT_DESK_CLAUDE_BIN' : 'Claude Code 无法启动')));
    child.on('close', code => { clearTimeout(forceTimer); if (settled) return; if (buffer.trim()) line(buffer); if (code !== 0 || !result || result.is_error || result.subtype !== 'success') return finish(new BridgeError('cli_failed', 'Claude Code 调用失败，请在终端检查现有模型配置、额度或网络后重试')); if (/DSML[\s\S]{0,40}(calls|invoke)/i.test(text)) return finish(new BridgeError('tool_output', '模型返回了不兼容的工具指令，请重新发送或检查 Claude Code 的模型兼容配置')); if (!text.trim()) return finish(new BridgeError('empty_result', 'Claude Code 返回空回复，请重试')); finish(); });
    child.stdin.end(prompt);
  });
}
