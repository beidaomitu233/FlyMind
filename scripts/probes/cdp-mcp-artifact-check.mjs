import {createHash} from 'node:crypto'

export async function expectFixedSVGInlineRejection(client,uri,limits,content,bytes){
 if(typeof uri!=='string'||!Array.isArray(content)||limits?.readable!==false||limits?.bytes!==bytes||limits?.maxInlineBytes!==8*1024*1024||!Number.isSafeInteger(bytes)||bytes<=Math.floor((8*1024*1024-4096)/6)||content.some(item=>item?.type==='resource_link'&&item.uri===uri))throw Error('MCP_INLINE_BUDGET_INVALID')
 let rejected=false
 try{await client.readResource({uri})}catch(error){rejected=error?.code===-32001&&error?.data?.code==='MCP_RESOURCE_TOO_LARGE'}
 if(!rejected)throw Error('MCP_INLINE_BUDGET_INVALID')
}

// Fixed synthetic probe only. No redirects, arbitrary URL, payload logging or
// artifact buffering; the server independently verifies its stored artifact.
export async function checkFixedSVGDownload({url,base,jobId,token,expected,fetchImpl=fetch,signal}){
 if(typeof jobId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(jobId)||typeof token!=='string'||!Number.isSafeInteger(expected?.bytes)||expected.bytes<1||expected.bytes>2*1024*1024||!/^[a-f0-9]{64}$/.test(expected?.sha256??''))throw Error('MCP_ARTIFACT_INVALID')
 const target=base+'/cloud-api/teams/probe-team/studio-api/native/exports/'+jobId+'/files/svg'
 if(url!==target||!/^http:\/\/127\.0\.0\.1:\d+$/.test(base))throw Error('MCP_ARTIFACT_URL_INVALID')
 const response=await fetchImpl(target,{headers:{Authorization:'Bearer '+token},redirect:'error',signal})
 if(!response.ok||!response.body){await response.body?.cancel().catch(()=>{});throw Error('MCP_ARTIFACT_DOWNLOAD_FAILED')}
 const length=response.headers.get('content-length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)!==expected.bytes)){await response.body.cancel().catch(()=>{});throw Error('MCP_ARTIFACT_MISMATCH')}
 const reader=response.body.getReader(),hash=createHash('sha256');let bytes=0,complete=false
 try{for(;;){const item=await reader.read();if(item.done){complete=true;break}bytes+=item.value.byteLength;if(bytes>expected.bytes||bytes>2*1024*1024)throw Error('MCP_ARTIFACT_MISMATCH');hash.update(item.value)}}
 finally{if(!complete)await reader.cancel().catch(()=>{});reader.releaseLock()}
 const sha256=hash.digest('hex');if(bytes!==expected.bytes||sha256!==expected.sha256)throw Error('MCP_ARTIFACT_MISMATCH')
 return {bytes,sha256,delivery:'authenticated-url'}
}
