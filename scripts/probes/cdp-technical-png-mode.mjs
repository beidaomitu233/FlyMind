// Fixed technical fixture only; screenshot is a distinct rendering method.
export function fixedScreenshotMode(value,{technical,ipcMode,parentRestore,pageSubset}){
 if(!['0','1'].includes(value)||value==='1'&&(!technical||ipcMode&&(!parentRestore||pageSubset)))throw Error('ISOLATION_REQUIRED')
 return value==='1'
}
export function fixedTechnicalPNGMatches({width,height,sha256},screenshot){
 return width===1842&&height===1568&&sha256===(screenshot?'0ce001045bbe14f9da16b6d6d39c46d8099075b0e569034350db58ce6368bee9':'8984dd9fc9fcc8bb4185152d35652393ec7d87f4affa8b6556e8d909e7dd66eb')
}
