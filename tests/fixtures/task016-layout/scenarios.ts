import type {DiagramContent,DiagramKind} from '../../../src/drawing/core/model'
/** TASK-016 fixed layout-quality samples: six kinds × five scenarios.
 * Small but realistic engineering/business content; every sample must compile
 * from pure content into native XML. `manual`/`locked` samples are baselines
 * for simulated human edits inside the tests, not pre-broken geometry. */
export type LayoutScenarioTag='long-text'|'return-line'|'dense-merge'|'manual-offset'|'locked'|'deep-chain'
export interface LayoutScenario {name:string;kind:DiagramKind;tag:LayoutScenarioTag;build:()=>DiagramContent}
const base=(id:string,title:string,kind:DiagramKind):DiagramContent=>({schemaVersion:1,id,title,kind,nodes:[],edges:[],lanes:[],phases:[],groups:[]})
const LONG_STEP='核对经办人提交的完整申请资料，确认身份证明、业务凭证与系统登记信息一致，并记录每一项核验结果'
const LONG_EDGE='资料核验通过后流转'

/* ---------------- flowchart ---------------- */
export function flowLongText(){const c=base('t16-flow-long','长文流程节点与连线标签','flowchart')
 c.nodes=[
  {id:'start',kind:'start',label:'接收经办人提交的线上业务办理申请'},
  {id:'check',kind:'task',label:LONG_STEP},
  {id:'decision',kind:'decision',label:'申请资料是否完整且全部核验项目均通过？'},
  {id:'supplement',kind:'task',label:'一次性告知申请人需要补充的全部材料清单与补交时限要求'},
  {id:'archive',kind:'task',label:'登记核验结果并归档业务凭证，同步更新办理进度供申请人查询'},
  {id:'end',kind:'end',label:'完成受理并反馈结果'}]
 c.edges=[
  {id:'e1',source:'start',target:'check'},
  {id:'e2',source:'check',target:'decision',label:LONG_EDGE},
  {id:'e3',source:'decision',target:'supplement',label:'否，需要补充材料'},
  {id:'e4',source:'supplement',target:'check',label:'补交后重新核验',kind:'feedback'},
  {id:'e5',source:'decision',target:'archive',label:'是，全部通过'},
  {id:'e6',source:'archive',target:'end'}]
 return c}
export function flowReturnLine(){const c=base('t16-flow-return','审批回退与返修回路','flowchart')
 c.nodes=[
  {id:'start',kind:'start',label:'提交申请'},
  {id:'draft',kind:'task',label:'填写申请单'},
  {id:'review',kind:'task',label:'部门初审'},
  {id:'approve',kind:'decision',label:'审批是否通过'},
  {id:'register',kind:'task',label:'登记备案'},
  {id:'end',kind:'end',label:'办结'}]
 c.edges=[
  {id:'a',source:'start',target:'draft'},
  {id:'b',source:'draft',target:'review'},
  {id:'c',source:'review',target:'approve'},
  {id:'back-draft',source:'approve',target:'draft',label:'退回修改',kind:'feedback'},
  {id:'back-review',source:'register',target:'review',label:'登记异常复核',kind:'feedback'},
  {id:'pass',source:'approve',target:'register',label:'通过'},
  {id:'done',source:'register',target:'end'}]
 return c}
export function flowDenseMerge(){const c=base('t16-flow-dense','四路分支汇合核验','flowchart')
 c.nodes=[
  {id:'start',kind:'start',label:'受理申请'},
  {id:'split',kind:'decision',label:'申请类别'},
  {id:'b1',kind:'task',label:'核验身份证明'},
  {id:'b2',kind:'task',label:'核验业务凭证'},
  {id:'b3',kind:'task',label:'核验登记信息'},
  {id:'b4',kind:'task',label:'核验信用记录'},
  {id:'merge',kind:'task',label:'汇总核验结论'},
  {id:'end',kind:'end',label:'办结'}]
 c.edges=[
  {id:'in',source:'start',target:'split'},
  {id:'s1',source:'split',target:'b1',label:'身份类'},
  {id:'s2',source:'split',target:'b2',label:'凭证类'},
  {id:'s3',source:'split',target:'b3',label:'登记类'},
  {id:'s4',source:'split',target:'b4',label:'信用类'},
  {id:'m1',source:'b1',target:'merge',label:'身份核验结论'},
  {id:'m2',source:'b2',target:'merge',label:'凭证核验结论'},
  {id:'m3',source:'b3',target:'merge',label:'登记核验结论'},
  {id:'m4',source:'b4',target:'merge',label:'信用核验结论'},
  {id:'out',source:'merge',target:'end'}]
 return c}
