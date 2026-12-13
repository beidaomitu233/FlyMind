import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

export async function verifyOutlineKeyboard({page,frame,ready,savedRecord,waitForLabel,report,listDiagrams}){
 let stage
 try{
   stage='markdown-import'
   await page.getByRole('button',{name:'导入到列表',exact:true}).click()
   const imports=page.getByRole('dialog',{name:'导入图形',exact:true})
   const source='# 语言 C#\n## 运行时 ###\n- 语言特性\n\t- 可空类型\n# 测试策略\n- 单元测试\n'
   await imports.locator('input[type="file"]').first().setInputFiles({name:'技术选型.md',mimeType:'text/markdown',buffer:Buffer.from(source)})
   await imports.getByRole('button',{name:'导入 1 份',exact:true}).click({timeout:7000})
   await imports.waitFor({state:'hidden',timeout:18000})
   await ready('语言 C#')
   const [item]=await listDiagrams()
   const {id}=item
   const shape=content=>content.nodes.map(n=>[n.label,content.nodes.find(p=>p.id===n.parentId)?.label??''])
   const expected=[['技术选型',''],['语言 C#','技术选型'],['运行时','语言 C#'],['语言特性','运行时'],['可空类型','语言特性'],['测试策略','技术选型'],['单元测试','测试策略']]
   const rec=await savedRecord(id)
   assert.deepEqual(shape(rec.document.content),expected)
   report.cases.push({name:stage,nodes:expected.length})
   stage='keyboard-nav'
   await page.getByRole('button',{name:'大纲',exact:true}).click()
   const outline=page.locator('.diagram-outline'),search=outline.getByLabel('查找节点')
   const focused=async label=>{
     await page.waitForFunction(l=>document.activeElement?.closest('.outline-row')?.querySelector('.outline-item')?.textContent.trim()===l,label,{timeout:2800})
     assert.equal((await outline.locator('[aria-current="true"] .outline-item').innerText()).trim(),label)
   }
   const key=k=>page.keyboard.press(k)
   await search.focus()
   await key('ArrowDown')
   await focused('技术选型')
   await key('End')
   await focused('单元测试')
   await key('ArrowLeft')
   await focused('测试策略')
   await key('Home')
   await focused('技术选型')
   await key('ArrowDown')
   await focused('语言 C#')
   report.cases.push({name:stage})
   stage='fold-unfold'
   await key('ArrowLeft')
   await outline.getByRole('button',{name:'展开语言 C#'}).waitFor({timeout:3000})
   await focused('语言 C#')
   assert.equal(await outline.locator('.outline-item').count(),4)
   await key('ArrowRight')
   await outline.getByRole('button',{name:'折叠语言 C#'}).waitFor({timeout:3000})
   await key('ArrowRight')
   await focused('运行时')
   report.cases.push({name:stage})
   stage='rename-cancel'
   const rename=outline.getByLabel('重命名大纲节点')
   await key('F2')
   await rename.fill('丢弃草稿',{timeout:2400})
   await key('Escape')
   await focused('运行时')
   assert.ok(await search.isVisible())
   report.cases.push({name:stage})
   stage='rename-save'
   await key('F2')
   await rename.fill('运行环境')
   await key('Enter')
   const saved=await waitForLabel(id,'运行环境')
   expected[2][0]='运行环境';expected[3][1]='运行环境'
   assert.deepEqual(shape(saved.document.content),expected)
   await focused('运行环境')
   report.cases.push({name:stage,revision:saved.revision})
   stage='delayed-rename-preserves-active-search'
   const patch='**/native/diagrams/*/content-patch'
   let release
   const pause=new Promise(resolve=>{release=resolve})
   await page.route(patch,async route=>{await pause;await route.continue()},{times:1})
   const sent=page.waitForRequest(patch,{timeout:6000})
   try{
     await key('F2')
     await rename.fill('运行平台',{timeout:3000})
     await key('Enter')
     await sent
     await search.fill('语言')
   }finally{release()}
   await waitForLabel(id,'运行平台')
   await outline.locator('.outline-item:not(:disabled)').first().waitFor({timeout:5000})
   assert.ok(await search.evaluate(e=>e===document.activeElement))
   assert.equal(await search.inputValue(),'语言')
   expected[2][0]='运行平台';expected[3][1]='运行平台'
   report.cases.push({name:stage})
   stage='search'
   await search.fill('可空')
   await key('Escape')
   assert.equal(await search.inputValue({timeout:1600}),'')
   await search.fill('测试')
   await search.dispatchEvent('keydown',{key:'Enter',isComposing:true,bubbles:true})
   assert.equal(await search.evaluate(e=>document.activeElement===e),true)
   await key('ArrowDown')
   await focused('测试策略')
   await key('ArrowDown')
   await focused('单元测试')
   report.cases.push({name:stage})
   if(process.argv.includes('--outline-level')){
     stage='adjust-level-by-keyboard'
     await key('Escape')
     await focused('单元测试')
     await key('ArrowUp')
     await focused('测试策略')
     const move=async(shortcut,parent)=>{
       const applied=page.waitForResponse(r=>r.url().endsWith('/content-patch')&&r.request().method()==='POST',{timeout:6000})
       await key(shortcut)
       assert.equal((await applied).status(),200)
       await outline.locator('.outline-item:not(:disabled)').first().waitFor({timeout:5000})
       await focused('测试策略')
       expected[5][1]=parent
       assert.deepEqual(shape((await savedRecord(id)).document.content),expected)
     }
     await move('Tab','语言 C#')
     await move('Shift+Tab','技术选型')
     await move('Tab','语言 C#')
     for(const [action,parent] of [['撤销','技术选型'],['重做','语言 C#']]){
       await page.getByRole('button',{name:action,exact:true}).click({timeout:4000})
       const depth=parent==='技术选型'?1:2
       await page.waitForFunction(value=>{
         const item=[...document.querySelectorAll('.outline-row')].find(e=>e.querySelector('.outline-item')?.textContent.trim()==='测试策略')
         return item?.style.paddingLeft===value
       },depth*14+'px',{timeout:7000})
       expected[5][1]=parent
       assert.deepEqual(shape((await savedRecord(id)).document.content),expected)
     }
     report.cases.push({name:stage})
   }
   if(process.argv.includes('--outline-markdown')){
     stage='download-markdown'
     await page.getByRole('button',{name:'导出',exact:true}).click()
     const [markdown]=await Promise.all([page.waitForEvent('download',{timeout:8000}),page.getByRole('button',{name:/Markdown 大纲/}).click({timeout:4000})])
     assert.match(markdown.suggestedFilename(),/\.md$/i)
     const text=await readFile(await markdown.path(),'utf8')
     const {markdownOutline}=await import('../../src/drawing/services/import-outline.ts')
     assert.deepEqual(shape(markdownOutline(text,markdown.suggestedFilename(),'ab'.repeat(32)).content),expected)
     report.cases.push({name:stage,bytes:Buffer.byteLength(text)})
   }
   stage='export-reopen'
   await page.getByRole('button',{name:'导出',exact:true}).click()
   const [download]=await Promise.all([page.waitForEvent('download',{timeout:8000}),page.getByRole('button',{name:'JSON 内容数据',exact:true}).click()])
   const data=JSON.parse(await readFile(await download.path(),'utf8'))
   assert.deepEqual(shape(data),expected)
   await page.reload()
   await ready('运行平台')
   assert.deepEqual(shape((await savedRecord(id)).document.content),expected)
   report.cases.push({name:stage})
 }catch(error){
   report.focus=await page.evaluate(()=>document.activeElement?.className)
   throw new Error(stage+' '+error.stack,{cause:error})
 }
}
