// TASK-012 clean-install probe: verifies the delivered tarball on a fresh,
// isolated Windows user layout — npm install, flymind setup (real pinned
// downloads), flymind doctor, then the real STDIO MCP chain launched from the
// installed package: browser login → group → diagram → edit → export → logout
// denial. Evidence: output/playwright/task-012/install-report.json.
// The control plane is the documented contract fixture, not the Java service.
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtemp,mkdir,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,sep,isAbsolute,dirname} from 'node:path'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {task012AuthorityFixture,secretLeaks} from '../../tests/task-012-authority-fixture.ts'
import {extractContent} from '../../src/drawing/core/layers.ts'
import {sampleFor} from '../../src/drawing/core/samples.ts'

const output=resolve(process.env.TASK012_OUTPUT??'output/playwright/task-012')
const report={startedAt:new Date().toISOString(),scope:'isolated temp install of the delivered tarball; contract-fixture authority, not the Java control plane',steps:[],errors:[]}
const step=(name,details)=>{report.steps.push({name,at:new Date().toISOString(),...details});console.log('STEP',name,JSON.stringify(details??{}))}
const tarball=resolve(process.env.TASK012_TARBALL??'output/delivery/TASK-007/flymind-drawing-studio-1.0.0.tgz')
const sums=resolve(process.env.TASK012_SUMS??'output/delivery/TASK-007/SHA256SUMS.txt')
const root=await mkdtemp(join(tmpdir(),'flymind-task012-install-'))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
let authority,client,transport,mcpStderr=''
async function run(file,args,{timeoutMs=10*60*1000,...options}={}){
 return await new Promise((yes,no)=>{
  const child=spawn(file,args,{windowsHide:true,shell:false,stdio:['ignore','pipe','pipe'],...options})
  let out='',err='';child.stdout.on('data',b=>out+=b);child.stderr.on('data',b=>err+=b)
  const timer=setTimeout(()=>{child.kill();no(Error('command timeout: '+file+' '+args.join(' ')))},timeoutMs)
  child.once('error',e=>{clearTimeout(timer);no(e)});child.once('close',code=>{clearTimeout(timer);yes({code,out,err})})
 })
}
try{
 await mkdir(output,{recursive:true})
 // 1. Verify the delivery artifact against its published digest before using it.
 const bytes=await readFile(tarball),digest=sha(bytes)
 const inventory=(await readFile(sums,'utf8')).split(/\r?\n/).find(line=>line.endsWith(' flymind-drawing-studio-1.0.0.tgz'))
 assert.ok(inventory,'SHA256SUMS entry for tarball')
 assert.equal(inventory.split(/\s+/)[0],digest,'tarball digest matches delivery inventory')
 step('artifact-digest-verified',{bytes:bytes.length,sha256:digest})

 // 2. Real npm install of the tarball into a fresh prefix (resolves production deps).
 // The standard user flow uses ONE consistent node: the one PATH resolves, because
 // npm lifecycle scripts and the flymind shim both resolve `node` through PATH.
 const where=await run('where.exe',['node'],{timeoutMs:10000})
 const userNode=where.out.split(/\r?\n/).map(l=>l.trim()).find(l=>l.endsWith('node.exe'))
 assert.ok(userNode,'PATH-resolved node exists (the node a real user install/run would use)')
 const nodeVersion=await run(userNode,['--version'],{timeoutMs:10000})
 const npmCli=join(dirname(userNode),'node_modules','npm','bin','npm-cli.js')
 assert.ok((await stat(npmCli)).isFile(),'npm-cli.js next to the user node')
 const prefix=join(root,'install')
 const install=await run(userNode,[npmCli,'install','--prefix',prefix,'--no-audit','--no-fund','--loglevel=error',tarball],{env:process.env})
 assert.equal(install.code,0,'npm install failed: '+install.err.slice(-800))
 const packageRoot=join(prefix,'node_modules','flymind-drawing-studio')
 assert.ok((await stat(join(packageRoot,'bin','flymind.mjs'))).isFile(),'installed CLI entry exists')
 assert.ok((await stat(join(packageRoot,'lib','server','runtime.js'))).isFile(),'installed compiled runtime exists')
 assert.ok((await stat(join(packageRoot,'dist','index.html'))).isFile(),'installed web bundle exists')
 const shim=join(prefix,'node_modules','.bin','flymind.cmd')
 assert.ok((await stat(shim)).isFile(),'npm .bin shim exists')
 step('npm-install-ok',{prefix,userNode,nodeVersion:nodeVersion.out.trim()})

 // 2b. Native ABI reality check: the fresh install loads under the install-time
 // node, and the repo CLI diagnostic reports a clean NATIVE_NODE_MISMATCH under
 // a different node major instead of opaque runtime failures. The shipped 1.0.0
 // tarball predates that diagnostic; it is verified here against the repo bin.
 const childProbe=resolve('scripts/probes/task-012-native-check-child.mjs')
 const sameNode=await run(userNode,[childProbe,packageRoot],{timeoutMs:15000})
 assert.equal(sameNode.code,0,'native module must load under the install-time node: '+sameNode.out+sameNode.err)
 assert.ok(sameNode.out.includes('NATIVE_OK'))
 const otherNode=join(process.env.LOCALAPPDATA??'','nvm','v20.19.6','node.exe')
 const otherMajor=(await run(otherNode,['--version'],{timeoutMs:10000}).catch(()=>({out:''}))).out.trim().split('.')[0]
 const userMajor=nodeVersion.out.trim().split('.')[0]
 if(otherMajor&&otherMajor!==userMajor){
  const mismatched=await run(otherNode,[childProbe,packageRoot],{timeoutMs:15000})
  assert.equal(mismatched.code,3,'mismatched node major must fail the diagnostic')
  assert.ok(mismatched.out.startsWith('NATIVE_NODE_MISMATCH'),'mismatch diagnostic names the cause: '+mismatched.out)
  step('native-abi-diagnostic-verified',{installNode:nodeVersion.out.trim(),mismatchNode:otherMajor,diagnostic:'NATIVE_NODE_MISMATCH',note:'diagnostic lives in repo bin/, shipped 1.0.0 tarball predates it'})
 }else step('native-abi-diagnostic-verified',{skipped:'no second node major available',installNode:nodeVersion.out.trim()})

 // 3. First-run setup in an isolated user-scope resources directory: real pinned downloads.
 const resourcesDir=join(root,'user-resources'),dataDir=join(root,'user-data'),privateDir=join(root,'user-private')
 const installEnv={...process.env,FLYMIND_RESOURCES_DIR:resourcesDir,FLYMIND_DATA_DIR:dataDir,FLYMIND_PRIVATE_RUNTIME_DIR:privateDir,FLYMIND_PORT:'0'}
 const setup=await run(userNode,[join(packageRoot,'bin','flymind.mjs'),'setup'],{env:installEnv})
 assert.equal(setup.code,0,'flymind setup failed: '+setup.err.slice(-1200))
 // The CLI deliberately forwards installer output to stderr only, so an MCP
 // transport on stdout can never be corrupted. Parse the trailing JSON object.
 const parseTrailingJson=text=>{
  for(let at=text.length;at>0;at--){
   if(text[at-1]!=='{')continue
   try{return JSON.parse(text.slice(at-1).trim())}catch{}
  }
  throw Error('no JSON object in setup output')
 }
 const setupResult=parseTrailingJson(setup.err)
 assert.equal(setupResult.ok,true)
 assert.equal(setup.out.trim(),'','installer never writes to stdout (MCP transport safety)')
 // Stronger than console output: verify the pinned resources really landed on disk.
 assert.ok((await stat(join(resourcesDir,'drawio','vendor'))).isDirectory(),'drawio vendor extracted')
 assert.ok((await stat(join(resourcesDir,'fonts','NotoSansCJKsc-Regular.otf'))).isFile(),'pinned font installed')
 assert.ok((await readdir(join(resourcesDir,'browsers'))).some(d=>d.startsWith('chromium_headless_shell')),'chromium headless shell installed')
 step('setup-ok',{components:setupResult.components,note:'real pinned downloads into isolated user resources, verified on disk'})

 // 4. doctor passes and reports the isolated roots. It runs before any control-plane login.
 const doctor=await run(userNode,[join(packageRoot,'bin','flymind.mjs'),'doctor'],{env:installEnv})
 assert.equal(doctor.code,0,'flymind doctor failed: '+doctor.err.slice(-800))
 const diagnosis=JSON.parse(doctor.err)
 assert.equal(diagnosis.ok,true)
 assert.ok((await stat(diagnosis.browser)).isFile(),'doctor-reported browser exists')
 step('doctor-ok',{browser:diagnosis.browser.split(sep).slice(-2).join('/')})

 // 5. The real MCP chain from the installed package. A login is required first.
 authority=await task012AuthorityFixture()
 const mcpEnv={...installEnv,FLYMIND_CONTROL_PLANE_ORIGIN:authority.origin}
 // The user-facing command: npm shim → node bin/flymind.mjs mcp. The shim is a cmd
 // wrapper; verify it resolves, then launch the exact target it invokes over STDIO.
 const version=spawnSync(userNode,[join(packageRoot,'bin','flymind.mjs'),'--version'],{env:mcpEnv,encoding:'utf8',windowsHide:true,shell:false,timeout:15000})
 assert.equal(version.status,0);assert.equal(version.stdout.trim(),'1.0.0')
 transport=new StdioClientTransport({command:userNode,args:[join(packageRoot,'bin','flymind.mjs'),'mcp'],cwd:root,env:Object.fromEntries(Object.entries(mcpEnv).filter(([,v])=>typeof v==='string')),stderr:'pipe'})
 transport.stderr?.on('data',chunk=>{mcpStderr+=String(chunk)})
 client=new Client({name:'task012-install-probe',version:'1'})
 await client.connect(transport)
 step('mcp-connected',{entry:'bin/flymind.mjs mcp inside installed package'})

 const mcpError=result=>{try{return JSON.parse(result.content[0].text).error??{}}catch{return {}}}
 const denied=await client.callTool({name:'list_diagrams',arguments:{}})
 assert.equal(denied.isError,true);assert.equal(mcpError(denied).code,'LOCAL_LOGIN_REQUIRED')
 step('prelogin-mcp-denied',{code:mcpError(denied).code})

 // Browser-shaped login against the runtime the installed MCP process launched.
 let base
 for(let n=0;n<200&&!base;n++){
  const file=(await readdir(privateDir).catch(()=>[])).find(f=>f.endsWith('.json')&&!f.includes('local-auth'))
  if(file){const credential=JSON.parse(await readFile(join(privateDir,file),'utf8'));if(typeof credential.port==='number')base='http://127.0.0.1:'+credential.port}
  if(!base)await new Promise(r=>setTimeout(r,100))
 }
 assert.ok(base,'runtime credential port discovered')
 const login=await fetch(base+'/studio-api/local-auth/login',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({phone:'13800000001',password:'fixture-password',teamId:'team-task012'})})
 assert.equal(login.status,200,'browser login: '+(await login.text()).slice(0,200))
 step('browser-login-ok',{})

 const group=await client.callTool({name:'create_workspace_group',arguments:{name:'TASK-012安装验收分组'}})
 assert.equal(group.isError,undefined,'group: '+JSON.stringify(group.content).slice(0,300))
 const groupId=group.structuredContent.group.id
 // Content the platform itself ships as a valid sample; only identity is test-specific.
 const flow={...extractContent(sampleFor('flowchart')),id:'task012-install-diagram',title:'安装验收流程'}
 const created=await client.callTool({name:'create_diagram',arguments:{content:flow,requestId:'task012-install-create',workspaceGroupId:groupId}})
 assert.equal(created.isError,undefined,'create: '+JSON.stringify(created.content).slice(0,400))
 const createdData=created.structuredContent
 assert.equal(createdData.saved,true);assert.equal(createdData.exportStatus,'succeeded');assert.equal(createdData.workspaceGroupId,groupId)
 for(const format of ['png','svg','drawio','json','project.json'])assert.ok(isAbsolute(createdData.files[format])&&(await stat(createdData.files[format])).size>0,format+' artifact exists')
 const png=await readFile(createdData.files.png);assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
 step('create-export-ok',{diagramId:createdData.diagramId,revision:createdData.revision,width:createdData.width,height:createdData.height})

 const targetNode=flow.nodes.find(n=>n.kind==='task').id
 const patched=await client.callTool({name:'patch_diagram',arguments:{id:createdData.diagramId,expectedRevision:1,requestId:'task012-install-patch',editIntent:'wording',operations:[{op:'update_node',id:targetNode,changes:{label:'审核材料并登记'}}]}})
 assert.equal(patched.isError,undefined,'patch: '+JSON.stringify(patched.content).slice(0,300))
 assert.equal(patched.structuredContent.revision,2)
 step('patch-ok',{revision:2})

 // Workbench API sees the same IDs.
 const boot=await fetch(base+'/studio-api/session',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:'{}'})
 const cookie=(boot.headers.get('set-cookie')??'').split(';')[0]
 const records=await (await fetch(base+'/studio-api/native/records',{headers:{Cookie:cookie}})).json()
 assert.ok(records.some(r=>(r.content?.id??r.document?.content?.id)===createdData.diagramId),'workbench records include the same diagram id')
 step('workbench-same-id',{diagramId:createdData.diagramId,groupId})

 // Logout denies the installed MCP main chain; re-login revives it.
 assert.equal((await fetch(base+'/studio-api/local-auth/logout',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:'{}'})).status,200)
 const after=await client.callTool({name:'list_diagrams',arguments:{}})
 assert.equal(after.isError,true);assert.equal(mcpError(after).code,'LOCAL_LOGIN_REQUIRED')
 step('logout-denies-mcp',{code:mcpError(after).code})
 assert.equal((await fetch(base+'/studio-api/local-auth/login',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({phone:'13800000001',password:'fixture-password',teamId:'team-task012'})})).status,200)
 const revived=await client.callTool({name:'get_diagram',arguments:{id:createdData.diagramId}})
 assert.equal(revived.isError,undefined)
 assert.equal(revived.structuredContent.content.nodes.find(n=>n.id===targetNode).label,'审核材料并登记')
 step('relogin-revives-mcp',{})

 await client.close();client=undefined
 // Scan MCP stderr and installed runtime logs for any bearer secret.
 const logSources={mcpStderr}
 for(const file of (await readdir(privateDir)).filter(f=>f.endsWith('.log')))logSources['log:'+file]=await readFile(join(privateDir,file),'utf8')
 const leaks=secretLeaks(logSources,authority.issuedSecrets())
 assert.deepEqual(leaks,[])
 step('no-token-in-logs',{artifacts:Object.keys(logSources).length})
 report.ok=true
}catch(error){report.error=error.stack??String(error);process.exitCode=1}
finally{
 await client?.close().catch(()=>{})
 await authority?.close().catch(()=>{})
 // Stop the installed runtime if it is still alive: the MCP exit does not kill the shared runtime.
 try{
  const file=(await readdir(join(root,'user-private')).catch(()=>[])).find(f=>f.endsWith('.json')&&!f.includes('local-auth'))
  if(file){
   const credential=JSON.parse(await readFile(join(root,'user-private',file),'utf8'))
   const base='http://127.0.0.1:'+credential.port
   const response=await fetch(base+'/studio-api/runtime/shutdown',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+credential.sessionToken,'X-FlyMind-DataRoot-Id':credential.dataRootId},body:JSON.stringify({instanceId:credential.instanceId,dataRootId:credential.dataRootId})}).catch(()=>undefined)
   if(response)report.runtimeShutdown=response.status
   const deadline=Date.now()+10000
   while(Date.now()<deadline){try{await fetch(base+'/studio-api/health',{signal:AbortSignal.timeout(300)})}catch{break}await new Promise(r=>setTimeout(r,120))}
  }
 }catch(error){report.shutdownError=String(error)}
 report.finishedAt=new Date().toISOString()
 await writeFile(join(output,'install-report.json'),JSON.stringify(report,null,2))
 console.log(JSON.stringify({ok:report.ok,steps:report.steps.map(s=>s.name),error:report.error?.slice(0,300)}))
 // Temp install tree is large; only clean it on success so failures stay inspectable.
 if(report.ok){assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep)&&root.includes('flymind-task012-install-'));await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
 else console.error('evidence retained at',root)
}
