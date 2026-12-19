const $ = (s) => document.querySelector(s),
  esc = (s) =>
    String(s).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
const uid = () => crypto.randomUUID();
function read(k, f) {
  try {
    return JSON.parse(localStorage.getItem(k)) ?? f;
  } catch {
    return f;
  }
}
function write(k, v) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    toast("浏览器存储不可用，内容仅保留在当前页面");
  }
}
function toast(s) {
  $("#toast").textContent = s;
  $("#toast").style.display = "block";
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => ($("#toast").style.display = "none"), 3000);
}
const defaults = [
  ["ChatGPT", "✺", "#e8f2ed", "#397c62", "通用思考与创意"],
  ["Codex", "⌘", "#eef0f3", "#3a475a", "代码与工程实践"],
  ["Claude", "✳", "#f7ede6", "#bc7757", "深度分析与写作"],
  ["WorkBuddy", "W", "#edf0fc", "#7b80c6", "工作协作与执行"],
  ["Trae", "T", "#eaf4e9", "#64a75b", "开发与效率探索"],
].map(([name, icon, bg, ink, role]) => ({
  id: name,
  name,
  icon,
  bg,
  ink,
  role,
}));
let agents = read("ad3-agents", defaults);
if (!Array.isArray(agents) || !agents.length) agents = defaults;
let selected = new Set(
    read(
      "ad3-selected",
      agents.map((a) => a.id),
    ).filter((id) => agents.some((a) => a.id === id)),
  ),
  chats = read("ad3-chats", []),
  currentId = null,
  busy = false,
  mode = "parallel",
  previewItem = null,
  previewTab = "doc",
  previewOpen = false,
  multi = false,
  focusTask = null;
let templates = read("ad3-templates", []),
  steps = [];
