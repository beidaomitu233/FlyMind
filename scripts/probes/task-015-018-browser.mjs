// Focused real-browser acceptance for TASK-015 manual editing integration and
// TASK-018 selective import / image export options. Uses an isolated fixture
// cloud workspace; it never contacts a production service.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,sep} from 'node:path'
import sharp from 'sharp'
import {zipSync,strToU8} from 'fflate'
import {createCloudHTTP} from '../../server/cloud/http.ts'
import {launchHiddenBrowser} from '../../server/rendering/hidden-browser.ts'
import {resolveRuntimeAssets} from '../../server/rendering/assets.ts'
import {parseNative,attr} from '../../src/drawing/engine/drawio/xml.ts'

const output=resolve('output/playwright/task-015-018'),spaRoot=resolve(process.env.SPA_ROOT||'dist')
const root=await mkdtemp(join(tmpdir(),'flymind-t015-t018-'))
const token='task015018_fixture_abcdefghijklmnopqrstuvwxyz_0123456789'
const report={startedAt:new Date().toISOString(),scope:'isolated cloud fixture; not a production service',cases:[],errors:[],external:[]}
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
 if(req.url==='/app/flymind/session/introspect'&&body.teamId==='team-a')return reply(200,{user:{id:'tester',name:'tester'},session:{id:'task015018',expiresAt:Date.now()+3600000},team})
 return reply(404,{})
})
async function listen(instance){await new Promise((yes,no)=>{instance.once('error',no);instance.listen(0,'127.0.0.1',yes)});return 'http://127.0.0.1:'+instance.address().port}
async function stop(instance){if(!instance?.listening)return;instance.closeAllConnections();await new Promise(yes=>instance.close(yes))}
const frame=()=>page.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)').contentFrame()
async function ready(label){await page.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)').waitFor({timeout:45000});await frame().getByText(label,{exact:true}).first().waitFor({timeout:45000});await page.locator('[data-status="ready"]').waitFor({timeout:45000})}
async function savedRecord(id){return cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.getDrawing(id))}
async function waitRecord(id,predicate,label){
 const deadline=Date.now()+20000;let record
 do{record=await savedRecord(id);if(predicate(record))return record;await new Promise(resolve=>setTimeout(resolve,180))}while(Date.now()<deadline)
 throw Error('等待保存状态超时：'+label)
}
const businessCell=(xml,id)=>[...parseNative(xml).cells.values()].find(e=>attr(e.object,'fmId')===id&&(attr(e.object,'fmRole')??'main')==='main')
function xmindBytes(){return zipSync({'content.json':strToU8(JSON.stringify([
 {title:'需求表',rootTopic:{title:'需求中心',notes:{plain:{content:'验收备注'}},children:{attached:[{title:'需求分支'}]}}},
 {title:'设计表',rootTopic:{title:'设计中心',children:{attached:[{title:'设计分支'}]}}}
]))})}
const simpleModel=label=>`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" value="${label}" vertex="1" parent="1" style="fontFamily=Noto Sans CJK SC;"><mxGeometry x="10" y="10" width="140" height="70" as="geometry"/></mxCell></root></mxGraphModel>`
const multipage='<mxfile host="test" compressed="false"><diagram name="概览页">'+simpleModel('第一页节点')+'</diagram><diagram name="明细页">'+simpleModel('第二页节点')+'</diagram></mxfile>'
try{
 await mkdir(output,{recursive:true});await readFile(join(spaRoot,'index.html'))
 const controlPlaneURL=await listen(authority);server=createServer();origin=await listen(server)
 cloud=createCloudHTTP({controlPlaneURL,publicOrigin:origin,cloudDataRoot:join(root,'data'),allowInsecureLoopback:true,spaRoot,collaborationIntervalMs:150});server.on('request',cloud.app)
 owned=await launchHiddenBrowser(resolveRuntimeAssets().browserExecutable);context=await owned.browser.newContext({viewport:{width:1440,height:950},acceptDownloads:true,serviceWorkers:'block',permissions:['clipboard-read','clipboard-write']});page=await context.newPage()
 page.on('pageerror',error=>report.errors.push(error.message))
 await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin+'/')||/^(data|blob):/.test(url))return route.continue();report.external.push(url);return route.abort()})
 stage='login';await page.goto(origin+'/#/cloud?team=team-a');await page.getByLabel('手机号',{exact:true}).fill('tester');await page.getByLabel('密码',{exact:true}).fill('fixture-password');await page.getByRole('button',{name:'登录',exact:true}).click()
 await page.getByRole('button',{name:'创建第一个图形',exact:true}).waitFor({timeout:45000});const closeTour=page.getByRole('button',{name:'关闭引导',exact:true});if(await closeTour.isVisible().catch(()=>false))await closeTour.click()
 stage='create-mindmap';await page.getByRole('button',{name:'创建第一个图形',exact:true}).click();const create=page.getByRole('dialog',{name:'新建图形',exact:true});await create.getByRole('button',{name:'脑图',exact:true}).click();await create.getByLabel('新图名称',{exact:true}).fill('T015 脑图');await create.getByRole('button',{name:'创建图形',exact:true}).click();await ready('T015 脑图')
 let list=await cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.list());const mind=list.find(item=>item.title==='T015 脑图');assert.ok(mind);const mindId=mind.id
 stage='outline-insert-rename-reparent'
 await page.getByRole('button',{name:'大纲',exact:true}).click();const outline=page.locator('.diagram-outline');await outline.waitFor()
 async function insertUnder(rowLabel,text){
  await outline.locator('.outline-row',{hasText:rowLabel}).first().locator('.outline-item').click()
  await outline.getByRole('button',{name:'子主题',exact:true}).click()
  await frame().locator('.mxCellEditor:visible').first().waitFor({timeout:15000})
  await page.keyboard.insertText(text);await page.keyboard.press('Control+Enter')
  await waitRecord(mindId,record=>record.document.content.nodes.some(node=>node.label===text),'插入 '+text)
 }
 await insertUnder('T015 脑图','分支一')
 await insertUnder('T015 脑图','分支二')
 await insertUnder('分支一','子项甲')
 await outline.locator('.outline-row',{hasText:'子项甲'}).first().locator('.outline-item').dblclick()
 await outline.locator('.outline-rename').fill('子项改')
 await outline.locator('.outline-rename').press('Enter')
 await waitRecord(mindId,record=>record.document.content.nodes.some(node=>node.label==='子项改'),'大纲改名')
 let record=await savedRecord(mindId),branch2=record.document.content.nodes.find(n=>n.label==='分支二'),moved=record.document.content.nodes.find(n=>n.label==='子项改')
 await outline.locator('.outline-row',{hasText:'子项改'}).first().dragTo(outline.locator('.outline-row',{hasText:'分支二'}).first())
 record=await waitRecord(mindId,record=>record.document.content.nodes.find(n=>n.id===moved.id)?.parentId===branch2.id,'拖拽换父')
 report.cases.push({name:'mindmap-outline-insert-rename-reparent',nodes:record.document.content.nodes.length})
 stage='paste-multiline'
 await outline.locator('.outline-row',{hasText:'T015 脑图'}).first().locator('.outline-item').click()
 await page.evaluate(()=>navigator.clipboard.writeText('粘贴根\n  粘贴子'))
 await page.evaluate(()=>{const win=document.querySelector('.drawio-viewport-active iframe')?.contentWindow;win?.focus();win?.document.querySelector('.geDiagramContainer')?.focus()})
 await page.keyboard.press('Control+v')
 await waitRecord(mindId,record=>record.document.content.nodes.some(n=>n.label==='粘贴根')&&record.document.content.nodes.some(n=>n.label==='粘贴子'),'多行粘贴')
 report.cases.push({name:'mindmap-multiline-paste'})
 stage='fold-persist'
 await outline.getByRole('button',{name:'折叠分支二',exact:true}).click()
 record=await waitRecord(mindId,record=>{const xml=record.document.rendering.engine.xml,parent=businessCell(xml,branch2.id),child=businessCell(xml,moved.id);return attr(parent?.cell,'collapsed')==='1'&&attr(child?.cell,'visible')==='0'},'折叠保存')
 await page.reload();const closeAfter=page.getByRole('button',{name:'关闭引导',exact:true});if(await closeAfter.isVisible().catch(()=>false))await closeAfter.click();await ready('T015 脑图')
 record=await savedRecord(mindId);assert.equal(attr(businessCell(record.document.rendering.engine.xml,branch2.id)?.cell,'collapsed'),'1');assert.equal(attr(businessCell(record.document.rendering.engine.xml,moved.id)?.cell,'visible'),'0')
 report.cases.push({name:'mindmap-fold-persist-reopen',revision:record.revision})
 await outline.getByRole('button',{name:'展开分支二',exact:true}).click().catch(()=>{})
 stage='batch-style-ui'
 record=await savedRecord(mindId);const branch1=record.document.content.nodes.find(n=>n.label==='分支一')
 await page.evaluate(ids=>{
  const editor=document.querySelector('.drawio-viewport-active iframe')?.contentWindow?.flyMindTopicEditor
  if(!editor)throw Error('topic editor missing');editor.selectNodes(ids)
 },[branch1.id,branch2.id])
 await page.getByRole('button',{name:'属性面板',exact:true}).click()
 await page.locator('.studio-inspector-fields',{hasText:'批量样式'}).waitFor()
 await page.getByLabel('批量填充颜色').evaluate(input=>{input.value='#ff0000';input.dispatchEvent(new Event('input',{bubbles:true}))})
 await page.locator('.studio-inspector-fields',{hasText:'批量样式'}).locator('input[type=checkbox]').first().check()
 await page.getByRole('button',{name:'应用到所选节点',exact:true}).click()
 await waitRecord(mindId,record=>{const xml=record.document.rendering.engine.xml;return [branch1,branch2].every(node=>(attr(businessCell(xml,node.id)?.cell,'style')??'').includes('fillColor=#ff0000'))},'批量样式保存')
 report.cases.push({name:'mindmap-batch-style-save'})
 stage='transparent-scale-export'
 await page.getByRole('button',{name:'导出',exact:true}).click();await page.getByLabel('透明背景').check();await page.getByLabel('图片导出清晰度').selectOption('2')
 const [pngDownload]=await Promise.all([page.waitForEvent('download',{timeout:180000}),page.getByRole('button',{name:'PNG 图片',exact:true}).click()])
 const pngPath=join(output,'mindmap-transparent-2x.png');await pngDownload.saveAs(pngPath);const pngBytes=await readFile(pngPath),pngMeta=await sharp(pngBytes).metadata()
 assert.equal(pngMeta.format,'png');assert.equal(pngMeta.width%2,0);assert.ok(pngMeta.hasAlpha)
 const corner=await sharp(pngBytes).ensureAlpha().extract({left:0,top:0,width:1,height:1}).raw().toBuffer();assert.equal(corner[3],0,'透明背景 PNG 角像素 alpha 必须为 0')
 assert.ok(pngMeta.width>=1000,'2x export should have doubled dimensions: '+pngMeta.width+'x'+pngMeta.height)
 report.cases.push({name:'export-transparent-scale-ui',width:pngMeta.width,height:pngMeta.height,bytes:pngBytes.length})
 stage='selective-import'
 await page.getByRole('button',{name:'导入到列表',exact:true}).click();const imports=page.getByRole('dialog',{name:'导入图形',exact:true});await imports.waitFor()
 await imports.locator('input[type="file"]').first().setInputFiles([
  {name:'计划.xmind',mimeType:'application/vnd.xmind.workbook',buffer:Buffer.from(xmindBytes())},
  {name:'双页.drawio',mimeType:'application/xml',buffer:Buffer.from(multipage)}
 ])
 await imports.locator('.import-row').nth(3).waitFor({timeout:20000})
 assert.equal(await imports.locator('.import-row').count(),4)
 assert.ok((await imports.locator('.import-part').allTextContents()).some(text=>text.includes('工作表 1')))
 assert.ok((await imports.locator('.import-part').allTextContents()).some(text=>text.includes('第 1 页')))
 assert.ok((await imports.locator('.import-hint').allTextContents()).some(text=>text.includes('备注或标注不保留')))
 // Keep only the first sheet and the first page selected; the other two rows are user-visible independent choices.
 for(const row of [1,3])await imports.locator('.import-row').nth(row).locator('input[type=checkbox]').uncheck()
 await imports.getByRole('button',{name:'导入 2 份',exact:true}).click()
 await imports.locator('.import-chip[data-tone="ok"]').first().waitFor({timeout:45000})
 await imports.getByRole('button',{name:'关闭',exact:true}).click()
 list=await cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.list())
 assert.ok(list.some(item=>item.title==='需求中心'));assert.ok(list.some(item=>item.title==='双页 · 概览页'))
 assert.ok(!list.some(item=>item.title==='设计中心'));assert.ok(!list.some(item=>item.title==='双页 · 明细页'))
 report.cases.push({name:'multi-sheet-page-selective-import',diagrams:list.length})
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);report.ok=true
}catch(error){report.stage=stage;report.error=error.stack||String(error);process.exitCode=1;if(page){await page.screenshot({path:join(output,'failure.png')}).catch(()=>{});await writeFile(join(output,'failure-body.txt'),await page.locator('body').innerText().catch(()=>''))}}
finally{
 await context?.close().catch(()=>{});await owned?.close().catch(()=>{});await cloud?.close().catch(()=>{});await stop(server);await stop(authority)
 assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep)&&root.includes('flymind-t015-t018-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})
 report.finishedAt=new Date().toISOString();await mkdir(output,{recursive:true});await writeFile(join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))
}