export function flowManual(){const c=base('t16-flow-manual','人工偏移基准流程','flowchart')
 c.nodes=[
  {id:'start',kind:'start',label:'提交申请'},
  {id:'check',kind:'task',label:'核对资料'},
  {id:'decision',kind:'decision',label:'资料齐全'},
  {id:'accept',kind:'task',label:'受理登记'},
  {id:'reject',kind:'task',label:'退回补充'},
  {id:'end',kind:'end',label:'办结'}]
 c.edges=[
  {id:'a',source:'start',target:'check'},
  {id:'b',source:'check',target:'decision'},
  {id:'yes',source:'decision',target:'accept',label:'齐全'},
  {id:'no',source:'decision',target:'reject',label:'缺失'},
  {id:'done',source:'accept',target:'end'}]
 return c}
export function flowLocked(){const c=flowManual();c.id='t16-flow-locked';c.title='锁定对象基准流程';return c}

/* ---------------- swimlane ---------------- */
const swim=(id:string,title:string)=>{const c=base(id,title,'swimlane')
 c.lanes=[{id:'clerk',label:'经办人员'},{id:'reviewer',label:'审核岗位'},{id:'system',label:'业务系统'}]
 c.phases=[{id:'accept',label:'受理阶段'},{id:'handle',label:'办理阶段'}]
 return c}
export function swimLongText(){const c=swim('t16-swim-long','长文泳道节点与跨道标签')
 c.phases=[{id:'accept',label:'受理与初步核验阶段'},{id:'handle',label:'复核办理与归档反馈阶段'}]
 c.nodes=[
  {id:'receive',kind:'start',label:'接收申请人通过线上渠道提交的完整办理申请材料',laneId:'clerk',phaseId:'accept'},
  {id:'verify',kind:'task',label:LONG_STEP,laneId:'clerk',phaseId:'accept'},
  {id:'review',kind:'task',label:'复核经办核验结论，抽查高风险业务项并签署复核意见',laneId:'reviewer',phaseId:'accept'},
  {id:'register',kind:'task',label:'登记办理结果并生成电子档案，向申请人推送办理进度通知',laneId:'system',phaseId:'handle'},
  {id:'finish',kind:'end',label:'完成归档并关闭本次办理流程',laneId:'system',phaseId:'handle'}]
 c.edges=[
  {id:'a',source:'receive',target:'verify',label:'申请材料原件与电子扫描件'},
  {id:'b',source:'verify',target:'review',label:'核验记录与初步结论'},
  {id:'c',source:'review',target:'register',label:'复核通过的完整卷宗'},
  {id:'d',source:'register',target:'finish'}]
 return c}
export function swimReturnLine(){const c=swim('t16-swim-return','跨道退回与阶段回退')
 c.nodes=[
  {id:'receive',kind:'start',label:'接收申请',laneId:'clerk',phaseId:'accept'},
  {id:'verify',kind:'task',label:'核验资料',laneId:'clerk',phaseId:'accept'},
  {id:'review',kind:'task',label:'复核结论',laneId:'reviewer',phaseId:'handle'},
  {id:'register',kind:'task',label:'登记归档',laneId:'system',phaseId:'handle'},
  {id:'finish',kind:'end',label:'办结',laneId:'system',phaseId:'handle'}]
 c.edges=[
  {id:'a',source:'receive',target:'verify'},
  {id:'b',source:'verify',target:'review',label:'核验记录'},
  {id:'back',source:'review',target:'verify',label:'退回补充核验',kind:'feedback'},
  {id:'c',source:'review',target:'register',label:'复核通过'},
  {id:'d',source:'register',target:'finish'}]
 return c}
