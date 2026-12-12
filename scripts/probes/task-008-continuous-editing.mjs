import {createServer} from 'node:http'
import {mkdir,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import express from 'express'
import {createServer as createViteServer} from 'vite'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {runtimeAssetsRouter,resolveRuntimeAssets} from '../../server/rendering/assets.ts'
import {drawioHostURL} from '../../src/drawing/engine/drawio-host/library.ts'
import {DrawioHostController} from '../../src/drawing/engine/drawio-host/controller.ts'
import {compileDrawio,normalizeDrawioEdits} from '../../src/drawing/engine/drawio/index.ts'
import {createDrawingProject} from '../../src/drawing/engine/project.ts'
import {parseNative,attr,children} from '../../src/drawing/engine/drawio/xml.ts'

const output=resolve(process.env.FLYMIND_PROBE_OUTPUT??'output/playwright/task-008');await mkdir(output,{recursive:true})
const app=express(),assets=resolveRuntimeAssets(),vite=await createViteServer({server:{middlewareMode:true},appType:'custom'})
app.get('/',(_req,res)=>res.type('html').send('<!doctype html><iframe style="width:1500px;height:950px;border:0"></iframe><script>addEventListener("message",e=>{if(e.origin===location.origin&&e.source===document.querySelector("iframe").contentWindow&&typeof e.data==="string")window.receiveNative(e.data,e.origin)});window.send=async m=>{let w=document.querySelector("iframe").contentWindow;if(m.startsWith("{\\"action\\":\\"configure\\",")){let mod=await import("/src/drawing/engine/drawio-host/topic-editing.ts");window.topic=mod.installTopicEditing(w,e=>window.errors.push(e.message),s=>window.selections.push(s))}w.postMessage(m,location.origin)};window.errors=[];window.selections=[]</script>'))
app.use(runtimeAssetsRouter(assets));app.use(vite.middlewares)
const server=createServer(app);await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`
let browser,controller
try{
 const content={schemaVersion:1,id:'task-008-fixture',kind:'mindmap',title:'连续编辑',nodes:[{id:'root',kind:'topic',label:'中心主题'}],edges:[],lanes:[],phases:[],groups:[]}
 let base=await createDrawingProject(content,await compileDrawio(content),{createdAt:1,updatedAt:1})
 browser=await chromium.launch({headless:true,executablePath:assets.browserExecutable});const page=await browser.newPage({viewport:{width:1550,height:1000}})
 await page.route('**/*',route=>route.request().url().startsWith(origin+'/')||/^(data|blob):/.test(route.request().url())?route.continue():route.abort())
 page.on('pageerror',error=>console.error('PAGE ERROR',error));page.on('console',message=>console.error('BROWSER',message.text()));await page.goto(origin);let readyResolve;const nextReady=()=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('ready timeout')),90000);readyResolve=()=>{clearTimeout(timer);resolve()}});let ready=nextReady();const source={}
 await page.exposeFunction('receiveNative',(data,origin)=>controller?.handle({data,origin,source}))
 const boot=xml=>{controller=new DrawioHostController({sessionKey:'test',initialXML:xml,origin,source:()=>source,post:data=>{void page.evaluate(data=>window.send(data),data).catch(console.error)},onReady:()=>readyResolve()})}
 boot(base.rendering.engine.xml);await page.locator('iframe').evaluate((e,url)=>e.src=url,drawioHostURL(origin));await ready
 let frame=page.frames().find(f=>f.url().includes('/drawio/'));await frame.getByText('中心主题',{exact:true}).waitFor()
 // Root fallback works before any canvas click, and selection is reported.
 await page.evaluate(()=>window.topic.insert('child'))
 await frame.locator('.mxCellEditor').waitFor();await frame.locator('.mxCellEditor').evaluate(editor=>editor.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true})));assert.equal(await frame.locator('.mxCellEditor').isVisible(),true);await page.keyboard.press('Control+a');await page.keyboard.insertText('第一分支');await page.keyboard.press('Control+Enter')
 let xml=await controller.commitAndCaptureXML(),state=await normalizeDrawioEdits(xml,base)
 assert.equal(state.content.nodes.length,2);assert.equal(state.content.nodes[1].label,'第一分支');assert.equal(state.content.nodes[1].parentId,'root')
 const first=state.content.nodes[1].id
 assert.ok((await page.evaluate(()=>window.selections)).some(s=>s.some(c=>c.businessId)))
 // Select by business ID; Enter inserts a sibling, Tab a child.
 await page.evaluate(id=>window.topic.selectNode(id),first);await page.keyboard.press('Enter')
 await frame.locator('.mxCellEditor').waitFor();await page.keyboard.press('Control+a');await page.keyboard.insertText('第二分支');await page.keyboard.press('Control+Enter')
 xml=await controller.commitAndCaptureXML();state=await normalizeDrawioEdits(xml,base)
 assert.deepEqual(state.content.nodes.map(n=>[n.label,n.parentId]),[['中心主题',undefined],['第一分支','root'],['第二分支','root']])
 const second=state.content.nodes.find(n=>n.label==='第二分支').id
 await page.evaluate(id=>window.topic.selectNode(id),second);await page.keyboard.press('Tab')
 await frame.locator('.mxCellEditor').waitFor();await page.keyboard.press('Control+a');await page.keyboard.insertText('子主题中文');await page.keyboard.press('Control+Enter')
 xml=await controller.commitAndCaptureXML();state=await normalizeDrawioEdits(xml,base)
 assert.equal(state.content.nodes.find(n=>n.label==='子主题中文').parentId,second)
 const saved=state.xml;base=await createDrawingProject(state.content,{...base.rendering.engine,xml:saved,contentHash:state.contentHash},{createdAt:1,updatedAt:2})
 await controller.undo();xml=await controller.commitAndCaptureXML();state=await normalizeDrawioEdits(xml,base);assert.equal(state.content.nodes.find(n=>n.parentId===second).label,'新主题')
 await controller.undo();xml=await controller.commitAndCaptureXML();state=await normalizeDrawioEdits(xml,base);assert.equal(state.content.nodes.length,3)
 await controller.redo();await controller.redo();xml=await controller.commitAndCaptureXML();state=await normalizeDrawioEdits(xml,base);assert.equal(state.content.nodes.find(n=>n.parentId===second).label,'子主题中文')
 controller.dispose();ready=nextReady();boot(saved);await page.locator('iframe').evaluate((e,url)=>e.src=url,drawioHostURL(origin));await ready;frame=page.frames().find(f=>f.url().includes('/drawio/'));await frame.getByText('子主题中文',{exact:true}).waitFor()
 await page.evaluate(id=>window.topic.selectNode(id),second);await page.keyboard.press('Tab');await frame.locator('.mxCellEditor').waitFor();await page.keyboard.press('Control+a');await page.keyboard.insertText('复开继续');await page.keyboard.press('Control+Enter')
 xml=await controller.commitAndCaptureXML();state=await normalizeDrawioEdits(xml,base);assert.equal(state.content.nodes.find(n=>n.label==='复开继续').parentId,second)
 base=await createDrawingProject(state.content,{...base.rendering.engine,xml:state.xml,contentHash:state.contentHash},{createdAt:1,updatedAt:3})
 await page.evaluate(id=>window.topic.selectNode(id),second)
 const handled=await frame.evaluate(()=>{const clipboard=new DataTransfer();clipboard.setData('text/plain','批量主题\n  批量子项\n第二主题');const target=document.activeElement;if(!target)throw Error('missing clipboard target');return !target.dispatchEvent(new ClipboardEvent('paste',{clipboardData:clipboard,bubbles:true,cancelable:true}))})
 assert.equal(handled,true);xml=await controller.commitAndCaptureXML();state=await normalizeDrawioEdits(xml,base)
 const pasted=state.content.nodes.find(n=>n.label==='批量主题'),nested=state.content.nodes.find(n=>n.label==='批量子项'),sibling=state.content.nodes.find(n=>n.label==='第二主题')
 assert.equal(pasted?.parentId,second);assert.equal(nested?.parentId,pasted?.id);assert.equal(sibling?.parentId,second)
 await controller.undo();xml=await controller.commitAndCaptureXML();state=await normalizeDrawioEdits(xml,base);assert.equal(state.content.nodes.some(n=>n.label==='批量主题'),false)
 await controller.redo();xml=await controller.commitAndCaptureXML();state=await normalizeDrawioEdits(xml,base);assert.equal(state.content.nodes.find(n=>n.label==='批量子项')?.parentId,pasted?.id)
 assert.deepEqual(await page.evaluate(()=>window.errors),[])
 await page.screenshot({path:resolve(output,'mindmap.png')})
 const nodes=state.content.nodes.map(n=>({label:n.label,parentId:n.parentId}))
 const flow={schemaVersion:1,id:'task-008-flow',kind:'flowchart',title:'流程',nodes:[{id:'start',kind:'start',label:'开始'}],edges:[],lanes:[],phases:[],groups:[]}
 base=await createDrawingProject(flow,await compileDrawio(flow),{createdAt:1,updatedAt:1})
 controller.dispose();ready=nextReady();boot(base.rendering.engine.xml);await page.locator('iframe').evaluate((e,url)=>e.src=url,drawioHostURL(origin));await ready;frame=page.frames().find(f=>f.url().includes('/drawio/'));await frame.getByText('开始',{exact:true}).waitFor()
 await page.evaluate(()=>window.topic.insert('next'));await frame.locator('.mxCellEditor').waitFor();await page.keyboard.press('Control+a');await page.keyboard.insertText('下一步');await page.keyboard.press('Control+Enter')
 xml=await controller.commitAndCaptureXML();state=await normalizeDrawioEdits(xml,base)
 assert.equal(state.content.nodes.length,2);assert.equal(state.content.nodes[1].label,'下一步');assert.equal(state.content.nodes[1].kind,'task');assert.equal(state.content.edges[0].source,'start');assert.equal(state.content.edges[0].target,state.content.nodes[1].id)
 const parsed=parseNative(xml),entries=[...parsed.cells.values()],step=entries.find(e=>attr(e.object,'fmId')===state.content.nodes[1].id),background=entries.find(e=>attr(e.object,'fmRole')==='flowchart-background')
 assert.ok(step&&background);assert.doesNotMatch(attr(step.cell,'style'),/ellipse/)
 const box=entry=>{const g=children(entry.cell,'mxGeometry')[0];return Object.fromEntries(['x','y','width','height'].map(key=>[key,Number(attr(g,key))]))}
 const a=box(step),b=box(background);assert.ok(b.x<=a.x&&b.y<=a.y&&b.x+b.width>=a.x+a.width&&b.y+b.height>=a.y+a.height,'frame encloses new step')
 const frameBox=source=>{const entry=[...parseNative(source).cells.values()].find(e=>attr(e.object,'fmRole')==='flowchart-background');assert.ok(entry);return box(entry)}
 await controller.undo();await controller.undo();assert.deepEqual(frameBox(await controller.commitAndCaptureXML()),frameBox(base.rendering.engine.xml))
 await controller.redo();await controller.redo();assert.deepEqual(frameBox(await controller.commitAndCaptureXML()),b)
 await page.screenshot({path:resolve(output,'flowchart.png')})
 const report={ok:true,nodes,undoRedo:true,reopen:true,flowNext:true,frameEnclosesStep:true,frameUndoRedo:true,pasteTreeSynthetic:true,pasteUndoRedo:true,composition:true};await writeFile(resolve(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report))
}finally{controller?.dispose();await browser?.close();await vite.close();await new Promise(r=>server.close(r))}
