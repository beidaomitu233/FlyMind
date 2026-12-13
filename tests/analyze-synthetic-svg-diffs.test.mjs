import {test} from 'node:test'
import assert from 'node:assert/strict'
import {analyzeSyntheticSVG} from '../scripts/probes/analyze-synthetic-svg-diffs.mjs'
const wrap=value=>`<svg xmlns="http://www.w3.org/2000/svg">${value}</svg>`
test('reports numeric, path and CSS difference categories without text or raw values',()=>{
 const a=wrap('<rect x="1" y="2"/><path d="M 1 2 L 3 4"/><div style="width: 3px; color: red;">secret</div>'),b=wrap('<rect x="1.1" y="2.3"/><path d="M 1.1 2.3 L 3.1 4.3"/><div style="width: 4px; color: red;">other</div>'),result=analyzeSyntheticSVG(a,b)
 assert.equal(result.numericDeltas['rect.x']['0.1'],1);assert.equal(result.pathDeltas.x['0.1'],2);assert.equal(result.pathDeltas.y['0.3'],2);assert.deepEqual(result.styleChanges,{width:1});assert.equal(result.summary.textMismatch,1);assert.doesNotMatch(JSON.stringify(result),/secret|other|3px|4px/)
})
test('unsupported paths are counted without pretending geometric equivalence',()=>{
 const result=analyzeSyntheticSVG(wrap('<path d="m 1 2 l 3 4"/>'),wrap('<path d="m 2 3 l 4 5"/>'));assert.equal(result.summary.pathUncomparable,1);assert.deepEqual(result.pathDeltas,{})
})
