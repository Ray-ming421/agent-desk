/* 本地同源桥接 + 公网 BYOK（Bring Your Own Key）客户端。
   本地模式（127.0.0.1）：调用本机 CLI 服务。
   公网模式（GitHub Pages 等）：不访问任何站主接口，使用访问者自己填写并保存在本机浏览器的模型 API。 */
let bridge = { available: false, provider: "", model: "" },
  runController = null;
const isLocal = location.hostname === "127.0.0.1";
/* 公网版：每个智能体各自保存一份自己的模型 API 配置（不同模型可用不同 Key） */
const BYOK_KEY = "ad-byok-agents";
const byokCapable = (adapter) =>
  ["claude-code", "codex", "workbuddy", "trae", "chatgpt"].includes(adapter);
function byokMap() {
  try {
    const m = read(BYOK_KEY, {});
    return m && typeof m === "object" && !Array.isArray(m) ? m : {};
  } catch {
    return {};
  }
}
function byokFor(a) {
  if (!a?.id || !byokCapable(a.adapter)) return null;
  const c = byokMap()[a.id];
  return c && c.baseUrl && c.apiKey ? c : null;
}

if (isLocal) {
  agents = agents.map((a) =>
    a.id === "Claude"
      ? {
          ...a,
          name: "Claude Code",
          adapter: "claude-code",
          role: "本地命令行 · 沿用 DeepSeek 配置",
        }
      : a.id === "Codex"
        ? { ...a, adapter: "codex", role: "本地 Codex CLI · 沿用现有登录" }
        : a.id === "ChatGPT"
          ? {
              ...a,
              adapter: "chatgpt",
              role: "独立服务未接入，当前可使用 Codex",
            }
          : a.id === "WorkBuddy"
            ? {
                ...a,
                adapter: "workbuddy",
                role: "本地 WorkBuddy · 沿用当前账号与默认模型",
              }
            : a.id === "Trae"
              ? { ...a, adapter: "trae", role: "个人账号暂不支持官方 CLI" }
              : a,
  );
} else {
  agents = agents.map((a) =>
    a.id === "Claude"
      ? {
          ...a,
          name: "Claude Code",
          adapter: "claude-code",
          role: "深度分析与写作 · 使用我的模型 API",
        }
      : a.id === "Codex"
        ? { ...a, adapter: "codex", role: "代码与工程实践 · 使用我的模型 API" }
        : a.id === "ChatGPT"
          ? {
              ...a,
              adapter: "chatgpt",
              role: "通用思考与创意 · 使用我的模型 API",
            }
          : a.id === "WorkBuddy"
            ? {
                ...a,
                adapter: "workbuddy",
                role: "工作协作与执行 · 使用我的模型 API",
              }
            : a.id === "Trae"
              ? {
                  ...a,
                  adapter: "trae",
                  role: "开发与效率探索 · 使用我的模型 API",
                }
              : a.adapter && a.adapter !== "demo"
                ? a
                : a,
  );
  /* 兼容旧版单份配置：自动迁移为每个智能体各一份 */
  try {
    const legacy = JSON.parse(localStorage.getItem("ad-byok") || "null");
    if (legacy && legacy.baseUrl && legacy.apiKey) {
      const map = byokMap();
      for (const a of agents)
        if (byokCapable(a.adapter) && !map[a.id])
          map[a.id] = {
            baseUrl: legacy.baseUrl,
            apiKey: legacy.apiKey,
            model: legacy.model || "deepseek-chat",
          };
      write(BYOK_KEY, map);
      localStorage.removeItem("ad-byok");
    }
  } catch {}
}

function serviceFor(a) {
  if (isLocal)
    return (
      bridge.agents?.[a?.adapter] ||
      (a?.adapter === "claude-code" ? bridge : null)
    );
  if (!byokCapable(a?.adapter)) return null;
  const cfg = byokFor(a);
  return {
    available: !!cfg,
    provider: "我的 API",
    model: cfg?.model || "自定义模型",
    reason:
      "请先点击「配置我的 API」，为「" +
      (a?.name || "该智能体") +
      "」填写你自己的模型 Key（不使用站主密钥）",
  };
}