export function swimDenseMerge(){const c=swim('t16-swim-dense','三路并行核验汇合')
 c.nodes=[
  {id:'receive',kind:'start',label:'受理申请',laneId:'clerk',phaseId:'accept'},
  {id:'split1',kind:'task',label:'核验身份',laneId:'clerk',phaseId:'accept'},
  {id:'split2',kind:'task',label:'核验凭证',laneId:'clerk',phaseId:'accept'},
  {id:'split3',kind:'task',label:'核验登记',laneId:'reviewer',phaseId:'accept'},
  {id:'merge',kind:'task',label:'汇总结论',laneId:'reviewer',phaseId:'handle'},
  {id:'register',kind:'task',label:'登记结果',laneId:'system',phaseId:'handle'},
  {id:'finish',kind:'end',label:'办结',laneId:'system',phaseId:'handle'}]
 c.edges=[
  {id:'a',source:'receive',target:'split1'},
  {id:'b',source:'receive',target:'split2'},
  {id:'c',source:'receive',target:'split3',label:'登记信息'},
  {id:'m1',source:'split1',target:'merge',label:'身份结论'},
  {id:'m2',source:'split2',target:'merge',label:'凭证结论'},
  {id:'m3',source:'split3',target:'merge',label:'登记结论'},
  {id:'d',source:'merge',target:'register'},
  {id:'e',source:'register',target:'finish'}]
 return c}
export function swimManual(){const c=swim('t16-swim-manual','人工偏移基准泳道')
 c.nodes=[
  {id:'receive',kind:'start',label:'接收申请',laneId:'clerk',phaseId:'accept'},
  {id:'verify',kind:'task',label:'核验资料',laneId:'clerk',phaseId:'accept'},
  {id:'review',kind:'task',label:'复核结论',laneId:'reviewer',phaseId:'handle'},
  {id:'finish',kind:'end',label:'办结',laneId:'system',phaseId:'handle'}]
 c.edges=[
  {id:'a',source:'receive',target:'verify'},
  {id:'b',source:'verify',target:'review',label:'核验记录'},
  {id:'c',source:'review',target:'finish'}]
 return c}
export function swimLocked(){const c=swimManual();c.id='t16-swim-locked';c.title='锁定对象基准泳道';return c}

/* ---------------- architecture ---------------- */
export function archLongText(){const c=base('t16-arch-long','长文模块卡片与条目','architecture')
 c.groups=[{id:'access',label:'接入与调度层'},{id:'compute',label:'推理计算与缓存层'},{id:'storage',label:'持久化与运维层'}]
 c.nodes=[
  {id:'gateway',kind:'module',label:'统一业务接入网关与任务编排调度服务',groupId:'access',items:['按照并发预算与任务类别进行准入控制，超长请求进入独立限流队列','按模型版本与授权范围分流到不同计算端点'],description:'接入层统一承担身份核验、限流与任务编排，所有外部请求必须先经过网关准入。'},
  {id:'console',kind:'module',label:'运维管理控制台',groupId:'access',items:['配置管理','运行看板']},
  {id:'inference',kind:'module',label:'模型推理服务集群（单副本双卡并行推理与热缓存复用）',groupId:'compute',items:['热缓存直接驻留在计算设备内存中，命中后不再回源读取模型权重','推理任务按照显存占用预估排队，超出预算的任务拒绝并返回明确原因'],badge:'核心'},
  {id:'cache',kind:'module',label:'分布式内存缓存',groupId:'compute',items:['缓存复用','按容量淘汰'],description:'缓存层为推理服务提供最近结果的快速命中能力。'},
  {id:'store',kind:'module',label:'持久化存储与归档备份服务',groupId:'storage',items:['模型权重与分词器版本化存储','任务运行记录归档并定期备份到异地']}]
 c.edges=[
  {id:'admit',source:'gateway',target:'inference',label:'准入后的推理请求'},
  {id:'write',source:'inference',target:'cache',label:'推理结果缓存写入'},
  {id:'hit',source:'cache',target:'inference',label:'缓存命中加载',kind:'feedback'},
  {id:'persist',source:'inference',target:'store',label:'运行记录持久化'}]
 return c}
