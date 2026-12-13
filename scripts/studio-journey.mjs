// Isolated browser journey against a temporary cloud workspace and fixture identity service.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,sep} from 'node:path'
import sharp from 'sharp'
import {DOMParser} from '@xmldom/xmldom'
import {createCloudHTTP} from '../server/cloud/http.ts'
import {launchHiddenBrowser} from '../server/rendering/hidden-browser.ts'
import {resolveRuntimeAssets} from '../server/rendering/assets.ts'

const editRecovery=process.argv.includes('--edit-recovery')
const outlineKeyboard=process.argv.includes('--outline-keyboard')
const workspaceReturn=process.argv.includes('--workspace-return')
const pasteImport=process.argv.includes('--paste-import')
const output=resolve(pasteImport?'output/playwright/task-031':workspaceReturn?'output/playwright/task-019/return':outlineKeyboard?'output/playwright/task-026':editRecovery?'output/playwright/task-023':'output/playwright/task-007'),spaRoot=resolve(process.env.SPA_ROOT||'dist')
const root=await mkdtemp(join(tmpdir(),'flymind-task-007-'))
const token='task007_fixture_abcdefghijklmnopqrstuvwxyz_0123456789'
const report={startedAt:new Date().toISOString(),scope:'isolated cloud fixture; not a production service',spaRoot,cases:[],errors:[],external:[]}
let cloud,owned,context,page,server,origin,stage='start'
const authority=createServer(async(req,res)=>{
 let raw='';for await(const part of req)raw+=part
 const body=raw?JSON.parse(raw):{},authenticated=req.headers.authorization==='Bearer '+token
 res.setHeader('Content-Type','application/json')
 const reply=(status,data)=>{res.statusCode=status;res.end(JSON.stringify({code:status,message:'fixture',data}))}
 const team={id:'team-a',name:'验收团队',role:'editor'}
 if(req.url==='/app/flymind/auth/login'&&body.phone==='tester'&&body.password==='fixture-password')return reply(200,{sessionToken:token,expiresAt:Date.now()+3600000,user:{id:'tester',name:'tester'}})
 if(!authenticated)return reply(401,{})
 if(req.url==='/app/flymind/auth/logout')return reply(200,{})
 if(req.url==='/app/flymind/auth/me'){
   const teams=workspaceReturn?[...Array.from({length:12},(_,i)=>({...team,id:'long-'+i,name:'项目'+i+'W'.repeat(52)})),team]:[team]
   return reply(200,{user:{id:'tester',name:'tester'},expiresAt:Date.now()+3600000,teams})
 }
 if(req.url==='/app/flymind/session/introspect'&&body.teamId==='team-a')return reply(200,{user:{id:'tester',name:'tester'},session:{id:'task007',expiresAt:Date.now()+3600000},team})
 return reply(404,{})
})
async function listen(instance){await new Promise((yes,no)=>{instance.once('error',no);instance.listen(0,'127.0.0.1',yes)});return 'http://127.0.0.1:'+instance.address().port}
async function stop(instance){if(!instance?.listening)return;instance.closeAllConnections();await new Promise(yes=>instance.close(yes))}
const frame=()=>page.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)').contentFrame()
async function ready(label){await page.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)').waitFor({timeout:45000});await frame().getByText(label,{exact:true}).first().waitFor({timeout:45000});await page.locator('[data-status="ready"]').waitFor({timeout:45000})}
async function waitForLabel(id,label){
 const deadline=Date.now()+15000
 do {
   const record=await savedRecord(id)
   if(record.document.content.nodes.some(node=>node.label===label))return record
   await new Promise(resolve=>setTimeout(resolve,150))
 }while(Date.now()<deadline)
 throw Error('未在已保存内容中找到 '+label+'，'+(await page.locator('.studio-storage-error').allTextContents()).join(' '))
}
async function savedRecord(id){return cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.getDrawing(id))}
try{
 await mkdir(output,{recursive:true});await readFile(join(spaRoot,'index.html'))
 const controlPlaneURL=await listen(authority);server=createServer();origin=await listen(server)
 cloud=createCloudHTTP({controlPlaneURL,publicOrigin:origin,cloudDataRoot:join(root,'data'),allowInsecureLoopback:true,spaRoot,collaborationIntervalMs:150});server.on('request',cloud.app)
 owned=await launchHiddenBrowser(resolveRuntimeAssets().browserExecutable);context=await owned.browser.newContext({viewport:{width:1440,height:950},acceptDownloads:true,serviceWorkers:'block'});page=await context.newPage()
 page.on('pageerror',error=>report.errors.push(error.message))
 await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin+'/')||/^(data|blob):/.test(url))return route.continue();report.external.push(url);return route.abort()})
 if(editRecovery){
   const {businessContent}=await import('../tests/fixtures/native-business.ts')
   const second=businessContent('mindmap','second-map')
   await cloud.workspaces.run(token,'team-a','diagram:write',workspace=>workspace.diagrams.create({content:second,requestId:'seed-map'},workspace.diagrams.dataRootId))
 }
 stage='login'
 const login=async()=>{
   await page.goto(origin+(workspaceReturn?'/#/cloud?team=revoked-team&diagram=old-file':'/#/cloud?team=team-a'))
   await page.getByLabel('手机号',{exact:true}).fill('tester')
   await page.getByLabel('密码',{exact:true}).fill('fixture-password')
   await page.getByRole('button',{name:'登录',exact:true}).click()
 }
 if(workspaceReturn){
   stage='workspace-return'
   const stale=[]
   page.on('request',r=>{if(/revoked-team|old-file/.test(r.url().split('#')[0]))stale.push(r.url())})
   await page.setViewportSize({width:360,height:450})
   await login()
   const list=page.getByRole('group',{name:'可返回的工作区'})
   await list.waitFor({timeout:6000})
   assert.ok(await page.getByText('当前账号无权访问该团队').isVisible())
   const widths=await list.evaluate(e=>[e.scrollWidth,e.clientWidth,document.documentElement.scrollWidth,window.innerWidth])
   assert.ok(widths[0]<=widths[1]&&widths[2]<=widths[3],JSON.stringify(widths))
   const choices=list.getByRole('button')
   assert.equal(await choices.count(),13)
   assert.equal(await choices.first().getAttribute('title'),await choices.first().innerText())
   await choices.first().focus()
   for(let i=1;i<13;i++)await page.keyboard.press('Tab')
   assert.ok(await choices.last().evaluate(b=>document.activeElement===b))
   await page.screenshot({path:join(output,'teams.png')})
   report.cases.push({name:'long-workspace-name',widths})
   const logout=page.getByRole('button',{name:'退出登录'})
   const rect=await logout.boundingBox()
   assert.ok(rect&&rect.y>=0&&rect.y+rect.height<=442,JSON.stringify(rect))
   report.cases.push({name:'logout-without-clipping',bottom:rect.y+rect.height})
   await page.getByRole('button',{name:'退出登录'}).click({timeout:4000})
   await page.getByLabel('手机号',{exact:true}).waitFor({timeout:4000})
   report.cases.push({name:'logout-from-invalid-link'})
   await login()
   await choices.last().press('Enter',{timeout:4000})
   await page.waitForURL(url=>url.hash==='#/cloud?team=team-a',{timeout:5000})
   assert.deepEqual(stale,[])
   report.cases.push({name:'switch-by-keyboard-no-stale-links'})
 }else await login()
 await page.getByRole('button',{name:'创建第一个图形',exact:true}).waitFor({timeout:45000});const closeTour=page.getByRole('button',{name:'关闭引导',exact:true});if(await closeTour.isVisible().catch(()=>false))await closeTour.click()
 if(workspaceReturn){
   assert.equal(new URL(page.url()).hash,'#/cloud?team=team-a')
 }else if(pasteImport){
   stage='paste-import'
   const {verifyPasteImport}=await import('./probes/paste-import.mjs')
   const listDiagrams=()=>cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.list())
   await verifyPasteImport({page,ready,savedRecord,report,listDiagrams,output})
 }else if(outlineKeyboard){
   stage='outline-keyboard'
   const {verifyOutlineKeyboard}=await import('./probes/outline-keyboard.mjs')
   const listDiagrams=()=>cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.list())
   await verifyOutlineKeyboard({page,frame,ready,savedRecord,waitForLabel,report,listDiagrams})
 }else{
 stage='create';await page.screenshot({path:join(output,'journey-workspace.png')});await page.getByRole('button',{name:'创建第一个图形',exact:true}).click({timeout:45000})
 const dialog=page.getByRole('dialog',{name:'新建图形',exact:true});await dialog.waitFor();await dialog.getByRole('button',{name:'流程图',exact:true}).click();await dialog.getByLabel('新图名称',{exact:true}).fill('验收流程图');await page.screenshot({path:join(output,'journey-create-dialog.png')});await dialog.getByRole('button',{name:'创建图形',exact:true}).click()
 await ready('开始');await page.screenshot({path:join(output,'journey-created.png')});let list=await cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.list());const created=list.find(item=>item.title==='验收流程图');assert.ok(created);const id=created.id;report.cases.push({name:'create-named-flowchart',id})
 if(editRecovery){
   stage='edit-recovery'
   const {verifyEditRecovery}=await import('./probes/edit-recovery.mjs')
   const editStart=(diagramId,nodeId,expectedRevision)=>cloud.workspaces.run(token,'team-a','diagram:write',workspace=>workspace.diagrams.patchAI(diagramId,{
     operations:[{op:'update_node',id:nodeId,changes:{label:'同事确认'}}],expectedRevision,requestId:'other-writer'
   },workspace.diagrams.dataRootId))
   await verifyEditRecovery({page,frame,ready,savedRecord,waitForLabel,output,report,id,editStart})
 }else{
 stage='edit';await page.getByRole('button',{name:'节点',exact:true}).click();await frame().locator('.mxCellEditor:visible').first().waitFor({timeout:45000});await page.keyboard.press('Control+a');await page.keyboard.insertText('验收新增节点');await page.keyboard.press('Control+Enter');await frame().getByText('验收新增节点',{exact:true}).first().waitFor();await page.locator('[data-status="ready"]').waitFor({timeout:45000})
 let record=await waitForLabel(id,'验收新增节点');assert.ok(record.document.content.nodes.some(node=>node.label==='验收新增节点'));report.cases.push({name:'add-edit-save',revision:record.revision})
 stage='reopen';await page.reload();const closeAfter=page.getByRole('button',{name:'关闭引导',exact:true});if(await closeAfter.isVisible().catch(()=>false))await closeAfter.click();await ready('验收新增节点');record=await savedRecord(id);assert.ok(record.document.content.nodes.some(node=>node.label==='验收新增节点'));report.cases.push({name:'reload-and-reopen',revision:record.revision})
 stage='download';console.log('STAGE download');const downloads={}
 for(const [format,label] of [['json','JSON 内容数据'],['drawio','draw.io 文件'],['project.json','工作区文件'],['svg','SVG 矢量图'],['png','PNG 图片']]){
  console.log('DOWNLOAD '+format);await page.getByRole('button',{name:'导出',exact:true}).click()
  const waitDownload=page.waitForEvent('download',{timeout:120000});const failed=page.locator('.studio-storage-error').filter({has:page.getByRole('button',{name:'重试导出',exact:true})}).waitFor({timeout:120000}).then(async()=>{throw Error('导出失败：'+await page.locator('.studio-storage-error').filter({has:page.getByRole('button',{name:'重试导出',exact:true})}).innerText())});const [download]=await Promise.all([Promise.race([waitDownload,failed]),page.getByRole('button',{name:label,exact:true}).click()])
  const path=join(output,'journey.'+format);await download.saveAs(path);const bytes=await readFile(path);assert.ok(bytes.length>0)
  if(format==='json'){const json=JSON.parse(bytes.toString('utf8'));assert.ok(json.nodes.some(node=>node.label==='验收新增节点'))}
  if(format==='project.json'){const project=JSON.parse(bytes.toString('utf8'));assert.equal(project.content.id,id);assert.ok(project.rendering.engine.xml.includes('验收新增节点'))}
  if(format==='drawio'){const xml=bytes.toString('utf8');assert.ok(xml.includes('验收新增节点'));assert.equal(new DOMParser().parseFromString(xml,'text/xml').documentElement.tagName,'mxfile')}
  if(format==='svg'){const svg=bytes.toString('utf8');assert.equal(new DOMParser().parseFromString(svg,'image/svg+xml').documentElement.localName,'svg')}
  if(format==='png'){const image=await sharp(bytes).metadata();assert.equal(image.format,'png');assert.ok(image.width>0&&image.height>0)}
  downloads[format]={filename:download.suggestedFilename(),bytes:bytes.length}
 }
 report.cases.push({name:'download-five-formats',downloads});await page.screenshot({path:join(output,'journey-flowchart.png')})
 const kinds=[
  {kind:'swimlane',label:'泳道',initial:'开始',button:'节点'},
  {kind:'architecture',label:'架构图',initial:'应用模块',button:'模块'},
  {kind:'mindmap',label:'脑图',initial:'验收脑图',button:'子主题'},
  {kind:'dataflow',label:'数据流图',initial:'数据源',button:'卡片'},
  {kind:'technical',label:'技术架构图',initial:'服务组件',button:'模块'}
 ]
 for(const item of kinds){
  try{
  stage='kind-'+item.kind+'-create';console.log('STAGE '+stage);const title='验收'+item.label,added='新增'+item.label+'内容'
  await page.locator('[data-status="ready"]').waitFor({timeout:45000});await page.getByRole('button',{name:'新建图形',exact:true}).click();const create=page.getByRole('dialog',{name:'新建图形',exact:true});await create.getByRole('button',{name:item.label,exact:true}).click();await create.getByLabel('新图名称',{exact:true}).fill(title);await create.getByRole('button',{name:'创建图形',exact:true}).click();await create.waitFor({state:'hidden',timeout:45000});await page.waitForFunction(title=>document.querySelector('input[aria-label="图形标题"]')?.value===title,title,{timeout:45000});await ready(item.initial)
  list=await cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.list());const entry=list.find(v=>v.title===title);assert.ok(entry);const recordBefore=await savedRecord(entry.id);assert.equal(recordBefore.document.content.kind,item.kind)
  stage='kind-'+item.kind+'-edit'
  if(item.kind!=='mindmap')await page.getByRole('button',{name:'属性面板',exact:true}).click()
  await page.getByRole('button',{name:item.button,exact:true}).click()
  if(item.kind!=='mindmap'){await frame().getByText('新节点',{exact:true}).first().waitFor({timeout:12000});await frame().getByText('新节点',{exact:true}).first().dblclick()}
  await frame().locator('.mxCellEditor:visible').first().waitFor({timeout:45000});await page.keyboard.press('Control+a');await page.keyboard.insertText(added);await page.keyboard.press('Control+Enter');await frame().getByText(added,{exact:true}).first().waitFor({timeout:45000});await page.locator('[data-status="ready"]').waitFor({timeout:45000})
  let after=await waitForLabel(entry.id,added);assert.ok(after.document.content.nodes.some(node=>node.label===added),'新增节点必须进入已保存业务内容');assert.ok(after.document.content.nodes.length>recordBefore.document.content.nodes.length)
  stage='kind-'+item.kind+'-reopen';await page.reload();await ready(added);after=await savedRecord(entry.id);assert.ok(after.document.content.nodes.some(node=>node.label===added));await page.screenshot({path:join(output,'journey-'+item.kind+'.png')});report.cases.push({name:'create-edit-reopen-'+item.kind,revision:after.revision})
  }catch(error){console.error('CASE FAILURE',stage,error.stack||String(error));report.caseErrors??=[];report.caseErrors.push({stage,error:error.stack||String(error)});await page.screenshot({path:join(output,'journey-'+item.kind+'-failure.png')}).catch(()=>{});await page.reload();await page.locator('[data-status="ready"]').waitFor({timeout:45000})}
 }
 await page.locator('.workspace-file-open').filter({hasText:'验收流程图'}).click();await ready('验收新增节点')
 console.log('STAGE layout');stage='layout-cancel'
 const original=await savedRecord(id)
 const layout=page.getByRole('dialog',{name:'自动排版',exact:true})
 await page.getByTitle('横向排版',{exact:true}).click();await layout.getByRole('button',{name:'预览整图排版',exact:true}).click();await layout.getByRole('button',{name:'应用排版',exact:true}).waitFor({timeout:45000});await layout.getByRole('button',{name:'取消',exact:true}).click()
 let checked=await savedRecord(id);assert.equal(checked.revision,original.revision);assert.deepEqual(checked.document,original.document);report.cases.push({name:'layout-preview-cancel-preserves-document',revision:checked.revision})
 stage='layout-apply'
 await page.getByTitle('横向排版',{exact:true}).click();await layout.getByRole('button',{name:'预览整图排版',exact:true}).click();await layout.getByRole('button',{name:'应用排版',exact:true}).click({timeout:45000});await layout.waitFor({state:'hidden',timeout:45000});await page.locator('[data-status="ready"]').waitFor({timeout:45000})
 async function waitOrientation(expected){const deadline=Date.now()+45000;let current;while(Date.now()<deadline){current=await savedRecord(id);if((current.document.rendering.preferences.orientation??'vertical')===expected)return current;await new Promise(r=>setTimeout(r,200))}throw Error('orientation did not become '+expected+': '+JSON.stringify(current?.document.rendering.preferences))}
 checked=await waitOrientation('horizontal');report.cases.push({name:'horizontal-layout-applied',revision:checked.revision})
 stage='layout-undo-redo';await page.getByRole('button',{name:'撤销',exact:true}).click();await waitOrientation('vertical');await page.getByRole('button',{name:'重做',exact:true}).click();checked=await waitOrientation('horizontal');report.cases.push({name:'layout-undo-redo',revision:checked.revision})
 stage='auto-layout';await page.getByRole('button',{name:'自动排版',exact:true}).click();await layout.getByRole('button',{name:'预览整图排版',exact:true}).click();await layout.getByRole('button',{name:'应用排版',exact:true}).click({timeout:45000});await layout.waitFor({state:'hidden',timeout:45000});await page.locator('[data-status="ready"]').waitFor({timeout:45000});checked=await savedRecord(id);assert.ok(checked.document.content.nodes.some(node=>node.label==='验收新增节点'));report.cases.push({name:'auto-layout-applied',revision:checked.revision})
 stage='small-window-export';await page.setViewportSize({width:800,height:600});await page.getByRole('button',{name:'导出',exact:true}).click();const [smallDownload]=await Promise.all([page.waitForEvent('download',{timeout:180000}),page.getByRole('button',{name:'JSON 内容数据',exact:true}).click()]);await smallDownload.saveAs(join(output,'journey-small.json'));assert.ok(JSON.parse(await readFile(join(output,'journey-small.json'),'utf8')).nodes.some(node=>node.label==='验收新增节点'));await page.screenshot({path:join(output,'journey-small-window.png')});await page.setViewportSize({width:1440,height:950});report.cases.push({name:'small-window-export'})
 stage='import';await page.getByRole('button',{name:'导入到列表',exact:true}).click();const imports=page.getByRole('dialog',{name:'导入图形',exact:true});await imports.locator('input[type="file"]').first().setInputFiles({name:'旅行计划.md',mimeType:'text/markdown',buffer:Buffer.from('# 旅行计划\n## 准备\n- 订车票\n- 订酒店\n## 出发\n')});await imports.getByRole('button',{name:'导入 1 份',exact:true}).click({timeout:45000});await imports.waitFor({state:'hidden',timeout:45000});await ready('旅行计划');await frame().getByText('订车票',{exact:true}).first().waitFor();list=await cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.list());const imported=list.find(item=>item.title==='旅行计划');assert.ok(imported);const importedRecord=await savedRecord(imported.id);assert.equal(importedRecord.document.content.kind,'mindmap');assert.ok(importedRecord.document.content.nodes.some(node=>node.label==='订车票'));report.cases.push({name:'markdown-import-open',id:imported.id});await page.screenshot({path:join(output,'journey-mindmap.png')})
 }
 }
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);assert.deepEqual(report.caseErrors??[],[]);report.ok=true
}catch(error){report.stage=stage;report.error=error.stack||String(error);process.exitCode=1;if(page){await page.screenshot({path:join(output,'journey-failure.png')}).catch(()=>{});await writeFile(join(output,'journey-failure-body.txt'),await page.locator('body').innerText().catch(()=>''))}}
finally{
 await context?.close().catch(()=>{});await owned?.close().catch(()=>{});await cloud?.close().catch(()=>{});await stop(server);await stop(authority)
 assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep)&&root.includes('flymind-task-007-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})
 report.finishedAt=new Date().toISOString();await mkdir(output,{recursive:true});await writeFile(join(output,'journey-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))
}
