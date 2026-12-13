import {test} from 'node:test'
import assert from 'node:assert/strict'
import {outlineLevelTarget} from '../src/drawing/core/outline-level'
import type {DiagramContent,DiagramNode} from '../src/drawing/core/model'

const topic=(id:string,parentId?:string):DiagramNode=>({id,kind:'topic',label:id,...(parentId?{parentId}:{})})
const note=(id:string,parentId?:string):DiagramNode=>({id,kind:'note',label:id,...(parentId?{parentId}:{})})
const content=(nodes:DiagramNode[],kind:DiagramContent['kind']='mindmap'):Pick<DiagramContent,'kind'|'nodes'>=>({kind,nodes})

test('outdent targets the grandparent in a topic chain',()=>{
 const c=content([topic('root'),topic('a','root'),topic('a1','a'),topic('a1a','a1')])
 assert.equal(outlineLevelTarget(c,'a1a',true),'a')
 assert.equal(outlineLevelTarget(c,'a1',true),'root')
 assert.equal(outlineLevelTarget(c,'a',true),undefined)
})

test('indent uses the previous topic sibling in tree order despite array interleaving',()=>{
 const c=content([
  topic('root'),
  topic('a','root'),
  topic('a1','a'),
  topic('b','root'),
  note('root-note','root'),
  topic('b1','b'),
  topic('c','root')
 ])
 assert.equal(outlineLevelTarget(c,'b',false),'a')
 assert.equal(outlineLevelTarget(c,'c',false),'b')
})

test('independent notes cannot be operated and are never indent targets',()=>{
 const c=content([topic('root'),topic('a','root'),note('free'),note('attached','root'),topic('b','root')])
 assert.equal(outlineLevelTarget(c,'free',false),undefined)
 assert.equal(outlineLevelTarget(c,'free',true),undefined)
 assert.equal(outlineLevelTarget(c,'b',false),'a')
})

test('missing nodes roots first siblings and non-mindmaps have no target',()=>{
 const c=content([topic('root'),topic('a','root'),topic('b','root')])
 assert.equal(outlineLevelTarget(c,'missing',false),undefined)
 assert.equal(outlineLevelTarget(c,'root',false),undefined)
 assert.equal(outlineLevelTarget(c,'root',true),undefined)
 assert.equal(outlineLevelTarget(c,'a',false),undefined)
 assert.equal(outlineLevelTarget(c,'a',true),undefined)
 assert.equal(outlineLevelTarget(content(c.nodes,'flowchart'),'b',false),undefined)
})

test('orphaned or cyclic topic ancestry has no target',()=>{
 const orphan=content([topic('root'),topic('a','missing'),topic('b','missing'),topic('c','root')])
 assert.equal(outlineLevelTarget(orphan,'b',false),undefined)
 assert.equal(outlineLevelTarget(orphan,'b',true),undefined)
 const detached=content([topic('root'),topic('orphan-root'),topic('x','orphan-root'),topic('n','orphan-root')])
 assert.equal(outlineLevelTarget(detached,'n',false),undefined)
 const cyclic=content([topic('root'),topic('p','q'),topic('q','p'),topic('x','p'),topic('n','p')])
 assert.equal(outlineLevelTarget(cyclic,'n',false),undefined)
 assert.equal(outlineLevelTarget(cyclic,'n',true),undefined)
})

test('target calculation does not modify content',()=>{
 const c=content([topic('root'),topic('a','root'),topic('a1','a'),topic('b','root'),note('free')])
 const before=JSON.stringify(c)
 assert.equal(outlineLevelTarget(c,'b',false),'a')
 assert.equal(outlineLevelTarget(c,'a1',true),'root')
 assert.equal(JSON.stringify(c),before)
})