export function archReturnLine(){const c=base('t16-arch-return','架构分层回读回路','architecture')
 c.groups=[{id:'access',label:'接入层'},{id:'service',label:'服务层'},{id:'data',label:'数据层'}]
 c.nodes=[
  {id:'gateway',kind:'module',label:'接入网关',groupId:'access',items:['准入','分流']},
  {id:'order',kind:'module',label:'订单服务',groupId:'service',items:['下单','查询']},
  {id:'stock',kind:'module',label:'库存服务',groupId:'service',items:['扣减','回补']},
  {id:'db',kind:'module',label:'订单数据库',groupId:'data',items:['订单存储']},
  {id:'cache',kind:'module',label:'库存缓存',groupId:'data',items:['库存快照']}]
 c.edges=[
  {id:'call',source:'gateway',target:'order',label:'下单请求'},
  {id:'deduct',source:'order',target:'stock',label:'扣减库存'},
  {id:'write',source:'order',target:'db',label:'写入订单'},
  {id:'readback',source:'cache',target:'stock',label:'缓存命中回读',kind:'feedback'},
  {id:'refresh',source:'stock',target:'cache',label:'刷新库存快照'}]
 return c}
export function archDense(){const c=base('t16-arch-dense','同层密集依赖汇聚','architecture')
 c.groups=[{id:'service',label:'业务服务层'},{id:'data',label:'数据支撑层'}]
 c.nodes=[
  {id:'order',kind:'module',label:'订单服务',groupId:'service',items:['下单']},
  {id:'pay',kind:'module',label:'支付服务',groupId:'service',items:['支付']},
  {id:'stock',kind:'module',label:'库存服务',groupId:'service',items:['库存']},
  {id:'member',kind:'module',label:'会员服务',groupId:'service',items:['会员']},
  {id:'bus',kind:'module',label:'消息总线',groupId:'data',items:['事件分发']},
  {id:'db',kind:'module',label:'业务数据库',groupId:'data',items:['事务存储']}]
 c.edges=[
  {id:'e1',source:'order',target:'bus',label:'订单创建事件'},
  {id:'e2',source:'pay',target:'bus',label:'支付完成事件'},
  {id:'e3',source:'stock',target:'bus',label:'库存变更事件'},
  {id:'e4',source:'member',target:'bus',label:'会员积分事件'},
  {id:'e5',source:'order',target:'db',label:'订单写入'},
  {id:'e6',source:'pay',target:'db',label:'支付流水写入'},
  {id:'e7',source:'stock',target:'db',label:'库存台账写入'}]
 return c}
export function archManual(){const c=base('t16-arch-manual','人工偏移基准架构','architecture')
 c.groups=[{id:'access',label:'接入层'},{id:'service',label:'服务层'}]
 c.nodes=[
  {id:'gateway',kind:'module',label:'接入网关',groupId:'access',items:['准入']},
  {id:'order',kind:'module',label:'订单服务',groupId:'service',items:['下单']},
  {id:'stock',kind:'module',label:'库存服务',groupId:'service',items:['库存']}]
 c.edges=[{id:'call',source:'gateway',target:'order',label:'下单请求'},{id:'deduct',source:'order',target:'stock',label:'扣减库存'}]
 return c}
export function archLocked(){const c=archManual();c.id='t16-arch-locked';c.title='锁定对象基准架构';return c}

/* ---------------- technical ---------------- */
export function techLongText(){const c=base('t16-tech-long','长文技术组件与分组','technical')
 c.groups=[{id:'web',label:'前端与接入组件'},{id:'service',label:'后端业务服务组件集群'},{id:'data',label:'数据存储与缓存组件'}]
 c.nodes=[
  {id:'browser',kind:'module',label:'浏览器工作台（经办与复核双角色统一入口）',technology:'browser'},
  {id:'vue',kind:'module',label:'Vue 单页应用前端工程',technology:'vue',groupId:'web'},
  {id:'nginx',kind:'module',label:'Nginx 反向代理与静态资源网关',technology:'nginx',groupId:'web'},
  {id:'spring',kind:'module',label:'Spring Boot 业务服务集群（受理、复核、归档三个独立部署单元）',technology:'springboot',groupId:'service'},
  {id:'quartz',kind:'module',label:'Quartz 定时任务调度器',technology:'quartz',groupId:'service'},
  {id:'mysql',kind:'module',label:'MySQL 业务主库（含归档库与报表只读副本）',technology:'mysql',groupId:'data'},
  {id:'redis',kind:'module',label:'Redis 会话与热点数据缓存集群',technology:'redis',groupId:'data'}]
 c.edges=[
  {id:'open',source:'browser',target:'vue',label:'打开工作台'},
  {id:'proxy',source:'vue',target:'nginx',label:'静态资源与接口代理请求'},
  {id:'api',source:'nginx',target:'spring',label:'业务接口调用'},
  {id:'scan',source:'quartz',target:'spring',label:'定时扫描待办任务'},
  {id:'sql',source:'spring',target:'mysql',label:'业务数据读写'},
  {id:'cache',source:'spring',target:'redis',label:'热点数据缓存读写'}]
 return c}
