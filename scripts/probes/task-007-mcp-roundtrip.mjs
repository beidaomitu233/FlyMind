// TASK-007 packaged-trial roundtrip: real STDIO MCP from the package root,
// real browser editing the same isolated native workspace, then MCP reads and
// patches the newest revision without losing either edit.
// Evidence: output/playwright/task-007/mcp-roundtrip.json.
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {isAbsolute,join,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {task012AuthorityFixture,secretLeaks} from '../../tests/task-012-authority-fixture.ts'
import {launchHiddenBrowser} from '../../server/rendering/hidden-browser.ts'
import {resolveRuntimeAssets} from '../../server/rendering/assets.ts'
import {extractContent} from '../../src/drawing/core/layers.ts'
import {sampleFor} from '../../src/drawing/core/samples.ts'

const repoRoot=resolve(fileURLToPath(new URL('../../',import.meta.url)))
const resourcesRoot=resolve(repoRoot,'resources')
process.env.FLYMIND_RESOURCES_DIR=resourcesRoot
const output=resolve(repoRoot,'output/playwright/task-007')
const report={startedAt:new Date().toISOString(),scope:'packaged trial STDIO MCP + isolated browser roundtrip; contract-fixture authority, never an existing user workspace',checks:[],browserErrors:[]}
const root=await mkdtemp(join(tmpdir(),'flymind-task007-roundtrip-'))
const dataDir=join(root,'data'),privateDir=join(root,'private')
let authority,client,transport,owned,mcpStderr=''
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const fileExists=async path=>stat(path).then(value=>value.isFile(),()=>false)
const check=name=>{report.checks.push(name);console.log('CHECK',name)}
const redacted=text=>{
 let value=String(text??'')
 for(const secret of authority?.issuedSecrets?.()??[])if(secret)value=value.split(secret).join('[redacted]')
 return value
}
const toolError=result=>{try{return JSON.parse(result.content[0].text).error??{}}catch{return {}}}
const toolData=(result,label)=>{
 assert.equal(result.isError,undefined,label+': '+JSON.stringify(result.content).slice(0,300))
 assert.ok(result.structuredContent,label+' missing structuredContent')
 return result.structuredContent
}
try{
 await mkdir(output,{recursive:true})
 assert.ok(process.argv[2],'usage: node --import tsx scripts/probes/task-007-mcp-roundtrip.mjs <packageRoot>')
 const packageRoot=resolve(process.argv[2])
 for(const file of ['package.json','server/start.mjs','lib/server/mcp.js','dist/index.html'])assert.ok(await fileExists(join(packageRoot,file)),'package root missing '+file)
 assert.ok(isAbsolute(resourcesRoot),'resources path must be absolute')
 check('packaged-layout-and-repo-resources-verified')

 authority=await task012AuthorityFixture()
 const childEnv={FLYMIND_CONTROL_PLANE_ORIGIN:authority.origin,FLYMIND_NATIVE_PILOT:'1',FLYMIND_DATA_DIR:dataDir,FLYMIND_PRIVATE_RUNTIME_DIR:privateDir,FLYMIND_RESOURCES_DIR:resourcesRoot,FLYMIND_PORT:'0'}
 transport=new StdioClientTransport({command:process.execPath,args:['server/start.mjs'],cwd:packageRoot,env:childEnv,stderr:'pipe'})
 transport.stderr?.on('data',chunk=>{mcpStderr+=String(chunk)})
 client=new Client({name:'task007-roundtrip-probe',version:'1'})
 await client.connect(transport)
 check('stdio-mcp-connected-from-package-root')

 const denied=await client.callTool({name:'list_diagrams',arguments:{}})
 assert.equal(denied.isError,true)
 assert.equal(toolError(denied).code,'LOCAL_LOGIN_REQUIRED')
 check('prelogin-mcp-denied')

 let base
 for(let n=0;n<200&&!base;n++){
  const file=(await readdir(privateDir).catch(()=>[])).find(f=>f.endsWith('.json')&&!f.includes('local-auth'))
  if(file){const credential=JSON.parse(await readFile(join(privateDir,file),'utf8'));if(typeof credential.port==='number')base='http://127.0.0.1:'+credential.port}
  if(!base)await wait(100)
 }
 assert.ok(base,'isolated runtime credential port discovered')
 check('isolated-runtime-discovered')

 owned=await launchHiddenBrowser(resolveRuntimeAssets().browserExecutable)
 const page=await owned.browser.newPage({viewport:{width:1440,height:950}})
 page.on('pageerror',error=>report.browserErrors.push(String(error.message??error).slice(0,300)))
 await page.goto(base+'/#/native')
 await page.getByRole('heading',{name:'登录 FlyMind',exact:true}).waitFor()
 await page.getByLabel('手机号',{exact:true}).fill('13800000001')
 await page.getByLabel('密码',{exact:true}).fill('fixture-password')
 await page.getByRole('button',{name:'登录',exact:true}).click()
 await page.getByRole('button',{name:'授权本地工作区',exact:true}).click()
 await page.getByRole('button',{name:'新建图形',exact:true}).waitFor()
 check('browser-login-and-local-workspace-grant')

 const grouped=await client.callTool({name:'create_workspace_group',arguments:{name:'TASK-007 MCP往返验收'}})
 const group=toolData(grouped,'create_workspace_group').group
 const groupId=group.id
 const flow={...extractContent(sampleFor('flowchart')),id:'task007-roundtrip-diagram',title:'TASK007 MCP往返流程'}
 const humanNode=flow.nodes.find(node=>node.id==='f2')??flow.nodes.find(node=>node.kind==='task')
 const mcpNode=flow.nodes.find(node=>node.id==='f5')??flow.nodes.find(node=>node.kind==='task'&&node.id!==humanNode?.id)
 assert.ok(humanNode&&mcpNode&&humanNode.id!==mcpNode.id,'flowchart sample needs two distinct task nodes')
 const humanOriginal=humanNode.label,humanLabel='人工改名的客服判断',mcpLabel='MCP改名的研发处理'
 const nodeIds=flow.nodes.map(node=>node.id),edgeIds=flow.edges.map(edge=>edge.id)
 const createdRaw=await client.callTool({name:'create_diagram',arguments:{content:flow,requestId:'task007-roundtrip-create',workspaceGroupId:groupId}})

 const getDiagram=async()=>toolData(await client.callTool({name:'get_diagram',arguments:{id:flow.id}}),'get_diagram')
 const settleExport=async(raw,requestId)=>{
  let data=toolData(raw,'exporting MCP result')
  for(let attempt=0;data.exportStatus!=='succeeded'&&attempt<3;attempt++){
   assert.ok(['queued','running','waiting_timeout'].includes(data.exportStatus),'PNG export failed: '+data.exportStatus)
   assert.ok(data.jobId,'export job id required to continue waiting')
   raw=await client.callTool({name:'export_diagram',arguments:{id:flow.id,requestId,expectedRevision:data.revision,jobId:data.jobId}})
   data=toolData(raw,'export_diagram continuation')
  }
  assert.equal(data.exportStatus,'succeeded','PNG export did not succeed')
  return data
 }
 const created=await settleExport(createdRaw,'task007-roundtrip-create-export')
 const diagramId=created.diagramId
 assert.equal(diagramId,flow.id)
 assert.equal(created.content.id,diagramId)
 assert.equal(created.workspaceGroupId,groupId)
 assert.equal(created.saved,true)
 check('mcp-created-group-flowchart-and-initial-png')

 await page.reload()
 await page.getByRole('button',{name:'新建图形',exact:true}).waitFor()
 const groupSection=page.locator(`[data-workspace-group="${groupId}"]`)
 await groupSection.waitFor({timeout:15000})
 const row=page.locator(`[data-diagram-id="${diagramId}"]`)
 if(await row.count()===0)await groupSection.locator('.workspace-folder-open').click()
 await row.waitFor({timeout:15000})
 await row.locator('.workspace-file-open').click()
 await page.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)').waitFor({timeout:45000})
 const frame=()=>page.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)').contentFrame()
 await frame().getByText(humanOriginal,{exact:true}).first().waitFor({timeout:45000})
 await page.locator('[data-status="ready"]').waitFor({timeout:45000})
 check('browser-opened-same-diagram-id')

 await frame().getByText(humanOriginal,{exact:true}).first().dblclick()
 const editor=frame().locator('.mxCellEditor:visible').first()
 await editor.waitFor({timeout:45000})
 await page.keyboard.press('Control+a')
 await page.keyboard.insertText(humanLabel)
 assert.equal((await editor.innerText()).trim(),humanLabel)
 await page.keyboard.press('Control+Enter')
 await frame().getByText(humanLabel,{exact:true}).first().waitFor({timeout:45000})

 const waitForHumanSave=async()=>{
  const deadline=Date.now()+20000
  let latest
  while(Date.now()<deadline){
   latest=await getDiagram()
   if(latest.revision>created.revision&&latest.content?.nodes.some(node=>node.id===humanNode.id&&node.label===humanLabel))return latest
   await wait(150)
  }
  throw Error('MCP did not read back the saved browser edit; last revision '+latest?.revision)
 }
 const humanSaved=await waitForHumanSave()
 assert.equal(humanSaved.diagramId,diagramId)
 assert.equal(humanSaved.content.id,diagramId)
 check('mcp-read-back-browser-save-at-latest-revision')

 const patchedRaw=await client.callTool({name:'patch_diagram',arguments:{id:diagramId,expectedRevision:humanSaved.revision,requestId:'task007-roundtrip-patch',editIntent:'wording',operations:[{op:'update_node',id:mcpNode.id,changes:{label:mcpLabel}}]}})
 const patched=await settleExport(patchedRaw,'task007-roundtrip-patch-export')
 assert.equal(patched.diagramId,diagramId)
 assert.equal(patched.content.id,diagramId)
 assert.equal(patched.saved,true)
 assert.ok(patched.revision>humanSaved.revision,'patch must use and advance the latest revision')
 check('mcp-patched-second-node-using-human-revision')

 const finalData=await getDiagram()
 assert.equal(finalData.diagramId,diagramId)
 assert.equal(finalData.content.id,diagramId)
 assert.equal(finalData.revision,patched.revision)
 assert.deepEqual(finalData.content.nodes.map(node=>node.id),nodeIds)
 assert.deepEqual(finalData.content.edges.map(edge=>edge.id),edgeIds)
 assert.equal(finalData.content.nodes.find(node=>node.id===humanNode.id)?.label,humanLabel)
 assert.equal(finalData.content.nodes.find(node=>node.id===mcpNode.id)?.label,mcpLabel)
 check('browser-and-mcp-edits-both-retained-with-stable-ids')

 const pngPath=patched.files?.png
 assert.ok(pngPath&&isAbsolute(pngPath),'PNG delivery must be a local absolute path')
 const png=await readFile(pngPath)
 assert.ok(png.length>24,'PNG artifact is empty')
 assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
 assert.equal(png.readUInt32BE(16),patched.width)
 assert.equal(png.readUInt32BE(20),patched.height)
 report.result={groupId,diagramId,revisions:{created:created.revision,browser:humanSaved.revision,mcpPatch:patched.revision},editedNodes:{browser:humanNode.id,mcp:mcpNode.id},png:{bytes:png.length,width:patched.width,height:patched.height}}
 check('png-export-artifact-verified')

 assert.deepEqual(report.browserErrors,[])
 await client.close();client=undefined
 const logSources={mcpStderr}
 for(const file of (await readdir(privateDir)).filter(f=>f.endsWith('.log')))logSources['log:'+file]=await readFile(join(privateDir,file),'utf8')
 assert.deepEqual(secretLeaks(logSources,authority.issuedSecrets()),[])
 check('no-token-in-logs:'+Object.keys(logSources).length+'-sources')
 report.ok=true
}catch(error){report.error=redacted(error.stack??String(error));process.exitCode=1}
finally{
 await client?.close().catch(()=>{})
 await owned?.close().catch(()=>{})
 await authority?.close().catch(()=>{})
 // Stop only the runtime owned by this isolated private directory. Never use
 // a credential or process from another workspace.
 try{
  const file=(await readdir(privateDir).catch(()=>[])).find(f=>f.endsWith('.json')&&!f.includes('local-auth'))
  if(file){
   const credential=JSON.parse(await readFile(join(privateDir,file),'utf8'))
   const base='http://127.0.0.1:'+credential.port
   const response=await fetch(base+'/studio-api/runtime/shutdown',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+credential.sessionToken,'X-FlyMind-DataRoot-Id':credential.dataRootId},body:JSON.stringify({instanceId:credential.instanceId,dataRootId:credential.dataRootId})}).catch(()=>undefined)
   if(response)report.runtimeShutdown=response.status
   const deadline=Date.now()+10000
   while(Date.now()<deadline){try{await fetch(base+'/studio-api/health',{signal:AbortSignal.timeout(300)})}catch{break}await wait(120)}
  }
 }catch(error){report.shutdownError=redacted(error instanceof Error?error.message:String(error))}
 report.finishedAt=new Date().toISOString()
 await mkdir(output,{recursive:true})
 await writeFile(join(output,'mcp-roundtrip.json'),JSON.stringify(report,null,2))
 console.log(JSON.stringify({ok:report.ok,checks:report.checks,error:report.error?.slice(0,400)}))
 assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep)&&root.includes('flymind-task007-roundtrip-'))
 if(report.ok)await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:150})
 else console.error('evidence retained at',root)
}
