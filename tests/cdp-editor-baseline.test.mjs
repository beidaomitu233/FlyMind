import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,realpath,rmdir,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {saveEditorBaseline} from '../scripts/probes/cdp-editor-baseline.mjs'
test('fixed baseline writes only the five known files and refuses reuse or oversize',async()=>{
 const dir=await realpath(await mkdtemp(join(await realpath(tmpdir()),'flymind-editor-baseline-'))),output={input:'input',nativeXML:'capture',nativeSVG:'native',svg:'packaged',png:Buffer.from('png')},names=['input.drawio','capture.drawio','native.svg','packaged.svg','image.png']
 try{await assert.rejects(saveEditorBaseline(dir,{...output,svg:'x'.repeat(2*1024*1024+1)}),{code:'EDITOR_BASELINE_INVALID'});const result=await saveEditorBaseline(dir,output);assert.deepEqual(Object.keys(result),names);assert.equal(await readFile(join(dir,'native.svg'),'utf8'),'native');await assert.rejects(saveEditorBaseline(dir,output),{code:'EDITOR_BASELINE_INVALID'})}finally{for(const name of names)await unlink(join(dir,name)).catch(()=>{});await rmdir(dir)}
})
