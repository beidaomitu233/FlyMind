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

const handoffOnly=process.argv.includes('--handoff')
const selectionRace=process.argv.includes('--selection-race')
const previewSize=process.argv.includes('--preview-size')
const output=resolve(selectionRace?'output/playwright/task-022/selection-race':handoffOnly?'output/playwright/task-022/handoff':previewSize?'output/playwright/task-022/preview-size-final':'output/playwright/task-007'),spaRoot=resolve(process.env.SPA_ROOT||'dist')
const root=await mkdtemp(join(tmpdir(),'flymind-assistant-journey-'))
const token='assistant_fixture_abcdefghijklmnopqrstuvwxyz_0123456789',modelKey='assistant-fixture-key'
const oldEnv=Object.fromEntries(['FLYMIND_AI_BASE_URL','FLYMIND_AI_MODEL','FLYMIND_AI_API_KEY'].map(key=>[key,process.env[key]]))
const report={startedAt:new Date().toISOString(),scope:'isolated cloud and loopback model fixtures; no production data',spaRoot,cases:[],errors:[],external:[],failedResponses:[]}
const modelCalls=[]
let holdPreview,notifyPreview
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
  if(request.prompt==='仅调整当前资料节点'){notifyPreview();await holdPreview}
  if(request.current){assert.ok(request.current.nodes.some(node=>node.id==='task'));modelCalls.push({mode:'edit',kind:request.kind,id:request.current.id,selection:request.selection});proposal={summary:'更新验收主题',operations:[{op:'update_node',id:'task',changes:{label:request.prompt==='仅调整当前资料节点'?'仅作延迟测试':request.prompt==='整体检查这张图'?'整体复核内容':'验收更新内容'}}]}}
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
async function verifyHandoff(other){
 stage='open-mindmap'
 await page.locator('[data-diagram-id="another-map"] .workspace-file-open').click()
 await ready('核对资料')
 const before=await stableSaved(other.id)
 await page.getByRole('button',{name:'AI 绘图',exact:true}).click()
 const panel=page.locator('.drawing-assistant')
 const prompt=panel.getByLabel('绘图需求',{exact:true})
 await prompt.waitFor()
 const fallback=panel.getByLabel('复制给 Agent 的内容')
 const copyButton=panel.getByRole('button',{name:'复制绘图需求'})
 await copyButton.waitFor()
 report.withoutSelection=await panel.locator('.assistant-example').first().innerText()
 assert.doesNotMatch(report.withoutSelection,/选中主题|选中节点/)
 assert.match(report.withoutSelection,/整体|整图|整张/)
 await prompt.fill('整体核对这张图的分支命名')
 await copyButton.click()
 await fallback.waitFor()
 const wholeHandoff=await fallback.inputValue()
 report.wholeHandoff=wholeHandoff
 for (const value of ['team-a','another-map','整图编辑','允许调整全部对象','保留图形 ID','无关内容','整体核对这张图的分支命名'])assert.ok(wholeHandoff.includes(value))
 assert.ok(!wholeHandoff.includes('编辑范围以这些元素为锚点')&&!wholeHandoff.includes('重点处理元素'))
 assert.ok(!wholeHandoff.includes(token))
 report.cases.push({name:'whole-diagram-handoff-scope'})
 await frame().getByText('核对资料',{exact:true}).first().click({force:true})
 await panel.getByText(/已选.*核对资料/).first().waitFor()
 report.withSelection=await panel.locator('.assistant-example').first().innerText()
 assert.match(report.withSelection,/选中主题|选中节点/)
 await prompt.fill('把选中节点改成资料复核')
 await fallback.waitFor({state:'hidden'})
 await copyButton.click()
 await fallback.waitFor()
 const handoff=await fallback.inputValue()
 report.handoff=handoff
 for (const value of ['team-a','another-map','task','资料复核','编辑范围以这些元素为锚点','仅进行与这些元素直接相关的修改或新增','其余对象、布局和样式保持不变'])assert.ok(handoff.includes(value))
 assert.ok(!handoff.includes('整图编辑'))
 assert.ok(!handoff.includes(token))
 assert.equal(modelCalls.length,0)
 assert.deepEqual(await saved(other.id),before)
 report.cases.push({name:'clipboard-denied-retains-scope'})
 stage='explicit-whole-handoff'
 await page.getByRole('button',{name:'整图编辑',exact:true}).click()
 await copyButton.click()
 await fallback.waitFor()
 const explicitWhole=await fallback.inputValue()
 assert.ok(explicitWhole.includes('整图编辑：允许调整全部对象'))
 assert.ok(!explicitWhole.includes('编辑范围以这些元素为锚点'))
 assert.deepEqual(await saved(other.id),before)
 report.cases.push({name:'explicit-whole-handoff-scope'})
 await page.getByRole('button',{name:'选区局部',exact:true}).click()
 await fallback.waitFor({state:'hidden'})
 stage='connect-panel'
 await panel.getByRole('button',{name:'连接 Agent'}).click()
 const install=await page.getByLabel('给 Agent 的安装消息').inputValue()
 report.install=install
 assert.ok(install.includes('teamId=team-a')&&install.includes('diagramId=another-map'))
 await page.getByRole('button',{name:'关闭连接面板'}).click()
 assert.equal(await prompt.inputValue(),'把选中节点改成资料复核')
 report.cases.push({name:'agent-install-target-and-draft'})
 stage='change-selection'
 await frame().getByText('结果交付',{exact:true}).first().click()
 await fallback.waitFor({state:'hidden'})
 report.cases.push({name:'selection-change-clears-old-copy'})
 stage='external-write'
 await cloud.workspaces.run(token,'team-a','diagram:write',workspace=>workspace.diagrams.patchAI(other.id,{operations:[{op:'update_node',id:'task',changes:{label:'资料复核'}}],expectedRevision:before.revision,requestId:'agent-changed'},workspace.diagrams.dataRootId))
 await panel.getByRole('button',{name:'刷新图形'}).click()
 await ready('资料复核')
 const after=await saved(other.id)
 assert.equal(after.revision,before.revision+1)
 assert.equal((await list()).length,1)
 assert.equal(modelCalls.length,0)
 report.cases.push({name:'external-write-same-document',revision:after.revision})
 stage='delayed-clipboard'
 await frame().getByText('结果交付',{exact:true}).first().click()
 await panel.getByText(/已选.*结果交付/).first().waitFor()
 await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
  writeText:()=>new Promise((_,reject)=>{window.rejectCopy=()=>reject(new Error('copy denied'))})
 }}))
 await prompt.fill('仅修改当前交付主题')
 await panel.getByRole('button',{name:'复制绘图需求'}).click()
 await page.waitForFunction(()=>typeof window.rejectCopy==='function')
 await frame().getByText('资料复核',{exact:true}).first().click()
 await panel.getByText(/已选.*资料复核/).first().waitFor()
 await page.evaluate(()=>window.rejectCopy())
 await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok()))))
 report.lateFallback=await fallback.isVisible()?await fallback.inputValue():''
 assert.equal(report.lateFallback,'','旧选区的剪贴板失败响应不能恢复过期指令')
 assert.deepEqual(await saved(other.id),after)
 report.cases.push({name:'late-clipboard-result-discarded'})
 stage='delayed-clipboard-resolve'
 await frame().getByText('结果交付',{exact:true}).first().click()
 await panel.getByText(/已选.*结果交付/).first().waitFor()
 await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
  writeText:()=>new Promise(resolve=>{window.resolveCopy=()=>resolve()})
 }}))
 await prompt.fill('延迟成功不应恢复已复制')
 await panel.locator('.assistant-cta').first().click()
 await page.waitForFunction(()=>typeof window.resolveCopy==='function')
 await frame().getByText('资料复核',{exact:true}).first().click()
 await panel.getByText(/已选.*资料复核/).first().waitFor()
 await page.evaluate(()=>window.resolveCopy())
 await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok()))))
 report.lateCopied=await panel.locator('.assistant-cta').first().innerText()
 assert.equal(report.lateCopied.trim(),'复制绘图需求','旧选区的剪贴板成功响应不能恢复已复制状态')
 assert.equal(await fallback.isVisible(),false)
 assert.deepEqual(await saved(other.id),after)
 report.cases.push({name:'late-clipboard-success-discarded'})
 stage='rapid-clipboard-latest'
 await page.evaluate(()=>{
  window.copyCalls=[]
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
   writeText:text=>new Promise((resolve,reject)=>{window.copyCalls.push({text,resolve,reject})})
  }})
 })
 const copyCta=panel.locator('.assistant-cta').first()
 await copyCta.click()
 await page.waitForFunction(()=>window.copyCalls?.length===1)
 await copyCta.click()
 await page.waitForFunction(()=>window.copyCalls?.length===2)
 report.rapidCopyFrozen=await page.evaluate(()=>window.copyCalls.map(call=>call.text))
 assert.equal(report.rapidCopyFrozen.length,2)
 assert.ok(report.rapidCopyFrozen.every(text=>text.includes('延迟成功不应恢复已复制')&&text.includes('编辑范围以这些元素为锚点：task')))
 await page.evaluate(()=>{window.copyCalls[0].reject(new Error('first copy denied'));window.copyCalls[1].resolve()})
 await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok()))))
 report.rapidCopyButton=await copyCta.innerText()
 assert.equal(report.rapidCopyButton.trim(),'已复制，粘贴到 Agent','快速连续复制时只能采用最后一次请求的结果')
 assert.equal(await fallback.isVisible(),false,'旧请求失败不能留下过期手工复制文本')
 assert.deepEqual(await saved(other.id),after)
 report.cases.push({name:'rapid-clipboard-latest-result'})
}
async function verifySelectionRace(other){
 stage='change-selection-during-generation'
 await page.locator('[data-diagram-id="another-map"] .workspace-file-open').click()
 await ready('核对资料')
 const before=await stableSaved(other.id)
 await page.getByRole('button',{name:'AI 绘图',exact:true}).click()
 const prompt=page.getByLabel('绘图需求',{exact:true})
 const selectCanvasNodes=ids=>page.evaluate(ids=>{
  const iframe=document.querySelector('.drawio-viewport-active iframe')
  const editor=iframe?.contentWindow?.flyMindTopicEditor
  if(!editor)throw Error('topic editor unavailable')
  editor.selectNodes(ids)
 },ids)
 await selectCanvasNodes(['task'])
 await page.locator('.drawing-assistant').getByText(/核对资料/).first().waitFor({timeout:3000})
 await prompt.fill('仅调整当前资料节点')
 let release
 const requested=new Promise(resolve=>{notifyPreview=resolve})
 holdPreview=new Promise(resolve=>{release=resolve})
 const received=page.waitForResponse(r=>r.url().endsWith('/assistant/preview'),{timeout:15000})
 received.catch(()=>{})
 try{
   await page.getByRole('button',{name:'生成预览',exact:true}).click()
   await Promise.race([requested,new Promise((_,reject)=>setTimeout(()=>reject(Error('preview not dispatched')),10000).unref())])
   await selectCanvasNodes(['deliver'])
   await page.locator('.drawing-assistant').getByText(/结果交付/).first().waitFor({timeout:3000})
 }finally{release()}
 const response=await received
 assert.equal(response.status(),200)
 await response.finished()
 await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
 assert.deepEqual(modelCalls[0].selection,['task'])
 assert.deepEqual(await saved(other.id),before)
 assert.equal(await prompt.inputValue(),'仅调整当前资料节点')
 const dialog=page.getByRole('dialog',{name:'AI 绘图预览'})
 assert.equal(await dialog.isVisible(),false,'选区改变后旧提案不应弹出')
 await page.locator('.drawing-assistant .assistant-error').filter({hasText:'选区已变化'}).waitFor({timeout:3000})
 report.cases.push({name:stage})
 stage='oversized-selection-rejected'
 const bulkIds=Array.from({length:101},(_,index)=>'bulk_'+index)
 await page.evaluate(ids=>{
  const iframe=document.querySelector('.drawio-viewport-active iframe')
  const editor=iframe?.contentWindow?.flyMindTopicEditor
  if(!editor)throw Error('topic editor unavailable')
  editor.selectNodes(ids)
 },bulkIds)
 await page.locator('.drawing-assistant').getByText(/已选 101 项/).waitFor({timeout:5000})
 const modelCount=modelCalls.length
 await page.getByRole('button',{name:'生成预览',exact:true}).click()
 await page.locator('.drawing-assistant .assistant-error').filter({hasText:'超过 100 项'}).waitFor({timeout:3000})
 assert.equal(modelCalls.length,modelCount,'超过 100 项不得联系模型')
 assert.deepEqual(await saved(other.id),before)
 report.cases.push({name:stage})
}
async function verifyPreviewSize(){
 stage='preview-size-direct-small'
 const beforeList=await list(),beforeGroups=await groups()
 await page.setViewportSize({width:640,height:360})
 await page.getByRole('button',{name:/^AI 绘图/}).click({timeout:6000})
 const prompt=page.getByLabel('绘图需求',{exact:true})
 await prompt.fill('制作验收图，表达申请受理和资料核验')
 const generate=page.getByRole('button',{name:'生成预览',exact:true})
 await generate.click()
 const dialog=page.getByRole('dialog',{name:'AI 绘图预览',exact:true})
 await dialog.waitFor({timeout:45000})
 await previewVisible(dialog,'核对资料')
 const measure=async label=>{
  await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok()))))
  const viewportBounds=await dialog.locator('iframe').first().evaluate(async frame=>{
   const doc=frame.contentDocument
   await doc.fonts.ready
   await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
   const area=doc.querySelector('.geDiagramContainer').getBoundingClientRect()
   const clip=frame.closest('.assistant-canvas').getBoundingClientRect()
   const origin=frame.getBoundingClientRect()
   const labels=['AI 验收图形','接收申请','核对资料','完成受理']
   const elements=[...doc.querySelectorAll('.geDiagramContainer foreignObject div,.geDiagramContainer text')]
   return labels.map(label=>{
    const el=elements.find(el=>el.textContent.trim()===label&&el.getBoundingClientRect().height>0)
    if(!el)return {label,missing:true}
    const range=doc.createRange()
    range.selectNodeContents(el)
    const box=el.closest('foreignObject')?range.getBoundingClientRect():el.getBoundingClientRect()
    const margins=[
     box.left-Math.max(0,area.left,clip.left-origin.left),
     box.top-Math.max(0,area.top,clip.top-origin.top),
     Math.min(frame.clientWidth,area.right,clip.right-origin.left)-box.right,
     Math.min(frame.clientHeight,area.bottom,clip.bottom-origin.top)-box.bottom
    ]
    return {label,margins:margins.map(Math.round)}
   })
  })
  assert.ok(viewportBounds.every(row=>row.margins?.every(distance=>distance>=-1)),label+' 预览节点越界 '+JSON.stringify(viewportBounds))
  const value=await dialog.evaluate(element=>{
   const rect=element.getBoundingClientRect()
   const buttons=[...element.querySelectorAll('button')].map(button=>{
    const box=button.getBoundingClientRect(),style=getComputedStyle(button)
    return {label:(button.getAttribute('aria-label')||button.textContent||'').trim(),top:box.top,bottom:box.bottom,left:box.left,right:box.right,visible:style.display!=='none'&&style.visibility!=='hidden'&&box.width>0&&box.height>0}
   }).filter(button=>button.visible)
   return {dialogTop:rect.top,dialogRight:rect.right,dialogBottom:rect.bottom,extraWidth:element.scrollWidth-element.clientWidth,extraHeight:element.scrollHeight-element.clientHeight,buttons}
  })
  const viewport=page.viewportSize()
  assert.ok(viewport)
  const item={label,width:viewport.width,height:viewport.height,viewportBounds,...value}
  assert.ok(item.dialogTop>=-1&&item.dialogBottom<=item.height+1,`对话框高度越界: ${JSON.stringify(item)}`)
  assert.ok(item.dialogRight<=item.width+1,`对话框宽度越界: ${JSON.stringify(item)}`)
  assert.ok(item.extraWidth<=1&&item.extraHeight<=1,`对话框内部溢出: ${JSON.stringify(item)}`)
  assert.ok(item.buttons.length>=3,`预览按钮不完整: ${JSON.stringify(item)}`)
  for(const button of item.buttons){
   assert.ok(button.top>=-1&&button.bottom<=item.height+1,`按钮纵向不可见: ${button.label}`)
   assert.ok(button.left>=-1&&button.right<=item.width+1,`按钮横向不可见: ${button.label}`)
  }
  report.cases.push(item)
  await page.screenshot({path:join(output,'preview-'+label+'.png')})
 }
 await measure('640x360-direct')
 for(const [width,height] of [[1280,720],[420,760],[640,360]]){
  await page.setViewportSize({width,height})
  await measure(width+'x'+height)
 }
 stage='escape-cancelled-no-write'
 await page.keyboard.press('Escape')
 await dialog.waitFor({state:'hidden'})
 assert.equal(await prompt.inputValue(),'制作验收图，表达申请受理和资料核验')
 assert.deepEqual(await list(),beforeList)
 assert.deepEqual(await groups(),beforeGroups)
 report.cases.push({name:'escape-cancelled-no-write',focus:await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')||document.activeElement?.textContent?.trim()||document.activeElement?.tagName)})
 stage='memory-low-keeps-draft'
 const callsBefore=modelCalls.length,requirement='资源不足时保留这个需求'
 let intercepted=0
 const memoryFailure=async route=>{
  intercepted++
  await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({code:'HEAVY_WORK_MEMORY_LOW',error:'云端服务暂时不可用，请稍后重试'})})
 }
 await page.route('**/assistant/preview',memoryFailure)
 await prompt.fill(requirement)
 await generate.click()
 await page.locator('.drawing-assistant .assistant-error').filter({hasText:'当前绘图资源繁忙'}).waitFor({timeout:5000})
 assert.equal(await prompt.inputValue(),requirement)
 assert.equal(await prompt.isDisabled(),false)
 assert.equal(await generate.isEnabled(),true)
 assert.equal(await dialog.isVisible(),false)
 assert.equal(intercepted,1)
 assert.equal(modelCalls.length,callsBefore)
 await page.unroute('**/assistant/preview',memoryFailure)
 await generate.click()
 await dialog.waitFor({timeout:45000})
 assert.equal(modelCalls.length,callsBefore+1)
 await previewVisible(dialog,'核对资料')
 await measure('640x360-after-reopen')
 await dialog.getByRole('button',{name:'返回修改',exact:true}).click()
 await dialog.waitFor({state:'hidden'})
 report.cases.push({name:'memory-low-keeps-draft-and-manual-retry',intercepted,retriedModelCalls:1})
}
async function verifyAssistant(other){
 const beforeList=await list(),beforeGroups=await groups()
 stage='create-preview';await page.getByRole('button',{name:/AI 绘图/}).first().click();await page.getByLabel('绘图需求',{exact:true}).fill('制作验收图，表达申请受理和资料核验');await page.getByRole('button',{name:'生成预览',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'AI 绘图预览',exact:true});await dialog.waitFor({timeout:45000});await dialog.getByRole('button',{name:'创建并打开',exact:true}).waitFor({timeout:45000})
 assert.equal(modelCalls.length,1);assert.equal(modelCalls[0].mode,'create');const kind=modelCalls[0].kind,firstLabel=businessContent(kind).nodes.find(node=>node.id==='task').label
 await previewVisible(dialog,firstLabel);assert.deepEqual(await list(),beforeList);assert.deepEqual(await groups(),beforeGroups)
 const createText=await dialog.innerText()
 assert.ok(createText.includes('实际修改清单')&&createText.includes('创建《AI 验收图形》')&&createText.includes('个节点'),createText)
 await page.screenshot({path:join(output,'assistant-create-preview.png')});report.cases.push({name:'create-preview-no-write',kind})
 stage='create-confirm';await dialog.getByRole('button',{name:'创建并打开',exact:true}).click();await dialog.waitFor({state:'hidden',timeout:45000});await ready(firstLabel)
 const createdList=await list(),created=createdList.find(item=>item.title==='AI 验收图形');assert.ok(created);assert.equal(createdList.length,beforeList.length+1)
 const id=created.id,original=await stableSaved(id);assert.equal(original.document.content.kind,kind);assert.equal(original.document.content.nodes.find(node=>node.id==='task').label,firstLabel)
 report.cases.push({name:'confirmed-create-opens-canvas',id,revision:original.revision});await page.screenshot({path:join(output,'assistant-created.png')})
 stage='select-target'
 await frame().getByText(firstLabel,{exact:true}).first().click()
 await page.locator('.drawing-assistant').getByText(/已选\s*\d+\s*项/).first().waitFor({timeout:5000})
 stage='edit-preview';const prompt=page.getByLabel('绘图需求',{exact:true});await prompt.waitFor({state:'visible',timeout:45000});await prompt.fill('把资料核验改为验收更新内容');await page.getByRole('button',{name:'生成预览',exact:true}).click();await dialog.waitFor({timeout:45000});await dialog.getByRole('button',{name:'应用修改',exact:true}).waitFor({timeout:45000})
 assert.equal(modelCalls.length,2);assert.deepEqual(modelCalls[1].selection,['task']);assert.equal(modelCalls[1].mode,'edit');assert.equal(modelCalls[1].id,id);await previewVisible(dialog,'验收更新内容')
 report.previewText=await dialog.innerText()
 assert.ok(report.previewText.includes('实际修改清单'),report.previewText)
 assert.ok(report.previewText.includes('修改节点“'+firstLabel+'”'),report.previewText)
 assert.ok(report.previewText.includes('“'+firstLabel+'” → “验收更新内容”'),report.previewText)
 assert.deepEqual(await saved(id),original);assert.equal((await list()).length,createdList.length);await page.screenshot({path:join(output,'assistant-edit-preview.png')});report.cases.push({name:'edit-preview-no-write',revision:original.revision})
 stage='cancel-edit'
 await dialog.getByRole('button',{name:'返回修改',exact:true}).click()
 await dialog.waitFor({state:'hidden'})
 assert.equal(await prompt.inputValue(),'把资料核验改为验收更新内容')
 assert.deepEqual(await saved(id),original)
 report.cases.push({name:'cancel-keeps-draft-without-write'})
 stage='reopen-edit'
 await page.getByRole('button',{name:'生成预览',exact:true}).click()
 await previewVisible(dialog,'验收更新内容')
 assert.equal(modelCalls[2].id,id)
 assert.deepEqual(modelCalls[2].selection,['task'])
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
 stage='explicit-whole-diagram-scope'
 await frame().getByText('验收更新内容',{exact:true}).first().click()
 await page.locator('.drawing-assistant').getByText(/已选\s*\d+\s*项/).first().waitFor({timeout:5000})
 await page.getByRole('button',{name:'整图编辑',exact:true}).click()
 assert.equal(await page.getByRole('button',{name:'整图编辑',exact:true}).getAttribute('aria-pressed'),'true')
 assert.match(await page.locator('.drawing-assistant .assistant-example').innerText(),/整体优化|整体/)
 await page.locator('.studio-appearance-switch button[aria-label="深色主题"]').click()
 await page.locator('.studio-root[data-appearance="dark"]').waitFor({timeout:5000})
 await prompt.fill('整体检查这张图')
 const wholeBefore=await saved(id)
 await page.getByRole('button',{name:'生成预览',exact:true}).click()
 await dialog.waitFor({timeout:45000})
 assert.deepEqual(modelCalls.at(-1).selection,[])
 assert.ok((await dialog.innerText()).includes('实际修改清单'))
 assert.equal(await dialog.locator('.drawio-host-surface').getAttribute('data-appearance'),'dark')
 report.cases.push({name:'dark-preview-uses-dark-canvas'})
 await dialog.getByRole('button',{name:'返回修改',exact:true}).click()
 await dialog.waitFor({state:'hidden'})
 assert.equal(await prompt.inputValue(),'整体检查这张图')
 assert.deepEqual(await saved(id),wholeBefore)
 await page.getByRole('button',{name:'选区局部',exact:true}).click()
 assert.equal(await page.getByRole('button',{name:'选区局部',exact:true}).getAttribute('aria-pressed'),'true')
 await page.locator('.studio-appearance-switch button[aria-label="浅色主题"]').click()
 await page.locator('.studio-root[data-appearance="light"]').waitFor({timeout:5000})
 report.cases.push({name:'explicit-whole-diagram-scope-sends-empty-selection'})
 stage='switch-during-preview'
 const snapshot=await saved(id),otherSnapshot=await saved(other.id)
 let started,release
 const requested=new Promise(ok=>notifyPreview=ok)
 holdPreview=new Promise(ok=>release=ok)
 const received=page.waitForResponse(r=>r.url().endsWith('/assistant/preview'),{timeout:15000})
 received.catch(()=>{})
 await prompt.fill('仅调整当前资料节点')
 await page.getByRole('button',{name:'生成预览',exact:true}).click()
 try {
   await Promise.race([requested,new Promise((_,fail)=>setTimeout(()=>fail(Error('preview not dispatched')),12000).unref())])
   await page.locator('[data-diagram-id="another-map"] .workspace-file-open').click({timeout:6000})
   await ready('申请受理')
 }finally{release()}
 const reply=await received
 assert.equal(reply.status(),200)
 await reply.finished()
 await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok()))))
 assert.equal(await dialog.isVisible(),false)
 assert.equal(await prompt.inputValue(),'')
 assert.deepEqual(await saved(id),snapshot)
 assert.deepEqual(await saved(other.id),otherSnapshot)
 report.cases.push({name:'stale-preview-cannot-overwrite-second-diagram'})
}
try{
 await mkdir(output,{recursive:true});await readFile(join(spaRoot,'index.html'))
 const controlPlaneURL=await listen(authority),modelURL=await listen(model)
 if(handoffOnly){for(const key of Object.keys(oldEnv))delete process.env[key]}
 else {process.env.FLYMIND_AI_BASE_URL=modelURL+'/v1';process.env.FLYMIND_AI_MODEL='fixture-model';process.env.FLYMIND_AI_API_KEY=modelKey}
 server=createServer();origin=await listen(server)
 cloud=createCloudHTTP({controlPlaneURL,publicOrigin:origin,cloudDataRoot:join(root,'data'),allowInsecureLoopback:true,spaRoot,collaborationIntervalMs:150});server.on('request',cloud.app)
 owned=await launchHiddenBrowser(resolveRuntimeAssets().browserExecutable);context=await owned.browser.newContext({viewport:{width:1440,height:950},serviceWorkers:'block'});if(handoffOnly)await context.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('copy denied')}}}))
 page=await context.newPage()
 page.on('crash',()=>report.errors.push('page crash'));owned.browser.on('disconnected',()=>{if(!report.ok&&!report.error)report.errors.push('disconnected')})
 page.on('pageerror',error=>report.errors.push(error.message))
 page.on('response',async response=>{if(response.status()<400)return;try{const value=await response.json();report.failedResponses.push({path:new URL(response.url()).pathname,status:response.status(),code:value.code,error:value.error})}catch{report.failedResponses.push({path:new URL(response.url()).pathname,status:response.status()})}})
 await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin+'/')||/^(data|blob):/.test(url))return route.continue();report.external.push(url);return route.abort()})
 const other=businessContent('mindmap','another-map')
 other.title='另一张验收图'
 if(selectionRace)for(let index=0;index<101;index++)other.nodes.push({id:'bulk_'+index,kind:'topic',label:'批量'+index,parentId:'task'})
 await cloud.workspaces.run(token,'team-a','diagram:write',workspace=>workspace.diagrams.create({content:other,requestId:'seed-other'},workspace.diagrams.dataRootId))
 stage='login';await page.goto(origin+'/#/cloud?team=team-a');await page.getByLabel('手机号',{exact:true}).fill('tester');await page.getByLabel('密码',{exact:true}).fill('fixture-password');await page.getByRole('button',{name:'登录',exact:true}).click()
 await page.getByRole('button',{name:'创建第一个图形',exact:true}).waitFor({timeout:45000});const closeTour=page.getByRole('button',{name:'关闭引导',exact:true});if(await closeTour.isVisible().catch(()=>false))await closeTour.click()
 if(selectionRace)await verifySelectionRace(other)
 else if(handoffOnly)await verifyHandoff(other)
 else if(previewSize)await verifyPreviewSize()
 else await verifyAssistant(other)
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);report.ok=true
}catch(error){report.stage=stage;report.error=error.stack||String(error);process.exitCode=1;if(page){await page.screenshot({path:join(output,'assistant-failure.png')}).catch(()=>{});await writeFile(join(output,'assistant-failure-body.txt'),await page.locator('body').innerText().catch(()=>''))}}
finally{
 await context?.close().catch(()=>{});await owned?.close().catch(()=>{});await cloud?.close().catch(()=>{});await stop(server);await stop(authority);await stop(model)
 for(const [key,value] of Object.entries(oldEnv)){if(value===undefined)delete process.env[key];else process.env[key]=value}
 assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep)&&root.includes('flymind-assistant-journey-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})
 report.modelCalls=modelCalls;report.finishedAt=new Date().toISOString();await mkdir(output,{recursive:true});await writeFile(join(output,'assistant-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))
}
