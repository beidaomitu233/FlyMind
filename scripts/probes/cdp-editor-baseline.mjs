import {constants} from 'node:fs'
import {lstat,open,readdir,realpath} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'

// Fixed synthetic editor outputs only; no arbitrary names or overwrite.
export async function saveEditorBaseline(directory,output){
 const fail=()=>Object.assign(Error('EDITOR_BASELINE_INVALID'),{code:'EDITOR_BASELINE_INVALID'})
 if(typeof directory!=='string'||!output||typeof output!=='object')throw fail()
 const records=[['input.drawio',output.input],['capture.drawio',output.nativeXML],['native.svg',output.nativeSVG],['packaged.svg',output.svg],['image.png',output.png]]
 if(records.some(([,value])=>!(typeof value==='string'||Buffer.isBuffer(value))||Buffer.byteLength(value)<1||Buffer.byteLength(value)>2*1024*1024))throw fail()
 const info=await lstat(directory);if(!info.isDirectory()||info.isSymbolicLink()||await realpath(directory)!==directory||(await readdir(directory)).length)throw fail()
 const results={}
 for(const [name,value] of records){const file=await open(join(directory,name),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{await file.writeFile(value);await file.sync()}finally{await file.close()}results[name]={bytes:Buffer.byteLength(value),sha256:createHash('sha256').update(value).digest('hex')}}
 return results
}
