import {constants} from 'node:fs'
import {open,realpath} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const fail=()=>Object.assign(Error('FIXED_SUPPLY_REQUIRED'),{code:'FIXED_SUPPLY_REQUIRED'})

// The returned handle remains owned by the caller. A failed validation always
// attempts to close it; an uncertain close is never converted to success.
export async function checkedFixedAsset(path,expectedBytes,expectedSHA,{openFile=open,resolvePath=realpath,signal}={}){
 signal?.throwIfAborted();if(await resolvePath(path)!==path)throw fail();signal?.throwIfAborted()
 const handle=await openFile(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
 try{
  const stat=await handle.stat();if(!stat.isFile()||stat.size!==expectedBytes)throw fail()
  const hash=createHash('sha256'),buffer=Buffer.allocUnsafe(64*1024);let total=0
  for(;;){signal?.throwIfAborted();const {bytesRead}=await handle.read(buffer,0,buffer.length,null);signal?.throwIfAborted();if(!bytesRead)break;total+=bytesRead;if(total>expectedBytes)throw fail();hash.update(buffer.subarray(0,bytesRead))}
  if(total!==expectedBytes||hash.digest('hex')!==expectedSHA)throw fail();return handle
 }catch(error){await handle.close();throw error}
}
