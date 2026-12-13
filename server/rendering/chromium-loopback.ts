import {createServer,type RequestListener,type Server} from 'node:http'
import {NativeRenderError} from './types'

/** Chromium's fixed kRestrictedPorts list from net/base/port_util.cc.
 * Source (the fixed 151.0.7922.34 rendering browser): https://chromium.googlesource.com/chromium/src/+/refs/tags/151.0.7922.34/net/base/port_util.cc
 * The renderer must not rely on Chromium enterprise/runtime overrides, so every
 * listed port is avoided even when a particular browser build could reallow it. */
export const CHROMIUM_RESTRICTED_PORTS=[
 0,1,7,9,11,13,15,17,19,20,21,22,23,25,37,42,43,53,69,77,79,87,95,101,102,103,104,109,110,111,113,115,117,119,123,135,137,139,143,161,179,389,427,465,512,513,514,515,526,530,531,532,540,548,554,556,563,587,601,636,989,990,993,995,1719,1720,1723,2049,3659,4045,5060,5061,6000,6566,6665,6666,6667,6668,6669,6697,10080
] as const
const restrictedPorts=new Set<number>(CHROMIUM_RESTRICTED_PORTS)
export function isChromiumRestrictedPort(port:number){return Number.isInteger(port)&&restrictedPorts.has(port)}

export type LoopbackListenAttempt=(server:Server,host:string)=>Promise<void>
export interface ChromiumSafeLoopbackOptions {
 maxAttempts?:number
 host?:string
 createServer?:(listener:RequestListener)=>Server
 listen?:LoopbackListenAttempt
}
export interface ChromiumSafeLoopbackServer {server:Server;port:number;attempts:number}

function listenRandomPort(server:Server,host:string):Promise<void>{
 return new Promise<void>((resolve,reject)=>{
  const cleanup=()=>{server.off('error',onError);server.off('listening',onListening)}
  const onError=(error:Error)=>{cleanup();reject(error)}
  const onListening=()=>{cleanup();resolve()}
  server.once('error',onError);server.once('listening',onListening)
  try{server.listen(0,host)}catch(error){cleanup();reject(error)}
 })
}
function serverPort(server:Server){
 const address=server.address()
 if(!address||typeof address==='string'||!Number.isInteger(address.port)||address.port<1||address.port>65535)throw Error('loopback server did not expose a valid TCP port')
 return address.port
}
async function closeAttempt(server:Server){
 if(!server.listening){server.closeAllConnections();return}
 await new Promise<void>((resolve,reject)=>{
  try{
   server.close(error=>{if(error&&(error as NodeJS.ErrnoException).code!=='ERR_SERVER_NOT_RUNNING')reject(error);else resolve()})
   server.closeAllConnections()
  }catch(error){reject(error)}
 })
}
function describe(error:unknown){return error instanceof Error?error.message:String(error)}

/** Bind the private renderer HTTP server with OS-selected ports, discarding any
 * result Chromium would refuse as net::ERR_UNSAFE_PORT. Every rejected or failed
 * attempt is fully closed before another listener is created; cleanup failure is
 * fail-closed rather than risking a listener leak. */
export async function listenChromiumSafeLoopback(listener:RequestListener,options:ChromiumSafeLoopbackOptions={}):Promise<ChromiumSafeLoopbackServer>{
 const maxAttempts=options.maxAttempts??16
 if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>64)throw new NativeRenderError('INVALID_LOOPBACK_RETRY_BUDGET','loopback port retry budget must be 1–64')
 const host=options.host??'127.0.0.1',makeServer=options.createServer??((requestListener:RequestListener)=>createServer(requestListener)),listen=options.listen??listenRandomPort
 let lastError:unknown=Error('no listen attempt was made')
 for(let attempt=1;attempt<=maxAttempts;attempt++){
  const server=makeServer(listener)
  try{
   await listen(server,host)
   const port=serverPort(server)
   if(isChromiumRestrictedPort(port))throw Error(`Chromium-restricted loopback port ${port}`)
   return {server,port,attempts:attempt}
  }catch(error){
   lastError=error
   try{await closeAttempt(server)}catch(closeError){throw new NativeRenderError('LOOPBACK_SERVER_CLEANUP_FAILED',`失败监听清理不彻底，已停止端口重试：${describe(closeError)}`)}
  }
 }
 throw new NativeRenderError('LOOPBACK_PORT_UNAVAILABLE',`本地绘图服务 ${maxAttempts} 次尝试后仍无 Chromium 可用端口：${describe(lastError)}`)
}
