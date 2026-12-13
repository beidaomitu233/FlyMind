import {performance} from 'node:perf_hooks'
import {svgDrawingSignature} from '../../server/rendering/svg-fonts'
import {originalSvgSignature} from './svg-signature-reference'
const [mode,countArg='20000']=process.argv.slice(2),count=Number(countArg)
if(!['original','streamed'].includes(mode)||!Number.isSafeInteger(count)||count<1||count>40000)throw Error('usage: original|streamed [1..40000]')
const row='<g font-family="Arial" fill="#123456"><rect x="3" y="5" width="20" height="10"/><text>流程中文😀</text></g>'
const svg='<svg xmlns="http://www.w3.org/2000/svg">'+row.repeat(count)+'</svg>'
const beforeRSS=process.memoryUsage().rss,start=performance.now()
const sha256=(mode==='original'?originalSvgSignature:svgDrawingSignature)(svg)
console.log(JSON.stringify({mode,count,inputUnits:svg.length,elapsedMs:performance.now()-start,beforeRSS,afterRSS:process.memoryUsage().rss,maxRSS:process.resourceUsage().maxRSS*1024,sha256,node:process.version,platform:process.platform}))
