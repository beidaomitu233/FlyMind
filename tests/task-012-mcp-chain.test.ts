import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readdir,readFile,rm,stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,sep,isAbsolute} from 'node:path'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {ensureNativeRuntime,requestNativeRuntimeShutdown,type NativeRuntimeConnection} from '../server/runtime-instance/client'
import {extractContent} from '../src/drawing/core/layers'
import {sampleFor} from '../src/drawing/core/samples'
import {task012AuthorityFixture,secretLeaks} from './task-012-authority-fixture'

/**
 * TASK-012 real MCP client chain: an actual @modelcontextprotocol/sdk STDIO
 * client launches the shipped server entry (server/start.mjs, the same file the
 * installed CLI uses) against an isolated data root and the contract fixture.
 * Covers pre-login denial, browser login, group/diagram/create/edit/export,
 * workbench visibility of the same IDs, logout denial on both HTTP and MCP,
 * same-process re-login recovery, and token-free Runtime logs/MCP stderr.
 */

const loginBody={phone:'13800000001',password:'fixture-password',teamId:'team-task012'}
async function browserLogin(base:string,body:unknown=loginBody){
 const response=await fetch(base+'/studio-api/local-auth/login',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)})
 return {status:response.status,text:await response.text()}
}
function mcpError(result:any):{code?:string;message?:string;status?:number}{
 try{return JSON.parse((result.content[0] as any).text).error??{}}catch{return {}}
}
async function waitRuntimeGone(base:string,timeoutMs=15000){
 const deadline=Date.now()+timeoutMs
 while(Date.now()<deadline){
  try{await fetch(base+'/studio-api/health',{signal:AbortSignal.timeout(400)})}catch{return}
  await new Promise(r=>setTimeout(r,120))
 }
 throw Error('Runtime did not exit after explicit shutdown')
}

test('MCP session survives an explicit Runtime restart with the durable login intact',async()=>{
 const root=await mkdtemp(join(tmpdir(),'flymind-task012-mcprestart-'))
 const authority=await task012AuthorityFixture()
 const dataDir=join(root,'data'),privateDir=join(root,'private')
 const childEnv={FLYMIND_CONTROL_PLANE_ORIGIN:authority.origin,FLYMIND_NATIVE_PILOT:'1',FLYMIND_DATA_DIR:dataDir,FLYMIND_PRIVATE_RUNTIME_DIR:privateDir,FLYMIND_PORT:'0'}
 const ensureEnv={...process.env,...childEnv}
 let client:Client|undefined,transport:StdioClientTransport|undefined,connection:NativeRuntimeConnection|undefined
 try{
  transport=new StdioClientTransport({command:process.execPath,args:['server/start.mjs'],cwd:resolve('.'),env:childEnv,stderr:'pipe'})
  client=new Client({name:'task012-restart-client',version:'1'})
  await client.connect(transport)
  connection=await ensureNativeRuntime({env:ensureEnv,dataRoot:dataDir,port:0,privateRuntimeRoot:privateDir})
  const base=connection.baseURL,firstInstance=connection.instanceId
  assert.equal((await browserLogin(base)).status,200)
  const group=await client.callTool({name:'create_workspace_group',arguments:{name:'TASK-012重启验收组'}})
  assert.equal(group.isError,undefined,JSON.stringify(group.content).slice(0,200))
  const groupId=(group.structuredContent as any).group.id
  // Explicit administrative stop: the shared Runtime exits; the MCP process stays alive.
  await requestNativeRuntimeShutdown(connection)
  await waitRuntimeGone(base)
  await connection.close();connection=undefined
  // The first call may surface the lost transport once; nothing is replayed automatically.
  const first=await client.callTool({name:'list_workspace_groups',arguments:{}})
  const firstCode=mcpError(first).code
  if(first.isError)assert.ok(['RUNTIME_CONNECTION_LOST','RUNTIME_UNAUTHORIZED','LOCAL_LOGIN_REQUIRED'].includes(firstCode??''),'unexpected post-restart error '+firstCode)
  assert.notEqual(firstCode,'LOCAL_LOGIN_REQUIRED','restart alone must never invalidate the durable login')
  // A retry transparently boots a fresh Runtime and the persisted device grant still authorizes.
  let retried:any
  for(let n=0;n<40;n++){
   retried=await client.callTool({name:'list_workspace_groups',arguments:{}})
   if(!retried.isError)break
   await new Promise(r=>setTimeout(r,250))
  }
  assert.equal(retried.isError,undefined,'post-restart retry must succeed without re-login: '+JSON.stringify(retried.content).slice(0,300))
  assert.ok((retried.structuredContent as any).groups.some((g:any)=>g.id===groupId),'the group created before restart is visible after it')
  // The fresh Runtime is a genuinely new instance, not a recycled process.
  const renewed=await ensureNativeRuntime({env:ensureEnv,dataRoot:dataDir,port:0,privateRuntimeRoot:privateDir})
  assert.notEqual(renewed.instanceId,firstInstance)
  assert.equal(authority.bindings().length,1,'no duplicate grant was issued across the restart')
  await renewed.close()
 }finally{
  await client?.close().catch(()=>{})
  if(connection){try{await requestNativeRuntimeShutdown(connection);await waitRuntimeGone(connection.baseURL,8000)}catch{};await connection.close().catch(()=>{})}
  else try{
   const late=await ensureNativeRuntime({env:ensureEnv,dataRoot:dataDir,port:0,privateRuntimeRoot:privateDir})
   await requestNativeRuntimeShutdown(late);await waitRuntimeGone(late.baseURL,8000);await late.close()
  }catch{}
  await authority.close()
  assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep)&&root.includes('flymind-task012-mcprestart-'))
  await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:150})
 }
})