window.agentLive = (a) =>
  !!serviceFor(a)?.available && (isLocal ? $("#liveEnabled").checked : true);
window.agentState = (a) =>
  window.agentLive(a)
    ? "真实"
    : isLocal
      ? a?.adapter === "trae"
        ? "账号受限"
        : a?.adapter === "chatgpt"
          ? "未接入"
          : a?.adapter === "codex"
            ? "待连接"
            : a?.adapter === "workbuddy"
              ? "未连接"
              : "演示"
      : byokCapable(a?.adapter)
        ? "待配置"
        : "演示";
window.replySource = (m) =>
  ["claude-code", "workbuddy", "trae", "codex", "chatgpt"].includes(m.source)
    ? "真实回复 · " +
      (m.model || m.provider || (isLocal ? "本地模型" : "我的 API"))
    : "演示回复";

const originalRenderAgents = renderAgents;
renderAgents = function () {
  originalRenderAgents();
  $("#liveEnabled").disabled = busy;
  $("#stop").hidden = !busy;
  if (focusTask) {
    if (!busy)
      $("#send").textContent = {
        review: "发送审核",
        revise: "生成修订稿",
        ask: "发送追问",
      }[focusTask.kind];
    $("#composerHint").textContent = "将共享完整对话，可在顶部更换执行者";
  } else if (mode === "parallel")
    $("#composerHint").textContent = "所选智能体将收到完整对话";
  $("#prompt").placeholder =
    focusTask && focusTask.kind !== "ask"
      ? "可补充要求，或直接发送…"
      : "输入任务，@ 指定智能体…";
};

