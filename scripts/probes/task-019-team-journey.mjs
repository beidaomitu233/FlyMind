import assert from 'node:assert/strict'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {launchHiddenBrowser} from '../../server/rendering/hidden-browser.ts'
import {resolveRuntimeAssets} from '../../server/rendering/assets.ts'
import {resolve} from 'node:path'
import {parseNative,attr,setCellText,serialize} from '../../src/drawing/engine/drawio/xml.ts'
const out='output/playwright/task-019'
await mkdir(out,{recursive:true})
const fixture=JSON.parse(await readFile(resolve(process.argv[2],'connection.json'),'utf8'))
assert.ok(fixture.ready&&fixture.origin==='http://127.0.0.1:5208'&&fixture.cloudURL===fixture.origin+'/#/cloud')
const assets=resolve(process.env.SPA_ROOT||'dist')
const browser=await launchHiddenBrowser(resolveRuntimeAssets().browserExecutable)
const pages=[],report={fixture:'Java HTTP, H2, mock Redis, synthetic identities',cases:[],errors:[],external:[]}
let stage='sign-in'
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const menu=(p,name)=>p.getByRole('menuitem',{name,exact:true})
const frame=p=>p.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)').contentFrame()
const onMap=async(p,label)=>{await frame(p).getByText(label,{exact:true}).first().waitFor({timeout:18000});await p.locator('[data-status="ready"]').waitFor({timeout:15000})}
const closeTour=async p=>{await button(p,'切换空间').waitFor();await button(p,'创建第一个图形').waitFor();const close=button(p,'关闭引导');if(await close.waitFor({timeout:1300}).then(()=>true,()=>false))await close.click()}
const session=async user=>{
 const c=await browser.browser.newContext({viewport:{width:1400,height:900},serviceWorkers:'block'})
 const p=await c.newPage()
 p.setDefaultTimeout(6500);pages.push(p)
 p.on('pageerror',e=>report.errors.push(e.name))
 await c.route('**/*',r=>{const u=r.request().url();if(u.startsWith(fixture.origin+'/')||/^(data|blob):/.test(u))return r.continue();report.external.push(new URL(u).hostname);return r.abort()})
 await p.route(fixture.origin+'/**',async r=>{
   const path=new URL(r.request().url()).pathname
   if(path==='/')return r.fulfill({path:resolve(assets,'index.html')})
   if(/^\/assets\/[a-zA-Z0-9_\-.]+\.(css|js)$/.test(path))return r.fulfill({path:assets+path})
   return r.fallback()
 })
 await p.goto(fixture.cloudURL)
 await p.getByLabel('手机号',{exact:true}).fill(user.phone)
 await p.getByLabel('密码',{exact:true}).fill(user.password)
 await button(p,'登录').click()
 await button(p,'创建第一个图形').waitFor({timeout:16000})
 await closeTour(p)
 return p
}
const action=async(p,name)=>{await button(p,'切换空间').click();await menu(p,name).click()}
const code=async p=>{
 await p.locator('.cloud-account-trigger').click()
 await menu(p,'账号信息').click()
 const text=await p.locator('.cloud-account-info').innerText()
 const found=text.match(/用户 ID\s+([a-zA-Z0-9]{6})\b/)
 assert.ok(found)
 await button(p,'关闭').click()
 return found[1]
}
const team='验收团队'+Date.now().toString().slice(-6),title='协同复核'
try{
 const a=await session(fixture.alice),b=await session(fixture.bob)
 report.cases.push(stage)
 stage='identity'
 const aid=await code(a),bid=await code(b)
 assert.notEqual(aid,bid);assert.equal(aid,fixture.alice.userCode);assert.equal(bid,fixture.bob.userCode)
 report.cases.push(stage)
 const alicePersonal=new URLSearchParams(new URL(a.url()).hash.split('?')[1]).get('team')
 assert.ok(alicePersonal)
 stage='create-team'
 await action(a,'创建团队')
 await a.getByLabel('团队名称').fill(team)
 await button(a,'创建团队').click()
 await a.locator('.cloud-workspace-trigger').filter({hasText:team}).waitFor()
 await closeTour(a)
 report.cases.push(stage)
 stage='invite'
 await action(a,'团队成员')
 await a.getByLabel('受邀用户 ID').fill(bid)
 await a.getByLabel('邀请角色').selectOption('editor')
 await button(a,'邀请').click()
 await a.getByText(/邀请已发送/).waitFor()
 await button(a,'关闭').click()
 report.cases.push(stage)
 stage='accept'
 await action(b,'加入团队')
 const row=b.locator('.cloud-invitation-row').filter({hasText:team})
 await row.filter({hasText:aid}).waitFor()
 await button(row,'加入').click()
 await b.locator('.cloud-workspace-trigger').filter({hasText:team}).waitFor()
 await closeTour(b)
 report.cases.push(stage)
 await closeTour(a)
 stage='create-diagram'
 await button(a,'创建第一个图形').click()
 const modal=a.getByRole('dialog',{name:'新建图形'})
 await button(modal,'流程图').click()
 await modal.getByLabel('新图名称').fill(title)
 await button(modal,'创建图形').click()
 await onMap(a,'开始')
 report.cases.push(stage)
 stage='open-shared'
 await b.reload();await closeTour(b)
 await b.locator('.workspace-file-open').filter({hasText:title}).click({timeout:12500})
 await onMap(b,'开始')
 report.cases.push(stage)
 stage='bidirectional'
 for(const [author,peer,old,next] of [[a,b,'开始','送审'],[b,a,'送审','已复核']]){
   await frame(author).getByText(old,{exact:true}).first().dblclick()
   await frame(author).locator('.mxCellEditor:visible').first().waitFor()
   await author.keyboard.press('Control+a')
   await author.keyboard.insertText(next)
   await author.keyboard.press('Control+Enter')
   await onMap(peer,next)
   await onMap(author,next)
 }
 report.cases.push(stage)
 const teamId=new URLSearchParams(new URL(b.url()).hash.split('?')[1]).get('team')
 assert.ok(teamId)
 const uid=(await (await b.request.get(fixture.origin+'/cloud-api/auth/me')).json()).data.user.id
 const readAsBob=()=>b.request.get(fixture.origin+'/cloud-api/teams/'+teamId+'/studio-api/native/diagrams',{headers:{'X-FlyMind-User-Id':String(uid)}})
 assert.ok((await readAsBob()).ok())
 stage='activity-and-isolation'
 const req=async (p,path,user)=>p.request.get(fixture.origin+'/cloud-api/teams/'+teamId+'/studio-api/native/'+path,{headers:{'X-FlyMind-User-Id':String(user)}})
 const history=await req(b,'activity',uid)
 assert.equal(history.status(),200)
 const log=(await history.json()).items
 report.activity=log.map(e=>[e.action,e.toRevision,e.actor.channel])
 const writes=log.filter(e=>e.action.endsWith('editor-save'))
 assert.ok(writes.length>=2)
 assert.equal(new Set(writes.map(e=>e.actor.userId)).size,2)
 await button(a,'操作记录').click()
 const dialog=a.getByRole('dialog',{name:'操作记录'})
 await dialog.locator('article').first().waitFor()
 assert.ok(await dialog.locator('article').count()>=3)
 await button(dialog,'关闭操作记录').click()
 const personal=(await b.request.get(fixture.origin+'/cloud-api/teams/'+alicePersonal+'/studio-api/native/diagrams',{headers:{'X-FlyMind-User-Id':String(uid)}}))
 report.privateDenied=personal.status();assert.equal(personal.status(),403)
 report.cases.push(stage)
 stage='offline-reconnect'
 await b.context().setOffline(true)
 await frame(b).getByText('已复核',{exact:true}).first().dblclick()
 await frame(b).locator('.mxCellEditor:visible').first().waitFor()
 await b.keyboard.press('Control+a');await b.keyboard.insertText('断线后复核');await b.keyboard.press('Control+Enter')
 await b.locator('[data-status="offline"]').waitFor({timeout:10000})
 await b.context().setOffline(false)
 await onMap(a,'断线后复核');await onMap(b,'断线后复核')
 report.cases.push(stage)
 stage='same-revision-conflict'
 const diagramId=new URLSearchParams(new URL(b.url()).hash.split('?')[1]).get('diagram')
 assert.ok(diagramId)
 const api=fixture.origin+'/cloud-api/teams/'+teamId+'/studio-api'
 const aliceUid=(await (await a.request.get(fixture.origin+'/cloud-api/auth/me')).json()).data.user.id
 const {dataRootId}=await (await b.request.get(api+'/health',{headers:{'X-FlyMind-User-Id':String(uid)}})).json()
 const snapshot=async()=> (await req(b,'diagrams/'+diagramId,uid)).json()
 const base=await snapshot()
 const target=base.document.content.nodes.find(n=>n.label==='断线后复核')
 assert.ok(target)
 const write=(p,userId,text)=>{
   const xml=parseNative(base.document.rendering.engine.xml)
   const cell=[...xml.cells.values()].find(entry=>attr(entry.object,'fmType')==='node'&&attr(entry.object,'fmId')===target.id)
   assert.ok(cell)
   setCellText(cell,text)
   return p.request.post(api+'/native/collaboration/'+diagramId+'/commit',{
     headers:{'X-FlyMind-User-Id':String(userId),'X-FlyMind-DataRoot-Id':dataRootId,Origin:fixture.origin},
     data:{xml:serialize(xml.document),expectedRevision:base.revision,requestId:'concurrent-'+userId}
   })
 }
 const results=await Promise.all([write(a,aliceUid,'甲复核'),write(b,uid,'乙复核')])
 report.concurrent=results.map(r=>r.status())
 assert.deepEqual([...report.concurrent].sort(),[200,409])
 const rejected=await results.find(r=>r.status()===409).json()
 assert.equal(rejected.code,'COLLABORATION_CONFLICT')
 const finalLabel=results[0].ok()?'甲复核':'乙复核'
 const current=await snapshot()
 assert.equal(current.revision,base.revision+1)
 assert.equal(current.document.content.nodes.find(n=>n.id===target.id).label,finalLabel)
 report.cases.push(stage)
 stage='viewer'
 await action(a,'团队成员')
 const member=a.locator('.cloud-member').filter({hasText:bid})
 await member.locator('select').selectOption('viewer')
 await a.waitForFunction(()=>document.querySelector('.cloud-member select')?.value==='viewer')
 await b.reload()
 await onMap(b,finalLabel)
  const denied=await b.request.post(fixture.origin+'/cloud-api/teams/'+teamId+'/studio-api/native/collaboration/'+diagramId+'/commit',{headers:{'X-FlyMind-User-Id':String(uid),Origin:fixture.origin},data:{}})
 report.viewerWrite=denied.status()
 assert.equal(denied.status(),403)
 assert.equal(await button(b,'节点').count(),0)
 await b.getByText('只读',{exact:true}).waitFor()
 report.cases.push(stage)
 stage='revoke'
 await member.locator('.cloud-member-actions button').first().click()
 a.once('dialog',d=>d.accept())
 await menu(a,'移除成员').click()
 await member.waitFor({state:'hidden'})
 const response=await readAsBob()
 report.denied=response.status()
 assert.ok([401,403].includes(response.status()))
 report.cases.push(stage)
 stage='after-revoke'
 await b.reload()
 await b.getByText('当前账号无权访问该团队',{exact:true}).waitFor()
 const personalLink=b.getByRole('group',{name:'可返回的工作区'}).getByRole('button',{name:/个人空间/}).first()
 if(!await personalLink.isVisible())throw Error('NO_RETURN_BUTTON')
 await personalLink.click()
 await button(b,'切换空间').waitFor({timeout:12000})
 assert.ok(!b.url().includes(diagramId))
 assert.ok(!(await b.locator('.workspace-file-open').filter({hasText:title}).count()))
 assert.ok(!(await b.locator('.cloud-workspace-trigger').filter({hasText:team}).count()))
 await button(a,'关闭').click()
 await a.reload()
 await onMap(a,finalLabel)
 report.cases.push(stage)
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[])
 report.ok=true
}catch(err){
 report.stage=stage
 report.error=err.stack.split('\n').slice(0,5).join('\n').replace(/(\d{10,})/g,'…')
 process.exitCode=1
}finally{
 for(const p of pages)await p.context().close().catch(()=>{})
 await browser.close()
 await writeFile(out+'/java-journey.json',JSON.stringify(report,null,2))
 console.log(JSON.stringify(report,null,2))
}
