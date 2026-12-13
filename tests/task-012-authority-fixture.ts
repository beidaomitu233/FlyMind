import express from 'express'
import type {Server} from 'node:http'
import {randomBytes} from 'node:crypto'
/**
 * Stateful fixture implementing the documented Java control-plane wire contract
 * in docs/cloud/LOCAL_AUTH_GATE.md. This is NOT the real Java service; it exists
 * so the local Runtime/MCP chain can be exercised end to end on loopback.
 *
 * Implemented server semantics:
 * - opaque application sessions with expiry; /auth/logout revokes the session
 * - device grants (`fm_local_…`) bound to deviceId+dataRootId+team, attached to
 *   their parent application session: parent expiry/revocation kills the grant
 * - unique binding_key: a new grant for the same deviceId+dataRootId rotates and
 *   permanently revokes the previous grant
 * - introspection validates grant existence, expiry, parent session and exact binding
 */
export interface Task012AuthorityControls {
  origin:string
  close():Promise<void>
  setSessionTtlMs(ms:number):void
  setGrantTtlMs(ms:number):void
  /** Every bearer secret ever issued, for log-leak scanning. Never log these. */
  issuedSecrets():string[]
  introspectionCount():number
  /** Introspect a grant out of band, as a server-side operator would. */
  rawIntrospect(token:string,binding:{deviceId:string,dataRootId:string}):Promise<number>
  bindings():Array<{deviceId:string,dataRootId:string,revoked:boolean}>
  expireUserSessionsNow():void
  setAvailable(available:boolean):void
}
const opaque=()=>randomBytes(32).toString('base64url')
const grant=()=>'fm_local_'+randomBytes(32).toString('base64url')
export async function task012AuthorityFixture(options:{sessionTtlMs?:number;grantTtlMs?:number;phone?:string;password?:string;userId?:string;userName?:string;team?:{id:string;name:string;role:'owner'|'admin'|'editor'|'viewer'}}={}):Promise<Task012AuthorityControls>{
 let sessionTtl=options.sessionTtlMs??10*60*1000,grantTtl=options.grantTtlMs??10*60*1000,available=true
 const phone=options.phone??'13800000001',password=options.password??'fixture-password',user={id:options.userId??'u-task012',name:options.userName??'TASK012验收账号'},team=options.team??{id:'team-task012',name:'TASK012验收团队',role:'owner' as const}
 interface Session {token:string;expiresAt:number;revoked:boolean}
 interface Grant {token:string;sessionToken:string;deviceId:string;dataRootId:string;teamId:string;expiresAt:number;revoked:boolean}
 const sessions=new Map<string,Session>(),grants=new Map<string,Grant>(),secrets=new Set<string>()
 let introspections=0
 const alive=(value:{expiresAt:number;revoked:boolean},now=Date.now())=>!value.revoked&&value.expiresAt>now
 const grantUsable=(g:Grant|undefined,now=Date.now()):g is Grant=>{if(!g||!alive(g,now))return false;const parent=sessions.get(g.sessionToken);return !!parent&&alive(parent,now)}
 const app=express();app.use(express.json({limit:'8kb'}))
 const envelope=(data:unknown)=>({code:200,message:'ok',data})
 app.use((req,res,next)=>{if(!available&&req.path.startsWith('/app/flymind/')){res.status(503).json({code:503,message:'fixture unavailable'});return}next()})
 app.post('/app/flymind/auth/login',(req,res)=>{
  const body=req.body??{}
  if(body.phone!==phone||body.password!==password){res.status(401).json({code:401,message:'fixture credentials rejected'});return}
  const token=opaque(),session:Session={token,expiresAt:Date.now()+sessionTtl,revoked:false}
  sessions.set(token,session);secrets.add(token)
  res.json(envelope({sessionToken:token,expiresAt:session.expiresAt,user}))
 })
 const sessionAuth=(req:express.Request,res:express.Response):Session|undefined=>{
  const bearer=(req.get('Authorization')??'').replace(/^Bearer /,''),session=sessions.get(bearer)
  if(!session||!alive(session)){res.status(401).json({code:401,message:'fixture session invalid'});return undefined}
  return session
 }
 app.get('/app/flymind/auth/me',(req,res)=>{
  const session=sessionAuth(req,res);if(!session)return
  res.json(envelope({user,expiresAt:session.expiresAt,teams:[team]}))
 })
 app.post('/app/flymind/auth/logout',(req,res)=>{
  const session=sessionAuth(req,res);if(!session)return
  session.revoked=true
  // Documented cascade: parent application session revocation kills attached grants.
  for(const g of grants.values())if(g.sessionToken===session.token)g.revoked=true
  res.json(envelope({loggedOut:true}))
 })
 app.post('/app/flymind/local/grants',(req,res)=>{
  const session=sessionAuth(req,res);if(!session)return
  const body=req.body??{}
  if(typeof body.deviceId!=='string'||typeof body.dataRootId!=='string'||body.teamId!==team.id){res.status(403).json({code:403,message:'fixture team or binding invalid'});return}
  // Unique binding_key rotation: exactly one live grant per device+workspace.
  for(const g of grants.values())if(g.deviceId===body.deviceId&&g.dataRootId===body.dataRootId&&!g.revoked)g.revoked=true
  const token=grant(),value:Grant={token,sessionToken:session.token,deviceId:body.deviceId,dataRootId:body.dataRootId,teamId:team.id,expiresAt:Date.now()+grantTtl,revoked:false}
  grants.set(token,value);secrets.add(token)
  res.json(envelope({grantToken:token,expiresAt:value.expiresAt}))
 })
 const grantAuth=(req:express.Request,res:express.Response):Grant|undefined=>{
  const bearer=(req.get('Authorization')??'').replace(/^Bearer /,''),value=grants.get(bearer)
  if(!grantUsable(value)){res.status(401).json({code:401,message:'fixture grant invalid'});return undefined}
  return value
 }
 app.post('/app/flymind/local/introspect',(req,res)=>{
  introspections++
  const value=grantAuth(req,res);if(!value)return
  const body=req.body??{}
  if(body.deviceId!==value.deviceId||body.dataRootId!==value.dataRootId){res.status(401).json({code:401,message:'fixture binding mismatch'});return}
  const parent=sessions.get(value.sessionToken)!
  res.json(envelope({user,session:{id:'grant-session-'+value.token.slice(-6),expiresAt:Math.min(value.expiresAt,parent.expiresAt)},team,binding:{deviceId:value.deviceId,dataRootId:value.dataRootId}}))
 })
 app.post('/app/flymind/local/revoke',(req,res)=>{
  const bearer=(req.get('Authorization')??'').replace(/^Bearer /,''),value=grants.get(bearer)
  if(!value){res.status(401).json({code:401,message:'fixture grant unknown'});return}
  value.revoked=true
  res.json(envelope({revoked:true}))
 })
 const server:Server=app.listen(0,'127.0.0.1')
 await new Promise<void>((yes,no)=>{server.once('error',no);server.once('listening',yes)})
 const address=server.address();if(!address||typeof address==='string')throw Error('fixture address unavailable')
 return {
  origin:'http://127.0.0.1:'+address.port,
  async close(){server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()))},
  setSessionTtlMs(ms){sessionTtl=ms},
  setGrantTtlMs(ms){grantTtl=ms},
  issuedSecrets:()=>[...secrets],
  introspectionCount:()=>introspections,
  async rawIntrospect(token,binding){
   const response=await fetch('http://127.0.0.1:'+address.port+'/app/flymind/local/introspect',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(binding)})
   await response.text().catch(()=>{})
   return response.status
  },
  bindings:()=>[...grants.values()].map(g=>({deviceId:g.deviceId,dataRootId:g.dataRootId,revoked:g.revoked})),
  expireUserSessionsNow(){const now=Date.now();for(const s of sessions.values())s.expiresAt=now-1},
  setAvailable(value){available=value}
 }
}
/** Scan text evidence for any issued bearer secret; returns the offending labels, never the secrets. */
export function secretLeaks(sources:Record<string,string>,secrets:string[]):string[]{
 const offenders:string[]=[]
 for(const [label,text] of Object.entries(sources)){
  const hits=secrets.filter(secret=>secret.length>=40&&text.includes(secret)).length
  // Report only which artifact leaked and how many distinct secrets, never the values.
  if(hits)offenders.push(label+' x'+hits)
 }
 return offenders
}
