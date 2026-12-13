import {test} from 'node:test'
import assert from 'node:assert/strict'
import {compareFixedEditorSVG} from '../scripts/probes/compare-fixed-editor-svg.mjs'
import {DOMParser} from '@xmldom/xmldom'
import {createHash,randomUUID} from 'node:crypto'
import {mkdtemp,readFile,realpath,rmdir,unlink,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {checkedFixedAsset} from '../scripts/probes/cdp-viewer-assets.mjs'
import {readFixedSVGReference,saveFixedSyntheticSVG} from '../scripts/probes/compare-fixed-editor-svg.mjs'
const wrap=body=>`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`
test('reports structural differences and hashes without exposing labels or attribute values',()=>{
 const result=compareFixedEditorSVG(wrap('<g id="private-source"><text>secret-original</text></g>'),wrap('<g id="private-new"><text>secret-new</text><rect/></g>'),DOMParser)
 assert.equal(result.mismatches,3);assert.deepEqual(result.groups.map(x=>x.type).sort(),['attribute','node-missing','text']);const output=JSON.stringify(result);for(const secret of ['private-source','private-new','secret-original','secret-new'])assert.ok(!output.includes(secret));assert.equal(result.examples[0].reference.sha256.length,64)
})
test('identical XML is equal; malformed, non-SVG and oversized inputs fail closed',()=>{
 const xml=wrap('<g><text>same</text></g>');assert.equal(compareFixedEditorSVG(xml,xml,DOMParser).mismatches,0)
 for(const bad of ['<svg>broken','<root/>','x'.repeat(1024*1024+1)])assert.throws(()=>compareFixedEditorSVG(bad,xml,DOMParser))
})
test('verified reference can be reread after the same handle has reached EOF',async()=>{
 const path=join(await realpath(tmpdir()),'flymind-svg-reference-'+randomUUID()),bytes=Buffer.from(wrap('<text>fixed synthetic sample</text>')),sha=createHash('sha256').update(bytes).digest('hex')
 await writeFile(path,bytes,{flag:'wx'})
 try{const handle=await checkedFixedAsset(path,bytes.length,sha);try{assert.equal((await handle.readFile()).length,0);assert.equal(await readFixedSVGReference(handle,bytes.length,sha),bytes.toString('utf8'));await assert.rejects(readFixedSVGReference(handle,bytes.length,'0'.repeat(64)),{code:'SVG_REFERENCE_INVALID'});await assert.rejects(readFixedSVGReference(handle,bytes.length-1,sha),{code:'SVG_REFERENCE_INVALID'})}finally{await handle.close()}}finally{await unlink(path)}
})
test('synthetic SVG capture requires the exact bytes and a new empty directory',async()=>{
 const parent=await realpath(tmpdir()),directory=await realpath(await mkdtemp(join(parent,'flymind-svg-capture-'))),svg=wrap('<text>fixed</text>'),bytes=Buffer.byteLength(svg),sha=createHash('sha256').update(svg).digest('hex'),path=join(directory,'technical-viewer.svg')
 try{await assert.rejects(saveFixedSyntheticSVG(directory,svg,bytes,'0'.repeat(64)),{code:'SVG_CAPTURE_INVALID'});assert.deepEqual(await saveFixedSyntheticSVG(directory,svg,bytes,sha),{filename:'technical-viewer.svg',bytes,sha256:sha});assert.equal(await readFile(path,'utf8'),svg);await assert.rejects(saveFixedSyntheticSVG(directory,svg,bytes,sha),{code:'SVG_CAPTURE_INVALID'})}finally{await unlink(path).catch(()=>{});await rmdir(directory)}
})
