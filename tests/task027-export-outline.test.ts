import test from 'node:test'
import assert from 'node:assert/strict'
import type {DiagramContent,DiagramNode} from '../src/drawing/core/model'
import {mindmapMarkdown} from '../src/drawing/services/export-outline'
import {markdownOutline} from '../src/drawing/services/import-outline'

const digest='ab'.repeat(32)
const topic=(id:string,label:string,parentId?:string):DiagramNode=>({id,label,kind:'topic',...(parentId?{parentId}:{})})
const diagram=(nodes:DiagramNode[],kind:DiagramContent['kind']='mindmap'):DiagramContent=>({schemaVersion:1,id:'export-test',title:'export-test',kind,nodes,edges:[],lanes:[],phases:[],groups:[]})
const importedRelations=(text:string)=>markdownOutline(text,'roundtrip.md',digest).content.nodes.map(n=>[n.label,n.parentId])
const backslashes=(count:number)=>'\\'.repeat(count)

test('exports depth-first markdown in sibling array order and reimports the same hierarchy',()=>{
 const source=diagram([
  topic('grandchild','孙主题','child'),
  topic('root','根主题'),
  topic('child','第一分支','root'),
  topic('sibling','第二分支','root'),
  topic('leaf','分支叶','child')
 ])
 const text=mindmapMarkdown(source)
 assert.equal(text,[
  '# 根主题',
  '- 第一分支',
  '  - 孙主题',
  '  - 分支叶',
  '- 第二分支'
 ].join('\n'))
 assert.deepEqual(importedRelations(text),[
  ['根主题',undefined],
  ['第一分支','topic_0'],
  ['孙主题','topic_1'],
  ['分支叶','topic_1'],
  ['第二分支','topic_0']
 ])
})

test('round-trips trailing hash escapes exactly while keeping C sharp literal',()=>{
 const roundtrip=(label:string)=>{
  const text=mindmapMarkdown(diagram([topic('root',label)]))
  assert.equal(markdownOutline(text,'roundtrip.md',digest).content.nodes[0].label,label)
  return text
 }
 assert.equal(roundtrip('闭合 ##'),'# 闭合 \\##')
 assert.equal(roundtrip('C#'),'# C#')
 const middle='保留 '+backslashes(1)+'# 中段'
 assert.equal(roundtrip(middle),'# '+middle)
 const oneBackslash='文字 '+backslashes(1)+'##'
 assert.equal(roundtrip(oneBackslash),'# 文字 '+backslashes(3)+'##')
 const twoBackslashes='文字 '+backslashes(2)+'##'
 assert.equal(roundtrip(twoBackslashes),'# 文字 '+backslashes(5)+'##')
 const sharp=mindmapMarkdown(diagram([
  topic('root','C#'),
  topic('child','技术 C##','root')
 ]))
 assert.equal(sharp,'# C#\n- 技术 C##')
 assert.deepEqual(importedRelations(sharp),[
  ['C#',undefined],
  ['技术 C##','topic_0']
 ])
 assert.equal(markdownOutline('# 普通 ##','ordinary.md',digest).content.nodes[0].label,'普通')
})

test('does not rewrite trailing hashes or backslashes in nested list topics',()=>{
 const child='闭合 ##',grandchild='文字 '+backslashes(2)+'##'
 const text=mindmapMarkdown(diagram([
  topic('root','根'),
  topic('child',child,'root'),
  topic('grandchild',grandchild,'child')
 ]))
 assert.equal(text,['# 根','- '+child,'  - '+grandchild].join('\n'))
 assert.deepEqual(importedRelations(text),[
  ['根',undefined],
  [child,'topic_0'],
  [grandchild,'topic_1']
 ])
})

test('includes deep descendants of a collapsed branch in the exported outline',()=>{
 const text=mindmapMarkdown(diagram([
  topic('root','根'),
  topic('collapsed','折叠分支','root'),
  topic('child','被折叠子项','collapsed'),
  topic('grandchild','被折叠孙项','child')
 ]))
 assert.equal(text,[
  '# 根',
  '- 折叠分支',
  '  - 被折叠子项',
  '    - 被折叠孙项'
 ].join('\n'))
})

test('normalizes label whitespace to single lines without emitting ids or independent notes',()=>{
 const text=mindmapMarkdown(diagram([
  topic('root','根\n第一  行'),
  {id:'note1',label:'独立说明',kind:'note'},
  topic('child',' 子\t项\n换行 ','root')
 ]))
 assert.equal(text,'# 根 第一 行\n- 子 项 换行')
 assert.ok(!text.includes('独立说明'))
 assert.ok(!text.includes('note1'))
 assert.ok(!text.includes('root'))
})

test('rejects invalid diagrams instead of silently dropping topics',()=>{
 assert.throws(()=>mindmapMarkdown(diagram([topic('root','根')],'flowchart')),/思维导图/)
 assert.throws(()=>mindmapMarkdown(diagram([])),/没有可导出的主题/)
 assert.throws(()=>mindmapMarkdown(diagram([topic('a','甲'),topic('b','乙')])),/多根/)
 assert.throws(()=>mindmapMarkdown(diagram([topic('a','甲','b'),topic('b','乙','a')])),/循环/)
 assert.throws(()=>mindmapMarkdown(diagram([topic('root','根'),topic('child','孤儿','missing')])),/父主题不存在/)
 assert.throws(()=>mindmapMarkdown(diagram([topic('root','根'),topic('blank',' \n\t ','root')])),/标题为空/)
 assert.throws(()=>mindmapMarkdown(diagram([topic('root','根'),{id:'task1',label:'任务',kind:'task',parentId:'root'}])),/不是思维导图主题/)
})
