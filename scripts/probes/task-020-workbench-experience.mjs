// Focused real-browser acceptance probe for TASK-020 workbench experience:
// keyboard create/cancel/group/search/export, popup focus restore, light/dark
// contrast, responsive 1280x720 / 420x760 / approximated 200% zoom, and the
// delayed-reveal loading boot card. Uses an isolated fixture cloud workspace;
// it never contacts a production service or any external host.
//
// The product implementation (Ctrl+Alt+N/E/G shortcuts, focus trap/restore,
// keyboard-positioned menus, theme tokens) is being written concurrently.
// This probe is intentionally STRICT: failures against the pre-implementation
// product are expected and must be fixed in the product, not weakened here.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,sep} from 'node:path'
import {createCloudHTTP} from '../../server/cloud/http.ts'
import {launchHiddenBrowser} from '../../server/rendering/hidden-browser.ts'
import {resolveRuntimeAssets} from '../../server/rendering/assets.ts'

const output=resolve('output/playwright/task-020-experience'),spaRoot=resolve(process.env.SPA_ROOT||'dist')
const root=await mkdtemp(join(tmpdir(),'flymind-t020-exp-'))
const token='task020_fixture_abcdefghijklmnopqrstuvwxyz_0123456789'
const report={startedAt:new Date().toISOString(),scope:'isolated cloud fixture; not a production service',task:'TASK-020 workbench experience',cases:[],errors:[],external:[]}
let cloud,owned,context,page,server,origin,stage='start',onboardingSettled=false
const groupName='验收分组T020',diagramTitle='T020 键盘验收图'
const authority=createServer(async(req,res)=>{
 let raw='';for await(const part of req)raw+=part
 const body=raw?JSON.parse(raw):{},authenticated=req.headers.authorization==='Bearer '+token
 res.setHeader('Content-Type','application/json')
 const reply=(status,data)=>{res.statusCode=status;res.end(JSON.stringify({code:status,message:'fixture',data}))}
 const team={id:'team-a',name:'验收团队',role:'editor'}
 if(req.url==='/app/flymind/auth/login'&&body.phone==='tester'&&body.password==='fixture-password')return reply(200,{sessionToken:token,expiresAt:Date.now()+3600000,user:{id:'tester',name:'tester'}})
 if(!authenticated)return reply(401,{})
 if(req.url==='/app/flymind/auth/me')return reply(200,{user:{id:'tester',name:'tester'},expiresAt:Date.now()+3600000,teams:[team]})
 if(req.url==='/app/flymind/session/introspect'&&body.teamId==='team-a')return reply(200,{user:{id:'tester',name:'tester'},session:{id:'task020',expiresAt:Date.now()+3600000},team})
 return reply(404,{})
})
async function listen(instance){await new Promise((yes,no)=>{instance.once('error',no);instance.listen(0,'127.0.0.1',yes)});return 'http://127.0.0.1:'+instance.address().port}
async function stop(instance){if(!instance?.listening)return;instance.closeAllConnections();await new Promise(yes=>instance.close(yes))}