if (!Array.isArray(chats)) chats = [];
if (!Array.isArray(templates)) templates = [];
// Import earlier single-task history once, preserving existing results.
if (!localStorage.getItem("ad3-migrated")) {
  const old = read("agentdesk-history", []);
  if (Array.isArray(old))
    old.forEach((h) => {
      if (!h.prompt || !Array.isArray(h.results)) return;
      chats.push({
        id: uid(),
        title: h.prompt,
        messages: [
          { id: uid(), role: "user", text: h.prompt },
          ...h.results.map((r) => ({
            id: uid(),
            role: "assistant",
            agentId: r.name,
            name: r.name,
            text: r.text || "",
            input: r.input || h.prompt,
            task: r.title || "",
            status: "done",
          })),
        ],
      });
    });
  write("ad3-chats", chats);
  write("ad3-migrated", true);
}
if (!localStorage.getItem("ad3-templates-migrated")) {
  const old = read("agentdesk-templates", []);
  if (Array.isArray(old))
    old
      .filter((t) => Array.isArray(t.steps))
      .forEach((t) =>
        templates.push({
          name: t.name,
          steps: t.steps.map((s) => ({
            id: s.id,
            agentId: agents.find((a) => a.name === s.agent)?.id || agents[0].id,
            task: s.task,
            deps: s.deps || [],
          })),
        }),
      );
  write("ad3-templates", templates);
  write("ad3-templates-migrated", true);
}
function activeChat() {
  return chats.find((c) => c.id === currentId);
}
function agentFor(m) {
  return (
    agents.find((a) => a.id === m.agentId) || {
      name: m.name || "智能体",
      icon: "✧",
      bg: "#eef3eb",
      ink: "#66805c",
    }
  );
}
function icon(a) {
  return `<span class="agent-icon" style="--bg:${a.bg};--ink:${a.ink}">${esc(a.icon)}</span>`;
}
function persist() {
  write("ad3-chats", chats);
}
function renderAgents() {
  $("#multi").disabled = busy;
  $("#multi").textContent = multi ? "切回单人" : "多人并行";
  $("#selectAll").hidden = !multi;
  $("#switchHint").textContent = multi
    ? "勾选多人，分别回答同一任务"
    : "点击切换智能体，保留当前对话";
  renderHandoff();
  $("#agents").innerHTML = agents
    .map(
      (a) =>
        `<button class="agent-chip ${selected.has(a.id) ? "selected" : ""}" data-agent="${esc(a.id)}" aria-pressed="${selected.has(a.id)}" ${busy ? "disabled" : ""} title="${esc(a.role + (window.agentLive?.(a) ? " · 已连接" : " · 未连接/演示" + (window.isLocalMode?.() ? "：" + (window.serviceFor?.(a)?.reason || "请检查本地服务") : "")))}"><span class="tick">✓</span>${icon(a)}<span>${esc(a.name)}<small class="chip-source">${esc(window.agentState?.(a) || "演示")}</small></span></button>`,
    )
    .join("");
  $("#selectedCount").textContent = `${selected.size} / ${agents.length} 已选`;
  $("#selectAll").textContent =
    selected.size === agents.length ? "取消全选" : "全选";
  $("#selectAll").disabled = busy;
  $("#addAgent").disabled = busy;
  $("#send").disabled = busy || (mode === "parallel" && !selected.size);
  $("#send").textContent = busy
    ? "回复中…"
    : mode === "flow"
      ? "运行流程"
      : "发送";
  $("#recipientLine").textContent =
    mode === "parallel"
      ? selected.size
        ? "发送给 " +
          agents
            .filter((a) => selected.has(a.id))
            .map((a) => a.name)
            .join("、")
        : "请先在顶部勾选至少一个智能体"
      : `协作流程 · ${steps.length} 个步骤（执行者在流程中单独配置）`;
}
function renderHistory() {
  const q = $("#search").value.trim().toLowerCase();
  $("#chatCount").textContent = chats.length;
  $("#history").innerHTML = chats
    .filter((c) => c.title.toLowerCase().includes(q))
    .map(
      (c) =>
        `<button data-chat="${c.id}" class="${c.id === currentId ? "active" : ""}" title="${esc(c.title)}">${esc(c.title)}</button>`,
    )
    .join("");
}
function renderMessages() {
  const c = activeChat();
  $("#chatTitle").textContent = c?.title || "新对话";
  if (!c) {
    $("#messages").innerHTML =
      '<div class="welcome"><span class="welcome-symbol">✳</span><h1>今天想和团队完成什么？</h1><p>输入 @ 指定智能体，或用一键协作完成起草、审核和修订。</p><div class="suggestions"><button data-prompt="帮我设计一个 AI 产品的首页">✧ 一起探索产品创意<small>从想法到可执行的方案</small></button><button data-prompt="请比较三种技术方案的优缺点">⌘ 比较不同技术方案<small>让多个视角帮你做判断</small></button><button data-prompt="制定一份清晰的项目执行计划">☷ 拆解复杂项目<small>把目标变成具体的下一步</small></button><button id="startCycle">↻ 一键协作<small>起草、独立审核、交回修订</small></button></div></div>';
    return;
  }
  $("#messages").innerHTML = c.messages
    .map((m) => {
      if (m.role === "user")
        return `<div class="user-message"><div class="user-bubble">${referenceLink(m, c)}${esc(m.text)}${window.pictureHistory?.(m) || ""}</div></div>`;
      const a = agentFor(m);
      const audit = m.audit
        ? `<div class="message-audit"><small>✓ 真实执行 · 工作区 ${esc(m.audit.workspace || "")}${m.audit.sessionId ? ` · 会话 ${esc(m.audit.sessionId)}` : " · 新会话"} · 权限 ${esc(m.audit.permissionMode || "")} · 下发 ${esc(m.audit.delegator || "用户")}${typeof m.audit.durationMs === "number" ? ` · 耗时 ${(m.audit.durationMs / 1000).toFixed(1)}s` : ""}${m.audit.tools && m.audit.tools.length ? ` · 工具调用 ${m.audit.tools.length} 次（${esc([...new Set(m.audit.tools.map((t) => t.tool).filter(Boolean))].slice(0, 6).join("、") || "未知")}）` : " · 未调用工具"}</small></div>`
        : m.workspace || typeof m.durationMs === "number"
          ? `<div class="message-audit"><small>✓ 真实执行：${esc(window.replySource?.(m) || a.name)}${typeof m.durationMs === "number" ? ` · 耗时 ${(m.durationMs / 1000).toFixed(1)}s` : ""}${m.workspace ? ` · 工作区 ${esc(m.workspace)}` : ""}</small></div>`
          : "";
      return `<article class="assistant-message" data-message="${m.id}"><div class="message-head">${icon(a)}<b>${esc(a.name)}</b><small>${m.status === "done" ? esc(window.replySource?.(m) || "演示回复") : esc(m.status || "等待执行")}</small></div>${m.task ? `<div class="step-label">${esc(m.task)}</div>` : ""}<div class="message-body">${m.status === "done" ? markdown(m.text) : esc(m.text || m.status || "等待执行…")}</div>${audit}${m.error ? `<div class="message-error">${esc(m.error)}</div>` : ""}<div class="message-actions">${m.status === "done" ? `<button data-save>加入成果</button>${m.kind === "review" ? "<button data-report>逐条采纳</button>" : ""}<button data-do="review">交叉审核</button><button data-do="revise">${m.kind === "review" ? "交回原作者完善" : "继续完善"}</button><button data-do="ask">引用追问</button>` : ""}<button data-quote="${m.id}">引用</button><button data-preview="${m.id}">预览</button><button data-copy="${m.id}" ${m.status !== "done" ? "disabled" : ""}>复制</button></div></article>`;
    })
    .join("");
  window.loadHistoryPictures?.();
  $("#messages").scrollTop = $("#messages").scrollHeight;
}
function renderPreview() {
  $("#previewPanel").hidden = !previewOpen;
  $("#togglePreview").setAttribute("aria-pressed", String(previewOpen));
  document
    .querySelectorAll("[data-tab]")
    .forEach((b) => b.classList.toggle("active", b.dataset.tab === previewTab));
  if (["doc", "versions", "reviews"].includes(previewTab)) return renderDesk();
  if (!previewItem) {
    $("#previewBody").innerHTML =
      '<div class="preview-empty"><span>◫</span><h3>为思考，留一块画布。</h3><p>点击任一回复的「在右侧预览」，在这里专注查看完整内容与输入上下文。</p><p>预览中会区分真实回复与演示内容。</p></div>';
    $("#previewTag").textContent = "工作区";
    $("#previewStatus").textContent = "选择回复，即可在这里查看";
    return;
  }
  const a = agentFor(previewItem);
  $("#previewTag").textContent = a.name;
  $("#previewBody").innerHTML =
    `<div class="preview-paper"><h2>${icon(a)}${esc(a.name)}</h2><p class="caption">${previewTab === "content" ? "回复内容 · " + esc(window.replySource?.(previewItem) || "演示回复") : "本步骤实际接收的输入"}</p><pre>${esc(previewTab === "content" ? previewItem.text || previewItem.status : previewItem.input || "未记录上下文")}</pre></div>`;
  $("#previewStatus").textContent =
    previewItem.status === "done"
      ? esc(window.replySource?.(previewItem) || "演示回复")
      : previewItem.status;
}
function newChat() {
  if (busy) return toast("请等待当前回复完成");
  focusTask = null;
  renderAgents();
  resetDesk();
  currentId = null;
  previewItem = null;
  $("#prompt").value = "";
  renderMessages();
  renderHistory();
  renderPreview();
  $("#prompt").focus();
}
function pickFlowAgent(preferId, excludeIds = []) {
  const live = (a) =>
    typeof window.agentLive === "function" ? !!window.agentLive(a) : false;
  const usable = (a) => a && !excludeIds.includes(a.id);
  return (
    agents.find((a) => a.id === preferId && usable(a) && live(a)) ||
    agents.find((a) => usable(a) && live(a)) ||
    agents.find((a) => a.id === preferId && usable(a)) ||
    agents.find((a) => usable(a)) ||
    agents.find((a) => a.id === preferId) ||
    agents[0]
  );
}
function baseSteps() {
  const first = pickFlowAgent("Claude");
  const a = {
    id: uid(),
    agentId: first.id,
    task: "制定一份清晰、可执行的方案",
    deps: [],
  };
  return [
    a,
    {
      id: uid(),
      agentId: pickFlowAgent("Codex", [a.agentId]).id,
      task: "审核方案的可行性、遗漏和风险，提出修改建议",
      deps: [a.id],
    },
  ];
}
steps = baseSteps();
function setMode(m) {
  if (busy) return toast("请等待当前回复完成");
  if (m === "flow") focusTask = null;
  $("#mentions").hidden = true;
  mode = m;
  $("#parallelMode").classList.toggle("active", m === "parallel");
  $("#flowMode").classList.toggle("active", m === "flow");
  $("#editFlow").hidden = m !== "flow";
  $("#flowSummary").hidden = m !== "flow";
  $("#flowSummary").textContent = `${steps.length} 个步骤`;
  $("#composerHint").textContent =
    m === "flow"
      ? "按输入依赖分工，结果自动传递给下一步"
      : "所选智能体将收到完整对话";
  renderAgents();
}
function messageContext(c) {
  return c.messages
    .filter((m) => m.role === "user" || m.status === "done")
    .map(
      (m) => (m.role === "user" ? "用户" : agentFor(m).name) + "：\n" + m.text,
    )
    .join("\n\n");
}
let send;
function renderFlow() {
  $("#flowSteps").innerHTML = steps
    .map(
      (s, i) =>
        `<article class="flow-step" data-step="${s.id}"><div class="flow-step-head"><b>步骤 ${i + 1}</b><div><button data-move="-1" ${i === 0 ? "disabled" : ""}>上移</button><button data-move="1" ${i === steps.length - 1 ? "disabled" : ""}>下移</button><button data-delete ${steps.length === 1 ? "disabled" : ""}>删除</button></div></div><div class="flow-fields"><select data-field="agentId" aria-label="步骤 ${i + 1} 执行智能体">${agents.map((a) => `<option value="${esc(a.id)}" ${s.agentId === a.id ? "selected" : ""}>${esc(a.name)}${window.agentLive && !window.agentLive(a) ? "（未连接）" : ""}</option>`).join("")}</select><input data-field="task" aria-label="步骤 ${i + 1} 任务要求" value="${esc(s.task)}" maxlength="1000"></div><div class="flow-deps"><label><input type="checkbox" checked disabled>原始问题与对话上下文</label>${steps
          .slice(0, i)
          .map(
            (p, j) =>
              `<label><input type="checkbox" data-dep="${p.id}" ${s.deps.includes(p.id) ? "checked" : ""}>步骤 ${j + 1} 的结果</label>`,
          )
          .join("")}</div></article>`,
    )
    .join("");
  $("#loadTemplate").innerHTML =
    '<option value="">加载模板</option>' +
    templates
      .map((t, i) => `<option value="${i}">${esc(t.name)}</option>`)
      .join("");
}
function openFlow() {
  if (busy) return toast("请等待当前回复完成");
  renderFlow();
  $("#flowDialog").showModal();
}
$("#agents").onclick = (e) => {
  const b = e.target.closest("[data-agent]");
  if (!b || busy) return;
  const id = b.dataset.agent;
  if (mode === "flow") setMode("parallel");
  if (!multi) selected = new Set([id]);
  else selected.has(id) ? selected.delete(id) : selected.add(id);
  write("ad3-selected", [...selected]);
  renderAgents();
};
$("#selectAll").onclick = () => {
  selected =
    selected.size === agents.length
      ? new Set()
      : new Set(agents.map((a) => a.id));
  write("ad3-selected", [...selected]);
  renderAgents();
};
$("#addAgent").onclick = () => prepareAgent();
$("#agentForm").onsubmit = (e) => {
  e.preventDefault();
  const name = $("#agentName").value.trim(),
    role = $("#agentRole").value.trim();
  if (!name) return;
  if (agents.some((a) => a.name.toLowerCase() === name.toLowerCase()))
    return ($("#addError").textContent = "名称已存在，请换一个名称");
  const a = {
    id: uid(),
    name,
    role: role || "自定义智能体",
    adapter: $("#agentAdapter").value,
    icon: name.slice(0, 1).toUpperCase(),
    bg: "#f0ecf8",
    ink: "#8973a5",
  };
  if (!configureNew(a)) return;
  agents.push(a);
  if (!multi) selected.clear();
  selected.add(a.id);
  write("ad3-agents", agents);
  write("ad3-selected", [...selected]);
  $("#agentDialog").close();
  $("#agentForm").reset();
  renderAgents();
  setMode("parallel");
  if (window.agentLive(a)) checkBridge();
  toast("已添加 " + name);
};
$("#newChat").onclick = newChat;
$("#search").oninput = renderHistory;
$("#history").onclick = (e) => {
  const b = e.target.closest("[data-chat]");
  if (!b) return;
  if (busy) return toast("请等待当前回复完成");
  if (currentId !== b.dataset.chat) {
    focusTask = null;
    $("#prompt").value = "";
    renderAgents();
  }
  resetDesk();
  currentId = b.dataset.chat;
  previewItem = null;
  renderMessages();
  renderHistory();
  renderPreview();
};
$("#messages").onclick = async (e) => {
  const quoteBtn = e.target.closest("[data-quote]");
  if (quoteBtn) {
    const c = activeChat();
    const m = c?.messages.find((x) => x.id === quoteBtn.dataset.quote);
    if (m) {
      const box = $("#prompt");
      const snippet = (m.text || "").slice(0, 300);
      box.value =
        (box.value ? box.value + "\n" : "") +
        `【引用 ${agentFor(m).name} 第 ${c.messages.indexOf(m) + 1} 条】${snippet}\n`;
      box.focus();
      toast("已引用到输入框，可继续补充评论");
    }
    return;
  }
  const p = e.target.closest("[data-preview]"),
    copy = e.target.closest("[data-copy]"),
    suggest = e.target.closest("[data-prompt]");
  if (p) {
    previewItem = activeChat().messages.find((m) => m.id === p.dataset.preview);
    previewTab = "content";
    previewOpen = true;
    renderPreview();
  }
  if (copy) {
    try {
      await navigator.clipboard.writeText(
        activeChat().messages.find((m) => m.id === copy.dataset.copy).text,
      );
      toast("已复制回复");
    } catch {
      toast("浏览器不允许复制，请手动选择文本");
    }
  }
  if (suggest) {
    $("#prompt").value = suggest.dataset.prompt;
    $("#prompt").focus();
  }
  if (e.target.closest("[data-flow]")) {
    setMode("flow");
    openFlow();
  }
};
$("#send").onclick = send;
$("#prompt").onkeydown = (e) => {
  if (mentionKey(e)) return;
  if (
    e.key !== "Enter" ||
    e.shiftKey ||
    e.altKey ||
    e.isComposing ||
    e.keyCode === 229
  )
    return;
  e.preventDefault();
  if (!e.repeat) send();
};
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    newChat();
  }
});
$("#togglePreview").onclick = () => {
  if (!previewOpen) previewTab = "doc";
  previewOpen = !previewOpen;
  renderPreview();
};
$("#closePreview").onclick = () => {
  previewOpen = false;
  renderPreview();
};
document.querySelectorAll("[data-tab]").forEach(
  (b) =>
    (b.onclick = () => {
      previewTab = b.dataset.tab;
      renderPreview();
    }),
);
document
  .querySelectorAll("[data-close]")
  .forEach((b) => (b.onclick = () => $("#" + b.dataset.close).close()));
