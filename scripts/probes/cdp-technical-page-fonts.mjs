// Fixed technical sample only. Each browser URL is exactly one pinned supply.
const pinned=new Map([
 ['core', [137316,'32d3b34b349e8e4de7482e83879ba6972ca9c1d5ea5143f5d463eba52f82a2b8']],
 ['common-000',[65080,'338c41cdb3179c5d974c9c4cf83d3b0ee9de8cb3fde0618b0c76eb7df59719cd']],
 ['common-001',[70308,'7b06a197e585dbda08ba2be30c04cc076ef909cd1703cebbfefc1db3ba61f59f']],
 ['common-002',[105724,'bf5d66332e2585129f4c9026f7d098ee897dbbbca2b6fd681666d9668137b613']],
 ['common-003',[89028,'e34d4cbd6a100c8659003a699d70973a4ac99d42be4e19707e808d10bbd8376d']],
 ['common-004',[96344,'f27b540b180cae433fb975837a752b4bd79373db7215ab5cac4fa8523c74329b']],
 ['common-005',[93272,'8774b38f255dd09866e7b68a92cadea58a57c5d50e6645757c0feceb042dfbda']],
 ['common-007',[108884,'8ffd3c23b1bdb6d5a53383ac5491ccd8c0a862226759aaff03fc86afa2cd3863']],
 ['common-008',[100652,'1571936dc9165f96354c3536b1a21f933acc06cb55bbfcf30e5b24441c63363a']],
 ['common-009',[114992,'78fbf41e7df549ef037d926e2717ff480f48a958a517f1d114d22af5de6ec1aa']],
 ['common-010',[122548,'f29313c66d8c812fd0fc66beec25d271dbccb68c8d8bf59c8a059e4417810fd6']],
 ['common-011',[85016,'161a51c8f5e7a60e43b811cd64884f7f4518532cf0b8f2e732fc259b13f3956c']],
 ['common-012',[97664,'ed95f9d3d393a70721e286af74b251f3fc9416c083f94f87bb688458f5bac6ce']],
 ['common-013',[66612,'74dac2d26ca0f04e3739908e8ae1226d2638474a7de33978e723c2d5bb522034']]
])
export function technicalPageFonts(selected,family){
 if(!Array.isArray(selected)||selected.length!==14||family!=='Noto Sans CJK SC')throw Error('VIEWER_FONT_INVALID')
 const seen=new Set(),files=[]
 for(const item of selected){
  const match=/^FlyMindCJKWeb-(core|common-\d{3})\.woff2$/.exec(item?.file??''),expected=match&&pinned.get(match[1])
  if(!expected||seen.has(match[1])||item.bytes!==expected[0]||item.sha256!==expected[1]||typeof item.unicodeRange!=='string'||!/^U\+[0-9A-F,\-U+]+$/.test(item.unicodeRange))throw Error('VIEWER_FONT_INVALID')
  seen.add(match[1]);files.push({...item,path:'/runtime-assets/fonts/web/'+item.file+'?v='+item.sha256})
 }
 const css=files.map(file=>`@font-face{font-family:"${family}";src:url("${file.path}") format("woff2");font-style:normal;font-weight:400;font-display:block;unicode-range:${file.unicodeRange};}`).join('\n')
 if(Buffer.byteLength(css)>256*1024)throw Error('VIEWER_FONT_INVALID')
 return {files,css}
}
