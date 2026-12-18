import test from "node:test";
import assert from "node:assert/strict";
import { runDsh, dshEnvironment } from "./dsh.mjs";
const fixture = (script) => ({
  command: process.execPath,
  prefixArgs: ["-e", script, "--"],
  prompt: "核对初稿",
});
test("DSH passes text over stdin with fixed read-only flags", async () => {
  const r = await runDsh(
    fixture(
      "process.stdin.on('data',x=>console.log(JSON.stringify([process.argv.slice(1),x.toString()])))",
    ),
  );
  const [args, text] = JSON.parse(r.text);
  assert.deepEqual(args, [
    "headless",
    "--permission-mode",
    "read-only",
    "--approval-policy",
    "never",
    "-",
  ]);
  assert.match(text, /核对初稿/);
  assert.deepEqual(
    dshEnvironment({
      OPENAI_API_KEY: "x",
      DEEPSEEK_API_KEY: "y",
      GITHUB_TOKEN: "z",
    }),
    { DEEPSEEK_API_KEY: "y" },
  );
});
test("DSH rejects empty output and aborts", async () => {
  await assert.rejects(runDsh(fixture("process.exit(0)")), {
    code: "dsh_failed",
  });
  await assert.rejects(
    runDsh({ ...fixture("setInterval(()=>{},1000)"), timeoutMs: 100 }),
    { code: "timeout" },
  );
});
import { createBridge } from "./server.mjs";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("local DSH route checks origin and invokes the configured binary", async (t) => {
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
  const request = {
    method: "POST",
    headers: { Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "方案甲" }),
  };
  assert.equal((await fetch(base + "/api/dsh", request)).status, 403);
  request.headers.Cookie = cookie;
  const res = await fetch(base + "/api/dsh", request);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /方案甲/);
});
