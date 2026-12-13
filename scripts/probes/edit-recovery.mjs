import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'

export async function verifyEditRecovery({page,frame,ready,savedRecord,waitForLabel,output,report,id,editStart}){
 let stage
 try {
   const begin=async(oldLabel,nextLabel)=>{
     if(oldLabel)await frame().getByText(oldLabel,{exact:true}).first().dblclick()
     else await page.getByRole('button',{name:'节点',exact:true}).click()
     const editor=frame().locator('.mxCellEditor:visible').first()
     await editor.waitFor()
     await page.keyboard.press('Control+a')
     await page.keyboard.insertText(nextLabel)
     assert.equal((await editor.innerText()).trim(),nextLabel)
   }
   stage='direct-export'
   await begin(null,'直接导出保留文字')
   await page.getByRole('button',{name:'导出',exact:true}).click()
   const [download]=await Promise.all([page.waitForEvent('download',{timeout:15000}),page.getByRole('button',{name:'JSON 内容数据',exact:true}).click()])
   const json=JSON.parse(await readFile(await download.path(),'utf8'))
   assert.ok(json.nodes.some(n=>n.label==='直接导出保留文字'))
   const exported=await waitForLabel(id,'直接导出保留文字')
   report.cases.push({name:stage,revision:exported.revision})
   stage='failed-export-after-edit'
   const endpoint='**/native/diagrams/'+id+'/exports/source'
   const revisions=report.sourceRevisions=[]
   const interrupt=route=>{
     revisions.push(route.request().postDataJSON().expectedRevision)
     return revisions.length===1?route.fulfill({status:503,json:{code:'TEST_EXPORT_INTERRUPTED',error:'模拟导出中断'}}):route.continue()
   }
   await page.route(endpoint,interrupt)
   try{
     await page.getByRole('button',{name:'导出',exact:true}).click()
     await page.getByRole('button',{name:'JSON 内容数据',exact:true}).click()
     const retry=page.getByRole('button',{name:'重试导出',exact:true})
     await retry.waitFor({timeout:5000})
     await begin('直接导出保留文字','重试必须包含新输入')
     const [retried]=await Promise.all([page.waitForEvent('download',{timeout:8000}),retry.click({timeout:4000})])
     const result=JSON.parse(await readFile(await retried.path(),'utf8'))
     assert.ok(result.nodes.some(n=>n.label==='重试必须包含新输入'),'重试下载了旧的图形内容')
     const current=await waitForLabel(id,'重试必须包含新输入')
     assert.deepEqual(revisions,[exported.revision,current.revision])
     assert.ok(current.revision>exported.revision)
     report.cases.push({name:stage,revision:current.revision})
   }finally{await page.unroute(endpoint,interrupt)}
   stage='direct-switch'
   await begin('重试必须包含新输入','切换后保留文字')
   await page.locator('[data-diagram-id="second-map"] .workspace-file-open').click()
   await ready('核对资料')
   const switched=await waitForLabel(id,'切换后保留文字')
   assert.ok(switched.revision>exported.revision)
   await page.locator('[data-diagram-id="'+id+'"] .workspace-file-open').click()
   await ready('切换后保留文字')
   report.cases.push({name:stage,revision:switched.revision})
   stage='cancel-close'
   await begin('切换后保留文字','取消关闭保留输入')
   const prompt=page.waitForEvent('dialog',{timeout:5000})
   await page.close({runBeforeUnload:true})
   const dialog=await prompt
   assert.equal(dialog.type(),'beforeunload')
   await dialog.dismiss()
   assert.equal(page.isClosed(),false)
   const actual=await frame().locator('.mxCellEditor:visible').first().innerText()
   assert.equal(actual.trim(),'取消关闭保留输入')
   report.cases.push({name:stage})
   stage='keyboard-save'
   await page.keyboard.press('Control+Enter')
   const saved=await waitForLabel(id,'取消关闭保留输入')
   await page.reload()
   await ready('取消关闭保留输入')
   assert.equal((await savedRecord(id)).revision,saved.revision)
   report.cases.push({name:stage,revision:saved.revision})

   stage='save-503'
   const before=(await savedRecord(id)).revision
   let fail=true,downloadCount=0
   const attempts=[]
   page.on('download',()=>downloadCount++)
   await page.route('**/native/collaboration/'+id+'/commit**',async route=>{
     const request=route.request()
     attempts.push(request.postDataJSON().requestId)
     if(fail)return route.fulfill({status:503,json:{code:'IDENTITY_UNAVAILABLE',error:'验收模拟保存失败'}})
     return route.continue()
   })
   await begin('取消关闭保留输入','重试恢复内容')
   await page.getByRole('button',{name:'导出',exact:true}).click()
   const jsonButton=page.getByRole('button',{name:'JSON 内容数据',exact:true})
   await jsonButton.click({timeout:5000})
   const retry=page.locator('.studio-storage-error').getByRole('button',{name:'重试保存',exact:true})
   await retry.waitFor({timeout:6000})
   assert.ok(attempts[0])
   assert.equal(downloadCount,0)
   assert.equal((await savedRecord(id)).revision,before)
   report.cases.push({name:stage,downloads:downloadCount,revision:before})
   stage='retry-then-export'
   await page.screenshot({path:join(output,'offline.png')})
   assert.equal(downloadCount,0)
   fail=false
   // The collaboration stream can finish recovery before the click lands.
   const retryIfNeeded=async()=>{
     try{await retry.click({timeout:1800})}catch(error){
       if(error.name!=='TimeoutError'||await retry.isVisible())throw error
     }
   }
   await retryIfNeeded()
   const restored=await waitForLabel(id,'重试恢复内容')
   await retry.waitFor({state:'hidden',timeout:6000})
   assert.equal(restored.revision,before+1)
   assert.ok(attempts.length>=2)
   assert.equal(new Set(attempts).size,1)
   assert.equal(downloadCount,0)
   if(!await jsonButton.isVisible())await page.getByRole('button',{name:'导出',exact:true}).click()
   const [recoveredDownload]=await Promise.all([page.waitForEvent('download',{timeout:8000}),jsonButton.click()])
   const recoveredJson=JSON.parse(await readFile(await recoveredDownload.path(),'utf8'))
   assert.ok(recoveredJson.nodes.some(n=>n.label==='重试恢复内容'))
   assert.equal(downloadCount,1)
   report.cases.push({name:stage,downloads:downloadCount,revision:restored.revision,attempts:attempts.length})

   await page.unroute('**/native/collaboration/'+id+'/commit**')
   stage='lost-ack'
   const prior=await savedRecord(id)
   const firstId=prior.document.content.nodes.find(n=>n.label==='开始').id
   let first=true
   downloadCount=0
   report.sent=[]
   let endWrite
   const writeCompleted=new Promise(resolve=>{endWrite=resolve})
   await page.route('**/native/collaboration/'+id+'/commit**',async route=>{
     report.sent.push(route.request().postDataJSON().requestId)
     if(!first)return route.continue()
     first=false
     try{
       const ack=await route.fetch({timeout:12000,maxRetries:0})
       report.serverStatus=ack.status()
       assert.ok(ack.ok())
       const after=await savedRecord(id)
       assert.equal(after.revision,prior.revision+1)
       assert.ok(after.document.content.nodes.some(n=>n.label==='本机提交'))
       const other=await editStart(id,firstId,after.revision)
       report.otherRevision=other.revision
       assert.equal(other.revision,prior.revision+2)
     }catch(e){report.setupFailure=String(e.stack)}
     finally{await route.abort('failed');endWrite()}
   })
   await begin('重试恢复内容','本机提交')
   await page.getByRole('button',{name:'导出',exact:true}).click()
   await jsonButton.click({timeout:5000})
   await Promise.race([writeCompleted,page.waitForTimeout(15000)])
   assert.ok(!report.setupFailure,report.setupFailure)
   assert.ok(report.otherRevision)
   assert.equal(downloadCount,0)
   await retryIfNeeded()
   stage='reconcile'
   await frame().getByText('同事确认',{exact:true}).first().waitFor({timeout:8000})
   await ready('本机提交')
   const latest=await savedRecord(id)
   assert.equal(latest.revision,prior.revision+2)
   assert.ok(report.sent.length>=2)
   assert.equal(new Set(report.sent).size,1)
   assert.equal(downloadCount,0)
   if(!await jsonButton.isVisible())await page.getByRole('button',{name:'导出',exact:true}).click()
   const [lastDownload]=await Promise.all([page.waitForEvent('download',{timeout:8000}),jsonButton.click()])
   const lastJson=JSON.parse(await readFile(await lastDownload.path(),'utf8'))
   for(const label of ['本机提交','同事确认'])assert.ok(lastJson.nodes.some(n=>n.label===label))
   assert.equal((await savedRecord(id)).revision,prior.revision+2)
   report.cases.push({name:stage,revision:latest.revision,downloads:downloadCount})
 }catch(error){
   throw new Error(stage+' '+error.stack,{cause:error})
 }
}