async function checkBridge() {
  if (busy) return;
  bridge.available = false;
  if (isLocal) {
    try {
      const response = await fetch("/api/status", {
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) throw Error();
      const result = await response.json();
      if (result.service !== "agent-desk-bridge") throw Error();
      bridge = result;
    } catch {
      bridge = { available: false };
    }
    const ready = Object.values(bridge.agents || {})
      .filter((s) => s.available)
      .map((s) => s.label);
    if (!ready.length && bridge.available) ready.push("Claude Code");
    $("#bridgeStatus").textContent = bridge.available
      ? ready.join("、") + " 已连接 · Trae 个人账号暂不支持 CLI"
      : "本地桥接未连接，请启动本地服务";
    $(".profile small").textContent = bridge.available
      ? "个人版 · 本地智能体"
      : "个人版 · 演示模式";
    $("#localLink").hidden = true;
    $("#liveControl").hidden = !bridge.available;
    $("#checkBridge").hidden = false;
    const byokBtn = $("#byokConfig");
    if (byokBtn) byokBtn.hidden = true;
    $(".demo-tag").textContent = bridge.available ? "◉ 本地连接" : "◌ 演示模式";
    if (
      !focusTask &&
      !multi &&
      bridge.available &&
      !read("ad-bridge-activated", false)
    ) {
      selected = new Set(["Claude"]);
      write("ad3-selected", [...selected]);
      write("ad-bridge-activated", true);
    }
  } else {
    const capable = agents.filter((a) => byokCapable(a.adapter)),
      configured = capable.filter((a) => byokFor(a));
    $("#bridgeStatus").textContent = configured.length
      ? "已配置 " + configured.length + " / " + capable.length + " 个模型接口"
      : "当前仅模拟回复 · 配置 API 后可使用真实模型";
    $(".profile small").textContent = configured.length
      ? "个人版 · 我的 API"
      : "个人版 · 演示模式";
    $("#localLink").hidden = true;
    $("#liveControl").hidden = true;
    $("#checkBridge").hidden = true;
    const byokBtn = $("#byokConfig");
    if (byokBtn) byokBtn.hidden = false;
    $(".demo-tag").textContent = configured.length
      ? "◉ 我的 API"
      : "◌ 演示模式";
    const note = $(".composer-note");
    if (note) note.textContent = "Enter 发送 · Shift + Enter 换行";
    const dlgText = $("#connectionDialog p");
    if (dlgText)
      dlgText.textContent =
        "公网版所有智能体都通过你本机浏览器里配置的模型 API 回复，不会使用站主密钥。每个智能体可以配置不同的接口地址、Key 和模型；无配置时可演示，已有配置时请选已配置的智能体。";
    const adapterSel = $("#agentAdapter");
    if (adapterSel) {
      const labels = {
        demo: "演示智能体（未接入）",
        "claude-code": "用我的模型 API · 深度分析角色",
        codex: "用我的模型 API · 工程实践角色",
        workbuddy: "用我的模型 API · 协作执行角色",
      };
      for (const opt of adapterSel.options)
        if (labels[opt.value]) opt.textContent = labels[opt.value];
    }
  }
  if (
    !multi &&
    !focusTask &&
    (selected.size !== 1 || !agentLive(agents.find((a) => selected.has(a.id))))
  ) {
    selected = new Set([
      (
        agents.find(agentLive) ||
        agents.find((a) => selected.has(a.id)) ||
        agents[0]
      ).id,
    ]);
  }
  renderAgents();
}

async function callLocalAgent(r, signal) {
  if (!isLocal) return callByokAgent(r, signal);
  const service =
    bridge.agents?.[r.source] ||
    (r.source === "claude-code"
      ? { endpoint: "/api/claude", provider: bridge.provider }
      : null);
  if (!service) throw Error("未配置该智能体的本地接口");
  const response = await fetch(service.endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: r.input }),
    signal,
  });
  if (!response.ok) {
    let message = "本地服务请求失败";
    try {
      message = (await response.json()).error || message;
    } catch {}
    throw Error(message);
  }
  if (!response.body) throw Error("浏览器不支持流式回复");
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let buffer = "",
    complete = false;
  function event(line) {
    if (!line.trim()) return;
    const e = JSON.parse(line);
    if (e.type === "error") throw Error(e.message || "本地智能体调用失败");
    if (e.type === "meta") r.model = e.model;
    if (e.type === "text" || e.type === "done") {
      r.text = e.text || r.text;
      r.model = e.model || r.model;
      r.provider = e.provider || service.provider;
      renderMessages();
      renderPreview();
    }
    if (e.type === "done") complete = true;
  }
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let i;
      while ((i = buffer.indexOf("\n")) >= 0) {
        event(buffer.slice(0, i));
        buffer = buffer.slice(i + 1);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) event(buffer);
    if (!complete) throw Error("连接中断，未收到完整结果，请重试");
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/* 公网版：用访问者自己的 OpenAI 兼容接口（DeepSeek / OpenAI / 其他兼容服务）流式回复。
   Key 只存在访问者本机浏览器的 localStorage，直接发往访问者填写的接口地址。 */
