import test from 'node:test';
import assert from 'node:assert/strict';
import { createBridge } from './server.mjs';
import { runClaude } from './claude.mjs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function fixture(t,runner){const runtime=await mkdtemp(join(tmpdir(),'agent-desk-test-'));const server=await createBridge({probeDesktop:()=>false,port:0,runtime,command:process.execPath,runner});t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await rm(runtime,{recursive:true,force:true})});const base=`http://127.0.0.1:${server.address().port}`,page=await fetch(base),cookie=page.headers.get('set-cookie').split(';')[0];await page.text();return{base,cookie,headers:{Origin:base,'Content-Type':'application/json',Cookie:cookie}}}

test('same-origin bridge streams a real adapter result and accepts context',async t=>{let seen;const {base,headers}=await fixture(t,async({prompt,onEvent})=>{seen=prompt;onEvent({type:'text',text:'中文回复'});return{text:'中文回复',model:'test-model'}});const response=await fetch(base+'/api/claude',{method:'POST',headers,body:JSON.stringify({prompt:'历史问题\n审核内容'})});assert.equal(response.status,200);const events=(await response.text()).trim().split('\n').map(JSON.parse);assert.equal(seen,'历史问题\n审核内容');assert.equal(events.at(-1).type,'done');assert.equal(events.at(-1).text,'中文回复');assert.equal((await fetch(base+'/bridge-client.js')).status,200)});

test('rejects cross-origin, missing cookie, malformed cookie, invalid data and private-file access',async t=>{let calls=0;const {base,headers}=await fixture(t,async()=>{calls++;return{text:'bad'}});for(const h of [{...headers,Origin:'https://attacker.example'},{...headers,Cookie:''},{...headers,Cookie:'ad_bridge='+'é'.repeat(64)},{...headers,'Content-Type':'text/plain'}]){const r=await fetch(base+'/api/claude',{method:'POST',headers:h,body:'{"prompt":"x"}'});assert.equal(r.status,403)}for(const body of ['null','{}','bad json']){const r=await fetch(base+'/api/claude',{method:'POST',headers,body});assert.equal(r.status,400)}const traversal=await fetch(base+'/.claude/settings.json');assert.equal(traversal.status,404);assert.equal(calls,0)});

test('reports adapter failure without fake success',async t=>{const {base,headers}=await fixture(t,async()=>{const e=Error('test failure');e.code='cli_failed';throw e});const r=await fetch(base+'/api/claude',{method:'POST',headers,body:'{"prompt":"x"}'});const text=await r.text();assert.match(text,/"type":"error"/);assert.doesNotMatch(text,/"type":"done"/)});

test('CLI parser handles split UTF-8, partial text and canonical final result',async t=>{const dir=await mkdtemp(join(tmpdir(),'ad-cli-'));t.after(()=>rm(dir,{recursive:true,force:true}));const file=join(dir,'fake.mjs');await writeFile(file,`process.stdin.resume();process.stdin.on('end',()=>{const text=JSON.stringify({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:'中文'}}})+'\\n';const b=Buffer.from(text);const index=b.indexOf(Buffer.from('中'))+1;process.stdout.write(b.subarray(0,index));setTimeout(()=>{process.stdout.write(b.subarray(index));console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,result:'中文最终结果'}))},15)})`);const events=[];const r=await runClaude({prompt:'test',cwd:dir,command:process.execPath,prefixArgs:[file],onEvent:e=>events.push(e)});assert.equal(r.text,'中文最终结果');assert.equal(events[0].text,'中文')});

test('CLI timeout and abort stop the subprocess',async t=>{const dir=await mkdtemp(join(tmpdir(),'ad-cli-'));t.after(()=>rm(dir,{recursive:true,force:true}));const file=join(dir,'hang.mjs');await writeFile(file,'setInterval(()=>{},1000)');await assert.rejects(runClaude({prompt:'test',cwd:dir,command:process.execPath,prefixArgs:[file],timeoutMs:100}),{code:'timeout'});const controller=new AbortController();const job=runClaude({prompt:'test',cwd:dir,command:process.execPath,prefixArgs:[file],signal:controller.signal});setTimeout(()=>controller.abort(),100);await assert.rejects(job,{code:'cancelled'})});

test('missing executable is a useful error',async()=>{await assert.rejects(runClaude({prompt:'test',cwd:tmpdir(),command:'/missing/agent-desk-claude'}),{code:'cli_missing'})});

test('model tool markup is not reported as successful text',async t=>{const dir=await mkdtemp(join(tmpdir(),'ad-tool-'));t.after(()=>rm(dir,{recursive:true,force:true}));const file=join(dir,'tool.mjs');await writeFile(file,`process.stdin.resume();process.stdin.on('end',()=>console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,result:'<DSML calls> Read file'})))`);await assert.rejects(runClaude({prompt:'test',cwd:dir,command:process.execPath,prefixArgs:[file]}),{code:'tool_output'})});

test('WorkBuddy keeps its own provider environment',async()=>{const {workBuddyEnvironment}=await import('./workbuddy.mjs');const env=workBuddyEnvironment({PATH:'/bin',ANTHROPIC_AUTH_TOKEN:'secret',ANTHROPIC_BASE_URL:'https://provider',CLAUDE_CODE_TEST:'x',OPENAI_API_KEY:'secret2',CODEBUDDY_API_KEY:'secret3',LANG:'en_US.UTF-8'});assert.deepEqual(env,{PATH:'/bin',LANG:'en_US.UTF-8'})});

test('WorkBuddy route uses its adapter and Trae account restriction is explicit',async t=>{
 const runtime=await mkdtemp(join(tmpdir(),'ad-route-'));const script=join(runtime,'version.cjs');await writeFile(script,'console.log("test-workbuddy")');let routed='';
 const server=await createBridge({probeDesktop:()=>false,port:0,runtime,command:process.execPath,workbuddyScript:script,runner:async()=>{throw Error('must not call Claude')},workbuddyRunner:async({prompt,onEvent})=>{routed=prompt;onEvent({type:'text',text:'WorkBuddy测试'});return{text:'WorkBuddy测试',model:'auto'}}});
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await rm(runtime,{recursive:true,force:true})});const base=`http://127.0.0.1:${server.address().port}`,page=await fetch(base),cookie=page.headers.get('set-cookie').split(';')[0];await page.text();const headers={Origin:base,'Content-Type':'application/json',Cookie:cookie};
 const status=await(await fetch(base+'/api/status')).json();assert.equal(status.agents.workbuddy.available,true);assert.equal(status.agents.trae.available,false);
 const response=await fetch(base+'/api/workbuddy',{method:'POST',headers,body:JSON.stringify({prompt:'审核上游方案'})});const events=(await response.text()).trim().split('\n').map(JSON.parse);assert.equal(events.at(-1).provider,'WorkBuddy');assert.equal(routed,'审核上游方案');
 const blocked=await fetch(base+'/api/trae',{method:'POST',headers,body:'{"prompt":"x"}'});assert.equal(blocked.status,503);assert.match((await blocked.json()).error,/TRAE CLI/);
});
