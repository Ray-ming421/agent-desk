import test from "node:test";
import assert from "node:assert/strict";
import { runDsh, dshArgs, dshEnvironment } from "./dsh.mjs";
import { createBridge, dshProjectKey } from "./server.mjs";
import { mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const fixture = (script, extra = {}) => ({
  command: process.execPath,
  prefixArgs: ["-e", script, "--"],
  prompt: "核对初稿",
  ...extra,
});

test("DSH builds dynamic headless args: json, session id, permission, approval, add-dir", () => {
  assert.deepEqual(dshArgs(), [
    "headless",
    "--json",
    "--permission-mode",
    "workspace-write",
    "--approval-policy",
    "never",
    "-",
  ]);
  assert.deepEqual(
    dshArgs({
      sessionId: "session-abc",
      permissionMode: "read-only",
      approvalPolicy: "never",
      addDirs: ["/tmp/a", "/tmp/b"],
    }),
    [
      "headless",
      "--json",
      "--session-id",
      "session-abc",
      "--permission-mode",
      "read-only",
      "--approval-policy",
      "never",
      "--add-dir",
      "/tmp/a",
      "--add-dir",
      "/tmp/b",
      "-",
    ],
  );
  assert.deepEqual(
    dshEnvironment({
      OPENAI_API_KEY: "x",
      DEEPSEEK_API_KEY: "y",
      GITHUB_TOKEN: "z",
      DSH_HOME: "/tmp/dsh",
    }),
    { DEEPSEEK_API_KEY: "y", DSH_HOME: "/tmp/dsh" },
  );
});

test("DSH runs headless --json stream: new session, tool audit, final text", async () => {
  const workdir = await mkdtemp(join(tmpdir(), "agent-desk-ws-"));
  try {
    const script = `
const args = process.argv.slice(1);
const i = args.indexOf('--session-id');
const sid = i >= 0 ? args[i + 1] : 'session-new-0001';
const emit = (o) => console.log(JSON.stringify(o));
let input = '';
process.stdin.on('data', (c) => (input += c));
process.stdin.on('end', () => {
  emit({ type: 'session', sessionId: sid, cwd: process.cwd() });
  emit({ type: 'tool_call', callId: 'c1', tool: 'bash', input: { command: 'ls -la' } });
  emit({ type: 'tool_result', callId: 'c1', status: 'completed', result: 'a.txt' });
  emit({ type: 'final', sessionId: sid, reason: { kind: 'completed' }, text: '答复:' + input.trim() + '|cwd=' + process.cwd() });
});`;
    const r1 = await runDsh(fixture(script, { cwd: workdir }));
    assert.equal(r1.sessionId, "session-new-0001");
    assert.match(r1.text, /答复:核对初稿/);
    const realWorkdir = realpathSync(workdir).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(r1.text, new RegExp("cwd=" + realWorkdir));
    assert.equal(r1.tools.length, 1);
    assert.equal(r1.tools[0].tool, "bash");
    assert.equal(r1.tools[0].status, "completed");
    assert.match(r1.tools[0].input, /ls -la/);
    // 续聊：带 --session-id 透传，且事件流回传同一 id
    const r2 = await runDsh(
      fixture(script, { cwd: workdir, sessionId: "session-keep-0002" }),
    );
    assert.equal(r2.sessionId, "session-keep-0002");
    assert.match(r2.text, /答复:核对初稿/);
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
});

test("DSH reports stream error event and rejects empty/failed runs", async () => {
  await assert.rejects(
    runDsh(
      fixture(
        `console.log(JSON.stringify({type:'error',message:'session "x" does not exist; omit --session-id to start a new Session'}));process.exit(1)`,
      ),
    ),
    (err) => err.code === "dsh_failed" && /session "x" does not exist/.test(err.message),
  );
  await assert.rejects(runDsh(fixture("process.exit(0)")), {
    code: "dsh_failed",
  });
  await assert.rejects(
    runDsh({ ...fixture("setInterval(()=>{},1000)"), timeoutMs: 100 }),
    { code: "timeout" },
  );
});

test("DSH legacy plain-text stdout still works when --json is absent", async () => {
  const r = await runDsh(
    fixture("process.stdin.on('data',x=>process.stdout.write('plain:'+x.toString()))"),
  );
  assert.equal(r.text, "plain:核对初稿");
});

test("server DSH route validates workspace and invokes binary", async (t) => {
  const runtime = await mkdtemp(join(tmpdir(), "agent-desk-dsh-"));
  const dshCommand = join(runtime, "mock-dsh");
  await writeFile(
    dshCommand,
    '#!/bin/sh\nif [ "$1" = "--help" ]; then echo "profile headless"; else cat; fi\n',
    { mode: 0o700 },
  );
  const server = await createBridge({probeDesktop:()=>false,
    port: 0,
    runtime,
    dshCommand,
    command: process.execPath,
    codexCommand: "missing-codex",
    workbuddyScript: "missing",
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await rm(runtime, { recursive: true, force: true });
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const page = await fetch(base),
    cookie = page.headers.get("set-cookie").split(";")[0];
  const post = (body) => ({
    method: "POST",
    headers: { Origin: base, "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(body),
  });
  assert.equal((await fetch(base + "/api/dsh", {
    method: "POST",
    headers: { Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "方案甲", dsh: { workspace: runtime } }),
  })).status, 403);
  // 缺少工作区 → 400
  assert.equal((await fetch(base + "/api/dsh", post({ prompt: "方案甲" }))).status, 400);
  // 审批策略 ask → 400（headless 无审批通道）
  assert.equal((await fetch(base + "/api/dsh", post({ prompt: "方案甲", dsh: { workspace: runtime, approvalPolicy: "ask" } }))).status, 400);
  // 正常调用：工作区作为 cwd 传给 DSH，--json 等参数透传
  const res = await fetch(base + "/api/dsh", post({ prompt: "方案甲", dsh: { workspace: runtime, permissionMode: "workspace-write" } }));
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /方案甲/);
  assert.match(body, /"type":"done"/);
  assert.match(body, /"audit":/);
});

test("server lists DSH sessions from DSH_HOME session store", async (t) => {
  const runtime = await mkdtemp(join(tmpdir(), "agent-desk-dshsess-"));
  const fakeHome = await mkdtemp(join(tmpdir(), "agent-desk-dshhome-"));
  const oldHome = process.env.DSH_HOME;
  process.env.DSH_HOME = fakeHome;
  const server = await createBridge({ probeDesktop: () => false, port: 0, runtime, dshCommand: "missing", command: process.execPath, codexCommand: "missing-codex", workbuddyScript: "missing" });
  t.after(async () => {
    if (oldHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = oldHome;
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await rm(runtime, { recursive: true, force: true });
    await rm(fakeHome, { recursive: true, force: true });
  });
  const real = realpathSync(runtime);
  const projectDir = join(fakeHome, "sessions", dshProjectKey(real));
  await mkdir(join(projectDir, "session-aaa"), { recursive: true });
  await mkdir(join(projectDir, "session~0031-bbb"), { recursive: true });
  const base = "http://127.0.0.1:" + server.address().port;
  const page = await fetch(base),
    cookie = page.headers.get("set-cookie").split(";")[0];
  const res = await fetch(base + "/api/dsh/sessions?workspace=" + encodeURIComponent(runtime), { headers: { Cookie: cookie } });
  assert.equal(res.status, 200);
  const data = await res.json();
  const ids = data.sessions.map((s) => s.sessionId);
  assert.ok(ids.includes("session-aaa"));
  assert.ok(ids.includes("session1-bbb")); // ~0031 解码为 '1'
});