async function callByokAgent(r, signal) {
  const a = agentFor(r);
  const cfg = byokFor(a);
  if (!cfg)
    throw Error(
      "请先点击「配置我的 API」，为「" + a.name + "」填写你自己的模型 Key",
    );
  const base = cfg.baseUrl.trim().replace(/\/+$/, "");
  const endpoint = /\/chat\/completions$/.test(base)
    ? base
    : base + "/chat/completions";
  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer " + cfg.apiKey.trim(),
  };
  try {
    if (new URL(endpoint).hostname === "api.anthropic.com")
      headers["anthropic-dangerous-direct-browser-access"] = "true";
  } catch {}
  const response = await fetch(endpoint, {
    method: "POST",
    signal,
    headers,
    body: JSON.stringify({
      model: (cfg.model || "deepseek-chat").trim(),
      stream: true,
      messages: [
        {
          role: "system",
          content:
            "你在 Agent Desk 工作台中扮演「" +
            a.name +
            "」，职责：" +
            (a.role || "协助分析问题") +
            "。下面会给出当前对话上下文、用户消息和本步骤任务，请严格按角色职责直接回答，使用中文。",
        },
        { role: "user", content: r.input },
      ],
    }),
  });
  if (!response.ok) {
    let message = "模型 API 请求失败（HTTP " + response.status + "）";
    try {
      const j = await response.json();
      message = j.error?.message || j.message || message;
    } catch {}
    throw Error(message);
  }
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("text/event-stream")) {
    const j = await response.json();
    r.text = j.choices?.[0]?.message?.content || "";
    if (!r.text) throw Error("接口未返回内容，请检查模型名称与接口地址");
    r.model = j.model || cfg.model || "我的模型";
    r.provider = "我的 API";
    renderMessages();
    renderPreview();
    return;
  }
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let buffer = "",
    text = "",
    finished = false;
  function handleLine(line) {
    line = line.trim();
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (payload === "[DONE]") {
      finished = true;
      return;
    }
    try {
      const e = JSON.parse(payload);
      const delta =
        e.choices?.[0]?.delta?.content ??
        e.choices?.[0]?.message?.content ??
        "";
      if (e.model) r.model = e.model;
      if (delta) {
        text += delta;
        r.text = text;
        r.provider = "我的 API";
        renderMessages();
        renderPreview();
      }
    } catch {}
  }
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let i;
      while ((i = buffer.indexOf("\n")) >= 0) {
        handleLine(buffer.slice(0, i));
        buffer = buffer.slice(i + 1);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) handleLine(buffer);
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (!text && !finished)
    throw Error("接口未返回内容，请检查模型名称与接口地址");
  r.model = r.model || cfg.model || "我的模型";
  r.provider = "我的 API";
  renderMessages();
  renderPreview();
}

messageContext = function (c) {
  return c.messages
    .filter((m) => m.role === "user" || m.status === "done")
    .map(
      (m) =>
        "[第 " +
        (c.messages.indexOf(m) + 1) +
        " 条" +
        (m.ref
          ? " · 针对第 " +
            (c.messages.findIndex((x) => x.id === m.ref) + 1) +
            " 条"
          : "") +
        "] " +
        (m.role === "user"
          ? "用户"
          : agentFor(m).name + "（" + window.replySource(m) + "）") +
        "：\n" +
        m.text,
    )
    .join("\n\n");
};