// ---------- probe-local browser helpers (kept inside this one file) ----------
function activeDescription(){
 const el=document.activeElement
 return {tag:el?el.tagName.toLowerCase():'none',label:el?.getAttribute('aria-label')||'',text:(el?.textContent||'').trim().replace(/\s+/g,' ').slice(0,48),role:el?.getAttribute('role')||'',type:el?.getAttribute('type')||'',placeholder:el?.getAttribute('placeholder')||'',value:el instanceof HTMLInputElement||el instanceof HTMLSelectElement?el.value:undefined}
}
const active=()=>page.evaluate(activeDescription)
/** Matcher keys compare exactly, except textIncludes/labelIncludes which are substring checks. */
function matches(expected,description){
 return Object.entries(expected).every(([key,value])=>{
  if(key==='textIncludes')return description.text.includes(value)
  if(key==='labelIncludes')return description.label.includes(value)
  return description[key]===value
 })
}
async function waitActive(expected,{timeout=9000,hint=''}={}){
 const deadline=Date.now()+timeout;let last
 do{last=await active();if(matches(expected,last))return last;await new Promise(resolve=>setTimeout(resolve,60))}while(Date.now()<deadline)
 throw Error('焦点未到达预期元素 '+(hint||JSON.stringify(expected))+'，实际：'+JSON.stringify(last))
}
async function activeInside(selector){return page.evaluate(sel=>{const el=document.activeElement;return el instanceof Element?!!el.closest(sel):false},selector)}
/** Bounded Tab/Shift+Tab walk until the focused element matches. Throws when exceeded. */
async function tabUntil(expected,{max=32,shift=false,hint=''}={}){
 for(let press=0;press<=max;press++){
  const now=await active()
  if(matches(expected,now))return {presses:press,active:now}
  if(press===max)break
  await page.keyboard.press(shift?'Shift+Tab':'Tab')
 }
 throw Error('有限 Tab 遍历（≤'+max+' 次）未到达 '+(hint||JSON.stringify(expected))+'，最后焦点：'+JSON.stringify(await active()))
}
async function dismissOnboarding(){
 // First dismissal per context may need to wait out bootstrap; the tour never
 // re-opens once seen is persisted, so later checks are cheap.
 const overlay=page.locator('.flymind-tour-overlay'),timeout=onboardingSettled?700:9000
 if(await overlay.waitFor({timeout}).then(()=>true).catch(()=>false)){
  await page.getByRole('button',{name:'关闭引导',exact:true}).click()
  await overlay.waitFor({state:'hidden',timeout:8000})
 }
 onboardingSettled=true
}
async function readyCanvas(label){
 await page.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)').waitFor({timeout:60000})
 await page.locator('[data-status="ready"]').first().waitFor({state:'attached',timeout:60000})
 if(label)await page.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)').contentFrame().getByText(label,{exact:true}).first().waitFor({timeout:30000})
}
async function login(){
 await page.goto(origin+'/#/cloud?team=team-a')
 await page.getByLabel('手机号',{exact:true}).fill('tester')
 await page.getByLabel('密码',{exact:true}).fill('fixture-password')
 await page.getByRole('button',{name:'登录',exact:true}).click()
 await page.getByRole('button',{name:'创建第一个图形',exact:true}).waitFor({timeout:60000})
 await dismissOnboarding()
}
/** Document horizontal overflow + essential controls horizontally inside the viewport. */
function responsiveAuditInPage(){
 const doc=document.documentElement,result={innerWidth:window.innerWidth,innerHeight:window.innerHeight,devicePixelRatio:window.devicePixelRatio,scrollWidth:doc.scrollWidth,clientWidth:doc.clientWidth,bodyScrollWidth:document.body?.scrollWidth??0,controls:{}}
 result.horizontalOverflow=doc.scrollWidth>doc.clientWidth+1||result.bodyScrollWidth>doc.clientWidth+1
 const specs={sidebarToggle:'.sidebar-toggle',exportTrigger:'.studio-header .studio-header-actions .studio-export-wrap > button',appearanceSwitch:'.studio-appearance-switch'}
 for(const [name,selector] of Object.entries(specs)){
  const el=document.querySelector(selector)
  if(!el){result.controls[name]={present:false};continue}
  const rect=el.getBoundingClientRect(),style=getComputedStyle(el),visible=rect.width>0&&rect.height>0&&style.visibility!=='hidden'&&style.display!=='none'
  result.controls[name]={present:true,visible,x:Math.round(rect.x*10)/10,right:Math.round(rect.right*10)/10,width:Math.round(rect.width*10)/10,withinHorizontally:visible&&rect.x>=-1&&rect.right<=window.innerWidth+1}
 }
 return result
}
/** WCAG contrast measurement: effective background is alpha-composited up the ancestor chain over white. */
function contrastInPage(){
 function parseColor(input){
  if(!input)return null
  const match=/rgba?\(\s*([^)]+)\)/i.exec(input)
  if(!match)return null
  const parts=match[1].replace(/[,/]/g,' ').trim().split(/\s+/).map(Number)
  if(parts.length<3||parts.slice(0,3).some(v=>!Number.isFinite(v)))return null
  return {r:parts[0],g:parts[1],b:parts[2],a:parts.length>3&&Number.isFinite(parts[3])?parts[3]:1}
 }
 function composite(over,under){return {r:over.r*over.a+under.r*(1-over.a),g:over.g*over.a+under.g*(1-over.a),b:over.b*over.a+under.b*(1-over.a),a:1}}
 function luminance(color){
  const linear=value=>{value/=255;return value<=0.04045?value/12.92:Math.pow((value+0.055)/1.055,2.4)}
  return 0.2126*linear(color.r)+0.7152*linear(color.g)+0.0722*linear(color.b)
 }
 function backgroundOf(el){
  const layers=[];let node=el
  while(node instanceof Element){
   const color=parseColor(getComputedStyle(node).backgroundColor)
   if(color&&color.a>0)layers.push(color)
   if(color&&color.a>=1)break
   node=node.parentElement
  }
  let base={r:255,g:255,b:255,a:1}
  for(let index=layers.length-1;index>=0;index--)base=composite(layers[index],base)
  return base
 }
 const specs=[
  ['sidebar-file-name','.workspace-file-open .workspace-file-name'],
  ['sidebar-file-time','.workspace-file-open time'],
  ['save-state','.studio-save-state'],
  ['import-subtitle','.import-subtitle'],
  ['import-drop-main','.import-drop-main'],
  ['import-drop-hint','.import-drop-hint'],
  ['import-drop-compact','.import-drop-compact'],
  ['import-chip','.import-chip']
 ]
 const out={}
 for(const [key,selector] of specs){
  const el=document.querySelector(selector)
  if(!el){out[key]={present:false};continue}
  const style=getComputedStyle(el),rect=el.getBoundingClientRect()
  if(rect.width===0||rect.height===0||style.visibility==='hidden'||style.display==='none'){out[key]={present:true,visible:false};continue}
  if(Number(style.opacity)<0.2){out[key]={present:true,visible:false,reason:'opacity '+style.opacity};continue}
  let fg=parseColor(style.color);if(!fg){out[key]={present:true,visible:true,reason:'unparsed color '+style.color};continue}
  const bg=backgroundOf(el)
  if(fg.a<1)fg=composite(fg,bg)
  const lf=luminance(fg),lb=luminance(bg),ratio=(Math.max(lf,lb)+0.05)/(Math.min(lf,lb)+0.05)
  const rgb=c=>'rgb('+Math.round(c.r)+','+Math.round(c.g)+','+Math.round(c.b)+')'
  out[key]={present:true,visible:true,fontSize:style.fontSize,fontWeight:style.fontWeight,foreground:rgb(fg),background:rgb(bg),ratio:Math.round(ratio*100)/100,text:(el.textContent||'').trim().slice(0,24)}
 }
 return out
}
function assertContrastPass(measurement,theme,caseMetrics){
 for(const [key,value] of Object.entries(measurement)){
  if(!value.visible)continue
  const smallText=parseFloat(value.fontSize)<24
  const required=smallText?4.5:3
  const entry={theme,key,fontSize:value.fontSize,foreground:value.foreground,background:value.background,ratio:value.ratio,required}
  caseMetrics.push(entry)
  assert.ok(value.ratio>=required,theme+' 主题 '+key+' 对比度 '+value.ratio+' 低于 '+required+'（'+value.foreground+' 于 '+value.background+'）')
 }
}
function parseDelay(value){
 if(!value)return null
 const first=value.split(',')[0].trim()
 const match=/^([\d.]+)(m?s)$/.exec(first)
 if(!match)return null
 return Math.round(parseFloat(match[1])*(match[2]==='s'?1000:1))
}
async function setAppearance(light){
 await page.locator('.studio-appearance-switch button[aria-label="'+(light?'浅色主题':'深色主题')+'"]').click()
 await page.locator('.studio-root[data-appearance="'+(light?'light':'dark')+'"]').waitFor({timeout:5000})
}
const markdown='# 验收大纲\n- 分支一\n  - 子项甲\n- 分支二\n'
const markdownFile=[{name:'大纲.md',mimeType:'text/markdown',buffer:Buffer.from(markdown,'utf8')}]