export function techReturnLine(){const c=base('t16-tech-return','技术依赖回环与反向回调','technical')
 c.groups=[{id:'service',label:'业务服务'},{id:'data',label:'数据组件'}]
 c.nodes=[
  {id:'spring',kind:'module',label:'Spring Boot 服务',technology:'springboot',groupId:'service'},
  {id:'worker',kind:'module',label:'异步任务执行器',technology:'nodejs',groupId:'service'},
  {id:'mq',kind:'module',label:'RabbitMQ 消息中间件',technology:'rabbitmq',groupId:'data'},
  {id:'redis',kind:'module',label:'Redis 分布式锁',technology:'redisson',groupId:'data'},
  {id:'mysql',kind:'module',label:'MySQL 主库',technology:'mysql',groupId:'data'}]
 c.edges=[
  {id:'publish',source:'spring',target:'mq',label:'发布任务消息'},
  {id:'consume',source:'mq',target:'worker',label:'投递任务消息'},
  {id:'callback',source:'worker',target:'spring',label:'执行结果回调',kind:'feedback'},
  {id:'lock',source:'spring',target:'redis',label:'加锁'},
  {id:'sql',source:'spring',target:'mysql',label:'数据读写'}]
 return c}
export function techDense(){const c=base('t16-tech-dense','多服务汇聚存储与消息','technical')
 c.groups=[{id:'service',label:'微服务集群'},{id:'data',label:'数据与消息组件'}]
 c.nodes=[
  {id:'order',kind:'module',label:'订单服务',technology:'springboot',groupId:'service'},
  {id:'pay',kind:'module',label:'支付服务',technology:'springboot',groupId:'service'},
  {id:'stock',kind:'module',label:'库存服务',technology:'springboot',groupId:'service'},
  {id:'member',kind:'module',label:'会员服务',technology:'springboot',groupId:'service'},
  {id:'mysql',kind:'module',label:'MySQL 主库',technology:'mysql',groupId:'data'},
  {id:'mq',kind:'module',label:'Kafka 消息集群',technology:'kafka',groupId:'data'}]
 c.edges=[
  {id:'e1',source:'order',target:'mysql',label:'订单写入'},
  {id:'e2',source:'pay',target:'mysql',label:'支付流水写入'},
  {id:'e3',source:'stock',target:'mysql',label:'库存台账写入'},
  {id:'e4',source:'member',target:'mysql',label:'会员数据写入'},
  {id:'e5',source:'order',target:'mq',label:'订单事件'},
  {id:'e6',source:'pay',target:'mq',label:'支付事件'},
  {id:'e7',source:'stock',target:'mq',label:'库存事件'},
  {id:'e8',source:'member',target:'mq',label:'积分事件'}]
 return c}
export function techManual(){const c=base('t16-tech-manual','人工偏移基准技术图','technical')
 c.groups=[{id:'web',label:'前端组件'},{id:'service',label:'服务组件'}]
 c.nodes=[
  {id:'vue',kind:'module',label:'Vue 前端',technology:'vue',groupId:'web'},
  {id:'spring',kind:'module',label:'Spring Boot 服务',technology:'springboot',groupId:'service'},
  {id:'mysql',kind:'module',label:'MySQL 主库',technology:'mysql',groupId:'service'}]
 c.edges=[{id:'api',source:'vue',target:'spring',label:'HTTP'},{id:'sql',source:'spring',target:'mysql',label:'JDBC'}]
 return c}
export function techLocked(){const c=techManual();c.id='t16-tech-locked';c.title='锁定对象基准技术图';return c}

