import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,type ChildProcess} from 'node:child_process'
import {mkdtemp,readdir,readFile,rm,stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,sep} from 'node:path'
import {task012AuthorityFixture,secretLeaks,type Task012AuthorityControls} from './task-012-authority-fixture'

/**
 * TASK-012 lifecycle evidence: real Runtime child processes (source entry, same
 * assembly as server/start.mjs) plus a stateful control-plane contract fixture.
 * Covers login persistence across Runtime restart, durable logout across
 * processes, grant/session expiry with re-login, and token-free diagnostics.
 * Browser-facing requests use the same cookie bootstrap as the workbench.
 * The fixture is not the Java control plane; see docs/validation/task-012-install-login.md.
 */

interface RunningRuntime {
 child:ChildProcess
 baseURL():Promise<string>
 stderr():string
 stop():Promise<void>
 exited:Promise<number|null>
}

async function bootRuntime(root:string,authority:Task012AuthorityControls):Promise<RunningRuntime>{
 const env={...process.env,FLYMIND_CONTROL_PLANE_ORIGIN:authority.origin,FLYMIND_NATIVE_PILOT:'1',FLYMIND_DATA_DIR:join(root,'data'),FLYMIND_PRIVATE_RUNTIME_DIR:join(root,'private'),FLYMIND_PORT:'0'}
 const child=spawn(process.execPath,['--import','tsx','server/runtime.ts'],{cwd:resolve('.'),env,windowsHide:true,stdio:['ignore','ignore','pipe','ipc']})
 let stderr='';child.stderr!.on('data',b=>{stderr+=String(b)})
 const exited=new Promise<number|null>(r=>child.once('exit',r))
 await new Promise<void>((yes,no)=>{const timer=setTimeout(()=>no(Error('Runtime readiness timeout: '+stderr)),30000);child.once('error',no);child.once('exit',code=>{clearTimeout(timer);no(Error('Runtime exited early '+code+': '+stderr))});child.on('message',(m:any)=>{if(m?.type==='flymind-runtime-ready'){clearTimeout(timer);yes()}})})
 return {
  child,
  async baseURL(){
   const dir=join(root,'private')
   for(let n=0;n<100;n++){
    const file=(await readdir(dir).catch(()=>[] as string[])).find(f=>f.endsWith('.json')&&!f.includes('local-auth'))
    if(file){const credential=JSON.parse(await readFile(join(dir,file),'utf8'));if(typeof credential.port==='number')return 'http://127.0.0.1:'+credential.port}
    await new Promise(r=>setTimeout(r,50))
   }
   throw Error('runtime credential file missing')
  },
  stderr:()=>stderr,
  async stop(){
   if(child.exitCode!==null)return
   child.send({type:'flymind-test-shutdown'})
   const closed=await Promise.race([exited.then(()=>true),new Promise<false>(r=>setTimeout(()=>r(false),10000))])
   if(!closed){child.kill();await exited;throw Error('Runtime did not gracefully stop')}
  },
  exited
 }
}
const loginBody={phone:'13800000001',password:'fixture-password',teamId:'team-task012'}
/** Browser-shaped client: same-origin session cookie bootstrap, then cookie requests. */
async function browserSession(base:string){
 const boot=await fetch(base+'/studio-api/session',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:'{}'})
 assert.equal(boot.status,200,'session bootstrap')
 const cookie=(boot.headers.get('set-cookie')??'').split(';')[0]
 assert.ok(cookie.includes('='),'session cookie issued')
 async function call(path:string,init:RequestInit={}){
  const headers=new Headers(init.headers)
  headers.set('Cookie',cookie)
  if(init.method&&!['GET','HEAD'].includes(init.method))headers.set('Origin',base)
  const response=await fetch(base+path,{...init,headers})
  const text=await response.text()
  let body:any;try{body=JSON.parse(text)}catch{}
  return {status:response.status,code:typeof body?.code==='string'?body.code:'',body,text}
 }
 const json=(body:unknown)=>({headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
 return {
  cookie,call,
  login:(body:unknown=loginBody)=>call('/studio-api/local-auth/login',{method:'POST',...json(body)}),
  logout:()=>call('/studio-api/local-auth/logout',{method:'POST',...json({})}),
  workspace:()=>call('/studio-api/native/workspace'),
  status:()=>call('/studio-api/local-auth/status')
 }
}
async function cleanupRoot(root:string,marker:string){
 assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep)&&root.includes(marker))
 await rm(root,{recursive:true,force:true,maxRetries:8,retryDelay:100})
}

