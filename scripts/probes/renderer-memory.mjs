// Local isolated renderer process tree only; never accesses a cloud/user store.
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const exec=promisify(execFile),out=resolve(process.env.FLYMIND_PROBE_OUTPUT??'output/u40/current'),source=resolve(process.env.FLYMIND_RENDERER_SOURCE??'.')
await mkdir(out,{recursive:true})
const {NativeDrawioRenderer}=await import(pathToFileURL(resolve(source,'server/rendering/renderer.ts')).href)
const {resolveRuntimeAssets}=await import('../../server/rendering/assets.ts')
const {compileDrawio}=await import('../../src/drawing/engine/drawio/index.ts')
const {createDrawingProject}=await import('../../src/drawing/engine/project.ts')
const {technicalReferenceContent}=await import('../../src/drawing/core/technical-sample.ts')
const small={schemaVersion:1,id:'memory-small',kind:'flowchart',title:'内存隔离核验',nodes:[{id:'a',kind:'task',label:'核对中文需求'},{id:'b',kind:'end',label:'完成'}],edges:[{id:'ab',source:'a',target:'b',label:'通过'}],lanes:[],phases:[],groups:[]}
const projects=[];for(const content of [small,technicalReferenceContent('memory-technical')])projects.push(await createDrawingProject(content,await compileDrawio(content),{createdAt:1,updatedAt:1}))
const renderer=new NativeDrawioRenderer({assets:resolveRuntimeAssets()}),report={platform:process.platform,node:process.version,source,metric:'Windows working set RSS sum; shared pages counted per process; no PSS/cgroup claim',phases:[]}
async function sample(phase){
 let processes=[]
 if(process.platform==='win32'){
  const command=`$all=Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,PeakWorkingSetSize; $ids=@(${process.pid}); do {$next=@($all | Where-Object { $_.ProcessId -ne $PID -and $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object {$_.ProcessId});$ids+=$next} while($next.Count); @($all | Where-Object {$ids -contains $_.ProcessId}) | ConvertTo-Json -Compress`
  const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,maxBuffer:1024*1024});const parsed=JSON.parse(stdout);processes=(Array.isArray(parsed)?parsed:[parsed]).map(p=>({pid:p.ProcessId,parent:p.ParentProcessId,name:p.Name,rss:Number(p.WorkingSetSize),peakWorkingSet:Number(p.PeakWorkingSetSize)*1024}))
 }
 const row={phase,nodeRSS:process.memoryUsage().rss,nodeMaxRSS:process.resourceUsage().maxRSS*1024,processes,treeRSS:processes.reduce((s,p)=>s+p.rss,0)};report.phases.push(row);await writeFile(resolve(out,'report.json'),JSON.stringify(report,null,2));console.error(phase+': '+Math.round(row.treeRSS/1048576)+' MiB tree RSS')
}
try{
 await sample('constructed');await renderer.ready({keepBrowser:false});await sample('startup-ready')
 for(const [i,p] of [projects[0],projects[1],projects[0],projects[0],projects[0]].entries()){
  const rendered=await renderer.render(p);if(i<2){await writeFile(resolve(out,i===0?'small.native.svg':'technical.native.svg'),rendered.nativeSVG);await writeFile(resolve(out,i===0?'small.png':'technical.png'),rendered.png)}
  await sample('render-'+(i+1));report.phases.at(-1).timings=rendered.timings;report.phases.at(-1).pngBytes=rendered.png.length
 }
 await new Promise(r=>setTimeout(r,6500));await sample('idle-reclaimed');const restarted=await renderer.render(projects[0]);await writeFile(resolve(out,'restart.png'),restarted.png);await sample('render-after-idle');report.restartPNGBytes=restarted.png.length;await renderer.close();await sample('closed');report.ok=true
}catch(e){report.error={code:e.code??e.name,message:String(e.message).slice(0,300)};process.exitCode=1}finally{await renderer.close();await writeFile(resolve(out,'report.json'),JSON.stringify(report,null,2))}
