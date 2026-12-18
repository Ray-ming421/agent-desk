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
  previewTab = "content",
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
        `<button class="agent-chip ${selected.has(a.id) ? "selected" : ""}" data-agent="${esc(a.id)}" aria-pressed="${selected.has(a.id)}" ${busy ? "disabled" : ""} title="${esc(a.role)} · ${window.agentLive?.(a) ? "已连接" : "未连接 / 演示"}"><span class="tick">✓</span>${icon(a)}<span>${esc(a.name)}<small class="chip-source">${esc(window.agentState?.(a) || "演示")}</small></span></button>`,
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
      '<div class="welcome"><span class="welcome-symbol">✳</span><h1>同一对话，接力完成任务</h1><p>先选一位智能体起草方案。<br>点击回复下方的「交叉审核」，再将意见交回原作者完善。</p><div class="suggestions"><button data-prompt="帮我设计一个 AI 产品的首页">✧ 一起探索产品创意<small>从想法到可执行的方案</small></button><button data-prompt="请比较三种技术方案的优缺点">⌘ 比较不同技术方案<small>让多个视角帮你做判断</small></button><button data-prompt="制定一份清晰的项目执行计划">☷ 拆解复杂项目<small>把目标变成具体的下一步</small></button><button data-flow>◇ 让一个智能体出方案，其他智能体审核<small>试试自由编排的协作流程</small></button></div></div>';
    return;
  }
  $("#messages").innerHTML = c.messages
    .map((m) => {
      if (m.role === "user")
        return `<div class="user-message"><div class="user-bubble">${referenceLink(m, c)}${esc(m.text)}</div></div>`;
      const a = agentFor(m);
      return `<article class="assistant-message" data-message="${m.id}"><div class="message-head">${icon(a)}<b>${esc(a.name)}</b><small>${m.status === "done" ? esc(window.replySource?.(m) || "演示回复") : esc(m.status || "等待执行")}</small></div>${m.task ? `<div class="step-label">${esc(m.task)}</div>` : ""}<div class="message-body">${esc(m.text || m.status || "等待执行…")}</div>${m.error ? `<div class="message-error">${esc(m.error)}</div>` : ""}<div class="message-actions">${m.status === "done" ? `<button data-do="review">交叉审核</button><button data-do="revise">${m.kind === "review" ? "交回原作者完善" : "继续完善"}</button><button data-do="ask">引用追问</button>` : ""}<button data-preview="${m.id}">预览</button><button data-copy="${m.id}" ${m.status !== "done" ? "disabled" : ""}>复制</button></div></article>`;
    })
    .join("");
  $("#messages").scrollTop = $("#messages").scrollHeight;
}
function renderPreview() {
  $("#previewPanel").hidden = !previewOpen;
  $("#togglePreview").setAttribute("aria-pressed", String(previewOpen));
  document
    .querySelectorAll("[data-tab]")
    .forEach((b) => b.classList.toggle("active", b.dataset.tab === previewTab));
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
    `<div class="preview-paper"><h2>${icon(a)}${esc(a.name)}</h2><p class="caption">${previewTab === "content" ? "回复内容 · " + (window.replySource?.(previewItem) || "演示回复") : "本步骤实际接收的输入"}</p><pre>${esc(previewTab === "content" ? previewItem.text || previewItem.status : previewItem.input || "未记录上下文")}</pre></div>`;
  $("#previewStatus").textContent =
    previewItem.status === "done"
      ? window.replySource?.(previewItem) || "演示回复"
      : previewItem.status;
}
function newChat() {
  if (busy) return toast("请等待当前回复完成");
  focusTask = null;
  renderAgents();
  currentId = null;
  previewItem = null;
  $("#prompt").value = "";
  renderMessages();
  renderHistory();
  renderPreview();
  $("#prompt").focus();
}
function baseSteps() {
  const a = {
    id: uid(),
    agentId: agents[0].id,
    task: "制定一份清晰、可执行的方案",
    deps: [],
  };
  return [
    a,
    {
      id: uid(),
      agentId: (agents.find((a) => a.id === "Claude") || agents[1] || agents[0])
        .id,
      task: "审核方案的可行性、遗漏和风险，提出修改建议",
      deps: [a.id],
    },
  ];
}
steps = baseSteps();
function setMode(m) {
  if (busy) return toast("请等待当前回复完成");
  if (m === "flow") focusTask = null;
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
        `<article class="flow-step" data-step="${s.id}"><div class="flow-step-head"><b>步骤 ${i + 1}</b><div><button data-move="-1" ${i === 0 ? "disabled" : ""}>上移</button><button data-move="1" ${i === steps.length - 1 ? "disabled" : ""}>下移</button><button data-delete ${steps.length === 1 ? "disabled" : ""}>删除</button></div></div><div class="flow-fields"><select data-field="agentId" aria-label="步骤 ${i + 1} 执行智能体">${agents.map((a) => `<option value="${esc(a.id)}" ${s.agentId === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select><input data-field="task" aria-label="步骤 ${i + 1} 任务要求" value="${esc(s.task)}" maxlength="1000"></div><div class="flow-deps"><label><input type="checkbox" checked disabled>原始问题与对话上下文</label>${steps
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
$("#addAgent").onclick = () => $("#agentDialog").showModal();
$("#agentForm").onsubmit = (e) => {
  e.preventDefault();
  const name = $("#agentName").value.trim(),
    role = $("#agentRole").value.trim();
  if (!name) return toast("请输入名称");
  if (agents.some((a) => a.name.toLowerCase() === name.toLowerCase()))
    return toast("该智能体名称已存在");
  const a = {
    id: uid(),
    name,
    role: role || "自定义智能体",
    adapter: $("#agentAdapter").value,
    icon: name.slice(0, 1).toUpperCase(),
    bg: "#f0ecf8",
    ink: "#8973a5",
  };
  agents.push(a);
  if (!multi) selected.clear();
  selected.add(a.id);
  write("ad3-agents", agents);
  write("ad3-selected", [...selected]);
  $("#agentDialog").close();
  $("#agentForm").reset();
  renderAgents();
  toast("已添加并勾选 " + name);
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
  currentId = b.dataset.chat;
  previewItem = null;
  renderMessages();
  renderHistory();
  renderPreview();
};
$("#messages").onclick = async (e) => {
  const p = e.target.closest("[data-preview]"),
    copy = e.target.closest("[data-copy]"),
    suggest = e.target.closest("[data-prompt]");
  if (p) {
    previewItem = activeChat().messages.find((m) => m.id === p.dataset.preview);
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
    agentId: agents[0].id,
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
          agentId: (agents.find((a) => a.id === "Trae") || agents[0]).id,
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
    if (!agents.some((a) => a.id === s.agentId)) s.agentId = agents[0].id;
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
    "对照原始需求审核指定回复，按影响列出问题、依据和修改建议，指出需要核实的假设，最后给出审核结论。",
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
  box.innerHTML = `<button data-jump="${esc(src.id)}">↖ ${actions[kind][0]} · ${esc(agentFor(src).name)}<small>${esc(src.text.slice(0, 140))}</small></button><button id="cancelRef">取消</button>`;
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
  focusTask = { src, kind };
  setMode("parallel");
  $("#prompt").focus();
});
renderAgents();
renderHistory();
renderMessages();
renderPreview();