test('login persists across real Runtime restart, logout is durable across processes, re-login recovers',async()=>{
 const root=await mkdtemp(join(tmpdir(),'flymind-task012-restart-'))
 const authority=await task012AuthorityFixture()
 let first:RunningRuntime|undefined,second:RunningRuntime|undefined,third:RunningRuntime|undefined
 try{
  first=await bootRuntime(root,authority)
  const baseA=await first.baseURL(),clientA=await browserSession(baseA)
  // A fresh workspace denies read access before any login and never contacts the authority.
  const before=await clientA.workspace();assert.equal(before.status,401);assert.equal(before.code,'LOCAL_LOGIN_REQUIRED');assert.equal(authority.introspectionCount(),0)
  assert.equal((await clientA.login()).status,200)
  assert.equal((await clientA.workspace()).status,200)
  const firstBinding=authority.bindings()[0];assert.ok(firstBinding);assert.equal(firstBinding.revoked,false)
  await first.stop()
  // Restart: a new Runtime process reloads the durable credential; no re-login needed.
  second=await bootRuntime(root,authority)
  const baseB=await second.baseURL(),clientB=await browserSession(baseB)
  assert.equal((await clientB.workspace()).status,200)
  const rotated=authority.bindings();assert.equal(rotated.length,1,'restart must reuse the persisted device binding, not re-grant')
  assert.equal(rotated[0].deviceId,firstBinding.deviceId)
  // Logout in this process is durable: the private store drops the credential before remote revoke.
  const out=await clientB.logout();assert.equal(out.status,200);assert.equal(out.body.remoteRevoked,true)
  const denied=await clientB.workspace();assert.equal(denied.status,401);assert.equal(denied.code,'LOCAL_LOGIN_REQUIRED')
  const stateFile=join(root,'private','local-auth',(await readdir(join(root,'private','local-auth')))[0]??'missing','state.json')
  assert.equal(JSON.parse(await readFile(stateFile,'utf8')).credential,undefined)
  await second.stop()
  // A later process stays denied; the durable logout survives restarts.
  third=await bootRuntime(root,authority)
  const baseC=await third.baseURL(),clientC=await browserSession(baseC)
  assert.equal((await clientC.workspace()).status,401)
  // Same-account re-login recovers access and rotates a fresh grant server-side.
  assert.equal((await clientC.login()).status,200)
  assert.equal((await clientC.workspace()).status,200)
  assert.equal(authority.bindings().length,2)
  assert.equal(authority.bindings()[0].revoked,true,'logout revoked the first grant')
  assert.equal(authority.bindings()[1].revoked,false)
  // Diagnostics must never contain any bearer secret issued during the lifecycle.
  const leaks=secretLeaks({firstStderr:first.stderr(),secondStderr:second.stderr(),thirdStderr:third.stderr()},authority.issuedSecrets())
  assert.deepEqual(leaks,[])
 }finally{
  await first?.stop().catch(()=>{});await second?.stop().catch(()=>{});await third?.stop().catch(()=>{})
  await authority.close()
  await cleanupRoot(root,'flymind-task012-restart-')
 }
})

