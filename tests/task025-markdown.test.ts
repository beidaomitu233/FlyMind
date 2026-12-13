import test from 'node:test'
import assert from 'node:assert/strict'
import {markdownOutline} from '../src/drawing/services/import-outline'

const digest='ab'.repeat(32)
const relations=(text:string,filename='sample.md')=>markdownOutline(text,filename,digest).content.nodes.map(n=>[n.label,n.parentId])

test('ATX headings keep non-closing hashes and accept up to three leading spaces',()=>{
 assert.deepEqual(relations([
  '# C#',
  '## 技术 C##',
  '## 闭合 ##',
  ' ## 一级空格',
  '  ## 二级空格',
  '   ## 三级空格'
 ].join('\n'),'sharp.md'),[
  ['C#',undefined],
  ['技术 C##','topic_0'],
  ['闭合','topic_0'],
  ['一级空格','topic_0'],
  ['二级空格','topic_0'],
  ['三级空格','topic_0']
 ])
})

test('space and tab list indentation uses four-column tab stops',()=>{
 assert.deepEqual(relations([
  '# 根',
  '- 浏览器',
  '\t- 标签页',
  ' \t- 同列缩进',
  '    - 四空格缩进',
  '        - 空格孙级',
  '\t\t- Tab孙级'
 ].join('\n'),'tabs.md'),[
  ['根',undefined],
  ['浏览器','topic_0'],
  ['标签页','topic_1'],
  ['同列缩进','topic_1'],
  ['四空格缩进','topic_1'],
  ['空格孙级','topic_4'],
  ['Tab孙级','topic_4']
 ])
})

test('multiple level-one headings use the filename root as siblings',()=>{
 const result=markdownOutline('# 一\n## 甲\n# 二\n## 乙','multi.md',digest)
 assert.equal(result.content.schemaVersion,1)
 assert.equal(result.content.id,'markdown_'+digest.slice(0,40))
 assert.equal(result.content.title,'multi')
 assert.equal(result.content.kind,'mindmap')
 assert.deepEqual(result.content.edges,[])
 assert.deepEqual(result.content.lanes,[])
 assert.deepEqual(result.content.phases,[])
 assert.deepEqual(result.content.groups,[])
 assert.deepEqual(result.content.nodes.map(n=>[n.label,n.parentId]),[
  ['multi',undefined],
  ['一','topic_0'],
  ['甲','topic_1'],
  ['二','topic_0'],
  ['乙','topic_3']
 ])
 assert.deepEqual(result.warnings,['含 2 个一级标题，已用文件名作为根主题，各一级标题保持同级'])
})

test('a single first-line level-one heading stays root and missing H1 keeps the filename root',()=>{
 const rooted=markdownOutline('# 唯一\n## 子\n- 项','single.md',digest)
 assert.deepEqual(rooted.content.nodes.map(n=>[n.label,n.parentId]),[
  ['唯一',undefined],
  ['子','topic_0'],
  ['项','topic_1']
 ])
 assert.deepEqual(rooted.warnings,[])
 const fallback=markdownOutline('## 子节\n- 项','notes.md',digest)
 assert.deepEqual(fallback.content.nodes.map(n=>[n.label,n.parentId]),[
  ['notes',undefined],
  ['子节','topic_0'],
  ['项','topic_1']
 ])
 assert.deepEqual(fallback.warnings,['未含一级标题，已用文件名作为根主题'])
})

test('prose code tables four-space heading blocks and label or node limits remain rejected',()=>{
 for(const source of ['# 总\n正文','# 总\n```\n- 代码\n```','# 总\n| 列 | 列 |','    # 缩进代码标题'])
  assert.throws(()=>markdownOutline(source,'bad.md',digest),/正文、表格及代码块请先整理为大纲/)
 assert.throws(()=>markdownOutline('# 总\n- '+'x'.repeat(501),'long.md',digest),/1–500 字/)
 const atLimit='# 总\n'+Array.from({length:499},(_,i)=>'- 项'+i).join('\n')
 assert.equal(markdownOutline(atLimit,'many.md',digest).content.nodes.length,500)
 const tooMany='# 总\n'+Array.from({length:500},(_,i)=>'- 项'+i).join('\n')
 assert.throws(()=>markdownOutline(tooMany,'many.md',digest),/最多 500 项/)
})

test('inline formatting and task warnings remain unchanged while labels keep literal text',()=>{
 const result=markdownOutline('# 总\n- [ ] 待办\n- [x] 完成\n- [链接](https://x) 和 **重点** 与 `代码`','warn.md',digest)
 assert.deepEqual(result.warnings,[
  '1 处行内格式（链接/图片/粗斜体/代码）不生效，标记将显示为普通文字',
  '2 处任务勾选状态不保留'
 ])
 assert.deepEqual(result.content.nodes.slice(1).map(n=>n.label),['[ ] 待办','[x] 完成','[链接](https://x) 和 **重点** 与 `代码`'])
})