try{
 await mkdir(output,{recursive:true});await readFile(join(spaRoot,'index.html'))
 const controlPlaneURL=await listen(authority);server=createServer();origin=await listen(server)
 cloud=createCloudHTTP({controlPlaneURL,publicOrigin:origin,cloudDataRoot:join(root,'data'),allowInsecureLoopback:true,spaRoot,collaborationIntervalMs:150});server.on('request',cloud.app)
 owned=await launchHiddenBrowser(resolveRuntimeAssets().browserExecutable)
 context=await owned.browser.newContext({viewport:{width:1280,height:720},acceptDownloads:true,serviceWorkers:'block'})
 page=await context.newPage()
 page.on('pageerror',error=>report.errors.push(error.message))
 await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin+'/')||/^(data|blob):/.test(url))return route.continue();report.external.push(url);return route.abort()})

 // ---------- 1. welcome layout at 1280x720 ----------
 stage='welcome-1280-layout';await login()
 const welcomeAudit=await page.evaluate(responsiveAuditInPage)
 const cards=await page.locator('.drawing-home .home-card:visible').evaluateAll(elements=>elements.map(el=>{const r=el.getBoundingClientRect();return {label:el.getAttribute('aria-label')||(el.textContent||'').trim().slice(0,12),x:Math.round(r.x),right:Math.round(r.right),within:r.x>=-1&&r.right<=window.innerWidth+1}}))
 assert.ok(cards.length>=3,'欢迎页应至少呈现三张行动卡片，实际 '+cards.length)
 assert.ok(!welcomeAudit.horizontalOverflow,'1280×720 欢迎页文档不应水平溢出：scrollWidth '+welcomeAudit.scrollWidth+' > clientWidth '+welcomeAudit.clientWidth)
 assert.ok(cards.every(card=>card.within),'1280×720 欢迎页卡片应完整落在视口横向范围内：'+JSON.stringify(cards))
 const kindsFit=await page.locator('.drawing-home .home-kinds button:visible').evaluateAll(elements=>elements.map(el=>{const r=el.getBoundingClientRect();return r.x>=-1&&r.right<=window.innerWidth+1}))
 assert.ok(kindsFit.length>0&&kindsFit.every(Boolean),'1280×720 按类型创建按钮应完整落在视口内')
 await page.screenshot({path:join(output,'01-welcome-1280.png')})
 report.cases.push({name:'welcome-1280-layout',viewport:{width:1280,height:720},horizontalOverflow:welcomeAudit.horizontalOverflow,cards})

 // ---------- 2. keyboard focus restoration for the create dialog ----------
 stage='focus-restore-create'
 const createCard=page.locator('.home-card.start')
 await createCard.focus()
 await page.keyboard.press('Enter')
 const createDialog=page.getByRole('dialog',{name:'新建图形',exact:true})
 await createDialog.waitFor({timeout:10000})
 await waitActive({label:'新图名称'},{hint:'新建对话框名称输入框'})
 await page.keyboard.press('Escape')
 await createDialog.waitFor({state:'hidden',timeout:8000})
 await waitActive({label:'创建第一个图形'},{hint:'Esc 取消后焦点回到欢迎页创建卡片'})
 await page.keyboard.press('Control+Alt+n')
 await createDialog.waitFor({timeout:10000})
 await waitActive({label:'新图名称'},{hint:'Ctrl+Alt+N 后名称输入框'})
 await page.keyboard.press('Escape')
 await createDialog.waitFor({state:'hidden',timeout:8000})
 await waitActive({label:'创建第一个图形'},{hint:'Ctrl+Alt+N 取消后焦点回到先前元素'})
 report.cases.push({name:'keyboard-create-cancel-focus-restore',viaCard:true,viaShortcut:true})

 // ---------- 3a. Ctrl+Alt+G sidebar group creation ----------
 stage='keyboard-group-create'
 await page.keyboard.press('Control+Alt+g')
 const groupInput=page.locator('.workspace-inline input[aria-label="新分组名称"]')
 await groupInput.waitFor({timeout:8000})
 await waitActive({label:'新分组名称'},{hint:'Ctrl+Alt+G 后分组内联输入框'})
 await page.keyboard.insertText(groupName)
 await page.keyboard.press('Enter')
 await page.locator('.workspace-folder-open').filter({hasText:groupName}).first().waitFor({timeout:12000})
 const groups=await cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.groups())
 const group=groups.find(item=>item.name===groupName)
 assert.ok(group,'服务端工作区应存在新建分组 '+groupName)
 report.cases.push({name:'keyboard-group-create',groupId:group.id})

 // ---------- 3b. Ctrl+Alt+N create into the group, keyboard only ----------
 stage='keyboard-create-in-group'
 await page.keyboard.press('Control+Alt+n')
 await createDialog.waitFor({timeout:10000})
 await waitActive({label:'新图名称'},{hint:'创建分组后 Ctrl+Alt+N 名称输入框'})
 await page.keyboard.press('Control+a')
 await page.keyboard.insertText(diagramTitle)
 const selectWalk=await tabUntil({tag:'select',label:'新图分组'},{max:20,hint:'新图分组下拉框'})
 const selectState=await page.evaluate(()=>{
  const el=document.activeElement
  if(!(el instanceof HTMLSelectElement))return null
  return {value:el.value,options:Array.from(el.options).map(option=>({value:option.value,text:(option.textContent||'').trim()}))}
 })
 assert.ok(selectState,'Tab 后焦点应在新图分组原生下拉框上')
 const targetOption=selectState.options.find(option=>option.text===groupName)
 assert.ok(targetOption,'新图分组下拉框应包含刚创建的分组：'+JSON.stringify(selectState.options))
 // Arrow keys only to change the native select value, bounded in both
 // directions. One Enter fallback covers platforms where arrows only move the
 // highlight inside an opened dropdown and need a commit keypress.
 const readSelectValue=()=>page.evaluate(()=>document.activeElement instanceof HTMLSelectElement?document.activeElement.value:null)
 let selectedValue=selectState.value
 for(let attempt=0;attempt<8&&selectedValue!==targetOption.value;attempt++){
  await page.keyboard.press(attempt<4?'ArrowDown':'ArrowUp')
  await new Promise(resolve=>setTimeout(resolve,120))
  selectedValue=await readSelectValue()
 }
 if(selectedValue!==targetOption.value){await page.keyboard.press('Enter');await new Promise(resolve=>setTimeout(resolve,120));selectedValue=await readSelectValue()}
 assert.equal(selectedValue,targetOption.value,'方向键应能把分组下拉框选到 '+groupName+'（目标 value '+targetOption.value+'，实际 '+selectedValue+'）')
 const submitWalk=await tabUntil({tag:'button',type:'submit'},{max:20,hint:'创建图形提交按钮'})
 await page.keyboard.press('Enter')
 await createDialog.waitFor({state:'hidden',timeout:20000})
 await readyCanvas()
 let list=await cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.list())
 const created=list.find(item=>item.title===diagramTitle)
 assert.ok(created,'云端列表应包含新建图形 '+diagramTitle)
 assert.equal(created.workspaceGroupId,group.id,'新建图形应归属所选分组')
 const diagramId=created.id
 report.cases.push({name:'keyboard-create-in-group',diagramId,groupId:group.id,tabToSelect:selectWalk.presses,tabToSubmit:submitWalk.presses})

 // ---------- 5a. responsive audit at 1280x720 with a diagram open ----------
 stage='responsive-1280'
 const wide=await page.evaluate(responsiveAuditInPage)
 assert.ok(!wide.horizontalOverflow,'1280×720 打开图形时文档不应水平溢出：'+JSON.stringify(wide))
 for(const [name,control] of Object.entries(wide.controls))assert.ok(control.withinHorizontally,'1280×720 控件 '+name+' 应可见且横向在视口内：'+JSON.stringify(control))
 await page.screenshot({path:join(output,'05-responsive-1280.png')})
 report.cases.push({name:'responsive-1280-open',...wide})

 // ---------- 4. import dialog keyboard/focus + contrast in both themes ----------
 // The dialog overlay covers the header theme buttons, so theme toggles happen
 // with the dialog closed and the dialog is reopened per pass. Rows reset on
 // re-open, so the markdown file is re-selected where a chip is needed.
 stage='import-dialog-keyboard-contrast'
 const contrastMetrics=[]
 report.cases.push({name:'import-keyboard-focus-contrast',contrast:contrastMetrics})
 const importDialog=page.getByRole('dialog',{name:'导入图形',exact:true})
 const importTrigger=page.locator('button[aria-label="导入到列表"]')
 // Move the pointer away so hover styles never hide the row timestamp while measuring.
 await page.mouse.move(640,400)
 await importTrigger.focus()
 await page.keyboard.press('Enter')
 await importDialog.waitFor({timeout:10000})
 assert.ok(await activeInside('.import-dialog'),'导入对话框打开后焦点应在对话框内，实际：'+JSON.stringify(await active()))
 assertContrastPass(await page.evaluate(contrastInPage),'light',contrastMetrics)
 await importDialog.locator('button[aria-label="关闭导入"]:not([disabled])').waitFor({timeout:20000})
 await page.keyboard.press('Escape')
 await importDialog.waitFor({state:'hidden',timeout:8000})
 await waitActive({label:'导入到列表'},{hint:'Esc 关闭导入对话框后焦点回到导入触发按钮'})
 await setAppearance(false)
 // Clicking the theme button moves focus there; put it back on the trigger
 // so Enter re-opens the dialog through the keyboard as required.
 await importTrigger.focus()
 await page.keyboard.press('Enter')
 await importDialog.waitFor({timeout:10000})
 assert.ok(await activeInside('.import-dialog'),'深色主题重开导入对话框后焦点应在对话框内，实际：'+JSON.stringify(await active()))
 assertContrastPass(await page.evaluate(contrastInPage),'dark',contrastMetrics)
 await importDialog.locator('input[type="file"]').first().setInputFiles(markdownFile)
 await importDialog.locator('.import-row').first().waitFor({timeout:20000})
 await importDialog.locator('.import-chip').first().waitFor({timeout:20000})
 await importDialog.locator('button[aria-label="关闭导入"]:not([disabled])').waitFor({timeout:20000})
 assertContrastPass(await page.evaluate(contrastInPage),'dark',contrastMetrics)
 await page.keyboard.press('Escape')
 await importDialog.waitFor({state:'hidden',timeout:8000})
 await waitActive({label:'导入到列表'},{hint:'深色主题 Esc 关闭导入对话框后焦点回到导入触发按钮'})
 await setAppearance(true)
 await importTrigger.focus()
 await page.keyboard.press('Enter')
 await importDialog.waitFor({timeout:10000})
 await importDialog.locator('input[type="file"]').first().setInputFiles(markdownFile)
 await importDialog.locator('.import-row').first().waitFor({timeout:20000})
 await importDialog.locator('.import-chip').first().waitFor({timeout:20000})
 await importDialog.locator('button[aria-label="关闭导入"]:not([disabled])').waitFor({timeout:20000})
 assertContrastPass(await page.evaluate(contrastInPage),'light',contrastMetrics)
 assert.ok(contrastMetrics.some(entry=>entry.key==='import-chip'&&entry.theme==='light'),'应测量到浅色主题导入状态 chip 对比度')
 assert.ok(contrastMetrics.some(entry=>entry.key==='import-chip'&&entry.theme==='dark'),'应测量到深色主题导入状态 chip 对比度')
 for(const key of ['import-subtitle','sidebar-file-name','sidebar-file-time'])assert.ok(['light','dark'].every(theme=>contrastMetrics.some(entry=>entry.key===key&&entry.theme===theme)),'两种主题均应覆盖 '+key+' 对比度测量')
 assert.ok(contrastMetrics.some(entry=>entry.key==='import-drop-main')||contrastMetrics.some(entry=>entry.key==='import-drop-compact'),'应测量到拖放区文字对比度')
 assert.ok(contrastMetrics.some(entry=>entry.key==='save-state'),'图形打开时应测量到保存状态对比度')
 await page.screenshot({path:join(output,'04-import-dialog.png')})
 await page.keyboard.press('Escape')
 await importDialog.waitFor({state:'hidden',timeout:8000})

 // ---------- 3c. search keyboard flow + 6. loading flash measurement ----------
 stage='search-keyboard-boot-flash'
 await page.getByRole('button',{name:'首页',exact:true}).click()
 await page.locator('.drawing-home').waitFor({timeout:15000})
 // Escape closes search and returns focus to the search trigger before any selection.
 await page.keyboard.press('Control+k')
 const searchInput=page.locator('.workspace-search input[aria-label="搜索图形"]')
 await searchInput.waitFor({timeout:8000})
 await waitActive({label:'搜索图形',tag:'input'},{hint:'Ctrl+K 后搜索输入框'})
 await page.keyboard.insertText(diagramTitle)
 await page.locator('.workspace-file-open').filter({hasText:diagramTitle}).first().waitFor({timeout:8000})
 await page.keyboard.press('Escape')
 await searchInput.waitFor({state:'hidden',timeout:8000})
 await waitActive({label:'搜索图形',tag:'button'},{hint:'Esc 关闭搜索后焦点回到搜索触发按钮'})
 // Reopen, retype, bounded Tab to the matching row, then Enter opens it.
 await page.keyboard.press('Control+k')
 await searchInput.waitFor({timeout:8000})
 await page.keyboard.insertText(diagramTitle)
 const rowOpen=page.locator('.workspace-file').filter({hasText:diagramTitle}).first().locator('.workspace-file-open')
 await rowOpen.waitFor({timeout:8000})
 const rowTitle=await rowOpen.getAttribute('title')
 await tabUntil({textIncludes:diagramTitle},{max:32,hint:'搜索结果行打开按钮'})
 const focusedRow=await active()
 assert.ok(focusedRow.tag==='button'&&focusedRow.text.includes(diagramTitle),'Tab 终点应为匹配图形行打开按钮，实际：'+JSON.stringify(focusedRow))
 // Install the boot-card opacity sampler immediately before activation.
 await page.evaluate(()=>{
  const probe={start:performance.now(),samples:[]}
  probe.timer=setInterval(()=>{
   const loader=document.querySelector('.drawio-viewport-loader'),boot=document.querySelector('.drawio-viewport-boot')
   if(!loader||!boot)return
   const loaderStyle=getComputedStyle(loader),bootStyle=getComputedStyle(boot)
   probe.samples.push({t:Math.round((performance.now()-probe.start)*10)/10,loaderVisible:loaderStyle.visibility==='visible'&&Number(loaderStyle.opacity)>0,bootOpacity:Number(bootStyle.opacity),bootDelay:bootStyle.animationDelay,bootAnimation:bootStyle.animationName})
   if(probe.samples.length>4000)clearInterval(probe.timer)
  },5)
  window.__t020Boot=probe
 })
 await page.keyboard.press('Enter')
 await readyCanvas()
 const boot=await page.evaluate(()=>{const probe=window.__t020Boot;clearInterval(probe?.timer);return probe?.samples??[]})
 assert.ok(boot.length>=4,'加载采样器应采集到足够样本，实际 '+boot.length)
 const early=boot.filter(sample=>sample.t<=50)
 assert.ok(early.length>=1,'点击后 50ms 内应至少有一次有效采样')
 assert.ok(early.every(sample=>sample.bootOpacity<=0.05),'点击后 50ms 内启动卡透明度应保持 ≤0.05，实际峰值 '+Math.max(...early.map(sample=>sample.bootOpacity)))
 const firstVisible=boot.find(sample=>sample.loaderVisible)
 const bootMetrics={samples:boot.length,earlySamples:early.length,earlyMaxOpacity:Math.max(...early.map(sample=>sample.bootOpacity)),loaderEverVisible:!!firstVisible}
 if(firstVisible){
  bootMetrics.firstVisibleAtMs=firstVisible.t
  const revealWindow=boot.filter(sample=>sample.t>=firstVisible.t&&sample.t<=firstVisible.t+50)
  bootMetrics.revealWindowMaxOpacity=Math.max(...revealWindow.map(sample=>sample.bootOpacity))
  const delays=[...new Set(boot.filter(sample=>sample.loaderVisible&&sample.bootAnimation!=='none').map(sample=>parseDelay(sample.bootDelay)).filter(value=>value!=null))]
  bootMetrics.revealDelayMs=delays.length?Math.max(...delays):null
  assert.ok(bootMetrics.revealWindowMaxOpacity<=0.05,'加载遮罩出现后 50ms 内启动卡透明度应保持 ≤0.05（延迟显现），实际峰值 '+bootMetrics.revealWindowMaxOpacity)
  assert.ok(bootMetrics.revealDelayMs!=null&&bootMetrics.revealDelayMs>=100,'加载可见时启动卡显现延迟应至少 100ms，实际 '+bootMetrics.revealDelayMs)
 }else{
  bootMetrics.outcome='no-loader-needed'
 }
 report.cases.push({name:'search-keyboard-open',rowTitle:rowTitle?.split('\n')[0]})
 report.cases.push({name:'loading-boot-flash',...bootMetrics})

 // ---------- 3d. file row more-popup position/focus/escape ----------
 stage='file-row-popup'
 // The diagram row is still matched by the active search filter.
 const moreButton=page.locator('.workspace-row-menu[aria-label="图形操作 '+diagramTitle+'"]').first()
 await moreButton.waitFor({state:'attached',timeout:8000})
 await moreButton.focus()
 const triggerBox=await moreButton.boundingBox()
 assert.ok(triggerBox,'图形行更多按钮应有布局框')
 await page.keyboard.press('Enter')
 const popup=page.locator('.workspace-popup[role="menu"]')
 await popup.waitFor({timeout:8000})
 const popupBox=await popup.boundingBox()
 assert.ok(popupBox,'弹窗应有布局框')
 const popupMetrics={trigger:{x:Math.round(triggerBox.x),y:Math.round(triggerBox.y),right:Math.round(triggerBox.x+triggerBox.width),bottom:Math.round(triggerBox.y+triggerBox.height)},popup:{x:Math.round(popupBox.x),y:Math.round(popupBox.y),width:Math.round(popupBox.width),height:Math.round(popupBox.height)}}
 popupMetrics.horizontalGap=Math.round(Math.abs(popupBox.x-triggerBox.x))
 popupMetrics.verticalGap=Math.round(popupBox.y-(triggerBox.y+triggerBox.height))
 assert.ok(!(popupBox.x<=12&&popupBox.y<=12),'键盘打开弹窗不应落在视口左上角（8,8）附近，实际 '+JSON.stringify(popupMetrics.popup))
 assert.ok(Math.abs(popupBox.x-triggerBox.x)<260&&popupBox.y>triggerBox.y-320&&popupBox.y<triggerBox.y+120,'弹窗应锚定在触发按钮附近：'+JSON.stringify(popupMetrics))
 assert.ok(await activeInside('.workspace-popup'),'弹窗打开后焦点应进入弹窗内部，实际：'+JSON.stringify(await active()))
 await page.keyboard.press('Escape')
 await popup.waitFor({state:'hidden',timeout:8000})
 const restored=await active()
 assert.ok(restored.label==='图形操作 '+diagramTitle,'Esc 关闭弹窗后焦点应回到行更多按钮，实际：'+JSON.stringify(restored))
 report.cases.push({name:'file-row-popup-keyboard',...popupMetrics})

 // ---------- 3e. trash dialog focus trap/restore inside the single sidebar root ----------
 stage='trash-dialog-keyboard'
 const trashButton=page.locator('.workspace-footer button').filter({hasText:'回收站'}).first()
 await trashButton.focus()
 await page.keyboard.press('Enter')
 const trashDialog=page.getByRole('dialog',{name:'回收站',exact:true})
 await trashDialog.waitFor({timeout:8000})
 assert.ok(await activeInside('.workspace-trash-dialog'),'回收站打开后焦点应在对话框内，实际：'+JSON.stringify(await active()))
 await page.keyboard.press('Escape')
 await trashDialog.waitFor({state:'hidden',timeout:8000})
 await waitActive({textIncludes:'回收站',tag:'button'},{hint:'Esc 关闭回收站后焦点回到回收站触发按钮'})
 report.cases.push({name:'trash-dialog-keyboard-focus-restore'})

 // ---------- 3f. Ctrl+Alt+E export menu, keyboard SVG export download ----------
 stage='keyboard-export'
 await page.keyboard.press('Control+Alt+e')
 const exportMenu=page.locator('.studio-header .studio-export-wrap .studio-menu')
 await exportMenu.waitFor({timeout:8000})
 await waitActive({text:'SVG 矢量图'},{hint:'Ctrl+Alt+E 后导出菜单首项'})
 await page.keyboard.press('Escape')
 await exportMenu.waitFor({state:'hidden',timeout:8000})
 await waitActive({text:'导出'},{hint:'Esc 关闭导出菜单后焦点回到导出触发按钮',timeout:6000})
 await page.keyboard.press('Control+Alt+e')
 await exportMenu.waitFor({timeout:8000})
 await waitActive({text:'SVG 矢量图'},{hint:'再次 Ctrl+Alt+E 后导出菜单首项'})
 const [download]=await Promise.all([page.waitForEvent('download',{timeout:180000}),page.keyboard.press('Enter')])
 const svgPath=join(output,'export-keyboard.svg')
 await download.saveAs(svgPath)
 const svgBytes=await readFile(svgPath)
 assert.ok(svgBytes.length>200,'SVG 导出文件不应为空，实际 '+svgBytes.length+' 字节')
 assert.ok(svgBytes.toString('utf8',0,4000).includes('<svg'),'导出产物应为 SVG 文档')
 report.cases.push({name:'keyboard-export-svg',bytes:svgBytes.length,suggestedFilename:download.suggestedFilename()})

 // ---------- 5b. responsive audit at 420x760 (reload after resize) ----------
 stage='responsive-420'
 await page.setViewportSize({width:420,height:760})
 await page.reload()
 // The tour (if any) never blocks selector-based readiness; dismiss it after
 // the canvas is up so the measurement and screenshot see the final state.
 await readyCanvas()
 await dismissOnboarding()
 const narrow=await page.evaluate(responsiveAuditInPage)
 assert.ok(!narrow.horizontalOverflow,'420×760 文档不应水平溢出：'+JSON.stringify(narrow))
 for(const [name,control] of Object.entries(narrow.controls))assert.ok(control.withinHorizontally,'420×760 控件 '+name+' 应可见且横向在视口内：'+JSON.stringify(control))
 await page.screenshot({path:join(output,'05-responsive-420.png')})
 report.cases.push({name:'responsive-420-open',...narrow})
 await context.close().catch(()=>{});context=undefined;page=undefined

 // ---------- 5c. separate context 640x360 @ dsf 2 ≈ 1280×720 at 200% zoom ----------
 stage='responsive-zoom-200'
 context=await owned.browser.newContext({viewport:{width:640,height:360},deviceScaleFactor:2,acceptDownloads:true,serviceWorkers:'block'})
 page=await context.newPage()
 page.on('pageerror',error=>report.errors.push(error.message))
 await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin+'/')||/^(data|blob):/.test(url))return route.continue();report.external.push(url);return route.abort()})
 onboardingSettled=false
 await page.goto(origin+'/#/cloud?team=team-a&diagram='+encodeURIComponent(diagramId))
 await page.getByLabel('手机号',{exact:true}).fill('tester')
 await page.getByLabel('密码',{exact:true}).fill('fixture-password')
 await page.getByRole('button',{name:'登录',exact:true}).click()
 await readyCanvas()
 await dismissOnboarding()
 const zoomed=await page.evaluate(responsiveAuditInPage)
 assert.ok(!zoomed.horizontalOverflow,'640×360@2x（约 200% 缩放）文档不应水平溢出：'+JSON.stringify(zoomed))
 for(const [name,control] of Object.entries(zoomed.controls))assert.ok(control.withinHorizontally,'640×360@2x 控件 '+name+' 应可见且横向在视口内：'+JSON.stringify(control))
 await page.screenshot({path:join(output,'05-responsive-640x360-dsf2.png')})
 report.cases.push({name:'responsive-640x360-dsf2-open',approximation:'640×360 deviceScaleFactor 2 ≈ 1280×720 at 200% zoom',...zoomed})

 assert.deepEqual(report.errors,[],'页面不应产生未捕获错误')
 assert.deepEqual(report.external,[],'不应产生任何外部请求')
 report.ok=true
}catch(error){
 report.stage=stage;report.error=error.stack||String(error);process.exitCode=1
 if(page){await page.screenshot({path:join(output,'failure.png')}).catch(()=>{});await writeFile(join(output,'failure-body.txt'),await page.locator('body').innerText().catch(()=>''))}
}
finally{
 await context?.close().catch(()=>{});await owned?.close().catch(()=>{});await cloud?.close().catch(()=>{});await stop(server);await stop(authority)
 assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep)&&root.includes('flymind-t020-exp-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})
 report.finishedAt=new Date().toISOString();await mkdir(output,{recursive:true});await writeFile(join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))
}