test('expired device grant denies without writes; same-account re-login rotates grant and recovers',async()=>{
 const root=await mkdtemp(join(tmpdir(),'flymind-task012-expiry-'))
 const authority=await task012AuthorityFixture({grantTtlMs:2000})
 let runtime:RunningRuntime|undefined
 try{
  runtime=await bootRuntime(root,authority)
  const base=await runtime.baseURL(),client=await browserSession(base)
  assert.equal((await client.login()).status,200)
  assert.equal((await client.workspace()).status,200)
  const sqliteBefore=await stat(join(root,'data','flymind.sqlite'))
  // Local credential expiry is enforced without offline grace.
  await new Promise(r=>setTimeout(r,2400))
  const expired=await client.workspace();assert.equal(expired.status,401);assert.equal(expired.code,'LOCAL_LOGIN_REQUIRED')
  assert.equal((await client.status()).body.loginRequired,true)
  const writeDenied=await client.call('/studio-api/native/groups',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'must-not-write'})})
  assert.equal(writeDenied.status,401)
  assert.equal((await stat(join(root,'data','flymind.sqlite'))).size,sqliteBefore.size,'expired credential must not write')
  // Same account re-login succeeds and rotates the grant server-side.
  assert.equal((await client.login()).status,200)
  assert.equal((await client.workspace()).status,200)
  const groups=await client.call('/studio-api/native/groups')
  assert.equal(groups.status,200);assert.deepEqual(groups.body,{groups:[]},'the denied write must not have created any group')
  assert.equal(authority.bindings().length,2)
  assert.equal(authority.bindings()[0].revoked,true,'unique binding_key rotation revokes the expired grant')
  const leaks=secretLeaks({stderr:runtime.stderr()},authority.issuedSecrets())
  assert.deepEqual(leaks,[])
 }finally{
  await runtime?.stop().catch(()=>{})
  await authority.close()
  await cleanupRoot(root,'flymind-task012-expiry-')
 }
})

test('parent application session expiry invalidates the grant server-side until re-login',async()=>{
 const root=await mkdtemp(join(tmpdir(),'flymind-task012-parent-'))
 const authority=await task012AuthorityFixture({sessionTtlMs:2000,grantTtlMs:10*60*1000})
 let runtime:RunningRuntime|undefined
 try{
  runtime=await bootRuntime(root,authority)
  const base=await runtime.baseURL(),client=await browserSession(base)
  assert.equal((await client.login()).status,200)
  assert.equal((await client.workspace()).status,200)
  // The local grant itself is unexpired, but the documented parent-session cascade denies it.
  await new Promise(r=>setTimeout(r,2400))
  const cascaded=await client.workspace();assert.equal(cascaded.status,401);assert.equal(cascaded.code,'LOCAL_LOGIN_REQUIRED')
  assert.ok(authority.introspectionCount()>0,'denial must come from real server-side introspection, not local expiry')
  assert.equal((await client.login()).status,200)
  assert.equal((await client.workspace()).status,200)
  const leaks=secretLeaks({stderr:runtime.stderr()},authority.issuedSecrets())
  assert.deepEqual(leaks,[])
 }finally{
  await runtime?.stop().catch(()=>{})
  await authority.close()
  await cleanupRoot(root,'flymind-task012-parent-')
 }
})

test('authority outage fails closed with 503 and recovers without re-login; wrong password never opens access',async()=>{
 const root=await mkdtemp(join(tmpdir(),'flymind-task012-outage-'))
 const authority=await task012AuthorityFixture()
 let runtime:RunningRuntime|undefined
 try{
  runtime=await bootRuntime(root,authority)
  const base=await runtime.baseURL(),client=await browserSession(base)
  assert.equal((await client.login()).status,200)
  assert.equal((await client.workspace()).status,200)
  authority.setAvailable(false)
  const down=await client.workspace();assert.equal(down.status,503);assert.equal(down.code,'LOCAL_AUTH_UNAVAILABLE')
  authority.setAvailable(true)
  assert.equal((await client.workspace()).status,200,'the same persisted grant resumes once the authority recovers')
  // Error payloads never echo bearer material.
  const out=await client.logout()
  assert.equal(out.status,200)
  const denial=await client.workspace()
  assert.equal(denial.status,401)
  for(const secret of authority.issuedSecrets())assert.ok(!denial.text.includes(secret),'denial response must not contain bearer material')
  assert.equal((await client.login({phone:'13800000001',password:'wrong-password',teamId:'team-task012'})).status,401,'wrong password is rejected by the authority')
  assert.equal((await client.workspace()).status,401,'failed login must not reopen access')
  assert.deepEqual(secretLeaks({stderr:runtime.stderr()},authority.issuedSecrets()),[])
 }finally{
  await runtime?.stop().catch(()=>{})
  await authority.close()
  await cleanupRoot(root,'flymind-task012-outage-')
 }
})
