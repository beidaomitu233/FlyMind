import {spawn,execFile,type ChildProcess} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,dirname,basename} from 'node:path'
import type {Readable,Writable} from 'node:stream'
import {chromium,type Browser,type ConnectOverCDPTransport} from 'playwright-core'
import {NativeRenderError} from './types'
import {createCDPFrameDecoder} from './cdp-frames'

export interface HiddenBrowser {browser:Browser;pid:number;profileDirectory:string;close():Promise<void>}
/** Fixed headless shell is a Windows console executable. Playwright's own
 * launch spawn omits windowsHide; own only this process and its private CDP pipe. */
export const hiddenBrowserSpawnOptions=()=>({windowsHide:true,shell:false,stdio:['ignore','ignore','pipe','pipe','pipe'] as ['ignore','ignore','pipe','pipe','pipe']})
/** Memory containment shared by both launch paths; none of these touch render or font quality.
 * dev-shm: containers can mount a tiny /dev/shm that hard-crashes pages; fall back to /tmp.
 * caches: the throwaway profile cannot reuse them; keep scraps off disk and out of cache
 * accounting. (renderer-process-limit and js heap caps were tried and reverted: a capped
 * isolate GC-thrashes on heavy canvases and a stalled extra renderer shows up only as a
 * RENDER_TIMEOUT, with no distinguishing signal.) */
export const RENDER_BROWSER_MEMORY_ARGS=['--disable-dev-shm-usage','--disk-cache-size=1','--media-cache-size=1'] as const
const delay=(ms:number)=>new Promise<void>(resolve=>{const timer=setTimeout(resolve,ms);timer.unref()})
async function ownedTreeKill(child:ChildProcess){
 if(!child.pid||child.exitCode!==null||child.signalCode!==null)return
 if(process.platform==='win32')await new Promise<void>((resolve,reject)=>{const killer=spawn('taskkill.exe',['/pid',String(child.pid),'/T','/F'],{windowsHide:true,shell:false,stdio:'ignore',timeout:3000});killer.once('error',reject);killer.once('close',code=>code===0||child.exitCode!==null?resolve():reject(new NativeRenderError('BROWSER_CLEANUP_FAILED','无法关闭自有浏览器进程树')))})
 else child.kill('SIGKILL')
}
function processAlive(pid:number){
 try{process.kill(pid,0);return true}catch(error){return (error as NodeJS.ErrnoException)?.code!=='ESRCH'}
}
/** Capture the tree before Browser.close: on Windows a renderer/utility child
 * can occasionally survive after the root PID exits, when tree walking is no
 * longer possible. The profile is throwaway, so closing those exact leftovers
 * is required cleanup rather than a forceful shortcut. */
