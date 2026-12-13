// The caller supplies decoded, equal-sized fixed probe images. No tolerance is
// treated as equivalence: report exact RGBA differences only.
export function compareRGBA(a,b,width,height){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>2048||height>2048||width*height>4*1024*1024||a.length!==width*height*4||b.length!==a.length)throw Error('SCREENSHOT_COMPARISON_INVALID')
 let differingPixels=0,differingChannels=0,maxChannelDelta=0,totalDelta=0
 for(let i=0;i<a.length;i+=4){let changed=false;for(let c=0;c<4;c++){const delta=Math.abs(a[i+c]-b[i+c]);if(delta){changed=true;differingChannels++;totalDelta+=delta;maxChannelDelta=Math.max(maxChannelDelta,delta)}}if(changed)differingPixels++}
 return {width,height,differingPixels,differingChannels,maxChannelDelta,meanAbsoluteChannelDelta:totalDelta/a.length,exact:differingPixels===0}
}