/* ---------------- mindmap ---------------- */
export function mindLongText(){const c=base('t16-mind-long','长文主题节点','mindmap')
 c.nodes=[
  {id:'root',kind:'topic',label:'企业级业务办理平台的整体建设规划与分期落地路径'},
  {id:'a',kind:'topic',label:'线上受理渠道建设（网页端、移动端与自助终端的统一入口）',parentId:'root'},
  {id:'b',kind:'topic',label:'后台复核与归档能力建设',parentId:'root'},
  {id:'a1',kind:'topic',label:'统一身份认证与电子签名能力接入，覆盖全部线上申请入口',parentId:'a'},
  {id:'a2',kind:'topic',label:'申请材料电子化提交与智能预审',parentId:'a'},
  {id:'b1',kind:'topic',label:'复核任务按风险等级自动分派与限时督办机制建设',parentId:'b'}]
 return c}
export function mindDeep(){const c=base('t16-mind-deep','深层纵向主题链','mindmap')
 c.nodes=[{id:'root',kind:'topic',label:'平台建设'}]
 let parent='root'
 const chain=['需求调研','方案设计','立项审批','开发建设','联调测试','试运行','竣工验收','运营维护']
 chain.forEach((label,i)=>{const id='n'+i;c.nodes.push({id,kind:'topic',label,parentId:parent});parent=id})
 return c}
export function mindDense(){const c=base('t16-mind-dense','多分支密集主题','mindmap')
 c.nodes=[{id:'root',kind:'topic',label:'平台能力规划'}]
 const branches=['受理渠道','复核办理','归档查询','统计分析','系统管理','安全保障','运维监控','开放集成']
 for(const [i,label]of branches.entries()){const id='b'+i;c.nodes.push({id,kind:'topic',label,parentId:'root'})
  for(const [j,sub]of ['能力一','能力二','能力三'].entries())c.nodes.push({id:`b${i}-${j}`,kind:'topic',label:label+sub,parentId:id})}
 return c}
export function mindManual(){const c=base('t16-mind-manual','人工偏移基准导图','mindmap')
 c.nodes=[
  {id:'root',kind:'topic',label:'平台建设'},
  {id:'a',kind:'topic',label:'受理渠道',parentId:'root'},
  {id:'b',kind:'topic',label:'复核办理',parentId:'root'},
  {id:'a1',kind:'topic',label:'网页端',parentId:'a'},
  {id:'a2',kind:'topic',label:'移动端',parentId:'a'}]
 return c}
export function mindLocked(){const c=mindManual();c.id='t16-mind-locked';c.title='锁定对象基准导图';return c}

/* ---------------- dataflow ---------------- */
export function dataLongText(){const c=base('t16-data-long','长文数据卡片与描述','dataflow')
 c.nodes=[
  {id:'source',kind:'card',label:'线上申请数据采集与预处理',description:'从网页端、移动端和自助终端统一采集申请数据，完成字段校验、格式归一化与敏感信息脱敏后进入下游处理流程。'},
  {id:'quality',kind:'card',label:'数据质量核验与异常清洗',description:'按照业务核验规则逐项检查必填字段、值域范围与跨字段一致性，异常数据进入人工复核队列并保留完整核验轨迹。'},
  {id:'sink',kind:'card',label:'办理结果归档与查询服务',description:'核验通过的办理结果写入归档存储，向申请人、经办与复核角色提供按权限过滤的进度与结果查询。'}]
 c.edges=[
  {id:'a',source:'source',target:'quality',label:'归一化后的申请数据与采集元信息'},
  {id:'b',source:'quality',target:'sink',label:'核验通过的完整申请记录'}]
 return c}
export function dataReturnLine(){const c=base('t16-data-return','数据回流再加工','dataflow')
 c.nodes=[
  {id:'collect',kind:'card',label:'申请采集',description:'采集申请数据'},
  {id:'check',kind:'card',label:'质量核验',description:'核验数据质量'},
  {id:'manual',kind:'card',label:'人工复核',description:'复核异常数据'},
  {id:'archive',kind:'card',label:'结果归档',description:'归档办理结果'}]
 c.edges=[
  {id:'a',source:'collect',target:'check',label:'原始申请'},
  {id:'b',source:'check',target:'manual',label:'异常数据'},
  {id:'rework',source:'manual',target:'check',label:'复核后重新核验',kind:'feedback'},
  {id:'c',source:'check',target:'archive',label:'通过数据'}]
 return c}
