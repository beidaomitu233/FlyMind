import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,sep} from 'node:path'
import sharp from 'sharp'
import {createCloudHTTP} from '../../server/cloud/http.ts'
import {launchHiddenBrowser} from '../../server/rendering/hidden-browser.ts'
import {resolveRuntimeAssets} from '../../server/rendering/assets.ts'

const output=resolve('output/playwright/task-036'),spaRoot=resolve(process.env.SPA_ROOT||'dist')
const root=await mkdtemp(join(tmpdir(),'flymind-task-036-'))
const token='task036_fixture_abcdefghijklmnopqrstuvwxyz_0123456789'
const report={scope:'isolated cloud fixture; clipboard permission granted by browser automation, not production',cases:[],errors:[],external:[]}
let cloud,owned,context,page,server,origin,stage='start'
const authority=createServer((req,res)=>{
 res.setHeader('Content-Type','application/json')
 const reply=(status,data)=>{res.statusCode=status;res.end(JSON.stringify({code:status,message:'fixture',data}))}
 const team={id:'team-a',name:'验收团队',role:'editor'}
 if(req.url==='/app/flymind/auth/login')return reply(200,{sessionToken:token,expiresAt:Date.now()+3600000,user:{id:'tester',name:'tester'}})
 if(req.headers.authorization!=='Bearer '+token)return reply(401,{})
 if(req.url==='/app/flymind/auth/logout')return reply(200,{})
 if(req.url==='/app/flymind/auth/me')return reply(200,{user:{id:'tester',name:'tester'},expiresAt:Date.now()+3600000,teams:[team]})
 if(req.url==='/app/flymind/session/introspect')return reply(200,{user:{id:'tester',name:'tester'},session:{id:'task036',expiresAt:Date.now()+3600000},team})
 reply(404,{})
})
async function listen(instance){await new Promise((yes,no)=>{instance.once('error',no);instance.listen(0,'127.0.0.1',yes)});return 'http://127.0.0.1:'+instance.address().port}
async function stop(instance){if(!instance?.listening)return;instance.closeAllConnections();await new Promise(yes=>instance.close(yes))}
const frame=()=>page.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)').contentFrame()
async function ready(label){await page.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)').waitFor({timeout:45000});await frame().getByText(label,{exact:true}).first().waitFor({timeout:45000});await page.locator('[data-status="ready"]').waitFor({timeout:45000})}
async function savedRecord(id){return cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.getDrawing(id))}
async function waitForRevision(id,revision){const deadline=Date.now()+15000;let record;do{record=await savedRecord(id);if(record.revision===revision)return record;await new Promise(resolve=>setTimeout(resolve,150))}while(Date.now()<deadline);throw Error('revision did not become '+revision)}
async function copyOnce(){await page.getByRole('button',{name:'导出',exact:true}).click();await page.getByRole('button',{name:'复制 PNG',exact:true}).click()}
async function cornerAlpha(bytes){const {data,info}=await sharp(bytes).ensureAlpha().extract({left:0,top:0,width:1,height:1}).raw().toBuffer({resolveWithObject:true});return data[info.channels-1]}
try{
 await mkdir(output,{recursive:true});await readFile(join(spaRoot,'index.html'))
 const controlPlaneURL=await listen(authority);server=createServer();origin=await listen(server)
 cloud=createCloudHTTP({controlPlaneURL,publicOrigin:origin,cloudDataRoot:join(root,'data'),allowInsecureLoopback:true,spaRoot,collaborationIntervalMs:150});server.on('request',cloud.app)
 owned=await launchHiddenBrowser(resolveRuntimeAssets().browserExecutable)
 context=await owned.browser.newContext({viewport:{width:1440,height:950},acceptDownloads:true,serviceWorkers:'block',permissions:['clipboard-read','clipboard-write']})
 page=await context.newPage();page.on('pageerror',error=>report.errors.push(error.message))
 await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin+'/')||/^(data|blob):/.test(url))return route.continue();report.external.push(url);return route.abort()})
 stage='login';await page.goto(origin+'/#/cloud?team=team-a');await page.getByLabel('手机号',{exact:true}).fill('tester');await page.getByLabel('密码',{exact:true}).fill('fixture-password');await page.getByRole('button',{name:'登录',exact:true}).click()
 await page.getByRole('button',{name:'创建第一个图形',exact:true}).waitFor({timeout:45000});const closeTour=page.getByRole('button',{name:'关闭引导',exact:true});if(await closeTour.isVisible().catch(()=>false))await closeTour.click()
 stage='create';await page.getByRole('button',{name:'创建第一个图形',exact:true}).click();const dialog=page.getByRole('dialog',{name:'新建图形',exact:true});await dialog.getByRole('button',{name:'流程图',exact:true}).click();await dialog.getByLabel('新图名称',{exact:true}).fill('复制验收流程图');await dialog.getByRole('button',{name:'创建图形',exact:true}).click();await ready('开始')
 const list=await cloud.workspaces.run(token,'team-a','diagram:read',workspace=>workspace.diagrams.list()),created=list.find(item=>item.title==='复制验收流程图');assert.ok(created);const id=created.id
 stage='edit-save';await page.getByRole('button',{name:'节点',exact:true}).click();await frame().locator('.mxCellEditor:visible').first().waitFor({timeout:45000});await page.keyboard.press('Control+a');await page.keyboard.insertText('复制验收节点');await page.keyboard.press('Control+Enter');await frame().getByText('复制验收节点',{exact:true}).first().waitFor();await page.locator('[data-status="ready"]').waitFor({timeout:45000});const saved=await waitForRevision(id,2);assert.ok(saved.document.content.nodes.some(node=>node.label==='复制验收节点'))
 stage='image-options';await page.getByRole('button',{name:'导出',exact:true}).click();await page.getByLabel('透明背景',{exact:true}).check();await page.getByLabel('图片导出清晰度',{exact:true}).selectOption('2');await page.getByRole('button',{name:'导出',exact:true}).click()
 const downloads=[];page.on('download',download=>downloads.push(download))
 stage='copy-success';await copyOnce();await page.locator('.studio-storage-error').filter({hasText:'已复制 PNG 到剪贴板'}).waitFor({timeout:120000})
 await new Promise(resolve=>setTimeout(resolve,500));assert.equal(downloads.length,0)
 const status=await page.locator('.studio-storage-error').innerText();assert.match(status,/r2/);assert.match(status,/已复制 PNG/)
 const dataUrl=await page.evaluate(async()=>{
  const items=await navigator.clipboard.read()
  for(const item of items)if(item.types.includes('image/png')){
   const blob=await item.getType('image/png')
   return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob)})
  }
  return ''
 })
 assert.ok(dataUrl.startsWith('data:image/png;base64,'),'clipboard did not contain image/png')
 const copied=Buffer.from(dataUrl.slice('data:image/png;base64,'.length),'base64');await writeFile(join(output,'copy-success.png'),copied)
 const copiedMeta=await sharp(copied).metadata(),copiedAlpha=await cornerAlpha(copied);assert.equal(copiedMeta.format,'png');assert.ok(copiedMeta.width>0&&copiedMeta.height>0);assert.equal(copiedAlpha,0,'transparent export option must reach the copied PNG')
 report.cases.push({name:'copy-png-to-clipboard',revision:2,bytes:copied.length,width:copiedMeta.width,height:copiedMeta.height,cornerAlpha:copiedAlpha})
 stage='copy-fallback';await page.evaluate(()=>{Object.defineProperty(navigator.clipboard,'write',{value:async()=>{throw new DOMException('denied','NotAllowedError')},configurable:true})})
 const waiting=page.waitForEvent('download',{timeout:120000});await copyOnce();const download=await waiting;const fallbackPath=join(output,'copy-fallback.png');await download.saveAs(fallbackPath)
 await page.locator('.studio-storage-error').filter({hasText:'剪贴板写入失败，已改为下载 PNG'}).waitFor({timeout:15000})
 const fallback=await readFile(fallbackPath);assert.deepEqual(fallback,copied,'fallback must reuse the already rendered PNG artifact rather than rendering a divergent image')
 report.cases.push({name:'clipboard-rejection-falls-back-to-download',bytes:fallback.length,sameBytes:true})
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);report.ok=true
}catch(error){report.stage=stage;report.error=error.stack||String(error);process.exitCode=1;if(page){await page.screenshot({path:join(output,'failure.png')}).catch(()=>{});await writeFile(join(output,'failure-body.txt'),await page.locator('body').innerText().catch(()=>''))}}
finally{
 await context?.close().catch(()=>{});await owned?.close().catch(()=>{});await cloud?.close().catch(()=>{});await stop(server);await stop(authority)
 assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep)&&root.includes('flymind-task-036-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})
 report.finishedAt=new Date().toISOString();await mkdir(output,{recursive:true});await writeFile(join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))
}
