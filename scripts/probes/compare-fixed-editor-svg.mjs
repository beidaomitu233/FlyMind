import {createHash} from 'node:crypto'
import {constants} from 'node:fs'
import {lstat,open,readdir,realpath} from 'node:fs/promises'
import {join} from 'node:path'

// checkedFixedAsset has consumed the handle to EOF. Use explicit offsets and
// recheck the bytes after reading so host-side replacement cannot go unnoticed.
export async function readFixedSVGReference(handle,expectedBytes,expectedSHA){
 const fail=()=>Object.assign(Error('SVG_REFERENCE_INVALID'),{code:'SVG_REFERENCE_INVALID'})
 if(!handle||!Number.isSafeInteger(expectedBytes)||expectedBytes<1||expectedBytes>1024*1024||!/^[a-f0-9]{64}$/.test(expectedSHA))throw fail()
 const buffer=Buffer.allocUnsafe(expectedBytes),extra=Buffer.allocUnsafe(1);let offset=0
 while(offset<buffer.length){const {bytesRead}=await handle.read(buffer,offset,buffer.length-offset,offset);if(!bytesRead)throw fail();offset+=bytesRead}
 if((await handle.read(extra,0,1,offset)).bytesRead!==0||createHash('sha256').update(buffer).digest('hex')!==expectedSHA)throw fail()
 try{return new TextDecoder('utf-8',{fatal:true}).decode(buffer)}catch{throw fail()}
}

// Only a preverified, fixed synthetic artifact may be saved. The directory is
// new and empty; O_EXCL and O_NOFOLLOW prevent overwriting another file.
export async function saveFixedSyntheticSVG(directory,svg,expectedBytes,expectedSHA){
 const fail=()=>Object.assign(Error('SVG_CAPTURE_INVALID'),{code:'SVG_CAPTURE_INVALID'})
 if(typeof directory!=='string'||typeof svg!=='string'||!Number.isSafeInteger(expectedBytes)||expectedBytes<1||expectedBytes>1024*1024||!/^[a-f0-9]{64}$/.test(expectedSHA))throw fail()
 const bytes=Buffer.from(svg,'utf8');if(bytes.length!==expectedBytes||createHash('sha256').update(bytes).digest('hex')!==expectedSHA)throw fail()
 const info=await lstat(directory);if(!info.isDirectory()||info.isSymbolicLink()||await realpath(directory)!==directory||(await readdir(directory)).length!==0)throw fail()
 const handle=await open(join(directory,'technical-viewer.svg'),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600)
 try{await handle.writeFile(bytes);await handle.sync()}finally{await handle.close()}
 return {filename:'technical-viewer.svg',bytes:bytes.length,sha256:expectedSHA}
}

// A bounded, counts-and-hashes-only comparison for two fixed synthetic SVGs.
// No label text, URLs, attribute values or full XML are returned or logged.
export function compareFixedEditorSVG(reference,candidate,DOMParser){
 const limit=1024*1024
 if(typeof DOMParser!=='function')throw Error('SVG_COMPARE_PARSER_INVALID')
 for(const xml of [reference,candidate])if(typeof xml!=='string'||Buffer.byteLength(xml)>limit)throw Error('SVG_COMPARE_INPUT_INVALID')
 const parse=xml=>{let invalid=false;const doc=new DOMParser({errorHandler:{warning:()=>{invalid=true},error:()=>{invalid=true},fatalError:()=>{invalid=true}}}).parseFromString(xml,'application/xml');if(invalid||doc.documentElement?.localName!=='svg'||doc.documentElement.namespaceURI!=='http://www.w3.org/2000/svg')throw Error('SVG_COMPARE_INVALID');return doc.documentElement}
 const valueInfo=value=>({bytes:Buffer.byteLength(value),sha256:createHash('sha256').update(value).digest('hex')})
 const name=value=>{if(typeof value!=='string'||value.length>120||!/^[a-zA-Z_][a-zA-Z0-9_.:-]*$/.test(value))throw Error('SVG_COMPARE_NAME_INVALID');return value}
 const children=node=>{const output=[];for(let i=0;i<node.childNodes.length;i++){const child=node.childNodes.item(i);if(child.nodeType===1||child.nodeType===3||child.nodeType===4)output.push(child);else throw Error('SVG_COMPARE_NODE_INVALID')}return output}
 const counts=Object.create(null),examples=[],stack=[[parse(reference),parse(candidate),'0']],maxNodes=150000;let visited=0,mismatches=0
 const record=(type,path,element,attribute,left,right)=>{mismatches++;const key=[type,element,attribute??''].join('|');counts[key]=(counts[key]??0)+1;if(examples.length<32)examples.push({type,path,element,...(attribute?{attribute}:{}),...(left===undefined?{}:{reference:valueInfo(left)}),...(right===undefined?{}:{candidate:valueInfo(right)})})}
 while(stack.length){if(++visited>maxNodes)throw Error('SVG_COMPARE_NODE_LIMIT');const [left,right,path]=stack.pop();if(path.length>1500)throw Error('SVG_COMPARE_DEPTH_LIMIT')
  if(!left||!right){const present=left??right;record('node-missing',path,present.nodeType===1?name(present.nodeName):'#text',undefined,left?'present':undefined,right?'present':undefined);continue}
  if(left.nodeType!==right.nodeType||(left.nodeType===1&&left.nodeName!==right.nodeName)){record('node-kind',path,left.nodeType===1?name(left.nodeName):'#text',undefined,left.nodeType===1?name(left.nodeName):String(left.nodeType),right.nodeType===1?name(right.nodeName):String(right.nodeType));continue}
  if(left.nodeType!==1){if(left.nodeValue!==right.nodeValue)record('text',path,'#text',undefined,left.nodeValue??'',right.nodeValue??'');continue}
  const element=name(left.nodeName),attrs=node=>{const result=new Map();for(let i=0;i<node.attributes.length;i++){const item=node.attributes.item(i),key=name(item.name);if(result.has(key))throw Error('SVG_COMPARE_ATTRIBUTE_INVALID');result.set(key,item.value)}return result},a=attrs(left),b=attrs(right)
  for(const key of new Set([...a.keys(),...b.keys()]))if(a.get(key)!==b.get(key))record('attribute',path,element,key,a.get(key),b.get(key))
  const x=children(left),y=children(right);for(let i=Math.max(x.length,y.length)-1;i>=0;i--)stack.push([x[i],y[i],path+'.'+i])
 }
 return {visited,mismatches,groups:Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,32).map(([key,count])=>{const [type,element,attribute]=key.split('|');return {type,element,...(attribute?{attribute}:{}),count}}),examples,truncatedGroups:Object.keys(counts).length>32,truncatedExamples:mismatches>32,note:'positional XML comparison; insertions may cascade; values omitted'}
}