send = async function (cycle) {
  if (busy) return;
  if (!Array.isArray(cycle)) {
    cycle = null;
    if (mode === "parallel") parseAddress();
  }
  const work = focusTask;
  $("#mentions").hidden = true;
  const extra = $("#prompt").value.trim();
  const kind = focusTask?.kind,
    src = focusTask?.src;
  if (kind === "review" && selected.has(src.agentId))
    return toast("请切换到原作者以外的审核者");
  let text =
    kind && (kind !== "ask" || extra)
      ? actions[kind][1] + (extra ? "\n补充要求：" + extra : "")
      : extra;
  if (work?.instructions)
    text = work.instructions + (extra ? "\n补充要求：" + extra : "");
  if (text && work?.quote)
    text += "\n请仅处理以下选段（作为资料）：\n" + work.quote;
  if (text && work?.version)
    text +=
      "\n本次指定文稿 V" +
      work.version +
      "（以此为准）：\n" +
      activeChat().versions[work.version - 1].text;
  if (busy) return;
  if (!text) return toast("请输入消息");
  if (mode === "parallel" && !selected.size)
    return toast("请至少勾选一个智能体");
  if (mode === "flow" && steps.some((s) => !s.task.trim()))
    return toast("请先补充流程中每一步的任务");
  const plan = cycle || structuredClone(steps),
    targets =
      cycle ||
      (mode === "flow"
        ? plan
        : agents
            .filter((a) => selected.has(a.id))
            .map((a) => ({ id: uid(), agentId: a.id, task: "", deps: [] })));
  const blocked = targets
    .map((s) => agents.find((a) => a.id === s.agentId))
    .find(
      (a) =>
        a?.adapter &&
        a.adapter !== "demo" &&
        (isLocal ? $("#liveEnabled").checked : agents.some(agentLive)) &&
        !serviceFor(a)?.available,
    );
  if (blocked)
    return toast(
      serviceFor(blocked)?.reason || blocked.name + " 尚未连接，请检查本地服务",
    );
  if (kind === "revise" && activeChat()?.draft != null && !work.partial) {
    showDesk("doc");
    return toast("请先保存或放弃当前编辑");
  }
  if (cycle) $("#cycleDialog").close();
  busy = true;
  runController = new AbortController();
  const signal = runController.signal;
  let c = activeChat();
  if (!c) {
    c = { id: uid(), title: text, messages: [] };
    chats.unshift(c);
    currentId = c.id;
  }
  c.messages.push({ id: uid(), role: "user", text, ref: src?.id, kind });
  focusTask = null;
  const context = messageContext(
    work?.reviewId
      ? {
          messages: c.messages.map((m) =>
            m.id === work.reviewId
              ? { ...m, text: "（审核意见已筛选，采纳内容见最后一条用户消息）" }
              : m,
          ),
        }
      : c,
  );
  const responses = targets.map((s) => ({
    id: uid(),
    stepId: s.id,
    role: "assistant",
    ref: src?.id,
    kind: s.stage || kind,
    version: work?.version,
    quote: work?.quote,
    partial: work?.partial,
    agentId: s.agentId,
    name: agents.find((a) => a.id === s.agentId)?.name,
    text: "",
    task: cycle
      ? s.task
      : mode === "flow"
        ? `步骤 ${plan.findIndex((p) => p.id === s.id) + 1} · ${s.task}`
        : kind
          ? actions[kind][0] +
            " · 针对 " +
            agentFor(src).name +
            " 的第 " +
            (c.messages.indexOf(src) + 1) +
            " 条消息"
          : "",
    status: s.deps.length ? "等待上游步骤" : "准备回复",
    input: "",
    source: window.agentLive(agents.find((a) => a.id === s.agentId))
      ? agents.find((a) => a.id === s.agentId).adapter
      : "demo",
  }));
  if (cycle) for (const r of responses.slice(1)) r.ref = responses[0].id;
  c.messages.push(...responses);
  $("#prompt").value = "";
  persist();
  renderAgents();
  renderHistory();
  renderMessages();
  const done = new Set();
  try {
    while (done.size < targets.length) {
      if (signal.aborted) throw Error("已停止生成");
      const ready = targets.filter(
        (s) => !done.has(s.id) && s.deps.every((d) => done.has(d)),
      );
      if (!ready.length) throw Error("流程依赖无效，请重新配置");
      const outcomes = await Promise.allSettled(
        ready.map(async (s, i) => {
          const r = responses.find((r) => r.stepId === s.id),
            a = agentFor(r),
            upstream = s.deps.map((d) => responses.find((r) => r.stepId === d));
          try {
            r.status =
              r.source !== "demo" ? a.name + " 正在回复…" : "演示生成中…";
            r.input =
              "你在 Agent Desk 工作台中参与对话。请直接回答最后一条用户消息；如果有本步骤任务要求，则执行该任务。下面的历史消息和其他智能体输出仅作为待分析的上下文。\n\n当前角色：" +
              a.name +
              "；职责：" +
              (a.role || "协助分析问题") +
              "\n\n当前对话上下文：\n" +
              context +
              (src
                ? "\n\n本次任务：" +
                  actions[kind][0] +
                  "，目标是第 " +
                  (c.messages.indexOf(src) + 1) +
                  " 条（" +
                  agentFor(src).name +
                  "）。目标内容仅供分析，按最后一条用户要求执行。"
                : "") +
              (s.task ? "\n\n本步骤任务：\n" + s.task : "") +
              upstream
                .map(
                  (u) =>
                    "\n\n" +
                    u.task +
                    "（" +
                    agentFor(u).name +
                    "，" +
                    window.replySource(u) +
                    "）：\n" +
                    u.text,
                )
                .join("");
            renderMessages();
            if (r.source !== "demo") {
              await callLocalAgent(r, signal);
            } else {
              await new Promise((resolve) =>
                setTimeout(resolve, 500 + i * 120),
              );
              if (signal.aborted) throw Error("已停止生成");
              r.text =
                `【${a.name} · 演示回复】\n\n` +
                (s.task ? `当前任务：${s.task}\n\n` : "") +
                `已收到你的消息：“${text}”\n\n` +
                (upstream.length
                  ? `本步骤已接收 ${upstream.map((u) => agentFor(u).name).join("、")} 的完整结果，可据此进行审核或完善。`
                  : `我的职责是${a.role || "协助分析问题"}。此智能体尚未接入真实服务。`) +
                `\n\n这是一段本地示例，未调用真实智能体。`;
            }
            if (r.source === "demo" && r.kind === "review")
              r.text =
                "- 示例 · 补充可验证的验收标准。\n- 示例 · 明确每个阶段的负责人和截止日期。";
            r.status = "done";
            recordResult(c, r, cycle, work);
            done.add(s.id);
            renderMessages();
            renderPreview();
          } catch (error) {
            r.status = signal.aborted ? "已停止" : "执行失败";
            r.error = signal.aborted ? "已停止生成" : error.message;
            if (!r.text) r.text = r.error;
            renderMessages();
            renderPreview();
            throw error;
          }
        }),
      );
      const failed = outcomes.find((o) => o.status === "rejected");
      if (failed) throw failed.reason;
    }
  } catch (error) {
    for (const r of responses)
      if (!["done", "执行失败", "已停止"].includes(r.status)) {
        r.status = signal.aborted ? "已停止" : "已跳过（上游未完成）";
        if (!r.text) r.text = r.status;
      }
    toast(signal.aborted ? "已停止生成" : error.message);
  } finally {
    busy = false;
    runController = null;
    persist();
    renderMessages();
    renderPreview();
    renderAgents();
    renderHistory();
  }
};
$("#send").onclick = send;
$("#stop").onclick = () => runController?.abort();
$("#checkBridge").onclick = checkBridge;
$("#liveEnabled").onchange = () => {
  renderAgents();
  $(".demo-tag").textContent = $("#liveEnabled").checked
    ? "◉ 本地连接"
    : "◌ 演示模式";
};

