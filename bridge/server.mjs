import { desktopReady,probeDesktopDetail,runDesktop } from './desktop.mjs';
import { runDsh, runTrae, dshEnvironment } from './dsh.mjs';
import http from 'node:http';
import { readFile, mkdir, appendFile, readdir, stat as fsStat, writeFile } from 'node:fs/promises';
import { existsSync, statSync, realpathSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, dirname, extname, isAbsolute, join, delimiter, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { runClaude } from './claude.mjs';
import { runCodex, codexEnvironment } from './codex.mjs';
import { runWorkBuddy, workBuddyEnvironment } from './workbuddy.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// 依次查找 ~/.local/bin、/usr/local/bin、/opt/homebrew/bin（兼容 macOS 与 Linux）
const localBin = name => [resolve(homedir(), '.local/bin', name), `/usr/local/bin/${name}`, `/opt/homebrew/bin/${name}`].find(p => existsSync(p));
// ---- DSH 会话库路径规则（复刻 dsh-session-persistence-jsonl 的 projectKey / encodeSegment）----
const dshHome = () => (process.env.DSH_HOME ? resolve(process.env.DSH_HOME) : join(homedir(), '.dsh'));
function dshEncodeSegment(raw) {
  if (raw === '.') return '~002E';
  if (raw === '..') return '~002E~002E';
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i), ch = String.fromCharCode(code);
    out += ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch) ? ch : '~' + code.toString(16).toUpperCase().padStart(4, '0');
  }
  return out;
}
const dshDecodeSegment = s => s.replace(/~([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
export function dshProjectKey(cwd) {
  let readable = '', sepRun = false;
  for (let i = 0; i < cwd.length; i++) {
    const code = cwd.charCodeAt(i), ch = String.fromCharCode(code);
    if (ch === '/' || ch === '\\' || ch === ':') { if (!sepRun) readable += '-'; sepRun = true; }
    else if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) { readable += ch; sepRun = false; }
    else { readable += '~' + code.toString(16).toUpperCase().padStart(4, '0'); sepRun = false; }
  }
  const slug = readable.replace(/^-+/, '') || 'root';
  return `--${slug.slice(0, 251)}--`;
}
export function findWorkbuddyScript(source = process.env) {
  if (source.AGENT_DESK_WORKBUDDY_SCRIPT) return source.AGENT_DESK_WORKBUDDY_SCRIPT;
  const rel = 'Contents/Resources/app.asar.unpacked/cli/bin/codebuddy';
  const cands = [];
  if (process.platform === 'darwin') {
    for (const base of ['/Applications', resolve(homedir(), 'Applications')]) {
      try { for (const d of readdirSync(base)) if (/workbuddy/i.test(d)) cands.push(resolve(base, d, rel)); } catch {}
    }
    cands.push('/Applications/WorkBuddy.app/' + rel);
  }
  const pb = localBin('codebuddy');
  if (pb) cands.push(pb);
  return cands.find((p) => existsSync(p)) || cands[0] || '/Applications/WorkBuddy.app/' + rel;
}
export async function createBridge({ port = 4318, command = process.env.AGENT_DESK_CLAUDE_BIN || localBin('claude') || 'claude', runner = runClaude, runtime = resolve(root, '.local/runtime'), timeoutMs = 180000, probeDesktop=desktopReady, dshRunner=runDsh,dshCommand=process.env.AGENT_DESK_DSH_BIN||[resolve(homedir(),".local/bin/dsh"),"/opt/homebrew/bin/dsh","/usr/local/bin/dsh"].find(x=>existsSync(x))||"dsh",codexRunner = runCodex, codexCommand = process.env.AGENT_DESK_CODEX_BIN || (existsSync('/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex') ? '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex' : localBin('codex') || 'codex'), workbuddyRunner = runWorkBuddy, workbuddyScript = findWorkbuddyScript() } = {}) {
  const isDefaultProbe = probeDesktop === desktopReady;
  await mkdir(runtime, { recursive: true, mode: 0o700 });
  const token = randomBytes(32).toString('hex');
  const secrets = Object.entries(process.env).filter(([k,v]) => /TOKEN|SECRET|API_KEY/.test(k) && v?.length > 8).map(([,v])=>v);
  let configuredModel = process.env.ANTHROPIC_MODEL || '', provider = '自定义模型';
  try { const settings = JSON.parse(await readFile(resolve(homedir(), '.claude/settings.json'), 'utf8')); const env = settings.env || {}; configuredModel = env.ANTHROPIC_MODEL || configuredModel; if (new URL(env.ANTHROPIC_BASE_URL || process.env.ANTHROPIC_BASE_URL).hostname === 'api.deepseek.com') provider = 'DeepSeek'; for (const [k,v] of Object.entries(env)) if (/TOKEN|SECRET|API_KEY/.test(k) && typeof v==='string' && v.length>8) secrets.push(v); } catch {}
  const scrub = value => { let s = String(value || ''); for (const secret of secrets) s = s.split(secret).join('[已隐藏凭证]'); return s; };
  let version = '', available = false;
  try { version = execFileSync(command, ['--version'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore','pipe','ignore'] }).trim(); available = true; } catch {}
  let wbVersion='', wbInstalled=existsSync(workbuddyScript);
  if(wbInstalled)try{wbVersion=execFileSync(process.execPath,[workbuddyScript,'--version'],{encoding:'utf8',env:workBuddyEnvironment(),timeout:5000,stdio:['ignore','pipe','ignore']}).trim();}catch{wbInstalled=false;}
  const traePath=process.env.AGENT_DESK_TRAE_BIN || (existsSync(resolve(root,'.local/trae/bin/traecli'))?resolve(root,'.local/trae/bin/traecli'):localBin('traecli')||'traecli');
  const traeStatus=spawnSync(traePath,['login','status'],{timeout:4000,encoding:'utf8'});
  const traeLoggedIn=traeStatus.status===0 && !/not logged in/i.test(traeStatus.stdout+traeStatus.stderr);
  let codexVersion='',codexInstalled=false,codexLoggedIn=false;
  try{codexVersion=execFileSync(codexCommand,['--version'],{encoding:'utf8',env:codexEnvironment(),timeout:5000,stdio:['ignore','pipe','ignore']}).trim();codexInstalled=true;const login=spawnSync(codexCommand,['login','status'],{env:codexEnvironment(),timeout:5000,stdio:'ignore'});codexLoggedIn=login.status===0;}catch{}
  const traeDesktop=probeDesktop();
  const traeReason = (desktop, detail = '') => traeLoggedIn ? '' : desktop ? '请完成 TRAE CLI 登录，或用桌面转交' : process.platform==='linux' ? '未检测到可调试的 TRAE（9222 端口未开）：请退出 TRAE 后运行 启动工作台.sh，或手动执行 `trae --remote-debugging-port=9222` 重启 TRAE 并打开聊天面板' : process.platform==='win32' ? 'TRAE 桌面未就绪' + (detail ? '：' + detail : '') + '（需打开 TRAE 并显示聊天面板）' : 'TRAE 桌面未就绪' + (detail ? '：' + detail : '') + '（需打开 TRAE 聊天面板、且运行工作台的终端已获「辅助功能」权限）；也可安装登录 TRAE CLI';
  let lastTraeProbe = 0;
  let dshAvailable=false;
  try{
    const help=execFileSync(dshCommand,['--help'],{env:dshEnvironment(),timeout:4000,encoding:'utf8',stdio:['ignore','pipe','ignore']})
    dshAvailable=help.includes('headless')&&help.includes('profile')
  }catch{}
  const services={
    'dsh':{available:dshAvailable,installed:dshAvailable,label:'DSH',provider:'DeepSeek Harness',model:'DSH 本机配置',endpoint:'/api/dsh',reason:dshAvailable?'':'未检测到 DeepSeek Harness 的 dsh headless 命令，请安装并重启本地工作台'},
    'codex':{available:codexInstalled&&codexLoggedIn,installed:codexInstalled,version:scrub(codexVersion),provider:'OpenAI · Codex',model:'Codex默认模型',label:'Codex',endpoint:'/api/codex',reason:!codexInstalled?'未找到 Codex CLI':!codexLoggedIn?'Codex 尚未登录或登录已失效，请在终端完成 codex login':''},
    'chatgpt':{available:false,installed:false,provider:'ChatGPT',model:'',label:'ChatGPT',endpoint:'/api/chatgpt',reason:'ChatGPT 独立服务尚未接入；当前可使用已登录的 Codex'},
    'claude-code':{available,installed:available,version:scrub(version),provider,model:scrub(configuredModel),label:'Claude Code',endpoint:'/api/claude',reason:available?'':'未找到 Claude Code'},
    'workbuddy':{available:wbInstalled,installed:wbInstalled,version:scrub(wbVersion),provider:'WorkBuddy',model:'沿用本机默认模型',label:'WorkBuddy',endpoint:'/api/workbuddy',reason:wbInstalled?'':process.platform==='linux'?'Linux 不支持 WorkBuddy 桌面内置 CLI（该 CLI 仅随 macOS 版 WorkBuddy 提供）；如已单独安装 codebuddy，请设 AGENT_DESK_WORKBUDDY_SCRIPT=/path/to/codebuddy 后重启工作台':'未找到 WorkBuddy 内置 CLI（仅 macOS 版 WorkBuddy 自带；自定义安装位置请设 AGENT_DESK_WORKBUDDY_SCRIPT 指向 codebuddy 可执行文件）'},
    'trae':{desktop:traeDesktop&&!traeLoggedIn,desktopReady:traeDesktop,cliReady:traeLoggedIn,available:traeLoggedIn||traeDesktop,installed:!traeStatus.error,provider:'Trae',model:'',label:'Trae',endpoint:'/api/trae',reason:traeReason(traeDesktop)}
  };
  let running = 0;
  const controllers = new Set();
  const json = (res, code, data) => { res.writeHead(code, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' }); res.end(JSON.stringify(data)); };
  const cookieValid = req => { const supplied = req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith('ad_bridge='))?.slice(10) || ''; const a=Buffer.from(supplied),b=Buffer.from(token); return a.length === b.length && timingSafeEqual(a,b); };
  const auditDir = resolve(root, '.local/audit');
  async function appendDshAudit(record) {
    try {
      await mkdir(auditDir, { recursive: true, mode: 0o700 });
      const day = new Date().toISOString().slice(0, 10);
      await appendFile(resolve(auditDir, `dsh-${day}.jsonl`), scrub(JSON.stringify(record)) + '\n', 'utf8');
    } catch {}
  }
  const dshAllowedRoots = () => String(process.env.AGENT_DESK_DSH_WORKSPACES || '').split(delimiter).map(s => s.trim()).filter(Boolean).map(p => { try { return realpathSync(p); } catch { return resolve(p); } });
  const dshValidDir = dir => { if (typeof dir !== 'string' || !dir.trim() || !isAbsolute(dir)) return null; try { if (!existsSync(dir) || !statSync(dir).isDirectory()) return null; return realpathSync(dir); } catch { return null; } };
  const server = http.createServer(async (req,res) => {
    const actualPort = server.address()?.port || port, host = req.headers.host, origin = `http://${host}`;
    res.setHeader('X-Content-Type-Options','nosniff'); res.setHeader('Referrer-Policy','no-referrer'); res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    if (![`127.0.0.1:${actualPort}`, `localhost:${actualPort}`].includes(host)) return json(res,403,{error:'不支持的访问地址，请使用 127.0.0.1'});
    const url = new URL(req.url, origin);
    const openingHome = req.method === 'GET' && ['/', '/index.html'].includes(url.pathname)
      && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document';
    if (!openingHome && ((req.headers.origin && req.headers.origin !== origin) || (req.headers['sec-fetch-site'] && !['same-origin','none'].includes(req.headers['sec-fetch-site'])))) return json(res,403,{error:'仅接受本地工作台同源请求'});
    if (req.method === 'GET' && url.pathname === '/api/status') {
      // TRAE 可能在服务启动后才打开/授予权限，查询状态时实时重探；WorkBuddy 若后装或改路径也重新查找
      if(!traeLoggedIn && (process.platform==='linux' || Date.now()-lastTraeProbe > 10000)){
        lastTraeProbe = Date.now();
        let d = false, detail = '';
        try { if(isDefaultProbe){ const pr=probeDesktopDetail(); d=!!pr.ok; detail=pr.reason||''; } else d=!!probeDesktop(); } catch { d=false; }
        const t=services.trae; t.desktopReady=d; t.desktop=d&&!traeLoggedIn; t.available=traeLoggedIn||d; t.reason=traeReason(d, detail);
      }
      if(!wbInstalled){
        const cand=findWorkbuddyScript();
        if(cand && existsSync(cand)){
          try{ const wv=execFileSync(process.execPath,[cand,'--version'],{encoding:'utf8',env:workBuddyEnvironment(),timeout:4000,stdio:['ignore','pipe','ignore']}).trim(); workbuddyScript=cand; wbInstalled=true; const w=services.workbuddy; w.available=true; w.installed=true; w.version=scrub(wv); w.reason=''; }catch{}
        }
      }
      return json(res,200,{service:'agent-desk-bridge',platform:process.platform,available:Object.values(services).some(s=>s.available),version:scrub(version),provider,model:scrub(configuredModel),mode:'conversation',running,agents:services});
    }
    if (req.method === 'GET' && url.pathname === '/api/fs/dirs') {
      if (!cookieValid(req)) return json(res,403,{error:'请从本地工作台访问'});
      const requested = url.searchParams.get('path') || '';
      if (requested && !isAbsolute(requested)) return json(res,400,{error:'请输入绝对路径'});
      let dir;
      try { dir = realpathSync(requested || homedir()); } catch { return json(res,400,{error:'目录不存在'}); }
      try { if (!statSync(dir).isDirectory()) return json(res,400,{error:'不是目录'}); } catch { return json(res,400,{error:'目录不存在'}); }
      let entries = [];
      try { entries = await readdir(dir, { withFileTypes: true }); } catch { return json(res,400,{error:'无法读取目录'}); }
      const dirs = entries.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => ({ name: e.name, path: join(dir, e.name) }));
      dirs.sort((a, b) => a.name.localeCompare(b.name));
      const parent = dirname(dir) === dir ? null : dirname(dir);
      return json(res,200,{path:dir, parent, dirs:dirs.slice(0,300)});
    }
    if (req.method === 'GET' && url.pathname === '/api/dsh/sessions') {
      if (!cookieValid(req)) return json(res,403,{error:'请从本地工作台访问'});
      const real = dshValidDir(url.searchParams.get('workspace') || '');
      if (!real) return json(res,400,{error:'请输入存在的工作区绝对路径'});
      const dir = join(dshHome(), 'sessions', dshProjectKey(real));
      let entries = [];
      try { entries = await readdir(dir, { withFileTypes: true }); } catch {}
      const sessions = [];
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        try {
          const st = await fsStat(join(dir, entry.name));
          sessions.push({ sessionId: dshDecodeSegment(entry.name), updatedAt: st.mtime.toISOString() });
        } catch {}
      }
      sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return json(res,200,{sessions:sessions.slice(0,100)});
    }
    if (req.method === 'POST' && url.pathname === '/api/attachments') {
      if (!cookieValid(req) || req.headers.origin !== origin || !/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return json(res,403,{error:'请从本地工作台发送请求'});
      let body='', size=0;
      try { for await (const chunk of req) { size += chunk.length; if (size > 30*1024*1024) { json(res,413,{error:'图片总大小过大，请减少图片数量或尺寸'}); return; } body += chunk; } } catch { return; }
      let data; try { data = JSON.parse(body); } catch { return json(res,400,{error:'无效的 JSON 请求'}); }
      const ws = dshValidDir(data?.workspace);
      if (!ws) return json(res,400,{error:'图片需要保存到当前对话工作区，请先选择有效的工作区'});
      const files = Array.isArray(data.files) ? data.files : [];
      if (!files.length || files.length > 8) return json(res,400,{error:'图片数量应为 1~8 张'});
      const dir = join(ws, '.agent-desk', 'attachments');
      try { await mkdir(dir, { recursive: true }); } catch { return json(res,500,{error:'无法写入工作区'}); }
      const paths = [];
      try {
        for (let i = 0; i < files.length; i++) {
          const m = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(files[i]?.dataUrl || ''));
          if (!m) continue;
          const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
          const file = join(dir, `${Date.now()}-${i}.${ext}`);
          await writeFile(file, Buffer.from(m[2], 'base64'));
          paths.push(file);
        }
      } catch { return json(res,500,{error:'图片保存失败'}); }
      if (!paths.length) return json(res,400,{error:'未收到有效图片数据'});
      return json(res,200,{paths});
    }
    if (req.method === 'POST' && ['/api/dsh','/api/claude','/api/workbuddy','/api/trae','/api/codex','/api/chatgpt'].includes(url.pathname)) {
      if (!cookieValid(req) || req.headers.origin !== origin || !/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return json(res,403,{error:'请从本地工作台发送请求'});
      const key=({'/api/dsh':'dsh','/api/claude':'claude-code','/api/workbuddy':'workbuddy','/api/trae':'trae','/api/codex':'codex','/api/chatgpt':'chatgpt'})[url.pathname],service=services[key];
      if (!service.available) return json(res,503,{error:service.reason});
      if (running >= 3) return json(res,429,{error:'最多同时运行 3 个任务，请等待当前任务完成'});
      let body = '', bodySize = 0;
      try { for await (const chunk of req) { bodySize += chunk.length; if (bodySize > 600000) { json(res,413,{error:'上下文过长，请新建对话或减少内容'}); return; } body += chunk; } } catch { return; }
      let data; try { data=JSON.parse(body); } catch { return json(res,400,{error:'无效的 JSON 请求'}); }
      if (typeof data?.prompt !== 'string' || !data.prompt.trim() || data.prompt.length > 250000) return json(res,400,{error:'请输入有效内容，上下文不能超过 250000 字符'});
      const mode=data.executionMode??'auto';
      if(!['auto','desktop','cli'].includes(mode)) return json(res,400,{error:'无效的执行模式'});
      if(mode==='desktop' && (key!=='trae'||!traeDesktop)) return json(res,409,{error:'该智能体的桌面自动模式不可用'});
      if(mode==='cli' && key==='trae' && !traeLoggedIn) return json(res,409,{error:'TRAE CLI 尚未登录'});
      const useDesktop=key==='trae' && (mode==='desktop'||(mode==='auto'&&!traeLoggedIn&&traeDesktop));
      // 所有本地智能体都使用当前对话的工作区（作为进程工作目录）
      let generalWorkspace = null;
      const rawWs = typeof data.workspace === 'string' ? data.workspace.trim() : '';
      if (rawWs) {
        generalWorkspace = dshValidDir(rawWs);
        if (!generalWorkspace) return json(res,400,{error:'当前对话工作区无效，请重新选择工作区'});
        const wsRoots = dshAllowedRoots();
        if (wsRoots.length && !wsRoots.some(r => generalWorkspace === r || generalWorkspace.startsWith(r.endsWith(sep) ? r : r + sep))) return json(res,403,{error:'工作区不在允许范围（AGENT_DESK_DSH_WORKSPACES）'});
      }
      let dshConfig = null;
      if (key === 'dsh') {
        const opts = data.dsh && typeof data.dsh === 'object' ? data.dsh : {};
        const workspace = dshValidDir(opts.workspace);
        if (!workspace) return json(res,400,{error:'DSH 需要指定存在的工作区绝对路径（请在工作台为 DSH 配置工作区）'});
        const roots = dshAllowedRoots();
        if (roots.length && !roots.some(r => workspace === r || workspace.startsWith(r.endsWith(sep) ? r : r + sep))) return json(res,403,{error:'工作区不在允许范围（AGENT_DESK_DSH_WORKSPACES）'});
        const permissionMode = opts.permissionMode ?? 'workspace-write';
        if (!['read-only','workspace-write','danger-full-access'].includes(permissionMode)) return json(res,400,{error:'无效的 DSH 权限模式'});
        if (permissionMode === 'danger-full-access' && process.env.AGENT_DESK_DSH_ALLOW_FULL_ACCESS !== '1') return json(res,400,{error:'未开放 danger-full-access；如确需使用请设置 AGENT_DESK_DSH_ALLOW_FULL_ACCESS=1'});
        const approvalPolicy = opts.approvalPolicy ?? 'never';
        if (approvalPolicy !== 'never') return json(res,400,{error:'DSH headless 没有实时审批通道，审批策略只能是 never'});
        const rawSession = typeof opts.sessionId === 'string' ? opts.sessionId.trim() : '';
        if (rawSession && (rawSession.length > 200 || /[\r\n\0]/.test(rawSession))) return json(res,400,{error:'无效的 DSH 会话 ID'});
        const addDirs = Array.isArray(opts.addDirs) ? opts.addDirs.map(dshValidDir).filter(Boolean) : [];
        dshConfig = { workspace, sessionId: rawSession || undefined, permissionMode, approvalPolicy, addDirs };
      }
      if (data.execMode !== undefined && !['read-only','workspace-write'].includes(data.execMode)) return json(res,400,{error:'无效的执行权限'});
      const execMode = data.execMode === 'workspace-write' ? 'workspace-write' : 'read-only';
      if (execMode === 'workspace-write' && !(dshConfig?.workspace || generalWorkspace)) return json(res,400,{error:'开启执行需要先为当前对话选择工作区'});
      const meta = data.meta && typeof data.meta === 'object' ? data.meta : {};
      const controller = new AbortController(); controllers.add(controller); running++;
      res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no'});
      const send = event => { if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(event)+'\n'); };
      const heartbeat = setInterval(()=>send({type:'ping'}),10000);
      res.on('close',()=>{ if (!res.writableEnded) controller.abort(); });
      const startedAt = Date.now();
      const dshMeta = {
        chatId: typeof meta.chatId === 'string' ? meta.chatId : undefined,
        delegator: typeof meta.delegator === 'string' ? meta.delegator : undefined,
        task: typeof meta.task === 'string' ? meta.task.slice(0, 120) : undefined,
      };
      try {
        const invoke=key==='trae'?(useDesktop?runDesktop:runTrae):key==='dsh'?dshRunner:key==='workbuddy'?workbuddyRunner:key==='codex'?codexRunner:runner;
        const workdir = dshConfig ? dshConfig.workspace : (generalWorkspace || null);
        const invokeArgs={prompt:data.prompt,cwd:workdir||runtime,command:key==='trae'?traePath:key==='dsh'?dshCommand:key==='workbuddy'?process.execPath:key==='codex'?codexCommand:command,script:workbuddyScript,signal:controller.signal,timeoutMs,onEvent:e=>send({...e,...(e.text!==undefined?{text:scrub(e.text)}:{})})};
        if(dshConfig) Object.assign(invokeArgs,{sessionId:dshConfig.sessionId,permissionMode:dshConfig.permissionMode,approvalPolicy:dshConfig.approvalPolicy,addDirs:dshConfig.addDirs});
        if(execMode==='workspace-write') invokeArgs.allowExec = true;
        const result=await invoke(invokeArgs);
        const audit = dshConfig ? {
          workspace: dshConfig.workspace,
          sessionId: result.sessionId || dshConfig.sessionId || null,
          permissionMode: dshConfig.permissionMode,
          approvalPolicy: dshConfig.approvalPolicy,
          ...dshMeta,
          tools: Array.isArray(result.tools)?result.tools:[],
          ok: true,
          durationMs: Date.now()-startedAt,
        } : undefined;
        if (audit) await appendDshAudit({ time:new Date().toISOString(), ...audit, prompt:String(data.prompt).slice(0,300) });
        send({type:'done',text:scrub(result.text),model:scrub(result.model),provider:service.provider,...(workdir?{workspace:workdir}:{}),durationMs:Date.now()-startedAt,...(result.sessionId?{sessionId:result.sessionId}:{}),...(audit?{audit}:{})});
      }
      catch (error) {
        if (dshConfig) await appendDshAudit({ time:new Date().toISOString(), workspace:dshConfig.workspace, sessionId:dshConfig.sessionId||null, permissionMode:dshConfig.permissionMode, approvalPolicy:dshConfig.approvalPolicy, ...dshMeta, tools:[], ok:false, durationMs:Date.now()-startedAt, error:String(error.message||error).slice(0,500), prompt:String(data.prompt).slice(0,300) });
        send({type:'error',code:error.code||'bridge_error',message:error.code?error.message:'本地服务执行失败，请重试'});
      }
      finally { clearInterval(heartbeat); controllers.delete(controller); running--; if (!res.writableEnded) res.end(); }
      return;
    }
    if (req.method !== 'GET' || !['/','/index.html','/app.js','/bridge-client.js','/style.css'].includes(url.pathname)) return json(res,404,{error:'未找到页面或接口'});
    try { const name=url.pathname==='/'?'index.html':url.pathname.slice(1),body=await readFile(resolve(root,'dist',name)); res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"); res.setHeader('Cache-Control','no-store'); res.setHeader('Content-Type',({'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8'})[extname(name)]); if (name==='index.html') res.setHeader('Set-Cookie',`ad_bridge=${token}; HttpOnly; SameSite=Strict; Path=/`); res.end(body); }
    catch { json(res,500,{error:'工作台文件缺失，请检查 dist 目录'}); }
  });
  server.requestTimeout=30000; server.headersTimeout=10000;
  server.on('close',()=>{ for (const controller of controllers) controller.abort(); });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve)});
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { const server=await createBridge({port:Number(process.env.AGENT_DESK_PORT||4318)}); console.log(`Agent Desk 本地工作台：http://127.0.0.1:${server.address().port}\nCodex、Claude Code 与 WorkBuddy 沿用各自本机登录和配置；Trae 个人账号暂不支持 CLI。按 Ctrl+C 停止。`); const close=()=>{server.close();server.closeAllConnections();};process.on('SIGTERM',close);process.on('SIGINT',close); }
  catch (error) { console.error(error.code==='EADDRINUSE'?'端口已被占用；如果已启动，请打开 http://127.0.0.1:4318':'本地服务启动失败，请检查 Node.js 和 Claude Code 安装'); process.exitCode=1; }
}
