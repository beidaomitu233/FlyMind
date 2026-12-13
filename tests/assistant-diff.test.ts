import {test} from 'node:test'
import assert from 'node:assert/strict'
import {describeAssistantChanges} from '../src/drawing/services/assistant-diff'
import type {DiagramContent} from '../src/drawing/core/model'

function content():DiagramContent{
 return {schemaVersion:1,id:'diagram',title:'验收流程',kind:'flowchart',nodes:[
  {id:'start',kind:'start',label:'开始'},
  {id:'task',kind:'task',label:'资料核验'},
  {id:'end',kind:'end',label:'完成'}
 ],edges:[
  {id:'e1',source:'start',target:'task'},
  {id:'e2',source:'task',target:'end',label:'通过',kind:'flow'}
 ],lanes:[],phases:[],groups:[]}
}

test('assistant diff describes creation size and containers',()=>{
 const after=content()
 after.title='新图';after.lanes=[{id:'lane',label:'客服'}]
 assert.deepEqual(describeAssistantChanges(undefined,after),[{tone:'create',text:'创建《新图》：3 个节点、2 条连线，1 条泳道'}])
})

test('assistant diff exposes before and after node text',()=>{
 const before=content(),after=content()
 after.nodes[1].label='验收更新内容'
 const rows=describeAssistantChanges(before,after)
 assert.equal(rows.length,1)
 assert.equal(rows[0].tone,'change')
 assert.equal(rows[0].text,'修改节点“资料核验”：文字 “资料核验” → “验收更新内容”')
})

test('assistant diff exposes added removed and rewired relationships',()=>{
 const before=content(),after=content()
 after.nodes.splice(2,1,{id:'review',kind:'task',label:'复核'},{id:'end',kind:'end',label:'完成'})
 after.edges=[{id:'e1',source:'start',target:'task'},{id:'e3',source:'task',target:'review',label:'通过',kind:'flow'},{id:'e4',source:'review',target:'end'}]
 const texts=describeAssistantChanges(before,after).map(row=>row.text)
 assert.ok(texts.includes('新增节点“复核”'))
 assert.ok(texts.includes('删除连线“资料核验 → 完成”，原文字“通过”'))
 assert.ok(texts.includes('新增连线“资料核验 → 复核”，文字“通过”'))
 assert.ok(texts.includes('新增连线“复核 → 完成”'))
})

test('assistant diff ignores object key order when comparing net content',()=>{
 const before=content(),after=content()
 after.nodes[1]={label:'资料核验',kind:'task',id:'task'}
 const rows=describeAssistantChanges(before,after)
 assert.deepEqual(rows,[{tone:'structure',text:'业务内容无可见文字差异，请核对画布'}])
})

test('assistant diff exposes mindmap parent moves and container order',()=>{
 const before=content(),after=content()
 before.kind=after.kind='mindmap'
 before.nodes=[{id:'root',kind:'topic',label:'根'},{id:'a',kind:'topic',label:'甲',parentId:'root'},{id:'b',kind:'topic',label:'乙',parentId:'root'}]
 after.nodes=JSON.parse(JSON.stringify(before.nodes))
 after.nodes[0].parentId=undefined;after.nodes[1].parentId='b'
 after.nodes.push({id:'c',kind:'topic',label:'丙',parentId:'b'})
 before.lanes=[{id:'one',label:'一'},{id:'two',label:'二'}]
 after.lanes=[{id:'two',label:'二'},{id:'one',label:'一'}]
 const texts=describeAssistantChanges(before,after).map(row=>row.text)
 assert.ok(texts.some(text=>text.includes('父主题 “根” → “乙”')))
 assert.ok(texts.includes('新增节点“丙”（父主题“乙”）'))
 assert.ok(texts.includes('泳道顺序已调整'))
})

test('assistant diff exposes title diagram type and edge kind changes',()=>{
 const before=content(),after=content()
 after.title='复核后的验收流程';after.kind='dataflow';after.edges[1].kind='feedback'
 const texts=describeAssistantChanges(before,after).map(row=>row.text)
 assert.ok(texts.includes('标题 “验收流程” → “复核后的验收流程”'))
 assert.ok(texts.includes('图形类型 “流程图” → “数据流图”'))
 assert.ok(texts.some(text=>text.includes('类型 “流向” → “反馈”')))
})