export function dataDense(){const c=base('t16-data-dense','四源汇聚加工','dataflow')
 c.nodes=[
  {id:'s1',kind:'card',label:'网页端申请',description:'网页采集'},
  {id:'s2',kind:'card',label:'移动端申请',description:'移动采集'},
  {id:'s3',kind:'card',label:'自助终端申请',description:'终端采集'},
  {id:'s4',kind:'card',label:'批量导入申请',description:'批量导入'},
  {id:'hub',kind:'card',label:'统一归集加工',description:'归集各渠道申请'},
  {id:'sink',kind:'card',label:'结果归档',description:'归档结果'}]
 c.edges=[
  {id:'a1',source:'s1',target:'hub',label:'网页申请数据'},
  {id:'a2',source:'s2',target:'hub',label:'移动端申请数据'},
  {id:'a3',source:'s3',target:'hub',label:'终端申请数据'},
  {id:'a4',source:'s4',target:'hub',label:'批量申请数据'},
  {id:'out',source:'hub',target:'sink',label:'归集结果'}]
 return c}
export function dataManual(){const c=base('t16-data-manual','人工偏移基准数据流','dataflow')
 c.nodes=[
  {id:'source',kind:'card',label:'申请数据',description:'接收申请数据'},
  {id:'task',kind:'card',label:'资料校验',description:'输出校验结果'},
  {id:'sink',kind:'card',label:'结果归档',description:'保存受理结果'}]
 c.edges=[{id:'a',source:'source',target:'task',label:'申请资料'},{id:'b',source:'task',target:'sink',label:'校验结果'}]
 return c}
export function dataLocked(){const c=dataManual();c.id='t16-data-locked';c.title='锁定对象基准数据流';return c}

/** Full 6×5 matrix in a stable order. */
export const TASK016_SCENARIOS:LayoutScenario[]=[
 {name:'flowLongText',kind:'flowchart',tag:'long-text',build:flowLongText},
 {name:'flowReturnLine',kind:'flowchart',tag:'return-line',build:flowReturnLine},
 {name:'flowDenseMerge',kind:'flowchart',tag:'dense-merge',build:flowDenseMerge},
 {name:'flowManual',kind:'flowchart',tag:'manual-offset',build:flowManual},
 {name:'flowLocked',kind:'flowchart',tag:'locked',build:flowLocked},
 {name:'swimLongText',kind:'swimlane',tag:'long-text',build:swimLongText},
 {name:'swimReturnLine',kind:'swimlane',tag:'return-line',build:swimReturnLine},
 {name:'swimDenseMerge',kind:'swimlane',tag:'dense-merge',build:swimDenseMerge},
 {name:'swimManual',kind:'swimlane',tag:'manual-offset',build:swimManual},
 {name:'swimLocked',kind:'swimlane',tag:'locked',build:swimLocked},
 {name:'archLongText',kind:'architecture',tag:'long-text',build:archLongText},
 {name:'archReturnLine',kind:'architecture',tag:'return-line',build:archReturnLine},
 {name:'archDense',kind:'architecture',tag:'dense-merge',build:archDense},
 {name:'archManual',kind:'architecture',tag:'manual-offset',build:archManual},
 {name:'archLocked',kind:'architecture',tag:'locked',build:archLocked},
 {name:'techLongText',kind:'technical',tag:'long-text',build:techLongText},
 {name:'techReturnLine',kind:'technical',tag:'return-line',build:techReturnLine},
 {name:'techDense',kind:'technical',tag:'dense-merge',build:techDense},
 {name:'techManual',kind:'technical',tag:'manual-offset',build:techManual},
 {name:'techLocked',kind:'technical',tag:'locked',build:techLocked},
 {name:'mindLongText',kind:'mindmap',tag:'long-text',build:mindLongText},
 {name:'mindDeep',kind:'mindmap',tag:'deep-chain',build:mindDeep},
 {name:'mindDense',kind:'mindmap',tag:'dense-merge',build:mindDense},
 {name:'mindManual',kind:'mindmap',tag:'manual-offset',build:mindManual},
 {name:'mindLocked',kind:'mindmap',tag:'locked',build:mindLocked},
 {name:'dataLongText',kind:'dataflow',tag:'long-text',build:dataLongText},
 {name:'dataReturnLine',kind:'dataflow',tag:'return-line',build:dataReturnLine},
 {name:'dataDense',kind:'dataflow',tag:'dense-merge',build:dataDense},
 {name:'dataManual',kind:'dataflow',tag:'manual-offset',build:dataManual},
 {name:'dataLocked',kind:'dataflow',tag:'locked',build:dataLocked},
]