async function windowsDescendantPids(rootPid:number){
 if(process.platform!=='win32')return [] as number[]
 const command=`$all=Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId; $ids=@(${rootPid}); $desc=@(); do { $next=@($all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object {$_.ProcessId}); if($next.Count){ $desc += $next; $ids += $next } } while($next.Count); $desc | ConvertTo-Json -Compress`
 try{
  const {stdout}=await new Promise<{stdout:string}>((resolvePromise,reject)=>execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,timeout:3000,maxBuffer:1024*1024},(error,stdout)=>error?reject(error):resolvePromise({stdout})))
  const parsed=JSON.parse(stdout||'[]');return (Array.isArray(parsed)?parsed:[parsed]).filter(pid=>Number.isSafeInteger(pid)&&pid>0&&pid!==rootPid)
 }catch{return []}
}
async function killWindowsDescendants(pids:number[]){
 const survivors=pids.filter(processAlive)
 await Promise.all(survivors.map(pid=>new Promise<void>(resolvePromise=>{const killer=spawn('taskkill.exe',['/pid',String(pid),'/T','/F'],{windowsHide:true,shell:false,stdio:'ignore',timeout:3000});killer.once('error',()=>resolvePromise());killer.once('close',()=>resolvePromise())})))
 const deadline=Date.now()+1200
 while(Date.now()<deadline){if(!survivors.some(processAlive))return [];await delay(25)}
 return survivors.filter(processAlive)
}
export async function launchHiddenBrowser(executablePath:string):Promise<HiddenBrowser>{
 const profileDirectory=await mkdtemp(join(tmpdir(),'flymind-render-browser-'))
 let child:ChildProcess|undefined,browser:Browser|undefined,exitResolved=false,closePromise:Promise<void>|undefined
 let resolveExit!:()=>void
 const exited=new Promise<void>(resolve=>resolveExit=resolve)
 let stderr='',ended=false,notified=false
 let rejectStartup!:(error:Error)=>void
 const startupFailure=new Promise<never>((_resolve,reject)=>rejectStartup=reject)
 const notify=(reason:string)=>{if(notified)return;notified=true;transport.onclose?.(reason)}
 const queued:object[]=[]
 const transport:ConnectOverCDPTransport={send(message){const pipe=child?.stdio[3] as Writable|undefined;if(ended||!pipe||pipe.destroyed)throw new NativeRenderError('BROWSER_DISCONNECTED','浏览器私有管道已关闭');pipe.write(JSON.stringify(message)+'\0')},close(){ended=true;(child?.stdio[3] as Writable|undefined)?.destroy();(child?.stdio[4] as Readable|undefined)?.destroy();notify('Browser transport closed')},open(){for(const message of queued.splice(0))transport.onmessage?.(message)}}
 const decode=createCDPFrameDecoder(message=>{if(transport.onmessage)transport.onmessage(message);else queued.push(message)})
 async function close(){
  if(closePromise)return closePromise
  closePromise=(async()=>{
   const descendants=child?.pid?windowsDescendantPids(child.pid):Promise.resolve([] as number[])
   if(browser?.isConnected()){
    const command=browser.newBrowserCDPSession().then(session=>session.send('Browser.close')).catch(()=>{})
    await Promise.race([command,delay(1500)])
   }
   transport.close();await Promise.race([browser?.close().catch(()=>{}),delay(1500)])
   if(child?.pid&&!exitResolved){await Promise.race([exited,delay(3000)]);if(!exitResolved){await ownedTreeKill(child);await Promise.race([exited,delay(3000)])}if(!exitResolved)throw new NativeRenderError('BROWSER_CLEANUP_FAILED','自有浏览器未退出，未清理仍使用中的临时目录')}
   const leftover=await killWindowsDescendants(await descendants)
   if(leftover.length)throw new NativeRenderError('BROWSER_CLEANUP_FAILED','自有浏览器子进程未退出：'+leftover.join(','))
   if(dirname(resolve(profileDirectory))!==resolve(tmpdir())||!basename(profileDirectory).startsWith('flymind-render-browser-'))throw new NativeRenderError('BROWSER_CLEANUP_FAILED','拒绝清理非本次浏览器临时目录');await rm(profileDirectory,{recursive:true,force:true,maxRetries:5,retryDelay:100})
  })();return closePromise
 }
 try{
  child=spawn(executablePath,['--headless','--no-sandbox','--disable-background-networking','--disable-component-update','--disable-extensions','--disable-default-apps','--disable-sync','--disable-breakpad','--no-first-run','--no-default-browser-check','--enable-automation','--enable-unsafe-swiftshader','--hide-scrollbars','--mute-audio',...RENDER_BROWSER_MEMORY_ARGS,`--user-data-dir=${profileDirectory}`,'--remote-debugging-pipe','--no-startup-window'],hiddenBrowserSpawnOptions())
  child.once('error',error=>{ended=true;rejectStartup(error);notify('Browser process failed')})
  child.once('close',()=>{exitResolved=true;resolveExit();ended=true;if(!browser)rejectStartup(new NativeRenderError('BROWSER_START_FAILED','浏览器在连接前退出'));notify('Browser process exited');if(browser)void close().catch(()=>{})})
  ;(child.stdio[3] as Writable).once('error',error=>{ended=true;rejectStartup(error);notify('Browser write pipe failed')})
  ;(child.stderr as Readable).on('data',(chunk:Buffer)=>{stderr=(stderr+chunk.toString('utf8')).slice(-2000)})
  ;(child.stdio[4] as Readable).on('data',(chunk:Buffer)=>{
   try{decode(chunk)}catch(error){const message=error instanceof Error?error.message:'Invalid private CDP frame';transport.close();rejectStartup(error instanceof Error?error:new NativeRenderError('BROWSER_PROTOCOL_FAILED',message));notify(message)}
  })
  ;(child.stdio[4] as Readable).once('error',()=>{ended=true;rejectStartup(new NativeRenderError('BROWSER_PROTOCOL_FAILED','Browser pipe failed'));notify('Browser pipe failed')})
  browser=await Promise.race([chromium.connectOverCDP(transport,{timeout:15000}),startupFailure])
  browser.on('disconnected',()=>{void close().catch(()=>{})})
  if(!child.pid)throw new NativeRenderError('BROWSER_START_FAILED','未获得自有浏览器进程')
  return {browser,pid:child.pid,profileDirectory,close}
 }catch(error){await close();throw new NativeRenderError('BROWSER_START_FAILED',`${error instanceof Error?error.message:String(error)}${stderr?'；'+stderr:''}`)}
}