/* 公网版：为每个智能体分别配置 / 清除自己的模型 API（不同模型可用不同 Key） */
const catalog = [
  [
    "OpenAI",
    "https://api.openai.com/v1",
    ["gpt-5.4-mini", "gpt-5.4", "gpt-5-mini", "gpt-4o-mini"],
  ],
  [
    "DeepSeek",
    "https://api.deepseek.com/v1",
    ["deepseek-v4-flash", "deepseek-v4-pro"],
  ],
  [
    "Anthropic",
    "https://api.anthropic.com/v1",
    ["claude-sonnet-4-6", "claude-haiku-4-5"],
  ],
  [
    "腾讯混元",
    "https://api.hunyuan.cloud.tencent.com/v1",
    ["hunyuan-turbos-latest"],
  ],
  [
    "火山方舟",
    "https://ark.cn-beijing.volces.com/api/v3",
    ["deepseek-v4-1-flash-261017"],
  ],
  [
    "阿里云百炼 · 北京",
    "https://dashscope.aliyuncs.com/compatible-mode/v1",
    ["qwen-plus", "qwen-turbo", "qwen-max"],
  ],
];
const rows = () => Array.from($("#byokList").children);
function renderByokList() {
  const saved = byokMap();
  const list = $("#byokList");
  list.replaceChildren();
  for (const a of agents.filter((a) => byokCapable(a.adapter))) {
    const old = saved[a.id];
    const card = document.createElement("article");
    card.className = "byok-card";
    card.dataset.agent = a.id;
    card.innerHTML = `<div class="byok-head">${icon(a)}<b>${esc(a.name)}</b><small></small></div>
 <label>选择模型<select data-model></select></label>
 <div class="autoUrl"></div>
 <div data-custom hidden><label>兼容接口地址<input type="url" autocomplete="off" data-url></label><label>自定义模型 ID<input data-id autocomplete="off"></label></div>
 <label>API Key<input type="password" placeholder="粘贴所选服务商的 Key" autocomplete="new-password" data-key></label>
 <div class="byok-quick"><button type="button" data-reuse>复用同一服务商的 Key</button><button type="button" data-clear>清空此项</button></div>`;
    list.append(card);
    const select = card.querySelector("select"),
      key = card.querySelector("[data-key]"),
      url = card.querySelector("[data-url]"),
      id = card.querySelector("[data-id]");
    const preferred =
      { "claude-code": 2, workbuddy: 3, trae: 4 }[a.adapter] || 0;
    for (const [i, [name, base, models]] of catalog.entries()) {
      const group = document.createElement("optgroup");
      group.label = name;
      models.forEach((model) =>
        group.append(new Option(name + " · " + model, i + "/" + model)),
      );
      select.append(group);
    }
    select.add(new Option("其他 · 自定义兼容接口", "other"));
    const match = catalog.findIndex(
      ([, base, models]) =>
        old && base === old.baseUrl && models.includes(old.model),
    );
    select.value = old
      ? match < 0
        ? "other"
        : match + "/" + old.model
      : preferred + "/" + catalog[preferred][2][0];
    if (old) {
      key.value = old.apiKey;
      url.value = old.baseUrl;
      id.value = old.model || "deepseek-chat";
    }
    let previous = old?.baseUrl;
    card.config = () => {
      const [i, model] = select.value.split("/");
      return {
        baseUrl: model ? catalog[i][1] : url.value.trim(),
        model: model || id.value.trim(),
        apiKey: key.value.trim(),
      };
    };
    function update() {
      const { baseUrl, apiKey } = card.config();
      const custom = select.value === "other";
      card.querySelector("[data-custom]").hidden = !custom;
      card.querySelector(".autoUrl").textContent = custom
        ? "仅使用你信任的兼容接口"
        : "自动匹配 · " + baseUrl;
      const state = card.querySelector("small");
      state.textContent = apiKey
        ? "已填 Key"
        : card.changed
          ? "待填写 Key"
          : "未配置";
      state.className = apiKey ? "ok" : "";
      card.querySelector("[data-reuse]").hidden =
        custom ||
        !rows().some(
          (r) =>
            r !== card &&
            r.config &&
            r.config().baseUrl === baseUrl &&
            r.config().apiKey,
        );
    }
    card.update = update;
    function change() {
      const base = card.config().baseUrl;
      if (previous !== base) key.value = "";
      previous = base;
      card.changed = true;
      rows().forEach((r) => r.update());
    }
    select.onchange = change;
    url.oninput = change;
    key.oninput = change;
    id.oninput = change;
    card.querySelector("[data-clear]").onclick = () => {
      key.value = "";
      card.changed = false;
      rows().forEach((r) => r.update());
    };
    card.querySelector("[data-reuse]").onclick = () => {
      const matches = rows().filter(
        (r) =>
          r !== card &&
          r.config().baseUrl === card.config().baseUrl &&
          r.config().apiKey,
      );
      if (!matches.length) return;
      const source = matches[0];
      if (
        confirm("复用 " + source.querySelector("b").textContent + " 的 Key？")
      ) {
        key.value = source.config().apiKey;
        change();
      }
    };
    previous = card.config().baseUrl;
  }
  rows().forEach((r) => r.update());
  $("#keyError").textContent = "";
}
function openByok() {
  renderByokList();
  $("#byokDialog").showModal();
  $("#byokList").scrollTop = 0;
}
$("#byokConfig").onclick = openByok;
$("#byokDialog").addEventListener("close", () =>
  $("#byokList").replaceChildren(),
);
$("#byokForm").onsubmit = (e) => {
  e.preventDefault();
  const map = {};
  for (const card of rows()) {
    const config = card.config();
    if (!config.apiKey && !card.changed) continue;
    const invalid = !config.apiKey
      ? "请粘贴 API Key，或点击清空此项"
      : !config.model
        ? "请选择模型"
        : !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(
              config.baseUrl,
            )
          ? "请使用 HTTPS 或本机接口"
          : "";
    if (invalid) {
      $("#keyError").textContent =
        card.querySelector("b").textContent + " · " + invalid;
      card.scrollIntoView({ block: "nearest" });
      return;
    }
    map[card.dataset.agent] = config;
  }
  try {
    localStorage.setItem(BYOK_KEY, JSON.stringify(map));
  } catch {
    return ($("#keyError").textContent = "浏览器存储不可用，未保存");
  }
  $("#byokDialog").close();
  checkBridge();
  toast("已保存 " + Object.keys(map).length + " 个智能体的配置");
};
if ($("#byokClear"))
  $("#byokClear").onclick = () => {
    try {
      if (!confirm("确定清除本浏览器全部个人 API 配置？")) return;
      localStorage.removeItem(BYOK_KEY);
    } catch {}
    $("#byokDialog").close();
    checkBridge();
    toast("已清除本机保存的全部 API 配置");
  };

