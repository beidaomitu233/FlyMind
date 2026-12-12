// Isolated browser journey: fixture authority, temporary team store and loopback model.
// Run with Node 20: node --import tsx scripts/assistant-journey.mjs
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,sep} from 'node:path'
import {createCloudHTTP} from '../server/cloud/http.ts'
import {launchHiddenBrowser} from '../server/rendering/hidden-browser.ts'
import {resolveRuntimeAssets} from '../server/rendering/assets.ts'
import {businessContent} from '../tests/fixtures/native-business.ts'

const output=resolve('output/playwright/task-007'),spaRoot=resolve(process.env.SPA_ROOT||'dist')
const root=await mkdtemp(join(tmpdir(),'flymind-assistant-journey-'))
const token='assistant_fixture_abcdefghijklmnopqrstuvwxyz_0123456789',modelKey='assistant-fixture-key'
const oldEnv=Object.fromEntries(['FLYMIND_AI_BASE_URL','FLYMIND_AI_MODEL','FLYMIND_AI_API_KEY'].map(key=>[key,process.env[key]]))
const report={startedAt:new Date().toISOString(),scope:'isolated cloud and loopback model fixtures; no production data',spaRoot,cases:[],errors:[],external:[],failedResponses:[]}
const modelCalls=[]
let cloud,owned,context,page,server,origin,stage='start'
const authority=createServer(async(req,res)=>{
 let raw='';for await(const part of req)raw+=part
 const body=raw?JSON.parse(raw):{},authenticated=req.headers.authorization==='Bearer '+token
 res.setHeader('Content-Type','application/json')
 const reply=(status,data)=>{res.statusCode=status;res.end(JSON.stringify({code:status,message:'fixture',data}))}
 const team={id:'team-a',name:'验收团队',role:'editor'}
 if(req.url==='/app/flymind/auth/login'&&body.phone==='tester'&&body.password==='fixture-password')return reply(200,{sessionToken:token,expiresAt:Date.now()+3600000,user:{id:'tester',name:'tester'}})
 if(!authenticated)return reply(401,{})
 if(req.url==='/app/flymind/auth/me')return reply(200,{user:{id:'tester',name:'tester'},expiresAt:Date.now()+3600000,teams:[team]})
 if(req.url==='/app/flymind/session/introspect'&&body.teamId==='team-a')return reply(200,{user:{id:'tester',name:'tester'},session:{id:'assistant-journey',expiresAt:Date.now()+3600000},team})
 return reply(404,{})
})
const model=createServer(async(req,res)=>{
 try{
  assert.equal(req.method,'POST');assert.equal(req.url,'/v1/chat/completions');assert.equal(req.headers.authorization,'Bearer '+modelKey)
  let raw='';for await(const part of req)raw+=part
  const input=JSON.parse(raw),user=input.messages.find(message=>message.role==='user'),request=JSON.parse(user.content)
  assert.ok(['swimlane','flowchart','architecture','mindmap','dataflow','technical'].includes(request.kind))
  let proposal
  if(request.current){assert.ok(request.current.nodes.some(node=>node.id==='task'));modelCalls.push({mode:'edit',kind:request.kind,id:request.current.id});proposal={summary:'更新验收主题',operations:[{op:'update_node',id:'task',changes:{label:'验收更新内容'}}]}}
  else {const content=businessContent(request.kind,'fixture-model-source');content.title='AI 验收图形';modelCalls.push({mode:'create',kind:request.kind});proposal={summary:'创建验收图形',content}}
  res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(proposal)}}]}))
 }catch(error){report.errors.push('fixture model: '+String(error));res.statusCode=500;res.end('{}')}
})
async function listen(instance){await new Promise((yes,no)=>{instance.once('error',no);instance.listen(0,'127.0.0.1',yes)});return 'http://127.0.0.1:'+instance.address().port}
async function stop(instance){if(!instance?.listening)return;instance.closeAllConnections();await new Promise(yes=>instance.close(yes))}
const frame=()=>page.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)').contentFrame()
async function ready(label){await page.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)').waitFor({timeout:45000});await frame().getByText(label,{exact:true}).first().waitFor({timeout:45000});await page.locator('[data-status="ready"]').waitFor({timeout:45000})}
async function list(){return cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.list())}
async function groups(){return cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.groups())}
async function saved(id){return cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.getDrawing(id))}
async function stableSaved(id){let previous='',stableSince=Date.now(),record;const deadline=Date.now()+15000;while(Date.now()<deadline){record=await saved(id);const current=JSON.stringify(record);if(current!==previous){previous=current;stableSince=Date.now()}else if(Date.now()-stableSince>=1800&&await page.locator('[data-status="ready"]').isVisible())return record;await new Promise(resolve=>setTimeout(resolve,200))}throw Error('新打开的画布没有达到稳定保存状态')}
async function previewVisible(dialog,label){const iframe=dialog.locator('iframe').first();await iframe.waitFor({state:'visible',timeout:45000});await iframe.contentFrame().getByText(label,{exact:true}).first().waitFor({timeout:45000})}
try{
 await mkdir(output,{recursive:true});await readFile(join(spaRoot,'index.html'))
 const controlPlaneURL=await listen(authority),modelURL=await listen(model)
 process.env.FLYMIND_AI_BASE_URL=modelURL+'/v1';process.env.FLYMIND_AI_MODEL='fixture-model';process.env.FLYMIND_AI_API_KEY=modelKey
 server=createServer();origin=await listen(server)
 cloud=createCloudHTTP({controlPlaneURL,publicOrigin:origin,cloudDataRoot:join(root,'data'),allowInsecureLoopback:true,spaRoot,collaborationIntervalMs:150});server.on('request',cloud.app)
 owned=await launchHiddenBrowser(resolveRuntimeAssets().browserExecutable);context=await owned.browser.newContext({viewport:{width:1440,height:950},serviceWorkers:'block'});page=await context.newPage()
 page.on('pageerror',error=>report.errors.push(error.message))
 page.on('response',async response=>{if(response.status()<400)return;try{const value=await response.json();report.failedResponses.push({path:new URL(response.url()).pathname,status:response.status(),code:value.code,error:value.error})}catch{report.failedResponses.push({path:new URL(response.url()).pathname,status:response.status()})}})
 await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin+'/')||/^(data|blob):/.test(url))return route.continue();report.external.push(url);return route.abort()})
 stage='login';await page.goto(origin+'/#/cloud?team=team-a');await page.getByLabel('手机号',{exact:true}).fill('tester');await page.getByLabel('密码',{exact:true}).fill('fixture-password');await page.getByRole('button',{name:'登录',exact:true}).click()
 await page.getByRole('button',{name:'创建第一个图形',exact:true}).waitFor({timeout:45000});const closeTour=page.getByRole('button',{name:'关闭引导',exact:true});if(await closeTour.isVisible().catch(()=>false))await closeTour.click()
 const beforeList=await list(),beforeGroups=await groups()
 stage='create-preview';await page.getByRole('button',{name:/AI 绘图/}).first().click();await page.getByLabel('绘图需求',{exact:true}).fill('制作验收图，表达申请受理和资料核验');await page.getByRole('button',{name:'生成预览',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'AI 绘图预览',exact:true});await dialog.waitFor({timeout:45000});await dialog.getByRole('button',{name:'创建并打开',exact:true}).waitFor({timeout:45000})
 assert.equal(modelCalls.length,1);assert.equal(modelCalls[0].mode,'create');const kind=modelCalls[0].kind,firstLabel=businessContent(kind).nodes.find(node=>node.id==='task').label
 await previewVisible(dialog,firstLabel);assert.deepEqual(await list(),beforeList);assert.deepEqual(await groups(),beforeGroups)
 await page.screenshot({path:join(output,'assistant-create-preview.png')});report.cases.push({name:'create-preview-no-write',kind})
 stage='create-confirm';await dialog.getByRole('button',{name:'创建并打开',exact:true}).click();await dialog.waitFor({state:'hidden',timeout:45000});await ready(firstLabel)
 const createdList=await list(),created=createdList.find(item=>item.title==='AI 验收图形');assert.ok(created);assert.equal(createdList.length,beforeList.length+1)
 const id=created.id,original=await stableSaved(id);assert.equal(original.document.content.kind,kind);assert.equal(original.document.content.nodes.find(node=>node.id==='task').label,firstLabel)
 report.cases.push({name:'confirmed-create-opens-canvas',id,revision:original.revision});await page.screenshot({path:join(output,'assistant-created.png')})
 stage='edit-preview';const prompt=page.getByLabel('绘图需求',{exact:true});await prompt.waitFor({state:'visible',timeout:45000});await prompt.fill('把资料核验改为验收更新内容');await page.getByRole('button',{name:'生成预览',exact:true}).click();await dialog.waitFor({timeout:45000});await dialog.getByRole('button',{name:'应用修改',exact:true}).waitFor({timeout:45000})
 assert.equal(modelCalls.length,2);assert.equal(modelCalls[1].mode,'edit');assert.equal(modelCalls[1].id,id);await previewVisible(dialog,'验收更新内容')
 assert.deepEqual(await saved(id),original);assert.equal((await list()).length,createdList.length);await page.screenshot({path:join(output,'assistant-edit-preview.png')});report.cases.push({name:'edit-preview-no-write',revision:original.revision})
 stage='edit-confirm';await dialog.getByRole('button',{name:'应用修改',exact:true}).click();await dialog.waitFor({state:'hidden',timeout:45000});await ready('验收更新内容')
 const changed=await saved(id);assert.equal(changed.revision,original.revision+1);assert.equal(changed.document.content.id,id);assert.equal(changed.document.content.nodes.find(node=>node.id==='task').label,'验收更新内容');assert.deepEqual(changed.document.content.nodes.filter(node=>node.id!=='task'),original.document.content.nodes.filter(node=>node.id!=='task'));assert.deepEqual(changed.document.content.edges,original.document.content.edges)
 await page.screenshot({path:join(output,'assistant-updated.png')});report.cases.push({name:'confirmed-edit-same-diagram',revision:changed.revision})
 stage='undo-redo'
 for(const [action,label,revision] of [['撤销',firstLabel,changed.revision+1],['重做','验收更新内容',changed.revision+2]]){
   await page.getByRole('button',{name:action,exact:true}).click()
   await ready(label)
   const stored=await saved(id)
   assert.equal(stored.revision,revision)
   assert.equal(stored.document.content.nodes.find(node=>node.id==='task').label,label)
 }
 report.cases.push({name:'undo-redo-confirmed-edit',revision:changed.revision+2})
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);report.ok=true
}catch(error){report.stage=stage;report.error=error.stack||String(error);process.exitCode=1;if(page){await page.screenshot({path:join(output,'assistant-failure.png')}).catch(()=>{});await writeFile(join(output,'assistant-failure-body.txt'),await page.locator('body').innerText().catch(()=>''))}}
finally{
 await context?.close().catch(()=>{});await owned?.close().catch(()=>{});await cloud?.close().catch(()=>{});await stop(server);await stop(authority);await stop(model)
 for(const [key,value] of Object.entries(oldEnv)){if(value===undefined)delete process.env[key];else process.env[key]=value}
 assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep)&&root.includes('flymind-assistant-journey-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})
 report.modelCalls=modelCalls;report.finishedAt=new Date().toISOString();await mkdir(output,{recursive:true});await writeFile(join(output,'assistant-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))
}
