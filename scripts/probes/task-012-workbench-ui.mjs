// TASK-012 browser-level evidence: a real (hidden) browser performs the local
// login/grant flow in the actual studio UI, then sees the SAME group/diagram IDs
// that a real STDIO MCP client created moments earlier, opens the diagram on the
// real canvas, and a UI logout returns to the login screen with the API denied.
// Evidence: output/playwright/task-012/workbench-*.png + workbench-report.json.
// The control plane is the documented contract fixture, not the Java service.
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,sep} from 'node:path'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {task012AuthorityFixture,secretLeaks} from '../../tests/task-012-authority-fixture.ts'
import {launchHiddenBrowser} from '../../server/rendering/hidden-browser.ts'
import {resolveRuntimeAssets} from '../../server/rendering/assets.ts'
import {extractContent} from '../../src/drawing/core/layers.ts'
import {sampleFor} from '../../src/drawing/core/samples.ts'

const output=resolve('output/playwright/task-012')
const report={startedAt:new Date().toISOString(),scope:'real browser UI + real STDIO MCP client sharing one local runtime; contract-fixture authority',checks:[]}
const root=await mkdtemp(join(tmpdir(),'flymind-task012-ui-'))
const dataDir=join(root,'data'),privateDir=join(root,'private')
let authority,client,transport,owned,mcpStderr=''
try{
 await mkdir(output,{recursive:true})
 authority=await task012AuthorityFixture()
 const childEnv={FLYMIND_CONTROL_PLANE_ORIGIN:authority.origin,FLYMIND_NATIVE_PILOT:'1',FLYMIND_DATA_DIR:dataDir,FLYMIND_PRIVATE_RUNTIME_DIR:privateDir,FLYMIND_PORT:'0'}
 // The real chain: the MCP server process spawns/owns the shared runtime.
 transport=new StdioClientTransport({command:process.execPath,args:['server/start.mjs'],cwd:resolve('.'),env:childEnv,stderr:'pipe'})
 transport.stderr?.on('data',chunk=>{mcpStderr+=String(chunk)})
 client=new Client({name:'task012-ui-probe',version:'1'})
 await client.connect(transport)
 const group=await client.callTool({name:'create_workspace_group',arguments:{name:'TASK-012浏览器验收分组'}})
 assert.equal(group.isError,true,'pre-login group creation must be denied')
 report.checks.push('prelogin-mcp-denied:'+JSON.parse(group.content[0].text).error.code)

 // Discover the runtime the MCP process launched.
 let base
 for(let n=0;n<200&&!base;n++){
  const file=(await readdir(privateDir).catch(()=>[])).find(f=>f.endsWith('.json')&&!f.includes('local-auth'))
  if(file){const credential=JSON.parse(await readFile(join(privateDir,file),'utf8'));if(typeof credential.port==='number')base='http://127.0.0.1:'+credential.port}
  if(!base)await new Promise(r=>setTimeout(r,100))
 }
 assert.ok(base,'runtime credential port discovered')

 // Real browser login through the compiled-free dev UI served by the runtime.
 owned=await launchHiddenBrowser(resolveRuntimeAssets().browserExecutable)
 const page=await owned.browser.newPage({viewport:{width:1440,height:950}})
 await page.goto(base+'/#/native')
 await page.getByRole('heading',{name:'登录 FlyMind',exact:true}).waitFor()
 await page.getByLabel('手机号',{exact:true}).fill('13800000001')
 await page.getByLabel('密码',{exact:true}).fill('fixture-password')
 await page.getByRole('button',{name:'登录',exact:true}).click()
 await page.getByRole('button',{name:'授权本地工作区',exact:true}).click()
 await page.getByRole('button',{name:'新建图形',exact:true}).waitFor()
 report.checks.push('browser-ui-login-and-grant-authorize')
 await page.screenshot({path:join(output,'workbench-after-login.png')})

 // NOW the MCP client creates the group and diagram while the browser is open.
 const grouped=await client.callTool({name:'create_workspace_group',arguments:{name:'TASK-012浏览器验收分组'}})
 assert.equal(grouped.isError,undefined,'group: '+JSON.stringify(grouped.content).slice(0,300))
 const groupId=grouped.structuredContent.group.id
 const flow={...extractContent(sampleFor('flowchart')),id:'task012-browser-diagram',title:'浏览器同ID验收流程'}
 const created=await client.callTool({name:'create_diagram',arguments:{content:flow,requestId:'task012-ui-create',workspaceGroupId:groupId}})
 assert.equal(created.isError,undefined,'create: '+JSON.stringify(created.content).slice(0,300))
 assert.equal(created.structuredContent.exportStatus,'succeeded')
 const diagramId=created.structuredContent.diagramId
 assert.equal(diagramId,'task012-browser-diagram')
 report.checks.push('mcp-created-group-and-diagram-with-export')

 // The open workbench must surface the same IDs. Reload to pick up fresh state.
 await page.reload()
 await page.getByRole('button',{name:'新建图形',exact:true}).waitFor()
 const groupSection=page.locator(`[data-workspace-group="${groupId}"]`)
 await groupSection.waitFor({timeout:15000})
 // Expand the group folder unless it already is, then the row appears in the tree.
 const row=page.locator(`[data-diagram-id="${diagramId}"]`)
 if(await row.count()===0)await groupSection.locator('.workspace-folder-open').click()
 await row.waitFor({timeout:15000})
 report.checks.push('workbench-dom-shows-same-group-and-diagram-ids')
 // Open it on the real canvas by clicking its title row.
 const openResponse=page.waitForResponse(r=>r.url().includes(diagramId)&&r.status()===200,{timeout:20000}).catch(()=>undefined)
 await row.locator('.workspace-file-open').click()
 await page.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)').waitFor({timeout:40000})
 await page.locator('[data-status=ready]').waitFor({timeout:40000})
 const fetched=await openResponse
 report.checks.push('canvas-opened-mcp-diagram'+(fetched?':network-fetch-carries-same-id':''))
 await page.screenshot({path:join(output,'workbench-same-id.png')})

 // UI logout: back to the login screen, business API denied.
 await page.getByRole('button',{name:'TASK012验收账号 · 退出',exact:true}).click()
 await page.getByRole('heading',{name:'登录 FlyMind',exact:true}).waitFor()
 assert.equal(await page.locator('iframe.drawio-host').count(),0)
 const denied=await page.request.get(base+'/studio-api/native/workspace')
 assert.equal(denied.status(),401)
 const after=await client.callTool({name:'list_diagrams',arguments:{}})
 assert.equal(after.isError,true)
 assert.equal(JSON.parse(after.content[0].text).error.code,'LOCAL_LOGIN_REQUIRED')
 report.checks.push('ui-logout-hides-workbench-denies-api-and-mcp')
 await page.screenshot({path:join(output,'workbench-logged-out.png')})

 await client.close();client=undefined
 const logSources={mcpStderr}
 for(const file of (await readdir(privateDir)).filter(f=>f.endsWith('.log')))logSources['log:'+file]=await readFile(join(privateDir,file),'utf8')
 assert.deepEqual(secretLeaks(logSources,authority.issuedSecrets()),[])
 report.checks.push('no-token-in-logs:'+Object.keys(logSources).length+'-sources')
 report.ok=true
}catch(error){report.error=error.stack??String(error);process.exitCode=1}
finally{
 await client?.close().catch(()=>{})
 await owned?.close().catch(()=>{})
 await authority?.close().catch(()=>{})
 // Stop the shared runtime if still alive.
 try{
  const file=(await readdir(privateDir).catch(()=>[])).find(f=>f.endsWith('.json')&&!f.includes('local-auth'))
  if(file){
   const credential=JSON.parse(await readFile(join(privateDir,file),'utf8'))
   const base='http://127.0.0.1:'+credential.port
   await fetch(base+'/studio-api/runtime/shutdown',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+credential.sessionToken,'X-FlyMind-DataRoot-Id':credential.dataRootId},body:JSON.stringify({instanceId:credential.instanceId,dataRootId:credential.dataRootId})}).catch(()=>undefined)
   const deadline=Date.now()+10000
   while(Date.now()<deadline){try{await fetch(base+'/studio-api/health',{signal:AbortSignal.timeout(300)})}catch{break}await new Promise(r=>setTimeout(r,120))}
  }
 }catch{}
 report.finishedAt=new Date().toISOString()
 await mkdir(output,{recursive:true})
 await writeFile(join(output,'workbench-report.json'),JSON.stringify(report,null,2))
 console.log(JSON.stringify({ok:report.ok,checks:report.checks,error:report.error?.slice(0,400)}))
 assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep)&&root.includes('flymind-task012-ui-'))
 if(report.ok)await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:150})
 else console.error('evidence retained at',root)
}