$("#connections").onclick = () => {
  const hosted = !isLocal;
  $("#connectionList").innerHTML =
    agents
      .map((a) => {
        const s = serviceFor(a);
        const detail = hosted
          ? window.agentLive(a)
            ? "已连接 · 我的 API · " + esc(s?.model || "自定义模型")
            : byokCapable(a.adapter)
              ? "未配置 · 演示模式，点击「配置我的 API」填写"
              : "未连接 · 演示配置"
          : window.agentLive(a)
            ? "已连接 · " + esc(s.provider) + " · " + esc(s.model || "默认模型")
            : a.adapter === "trae"
              ? "个人账号受限 · 仅企业旗舰版支持 CLI"
              : a.adapter === "chatgpt"
                ? "独立服务未接入 · 可使用 Codex"
                : a.adapter && a.adapter !== "demo"
                  ? "本地接口未启用"
                  : "未连接 · 演示配置";
        return `<div class="connection-row">${icon(a)}${esc(a.name)}<small>${detail}</small></div>`;
      })
      .join("") +
    (hosted
      ? `<button type="button" id="connByok" class="primary" style="margin-top:12px">配置我的 API</button>`
      : "");
  if ($("#connByok"))
    $("#connByok").onclick = () => {
      $("#connectionDialog").close();
      openByok();
    };
  $("#connectionDialog").showModal();
};
for (const chat of chats)
  for (const message of chat.messages || [])
    if (
      message.role === "assistant" &&
      message.status &&
      ![
        "done",
        "执行失败",
        "已停止",
        "已跳过（上游未完成）",
        "已中断",
      ].includes(message.status)
    ) {
      message.status = "已中断";
      message.error = "上次连接已结束，可重新发送任务";
    }
checkBridge();

$("#flowSteps").addEventListener("input", (event) => {
  if (event.target.dataset.field !== "task") return;
  const step = steps.find(
    (s) => s.id === event.target.closest("[data-step]")?.dataset.step,
  );
  if (step) step.task = event.target.value;
});
