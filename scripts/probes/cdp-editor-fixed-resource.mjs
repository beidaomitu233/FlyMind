import {createHash} from 'node:crypto'

export function allowEditorRequest(value,{limit,origin,scope,source,method,frame,childFrame}){
 return typeof value==='string'&&value.length<=limit&&(value.startsWith(origin+'/')||value.startsWith('data:')||value.startsWith('blob:'))||typeof childFrame==='string'&&frame===childFrame&&scope?.allows(source,value,method)===true
}

// Probe-only scoped matcher. The caller pins the exact known synthetic URL;
// no prefix, length or digest from a user document is accepted by the probe.
export function createFixedPNGResourceScope({length,sha256}){
 if(!Number.isSafeInteger(length)||length<=0||!/^[a-f0-9]{64}$/.test(sha256))throw Error('EDITOR_FIXED_RESOURCE_CONFIG')
 let active=false,network=0,fetch=0
 return {
  async during(operation){if(active||typeof operation!=='function')throw Error('EDITOR_FIXED_RESOURCE_SCOPE');active=true;try{return await operation()}finally{active=false}},
  allows(source,url,method){if(!active||!['network','fetch'].includes(source)||method!=='GET'||typeof url!=='string'||url.length!==length||!url.startsWith('data:image/svg+xml;base64,')||createHash('sha256').update(url).digest('hex')!==sha256)return false;if(source==='network')network++;else fetch++;return true},
  evidence(){return {active,networkAccepted:network,fetchAccepted:fetch}}
 }
}