$("#connections").onclick = () => {
  $("#connectionList").innerHTML = agents
    .map(
      (a) =>
        `<div class="connection-row">${icon(a)}${esc(a.name)}<small>未连接 · 演示配置</small></div>`,
    )
    .join("");
  $("#connectionDialog").showModal();
};
$("#parallelMode").onclick = () => setMode("parallel");
$("#flowMode").onclick = () => {
  if (busy) return;
  setMode("flow");
  openFlow();
};
$("#editFlow").onclick = openFlow;
$("#doneFlow").onclick = () => {
  if (steps.some((s) => !s.task.trim())) return toast("请填写每个步骤的任务");
  $("#flowDialog").close();
  setMode("flow");
};
$("#addStep").onclick = () => {
  steps.push({
    id: uid(),
    agentId: pickFlowAgent(null, [steps.at(-1)?.agentId]).id,
    task: "审核输入内容并提出建议",
    deps: [steps.at(-1).id],
  });
  renderFlow();
};
$("#flowSteps").onchange = (e) => {
  const el = e.target,
    s = steps.find((s) => s.id === el.closest("[data-step]")?.dataset.step);
  if (!s) return;
  if (el.dataset.field) s[el.dataset.field] = el.value;
  if (el.dataset.dep)
    s.deps = el.checked
      ? [...s.deps, el.dataset.dep]
      : s.deps.filter((d) => d !== el.dataset.dep);
};
$("#flowSteps").onclick = (e) => {
  const b = e.target.closest("button"),
    card = b?.closest("[data-step]");
  if (!card) return;
  const i = steps.findIndex((s) => s.id === card.dataset.step);
  if (b.hasAttribute("data-delete")) {
    steps.splice(i, 1);
    steps.forEach(
      (s) => (s.deps = s.deps.filter((d) => d !== card.dataset.step)),
    );
  }
  if (b.dataset.move) {
    const j = i + Number(b.dataset.move);
    if (j < 0 || j >= steps.length) return;
    const next = [...steps];
    [next[i], next[j]] = [next[j], next[i]];
    if (
      next.some((s, k) =>
        s.deps.some((d) => next.findIndex((p) => p.id === d) >= k),
      )
    )
      return toast("请先调整输入来源，不能引用后续步骤");
    steps = next;
  }
  renderFlow();
};
document.querySelectorAll("[data-preset]").forEach(
  (b) =>
    (b.onclick = () => {
      steps = baseSteps();
      if (b.dataset.preset === "multi")
        steps.push({
          id: uid(),
          agentId: pickFlowAgent("Trae", steps.map((s) => s.agentId)).id,
          task: "从技术与实现成本的角度独立审核",
          deps: [steps[0].id],
        });
      if (b.dataset.preset === "revise")
        steps.push({
          id: uid(),
          agentId: steps[0].agentId,
          task: "根据原始方案与审核意见输出修订版方案",
          deps: steps.map((s) => s.id),
        });
      if (b.dataset.preset === "dev") {
        const d1 = {
          id: uid(),
          agentId: pickFlowAgent("Codex").id,
          task: "按需求完成开发：给出改动方案与实现代码（或补丁），说明运行/验证方式",
          deps: [],
        };
        const d2 = {
          id: uid(),
          agentId: pickFlowAgent("Claude", [d1.agentId]).id,
          task: "针对步骤 1 的实现编写测试用例并逐项测试，报告通过/失败与问题清单",
          deps: [d1.id],
        };
        const d3 = {
          id: uid(),
          agentId: pickFlowAgent("WorkBuddy", [d1.agentId, d2.agentId]).id,
          task: "评审实现与测试结果，指出风险、遗漏，给出验收结论与修改建议",
          deps: [d1.id, d2.id],
        };
        steps = [d1, d2, d3];
      }
      renderFlow();
    }),
);
$("#saveTemplate").onclick = () => {
  const name = $("#templateName").value.trim();
  if (!name) return toast("请输入模板名称");
  templates.unshift({ name, steps: structuredClone(steps) });
  templates = templates.slice(0, 20);
  write("ad3-templates", templates);
  renderFlow();
  toast("已保存模板");
};
$("#loadTemplate").onchange = (e) => {
  if (e.target.value === "") return;
  steps = structuredClone(templates[Number(e.target.value)].steps);
  steps.forEach((s) => {
    if (!agents.some((a) => a.id === s.agentId))
      s.agentId = pickFlowAgent(null).id;
  });
  renderFlow();
};
$("#export").onclick = () => {
  const c = activeChat();
  if (!c) return toast("对话后即可导出");
  const text =
    "# " +
    c.title +
    "\n\n" +
    c.messages
      .map(
        (m) =>
          "## " +
          (m.role === "user" ? "用户" : agentFor(m).name) +
          (m.task ? " · " + m.task : "") +
          "\n\n" +
          m.text,
      )
      .join("\n\n");
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/markdown;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "agent-desk-chat.md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

if (selected.size !== 1) selected = new Set([[...selected][0] || agents[0].id]);
const actions = {
  review: [
    "交叉审核",
    "对照原始需求审核指定内容。每条建议单独一行，以「- 」开头，写明重要程度、问题、依据和修改建议。无需其他段落。",
  ],
  revise: [
    "继续完善",
    "结合原始需求、指定回复和相关审核意见，给出完整修订稿，并简述修改和未采纳意见的原因。",
  ],
  ask: ["引用追问", "针对指定回复回答我的问题。"],
};
function referenceLink(m, c) {
  const src = c.messages.find((x) => x.id === m.ref);
  return src
    ? `<button class="origin" data-jump="${esc(src.id)}">↖ ${actions[m.kind][0]} · ${esc(agentFor(src).name)} · 第 ${c.messages.indexOf(src) + 1} 条</button>`
    : "";
}
function renderHandoff() {
  const box = $("#handoff");
  box.hidden = !focusTask;
  if (!focusTask) {
    box.replaceChildren();
    return;
  }
  const { src, kind } = focusTask;
  box.innerHTML = `<button data-jump="${esc(src.id)}">↖ ${actions[kind][0]} · ${esc(agentFor(src).name)}<small>${esc((focusTask.label || focusTask.quote || src.text).slice(0, 140))}</small></button><button id="cancelRef">取消</button>`;
  if (!multi) {
    const picker = document.createElement("select");
    picker.setAttribute("aria-label", "指定执行者");
    for (const a of agents) {
      if (kind === "review" && a.id === src.agentId) continue;
      picker.add(
        new Option(
          a.name + " · " + window.agentState(a),
          a.id,
          false,
          selected.has(a.id),
        ),
      );
    }
    picker.value = [...selected][0] || "";
    picker.onchange = () => {
      selected = new Set([picker.value]);
      renderAgents();
    };
    box.insertBefore(picker, $("#cancelRef"));
  }
  $("#cancelRef").onclick = () => {
    focusTask = null;
    renderAgents();
  };
}
$("#multi").onclick = () => {
  multi = !multi;
  if (!multi) selected = new Set([[...selected][0] || agents[0].id]);
  write("ad3-selected", [...selected]);
  setMode("parallel");
};
$(".chat-panel").addEventListener("click", (e) => {
  const jump = e.target.closest("[data-jump]");
  if (jump) {
    const item = [...document.querySelectorAll("[data-message]")].find(
      (x) => x.dataset.message === jump.dataset.jump,
    );
    item?.scrollIntoView({ block: "center" });
    item?.animate([{ background: "#d6efdc" }, { background: "transparent" }], {
      duration: 1500,
    });
    return;
  }
  const button = e.target.closest("[data-do]");
  if (!button || busy) return;
  const list = activeChat().messages;
  const src = list.find(
    (m) => m.id === button.closest("article").dataset.message,
  );
  const kind = button.dataset.do;
  if (kind === "revise" && src.kind === "review") return openReport(src);
  handoff(src, kind);
});
function handoff(src, kind, options = {}) {
  if (busy) return toast("请等待当前任务结束");
  const list = activeChat().messages;
  const author = list.find((m) => m.id === src.ref);
  const preferred = kind === "revise" && src.kind === "review" ? author : src;
  const others = agents.filter((a) => a.id !== src.agentId);
  const target =
    kind === "review"
      ? others.find((a) => selected.has(a.id) && agentLive(a)) ||
        others.find(agentLive) ||
        others[0]
      : agents.find((a) => a.id === preferred?.agentId) || agents[0];
  if (!target) return toast("请先添加另一位智能体");
  selected = new Set([target.id]);
  multi = false;
  focusTask = { src, kind, ...options };
  hideOverlay();
  setMode("parallel");
  $("#prompt").focus();
}
function markdown(text) {
  const inline = (t) =>
    esc(t)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\x60([^\x60]+)\x60/g, "<code>$1</code>");
  return text
    .split(/\x60{3}/)
    .map((part, n) => {
      if (n % 2)
        return (
          "<pre><code>" + esc(part.replace(/^\w*\n/, "")) + "</code></pre>"
        );
      const lines = part.split("\n"),
        out = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i],
          head = line.match(/^(#{1,4}) (.+)/);
        if (
          line.includes("|") &&
          /^\s*\|?\s*:?-{3,}.*\|/.test(lines[i + 1] || "")
        ) {
          const row = (s, t) =>
            "<tr>" +
            s
              .trim()
              .replace(/^\||\|$/g, "")
              .split("|")
              .map((x) => "<" + t + ">" + inline(x) + "</" + t + ">")
              .join("") +
            "</tr>";
          let table = row(line, "th");
          i++;
          while (lines[i + 1]?.includes("|")) table += row(lines[++i], "td");
          out.push('<div class="gridTable"><table>' + table + "</table></div>");
        } else
          out.push(
            head
              ? "<h3>" + inline(head[2]) + "</h3>"
              : inline(line.replace(/^[-*] /, "• ")),
          );
      }
      return out.join("\n");
    })
    .join("");
}
function compareVersions(vs) {
  const panel = document.createElement("section");
  const options = vs
    .map((_, i) => `<option value="${i}">V${i + 1}</option>`)
    .join("");
  panel.innerHTML = `<div class="docActions"><select aria-label="旧版本">${options}</select> → <select aria-label="新版本">${options}</select><button>对比版本</button></div><div class="diff"></div>`;
  const [before, after] = panel.querySelectorAll("select");
  before.selectedIndex = vs.length - 2;
  after.selectedIndex = vs.length - 1;
  const result = panel.querySelector(".diff");
  before.onchange = after.onchange = () => result.replaceChildren();
  panel.querySelector("button").onclick = () => {
    const left = vs[before.value].text.split("\n"),
      right = vs[after.value].text.split("\n");
    const changes = [];
    // Match unchanged lines with a bounded longest-common-subsequence table.
    let i = 0,
      j = 0;
    const small = left.length * right.length <= 400000;
    if (small) {
      const width = right.length + 1,
        dp = new Uint32Array((left.length + 1) * width);
      for (let x = left.length - 1; x >= 0; x--)
        for (let y = right.length - 1; y >= 0; y--) {
          const k = x * width + y;
          dp[k] =
            left[x] === right[y]
              ? 1 + dp[k + width + 1]
              : Math.max(dp[k + width], dp[k + 1]);
        }
      while (i < left.length && j < right.length) {
        const k = i * width + j;
        if (left[i] === right[j]) {
          i++;
          j++;
        } else if (dp[k + width] >= dp[k + 1]) changes.push(["del", left[i++]]);
        else changes.push(["ins", right[j++]]);
      }
    } else {
      while (i < left.length && left[i] === right[j]) {
        i++;
        j++;
      }
      while (
        left.length > i &&
        right.length > j &&
        left.at(-1) === right.at(-1)
      ) {
        left.pop();
        right.pop();
      }
    }
    while (i < left.length) changes.push(["del", left[i++]]);
    while (j < right.length) changes.push(["ins", right[j++]]);
    result.innerHTML = changes.length
      ? (small ? "仅显示变动行" : "长文按变动区段显示") +
        changes
          .map(
            ([tag, line]) =>
              `<${tag}>${tag === "del" ? "−" : "＋"} ${esc(line)}</${tag}>`,
          )
          .join("")
      : "两版内容相同";
  };
  $("#previewBody").prepend(panel);
}
for (const [side, selector] of [
  ["left", ".sidebar"],
  ["right", ".preview-panel"],
]) {
  const pane = $(selector),
    handle = document.createElement("div");
  handle.className = "resizeBar " + side;
  handle.tabIndex = 0;
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-orientation", "vertical");
  handle.setAttribute(
    "aria-label",
    side === "left" ? "调整历史栏宽度" : "调整成果栏宽度",
  );
  pane.append(handle);
  const direction = side === "left" ? 1 : -1;
  const resize = (width) => {
    const max =
      side === "left"
        ? Math.min(innerWidth * 0.28, 370)
        : Math.min(730, innerWidth - $(".sidebar").offsetWidth - 390);
    const min = side === "left" ? 180 : 335;
    const value = Math.max(min, Math.min(max, width));
    handle.setAttribute("aria-valuenow", value);
    handle.setAttribute("aria-valuemin", min);
    handle.setAttribute("aria-valuemax", Math.max(max, min));
    pane.style.setProperty("--userWidth", value + "px");
  };
  handle.onpointerdown = (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const start = e.clientX,
      width = pane.offsetWidth;
    handle.onpointermove = (e) =>
      resize(width + direction * (e.clientX - start));
  };
  handle.onlostpointercapture = () => (handle.onpointermove = null);
  handle.onkeydown = (e) => {
    if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      resize(
        pane.offsetWidth + direction * (e.key === "ArrowRight" ? 20 : -20),
      );
    }
  };
  window.addEventListener("resize", () =>
    pane.style.removeProperty("--userWidth"),
  );
}