test('real STDIO MCP client: login-gated group/diagram/edit/export chain, workbench same IDs, logout denial, re-login recovery, token-free logs',async()=>{
 const root=await mkdtemp(join(tmpdir(),'flymind-task012-mcp-'))
 const authority=await task012AuthorityFixture()
 const dataDir=join(root,'data'),privateDir=join(root,'private')
 const childEnv={FLYMIND_CONTROL_PLANE_ORIGIN:authority.origin,FLYMIND_NATIVE_PILOT:'1',FLYMIND_DATA_DIR:dataDir,FLYMIND_PRIVATE_RUNTIME_DIR:privateDir,FLYMIND_PORT:'0'}
 const ensureEnv={...process.env,...childEnv}
 let client:Client|undefined,transport:StdioClientTransport|undefined,connection:NativeRuntimeConnection|undefined
 let mcpStderr=''
 try{
  transport=new StdioClientTransport({command:process.execPath,args:['server/start.mjs'],cwd:resolve('.'),env:childEnv,stderr:'pipe'})
  transport.stderr?.on('data',chunk=>{mcpStderr+=String(chunk)})
  client=new Client({name:'task012-real-stdio-client',version:'1'})
  await client.connect(transport)
  const tools=(await client.listTools()).tools
  for(const name of ['create_workspace_group','create_diagram','patch_diagram','export_diagram','list_diagrams'])assert.ok(tools.some(t=>t.name===name),'tool '+name+' registered')

  // 1. Before any browser login the MCP main chain is explicitly denied.
  const prelogin=await client.callTool({name:'create_workspace_group',arguments:{name:'TASK-012预登录组'}})
  assert.equal(prelogin.isError,true)
  assert.equal(mcpError(prelogin).code,'LOCAL_LOGIN_REQUIRED','pre-login MCP write must be denied with the login guidance code')

  // 2. The Runtime now exists (spawned on demand); the browser-shaped login authorizes this device.
  connection=await ensureNativeRuntime({env:ensureEnv,dataRoot:dataDir,port:0,privateRuntimeRoot:privateDir})
  const base=connection.baseURL
  const login=await browserLogin(base)
  assert.equal(login.status,200,login.text.slice(0,200))
  assert.ok(!login.text.includes('fm_local_'),'login response must not contain the device grant')

  // 3. Create a workspace group through the real MCP chain.
  const group=await client.callTool({name:'create_workspace_group',arguments:{name:'TASK-012验收分组'}})
  assert.equal(group.isError,undefined,'group creation failed: '+JSON.stringify(group.content))
  const groupId=(group.structuredContent as any).group.id
  assert.ok(typeof groupId==='string'&&groupId.length>0)

  // 4. Create a flowchart in that group; the preview export must really render.
  const content={...extractContent(sampleFor('flowchart')),id:'task012-chain-diagram',title:'TASK-012验收流程'}
  const created=await client.callTool({name:'create_diagram',arguments:{content,requestId:'task012-create',workspaceGroupId:groupId}})
  assert.equal(created.isError,undefined,'diagram creation failed: '+JSON.stringify(created.content).slice(0,400))
  const createdData=created.structuredContent as any
  assert.equal(createdData.diagramId,'task012-chain-diagram')
  assert.equal(createdData.saved,true)
  assert.equal(createdData.revision,1)
  assert.equal(createdData.workspaceGroupId,groupId)
  assert.equal(createdData.exportStatus,'succeeded')
  assert.ok((created.content as any[]).some(c=>c.type==='image'&&c.mimeType==='image/png'),'inline PNG preview delivered')
  for(const format of ['png','svg','drawio','json','project.json']){
   assert.ok(isAbsolute(createdData.files[format]),format+' file path absolute')
   assert.ok((await stat(createdData.files[format])).size>0,format+' artifact non-empty')
  }
  const png=await readFile(createdData.files.png)
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a','real PNG signature')
  assert.equal(png.readUInt32BE(16),createdData.width);assert.equal(png.readUInt32BE(20),createdData.height)

  // 5. Edit the same diagram through MCP and re-export the new revision.
  const nodeId=content.nodes.find(n=>n.kind==='task')!.id
  const patched=await client.callTool({name:'patch_diagram',arguments:{id:content.id,expectedRevision:1,requestId:'task012-patch',editIntent:'wording',operations:[{op:'update_node',id:nodeId,changes:{label:'验收修改后的节点'}}]}})
  assert.equal(patched.isError,undefined,'patch failed: '+JSON.stringify(patched.content).slice(0,400))
  const patchedData=patched.structuredContent as any
  assert.equal(patchedData.revision,2)
  assert.equal(patchedData.content.nodes.find((n:any)=>n.id===nodeId).label,'验收修改后的节点')
  const exported=await client.callTool({name:'export_diagram',arguments:{id:content.id,requestId:'task012-export',expectedRevision:2}})
  assert.equal(exported.isError,undefined,'export failed: '+JSON.stringify(exported.content).slice(0,400))
  const exportData=exported.structuredContent as any
  assert.equal(exportData.exportStatus,'succeeded')
  assert.equal(exportData.revision,2)
  assert.ok(isAbsolute(exportData.files.png))

  // 6. The workbench API surface (same endpoints the browser uses) sees identical IDs.
  const boot=await fetch(base+'/studio-api/session',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:'{}'})
  assert.equal(boot.status,200)
  const cookie=(boot.headers.get('set-cookie')??'').split(';')[0]
  const browserGet=async(path:string)=>{
   const response=await fetch(base+path,{headers:{Cookie:cookie}})
   return {status:response.status,body:await response.json()}
  }
  const groups=await browserGet('/studio-api/native/groups')
  assert.equal(groups.status,200)
  assert.ok(groups.body.groups.some((g:any)=>g.id===groupId&&g.name==='TASK-012验收分组'),'workbench group list shows the MCP-created group id')
  const records=await browserGet('/studio-api/native/records')
  assert.equal(records.status,200)
  const record=records.body.find((r:any)=>(r.content?.id??r.document?.content?.id)==='task012-chain-diagram')
  assert.ok(record,'workbench records show the MCP-created diagram id')
  assert.equal(record.workspaceGroupId,groupId,'workbench shows the same group membership')
  assert.equal(record.revision,2,'workbench shows the post-edit revision')
  const editor=await browserGet('/studio-api/native/diagrams/task012-chain-diagram')
  assert.equal(editor.status,200)
  assert.ok(editor.body.document.content.nodes.some((n:any)=>n.label==='验收修改后的节点'),'workbench reads back the MCP edit')
  assert.equal(new URL(exportData.editorUrl).origin,base,'MCP editorUrl targets the same runtime origin the workbench uses')
  assert.ok(exportData.editorUrl.includes(encodeURIComponent('task012-chain-diagram')),'MCP editorUrl carries the same diagram id')

  // 7. Logout: both the browser-facing HTTP API and the MCP main chain deny.
  const sqliteBefore=await stat(join(dataDir,'flymind.sqlite'))
  const logout=await fetch(base+'/studio-api/local-auth/logout',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:'{}'})
  assert.equal(logout.status,200)
  const httpDenied=await browserGet('/studio-api/native/workspace')
  assert.equal(httpDenied.status,401)
  const writeDenied=await fetch(base+'/studio-api/native/groups',{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie,Origin:base},body:JSON.stringify({name:'must-not-write'})})
  assert.equal(writeDenied.status,401)
  const mcpDenied=await client.callTool({name:'list_diagrams',arguments:{}})
  assert.equal(mcpDenied.isError,true)
  assert.equal(mcpError(mcpDenied).code,'LOCAL_LOGIN_REQUIRED','logout must deny the MCP main chain with login guidance')
  const mcpWriteDenied=await client.callTool({name:'patch_diagram',arguments:{id:content.id,expectedRevision:2,requestId:'task012-denied',editIntent:'wording',operations:[{op:'set_title',title:'不应写入'}]}})
  assert.equal(mcpWriteDenied.isError,true)
  assert.equal(mcpError(mcpWriteDenied).code,'LOCAL_LOGIN_REQUIRED')
  assert.equal((await stat(join(dataDir,'flymind.sqlite'))).size,sqliteBefore.size,'no write after logout')
  const afterDenied=await client.callTool({name:'get_diagram',arguments:{id:content.id}})
  assert.equal(mcpError(afterDenied).code,'LOCAL_LOGIN_REQUIRED')

  // 8. Same-account re-login revives the same long-lived MCP process without restart.
  assert.equal((await browserLogin(base)).status,200)
  const revived=await client.callTool({name:'list_diagrams',arguments:{}})
  assert.equal(revived.isError,undefined,'same MCP process must recover after re-login: '+JSON.stringify(revived.content).slice(0,300))
  assert.ok((revived.structuredContent as any).diagrams.some((d:any)=>d.diagramId==='task012-chain-diagram'))
  const reread=await client.callTool({name:'get_diagram',arguments:{id:content.id}})
  assert.equal((reread.structuredContent as any).content.nodes.find((n:any)=>n.id===nodeId).label,'验收修改后的节点','denied patch never wrote; original edit intact')

  // 9. No bearer secret appears in runtime logs or MCP stderr.
  await client.close();client=undefined
  await requestNativeRuntimeShutdown(connection)
  await waitRuntimeGone(base)
  const logSources:Record<string,string>={mcpStderr}
  for(const file of (await readdir(privateDir)).filter(f=>f.endsWith('.log')))logSources['runtime-log:'+file]=await readFile(join(privateDir,file),'utf8')
  const leaks=secretLeaks(logSources,authority.issuedSecrets())
  assert.deepEqual(leaks,[])
  // Runtime session tokens must not leak either.
  for(const file of (await readdir(privateDir)).filter(f=>f.endsWith('.json'))){try{const credential=JSON.parse(await readFile(join(privateDir,file),'utf8'));if(typeof credential.sessionToken==='string')for(const [label,text] of Object.entries(logSources))assert.ok(!text.includes(credential.sessionToken),label+' must not contain the runtime session token')}catch{}}
 }finally{
  await client?.close().catch(()=>{})
  if(connection){
   try{await requestNativeRuntimeShutdown(connection);await waitRuntimeGone(connection.baseURL,8000)}catch{}
   await connection.close().catch(()=>{})
  }
  await authority.close()
  assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep)&&root.includes('flymind-task012-mcp-'))
  await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:150})
 }
})
