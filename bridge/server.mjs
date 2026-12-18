import { desktopReady,runDesktop } from './desktop.mjs';
import { runDsh, runTrae, dshEnvironment } from './dsh.mjs';
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { runClaude } from './claude.mjs';
import { runCodex, codexEnvironment } from './codex.mjs';
import { runWorkBuddy, workBuddyEnvironment } from './workbuddy.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// 依次查找 ~/.local/bin、/usr/local/bin、/opt/homebrew/bin（兼容 macOS 与 Linux）
const localBin = name => [resolve(homedir(), '.local/bin', name), `/usr/local/bin/${name}`, `/opt/homebrew/bin/${name}`].find(p => existsSync(p));
export async function createBridge({ port = 4318, command = process.env.AGENT_DESK_CLAUDE_BIN || localBin('claude') || 'claude', runner = runClaude, runtime = resolve(root, '.local/runtime'), timeoutMs = 180000, probeDesktop=desktopReady, dshRunner=runDsh,dshCommand=process.env.AGENT_DESK_DSH_BIN||[resolve(homedir(),".local/bin/dsh"),"/opt/homebrew/bin/dsh","/usr/local/bin/dsh"].find(x=>existsSync(x))||"dsh",codexRunner = runCodex, codexCommand = process.env.AGENT_DESK_CODEX_BIN || (existsSync('/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex') ? '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex' : localBin('codex') || 'codex'), workbuddyRunner = runWorkBuddy, workbuddyScript = process.env.AGENT_DESK_WORKBUDDY_SCRIPT || '/Applications/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/bin/codebuddy' } = {}) {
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
  const traeReason = desktop => traeLoggedIn ? '' : desktop ? '请完成 TRAE CLI 登录，或用桌面转交' : process.platform==='linux' ? '未检测到可调试的 TRAE：请用 启动工作台.sh 带调试端口启动 TRAE（--remote-debugging-port=9222），或完成 TRAE CLI 登录' : '未检测到 TRAE CLI：请运行 sh -c "$(curl -fsSL https://trae.cn/trae-cli/install_v2.sh)" 安装并登录，或用桌面转交';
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
    'workbuddy':{available:wbInstalled,installed:wbInstalled,version:scrub(wbVersion),provider:'WorkBuddy',model:'沿用本机默认模型',label:'WorkBuddy',endpoint:'/api/workbuddy',reason:wbInstalled?'':'未找到 WorkBuddy 内置 CLI'},
    'trae':{desktop:traeDesktop&&!traeLoggedIn,desktopReady:traeDesktop,cliReady:traeLoggedIn,available:traeLoggedIn||traeDesktop,installed:!traeStatus.error,provider:'Trae',model:'',label:'Trae',endpoint:'/api/trae',reason:traeReason(traeDesktop)}
  };
  let running = 0;
  const controllers = new Set();
  const json = (res, code, data) => { res.writeHead(code, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' }); res.end(JSON.stringify(data)); };
  const cookieValid = req => { const supplied = req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith('ad_bridge='))?.slice(10) || ''; const a=Buffer.from(supplied),b=Buffer.from(token); return a.length === b.length && timingSafeEqual(a,b); };
  const server = http.createServer(async (req,res) => {
    const actualPort = server.address()?.port || port, host = `127.0.0.1:${actualPort}`, origin = `http://${host}`;
    res.setHeader('X-Content-Type-Options','nosniff'); res.setHeader('Referrer-Policy','no-referrer'); res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    if (req.headers.host !== host) return json(res,403,{error:'不支持的访问地址，请使用 127.0.0.1'});
    const url = new URL(req.url, origin);
    const openingHome = req.method === 'GET' && ['/', '/index.html'].includes(url.pathname)
      && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document';
    if (!openingHome && ((req.headers.origin && req.headers.origin !== origin) || (req.headers['sec-fetch-site'] && !['same-origin','none'].includes(req.headers['sec-fetch-site'])))) return json(res,403,{error:'仅接受本地工作台同源请求'});
    if (req.method === 'GET' && url.pathname === '/api/status') {
      // Linux 下 TRAE 可能在服务启动后才带调试端口启动，查询状态时实时探测一次
      if(process.platform==='linux'&&!traeLoggedIn){ const d=probeDesktop(); const t=services.trae; t.desktopReady=d; t.desktop=d&&!traeLoggedIn; t.available=traeLoggedIn||d; t.reason=traeReason(d); }
      return json(res,200,{service:'agent-desk-bridge',platform:process.platform,available:Object.values(services).some(s=>s.available),version:scrub(version),provider,model:scrub(configuredModel),mode:'conversation',running,agents:services});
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
      const controller = new AbortController(); controllers.add(controller); running++;
      res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no'});
      const send = event => { if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(event)+'\n'); };
      const heartbeat = setInterval(()=>send({type:'ping'}),10000);
      res.on('close',()=>{ if (!res.writableEnded) controller.abort(); });
      try { const invoke=key==='trae'?(useDesktop?runDesktop:runTrae):key==='dsh'?dshRunner:key==='workbuddy'?workbuddyRunner:key==='codex'?codexRunner:runner; const result=await invoke({prompt:data.prompt,cwd:runtime,command:key==='trae'?traePath:key==='dsh'?dshCommand:key==='workbuddy'?process.execPath:key==='codex'?codexCommand:command,script:workbuddyScript,signal:controller.signal,timeoutMs,onEvent:e=>send({...e,...(e.text!==undefined?{text:scrub(e.text)}:{})})}); send({type:'done',text:scrub(result.text),model:scrub(result.model),provider:service.provider}); }
      catch (error) { send({type:'error',code:error.code||'bridge_error',message:error.code?error.message:'本地服务执行失败，请重试'}); }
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