const promptBox = $("#prompt"),
  menu = $("#mentions");
let candidates = [],
  cursor = 0,
  tokenStart = 0,
  reportId = null,
  part = null;
function resetDesk() {
  window.resetPictures?.();
  reportId = null;
  previewTab = "doc";
  menu.hidden = true;
  $("#selectionTools").hidden = true;
  document.body.classList.remove("showList");
  if (innerWidth <= 850) previewOpen = false;
}
function hideOverlay() {
  if (innerWidth <= 850) {
    previewOpen = false;
    renderPreview();
  }
}
$("#nav").onclick = () =>
  document.body.classList.toggle(innerWidth <= 850 ? "showList" : "hideList");
function suggestAgents() {
  const prefix = promptBox.value.slice(0, promptBox.selectionStart);
  const match = prefix.match(/(?:^|\s)@([^@\s]*)$/);
  menu.hidden = true;
  if (!match || busy) return;
  tokenStart = prefix.lastIndexOf("@");
  candidates = [...agents, { name: "所有人" }].filter((a) =>
    a.name.toLowerCase().includes(match[1].toLowerCase()),
  );
  if (!candidates.length) return;
  cursor = 0;
  menu.hidden = false;
  menu.innerHTML = candidates
    .map(
      (a, i) =>
        `<button type="button" data-pick="${i}">${a.id ? icon(a) : "◎"} ${esc(a.name)}<small>${a.id ? esc(agentState(a)) : "多人并行"}</small></button>`,
    )
    .join("");
  highlight();
}
function highlight() {
  Array.from(menu.children).forEach((b, i) =>
    b.classList.toggle("pick", i === cursor),
  );
  menu.children[cursor]?.scrollIntoView({ block: "nearest" });
}
function pick(i) {
  if (busy) return;
  const a = candidates[i];
  promptBox.setRangeText("", tokenStart, promptBox.selectionStart, "end");
  multi = !a.id;
  selected = new Set(
    a.id
      ? [a.id]
      : agents
          .filter(
            (x) =>
              (!agents.some(agentLive) || agentLive(x)) &&
              !(focusTask?.kind === "review" && x.id === focusTask.src.agentId),
          )
          .map((x) => x.id),
  );
  setMode("parallel");
  promptBox.focus();
}
function parseAddress() {
  const text = promptBox.value.trimStart();
  if (!text.startsWith("@")) return;
  const candidate = [...agents, { name: "所有人" }]
    .sort((a, b) => b.name.length - a.name.length)
    .find(
      (a) =>
        text.toLowerCase().startsWith("@" + a.name.toLowerCase()) &&
        /^($|\s)/.test(text.slice(a.name.length + 1)),
    );
  if (!candidate) return;
  tokenStart = 0;
  promptBox.selectionStart = promptBox.selectionEnd =
    promptBox.value.length - text.length + candidate.name.length + 1;
  candidates = [candidate];
  pick(0);
}
function mentionKey(e) {
  if (menu.hidden || e.isComposing || e.keyCode === 229) return false;
  if (e.key === "Escape") menu.hidden = true;
  else if (["ArrowDown", "ArrowUp"].includes(e.key)) {
    cursor =
      (cursor + (e.key === "ArrowDown" ? 1 : -1) + candidates.length) %
      candidates.length;
    highlight();
  } else if (["Enter", "Tab"].includes(e.key)) pick(cursor);
  else return false;
  e.preventDefault();
  return true;
}
menu.onmousedown = (e) => e.preventDefault();
menu.onclick = (e) => {
  const b = e.target.closest("[data-pick]");
  if (b) pick(+b.dataset.pick);
};
promptBox.addEventListener("input", suggestAgents);
promptBox.addEventListener("blur", () => (menu.hidden = true));
$("#at").onclick = () => {
  if (busy) return;
  promptBox.focus();
  promptBox.setRangeText(
    /\S$/.test(promptBox.value.slice(0, promptBox.selectionStart)) ? " @" : "@",
    promptBox.selectionStart,
    promptBox.selectionEnd,
    "end",
  );
  suggestAgents();
};
const toolsBox = $("#selectionTools");
document.addEventListener("selectionchange", () => {
  const selection = getSelection();
  toolsBox.hidden = true;
  if (busy || !selection.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const el = range.commonAncestorContainer;
  const body = (el.nodeType === 1 ? el : el.parentElement)?.closest(
    ".message-body",
  );
  if (!body) return;
  const src = activeChat()?.messages.find(
    (m) => m.id === body.closest("article").dataset.message,
  );
  const quote = selection.toString().trim();
  if (!quote || src?.status !== "done") return;
  part = { src, quote };
  const rect = range.getBoundingClientRect();
  const bounds = $("#messages").getBoundingClientRect();
  if (rect.bottom < bounds.top || rect.top > bounds.bottom) return;
  toolsBox.hidden = false;
  toolsBox.style.left =
    Math.max(6, Math.min(innerWidth - toolsBox.offsetWidth - 6, rect.left)) +
    "px";
  toolsBox.style.top = Math.max(5, rect.top - 46) + "px";
});
toolsBox.onmousedown = (e) => e.preventDefault();
toolsBox.onclick = (e) => {
  const kind = e.target.dataset.part;
  if (!kind || !part) return;
  const { src, quote } = part;
  getSelection().removeAllRanges();
  toolsBox.hidden = true;
  handoff(src, kind, {
    quote,
    partial: true,
    instructions:
      kind === "revise" ? "仅改写所选片段，直接输出替换文本。" : null,
  });
};
$("#messages").addEventListener("scroll", () => {
  if (!getSelection().isCollapsed)
    document.dispatchEvent(new Event("selectionchange"));
  else toolsBox.hidden = true;
});
function showDesk(tab) {
  previewOpen = true;
  previewTab = tab;
  renderPreview();
}
function saveVersion(c, src, text, label) {
  if (!text.trim()) return toast("文稿内容不能为空");
  const versions = (c.versions ??= []);
  if (versions.at(-1)?.text === text && versions.at(-1).ref === src.id)
    return toast("内容与当前版本相同");
  versions.push({ ref: src.id, text, label, time: Date.now() });
  delete c.draft;
  persist();
}
function recordResult(c, r, cycle, work) {
  if (r.kind === "draft" || (r.kind === "revise" && !work?.partial)) {
    const base = c.messages.find((m) => m.id === r.ref);
    if (!c.versions?.length && base) saveVersion(c, base, base.text, "原稿");
    saveVersion(
      c,
      r,
      r.text,
      agentFor(r).name + (r.kind === "draft" ? " · 初稿" : " · 修订"),
    );
    if (innerWidth > 850 || r.kind === "revise") showDesk("doc");
  }
  if (r.kind === "review") {
    reportId = r.id;
    if (!cycle || cycle.length === 2) showDesk("reviews");
  }
}
function openReport(m) {
  reportId = m.id;
  showDesk("reviews");
}
$("#messages").addEventListener("click", (e) => {
  if (e.target.closest("#startCycle")) return openCycle();
  const item = e.target.closest("article");
  if (!item || busy) return;
  const c = activeChat(),
    src = c.messages.find((m) => m.id === item.dataset.message);
  if (e.target.closest("[data-save]")) {
    if (c.draft != null) return (showDesk("doc"), toast("请先保存或放弃编辑"));
    saveVersion(c, src, src.text, agentFor(src).name);
    showDesk("doc");
  }
  if (e.target.closest("[data-report]")) openReport(src);
});
function advice(m) {
  const lines = m.text
    .split(/\n(?=\s*(?:[-*•]|\d+[.、)])\s*)/)
    .map((x) => x.trim())
    .filter(Boolean);
  return lines.length > 1 ? lines : m.text.split(/\n+/).filter((x) => x.trim());
}
function renderDesk() {
  const c = activeChat(),
    vs = c?.versions || [],
    latest = vs.at(-1),
    box = $("#previewBody");
  const find = (id) => c.messages.find((m) => m.id === id);
  const reviews =
    c?.messages.filter((m) => m.kind === "review" && m.status === "done") || [];
  $("#previewTag").textContent = latest ? "V" + vs.length : "";
  $("#previewStatus").textContent =
    vs.length + " 个版本 · " + reviews.length + " 次审核";
  const empty = (t) =>
    (box.innerHTML =
      '<div class="preview-empty"><span>◫</span><h3>' +
      t +
      "</h3><p>点击回复下方的「加入成果」保存文稿，或用「一键协作」自动生成初稿和修订稿。</p></div>");
  if (previewTab === "reviews") {
    const m = reviews.find((m) => m.id === reportId) || reviews.at(-1);
    if (!m) return empty("审核意见会显示在这里");
    const items = advice(m),
      src = find(m.ref);
    if (!src) return empty("找不到原稿");
    m.accept ??= items.map(() => false);
    box.innerHTML = `<select aria-label="选择审核记录" id="reports">${reviews.map((x, i) => `<option value="${esc(x.id)}" ${x === m ? "selected" : ""}>第 ${i + 1} 次 · ${esc(agentFor(x).name)} · ${esc(replySource(x))}</option>`).join("")}</select>
 <p>针对 ${esc(agentFor(src).name)} 的${m.version ? "文稿 V" + m.version : "第 " + (c.messages.indexOf(src) + 1) + " 条回复"}${m.quote ? " · 选段" : ""}</p>
 <div class="docActions"><button id="checkAll">全选 / 清空</button><span id="accepted"></span></div>
 ${items.map((s, i) => `<label class="issue"><input type="checkbox" data-issue="${i}" ${m.accept[i] ? "checked" : ""}><span>${esc(s)}</span></label>`).join("")}
 <button class="primary" id="applyAdvice">交回 ${esc(agentFor(src).name)} 修改</button>`;
    $("#reports").onchange = (e) => {
      reportId = e.target.value;
      renderDesk();
    };
    const update = () => {
      $("#accepted").textContent =
        "已采纳 " + m.accept.filter(Boolean).length + " / " + items.length;
      $("#applyAdvice").disabled = busy || !m.accept.some(Boolean);
    };
    update();
    box.querySelectorAll("[data-issue]").forEach(
      (b) =>
        (b.onchange = () => {
          m.accept[b.dataset.issue] = b.checked;
          persist();
          update();
        }),
    );
    $("#checkAll").onclick = () => {
      m.accept.fill(!m.accept.every(Boolean));
      persist();
      renderDesk();
    };
    $("#applyAdvice").onclick = () => {
      if (c.draft != null)
        return (showDesk("doc"), toast("请先保存或放弃编辑"));
      const chosen = items.filter((_, i) => m.accept[i]);
      handoff(src, "revise", {
        reviewId: m.id,
        label: "已采纳 " + chosen.length + " 条建议 · " + chosen.join(" "),
        version: m.version,
        quote: m.quote,
        partial: !!m.quote,
        instructions:
          "只按以下已采纳建议修改" +
          (m.quote ? "选段，输出替换文本" : "原文，输出完整修订稿") +
          "，忽略其他审核意见。\n" +
          chosen.join("\n"),
      });
    };
    return;
  }
  if (!latest) return empty("还没有保存文稿");
  if (previewTab === "versions") {
    box.innerHTML = vs
      .map(
        (v, i) =>
          `<details ${v === latest ? "open" : ""}><summary>V${i + 1} · ${esc(v.label)} ${v === latest ? "· 当前" : ""}</summary><p>${new Date(v.time).toLocaleString()} · ${esc(replySource(find(v.ref)))}</p><div class="docActions"><button data-review="${i}">审核此版</button>${v !== latest ? `<button data-restore="${i}">恢复为新版</button>` : ""}</div><div class="message-body">${markdown(v.text)}</div></details>`,
      )
      .reverse()
      .join("");
    if (vs.length > 1) compareVersions(vs);
    box.querySelectorAll("[data-restore]").forEach(
      (b) =>
        (b.onclick = () => {
          if (busy || c.draft != null) return toast("请先完成当前任务或编辑");
          const v = vs[b.dataset.restore];
          saveVersion(
            c,
            find(v.ref),
            v.text,
            "恢复自 V" + (+b.dataset.restore + 1),
          );
          showDesk("doc");
        }),
    );
  } else {
    const editing = c.draft != null;
    box.innerHTML = `<h3>${esc(c.title.slice(0, 70))}</h3><p>V${vs.length} · ${esc(latest.label)} · ${esc(replySource(find(latest.ref)))}</p><div class="docActions">${editing ? '<button id="commitDoc">保存为新版</button><button id="discard">放弃编辑</button>' : `<button id="editDoc">编辑</button><button data-review="${vs.length - 1}">审核此版</button><button id="downloadDoc">导出 Markdown</button>`}</div>${editing ? '<textarea id="editor" aria-label="编辑文稿"></textarea>' : '<div class="message-body">' + markdown(latest.text) + "</div>"}`;
    if (editing) {
      $("#editor").value = c.draft;
      $("#editor").oninput = (e) => {
        c.draft = e.target.value;
        persist();
      };
      $("#commitDoc").onclick = () => {
        if (busy) return;
        if (c.draft === latest.text) delete c.draft;
        else saveVersion(c, find(latest.ref), c.draft, "手动编辑");
        persist();
        renderDesk();
      };
      $("#discard").onclick = () => {
        delete c.draft;
        persist();
        renderDesk();
      };
    } else {
      $("#editDoc").onclick = () => {
        if (busy) return toast("请等待本轮结束");
        c.draft = latest.text;
        renderDesk();
        $("#editor").focus();
      };
      $("#downloadDoc").onclick = () => {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(
          new Blob([latest.text], { type: "text/markdown" }),
        );
        a.download = "Agent-Desk-V" + vs.length + ".md";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      };
    }
  }
  box.querySelectorAll("[data-review]").forEach(
    (b) =>
      (b.onclick = () => {
        const i = +b.dataset.review;
        handoff(find(vs[i].ref), "review", {
          version: i + 1,
          label: "文稿 V" + (i + 1) + " · " + vs[i].text,
        });
      }),
  );
}
function openCycle() {
  if (busy) return;
  if (activeChat()?.draft != null)
    return (showDesk("doc"), toast("请先保存或放弃编辑"));
  const pool = agents.some(agentLive) ? agents.filter(agentLive) : agents;
  if (pool.length < 2) return toast("一键协作需要两位智能体，请再连接一位");
  const options = (arr) =>
    arr
      .map(
        (a) =>
          `<option value="${esc(a.id)}">${esc(a.name)} · ${agentLive(a) ? "真实" : "演示"}</option>`,
      )
      .join("");
  const writer = $("#writer");
  writer.innerHTML = options(pool);
  writer.value = (pool.find((a) => selected.has(a.id)) || pool[0]).id;
  writer.onchange = () =>
    ($("#critic").innerHTML = options(
      pool.filter((a) => a.id !== writer.value),
    ));
  writer.onchange();
  $("#brief").value = promptBox.value;
  $("#cycleDialog").showModal();
  $("#brief").focus();
}
$("#cycle").onclick = openCycle;
$("#runCycle").onclick = () => {
  if (!$("#brief").value.trim() && !window.hasPictures?.())
    return $("#brief").focus();
  const writer = $("#writer").value,
    critic = $("#critic").value;
  const draft = {
    id: uid(),
    agentId: writer,
    stage: "draft",
    task: "根据用户需求输出完整初稿。",
    deps: [],
  };
  const review = {
    id: uid(),
    agentId: critic,
    stage: "review",
    task: actions.review[1],
    deps: [draft.id],
  };
  const plan = [draft, review];
  if (!$("#manual").checked)
    plan.push({
      id: uid(),
      agentId: writer,
      stage: "revise",
      task: "结合初稿与审核意见，核实后输出可直接使用的完整修订稿。",
      deps: [draft.id, review.id],
    });
  focusTask = null;
  multi = false;
  selected = new Set([writer]);
  setMode("parallel");
  promptBox.value = $("#brief").value;
  send(plan);
};

renderAgents();
renderHistory();
renderMessages();
renderPreview();
