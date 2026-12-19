import {execFile,spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {linuxDesktopReady,runLinuxDesktop} from './desktop_linux.mjs'
const windows=process.platform==='win32'
const program=windows?'powershell.exe':'/usr/bin/swift'
const script=fileURLToPath(new URL(windows?'./desktop.ps1':'./desktop.swift',import.meta.url))
const args=windows?['-NoProfile','-STA','-File',script]:[script]
export function probeDesktopDetail(){
 if(process.platform==='linux')return linuxDesktopReady()?{ok:true,reason:''}:{ok:false,reason:'未检测到可调试的 TRAE（Linux 需带调试端口启动：运行 启动工作台.sh，或手动 `trae --remote-debugging-port=9222` 重启 TRAE 后打开聊天面板）'}
 if(!windows&&process.platform!=='darwin')return {ok:false,reason:'当前系统暂不支持 TRAE 桌面自动化'}
 const r=spawnSync(program,[...args,windows?'-Probe':'--probe'],{encoding:'utf8',timeout:15000})
 if(r.stdout?.trim()==='ready')return {ok:true,reason:''}
 const msg=(r.stderr||'').trim().split('\n').filter(Boolean).pop()||r.error?.message||'TRAE 桌面未就绪'
 return {ok:false,reason:msg}
}
export function desktopReady(){
 return probeDesktopDetail().ok
}
let active=false
export async function runDesktop(options){
 if(process.platform==='linux')return runLinuxDesktop(options)
 const {prompt,signal,timeoutMs=180000}=options
 if(active)throw Object.assign(Error('TRAE 桌面正在处理另一任务'),{code:'desktop_busy'})
 active=true
 try{
 const id=randomUUID(),begin='BEGIN-'+id,end='END-'+id
 const task=prompt+'\n\n仅进行文字分析，无需工具。第一行输出 BEGIN- 紧接编号，最后一行输出 END- 紧接同一编号。正文放在两行之间。编号：'+id
 const text=await new Promise((resolve,reject)=>{
 const child=execFile(program,args,{signal,timeout:timeoutMs,maxBuffer:4*1024*1024,windowsHide:true},(err,out,stderr)=>{
 if(err)return reject(Object.assign(Error(err.killed?'TRAE 桌面任务超时':signal?.aborted?'已停止等待 TRAE':stderr.trim().slice(-300)||'TRAE 桌面执行失败'),{code:'desktop_error'}))
 resolve(out.trim())
 })
 child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({prompt:task,begin,end}))
 })
 return {text,model:'TRAE 桌面'}
 }finally{active=false}
}
