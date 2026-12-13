// TASK-014 memory acceptance: isolated loopback cloud server (measured product tree).
// Runs as its own process so it can be joined into the stack cgroup separately
// from the measurement driver. Never touches production or user data.
import {createServer} from 'node:http'
import {mkdtemp, mkdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
// Memory acceptance must measure the production-shaped precompiled application,
// not the tsx development transpiler resident in the same process.
import {createCloudHTTP} from '../../lib/server/cloud/http.js'

const args=process.argv.slice(2)
const opt=(name,fallback)=>{const i=args.indexOf('--'+name);return i>=0&&i+1<args.length?args[i+1]:fallback}
const port=Number(opt('port','0'))
const dataRoot=opt('dataroot',undefined)||await mkdtemp(join(tmpdir(),'flymind-t014-server-'))
const spaRoot=opt('spa','dist')
const token='task014_fixture_abcdefghijklmnopqrstuvwxyz_0123456789'

const authority=createServer(async(req,res)=>{
 let raw='';for await(const part of req)raw+=part
 const body=raw?JSON.parse(raw):{},authenticated=req.headers.authorization==='Bearer '+token
 res.setHeader('Content-Type','application/json')
 const reply=(status,data)=>{res.statusCode=status;res.end(JSON.stringify({code:status,message:'fixture',data}))}
 const team={id:'team-a',name:'性能团队',role:'editor'}
 if(req.url==='/app/flymind/auth/login'&&body.phone==='tester'&&body.password==='fixture-password')return reply(200,{sessionToken:token,expiresAt:Date.now()+3600000,user:{id:'tester',name:'tester'}})
 if(!authenticated)return reply(401,{})
 if(req.url==='/app/flymind/auth/me')return reply(200,{user:{id:'tester',name:'tester'},expiresAt:Date.now()+3600000,teams:[team]})
 if(req.url==='/app/flymind/session/introspect'&&body.teamId==='team-a')return reply(200,{user:{id:'tester',name:'tester'},session:{id:'task014',expiresAt:Date.now()+3600000},team})
 return reply(404,{})
})
await new Promise((yes,no)=>{authority.once('error',no);authority.listen(0,'127.0.0.1',yes)})
const controlPlaneURL='http://127.0.0.1:'+authority.address().port

const server=createServer()
await new Promise((yes,no)=>{server.once('error',no);server.listen(port,'127.0.0.1',yes)})
const actualPort=server.address().port
const cloud=createCloudHTTP({controlPlaneURL,publicOrigin:'http://127.0.0.1:'+actualPort,cloudDataRoot:dataRoot,allowInsecureLoopback:true,spaRoot,collaborationIntervalMs:150})
server.on('request',cloud.app)
// Liveness protocol for the acceptance orchestrator: one JSON line on stdout.
console.log(JSON.stringify({ready:true,port:actualPort,dataRoot,pid:process.pid}))
const closeHTTP=instance=>new Promise(resolve=>{if(!instance.listening)return resolve();instance.closeAllConnections();instance.close(()=>resolve())})
let closing=false
async function shutdown(code=0){
 if(closing)return
 closing=true
 try{await cloud?.close()}catch(error){console.error('fixture cloud close failed: '+(error?.message??error));code=1}
 await Promise.all([closeHTTP(server),closeHTTP(authority)])
 process.exit(code)
}
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>void shutdown(0))
