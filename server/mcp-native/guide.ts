import {DRAWING_STANDARD_VERSION} from '../../src/drawing/core/drawing-quality'
import {nativeDocumentCapabilities} from '../../src/drawing/services/native-capabilities'
import {nativeGuideOutput,diagramKind} from './contracts'
import {drawingStandard} from '../drawing-guide'
import {sampleFor} from '../../src/drawing/core/samples'
import {extractContent} from '../../src/drawing/core/layers'
import {cloudMcpHandshake,type CloudReleaseManifest} from '../cloud/mcp-compat'
import type {z} from 'zod'
const capabilities=nativeDocumentCapabilities()
export const nativeGuide=`# FlyMind native pilot
实际可用类型：${capabilities.supportedKinds.join('、')}。各profile及compile/project/patch/configure/migrate能力：${JSON.stringify(capabilities.profiles)}。未启用能力明确拒绝，不以profile名称冒充已适配。
先读取 get_drawing_guide 获取内容标准1.1。content 必须 schemaVersion=1、稳定 id、title、kind、nodes、edges、lanes、phases、groups；内容字段依图形类型，不包含坐标、样式、presentation 或文档时间。节点用简短动作/概念；判断出口完整，退回边 kind=feedback，不猜测来源缺失关系。流程/泳道的反馈及实际逆行边由渲染器走整体外围独立正交通道，纵向走右侧、横向走底侧；不要输入路线点或额外说明节点来指挥排版。已有人工布局需明确relayout才整体采用新规则，普通文字修改保留原布局。
create_diagram、patch_diagram、update_diagram 必须提供稳定 requestId；同次请求重试必须保持 requestId 和全部 payload。修改前 get_diagram，携带最新 expectedRevision；冲突重新读取并合并，不覆盖人工修改。完整 update 通过语义差异 patch 保留无关人工几何。
AI新建必须按当前用户任务归组：先list_workspace_groups复用明确workspaceGroupId，或从用户当前任务自行给出简洁taskName，create_diagram自动复用/创建该任务组并同事务落图；后续本任务沿用返回的workspaceGroupId。不应每次向用户询问或弹窗确认任务名。缺二者返回TASK_GROUP_REQUIRED，补上上下文后重试；同名多组返回TASK_GROUP_AMBIGUOUS，读取列表选择明确ID。不将图全部散入未分组，不猜测搬迁旧图。workspaceGroupId是工作区文件夹，content.groups只表示图内架构分层，不能互代。单独建组可用create_workspace_group的reuseExisting:true保证同任务重复调用不重复建组。人工导入选择明确目标，复制保留当前所选目标归属，不继承外部备份组织。
Runtime网络中断或401时首次请求不会自动重放；请保留原requestId及原payload再试，后续请求可重新启动/连接同一工作区的Runtime。MCP会话首次绑定的工作区身份不变，同路径换库返回WORKSPACE_MISMATCH，禁止据此盲目重建图形。
AI 新建和每次增量修改都遵循下附正式内容标准，不能认为“原图已通过”就跳过本次业务核对。修改先读最新content/revision，逐项落实用户要求到原节点、条件和关系，保留稳定ID和未涉及内容；不重建副本、不靠新增解释替代修改。完整update也必须保留无关节点与关系。修改历史人工草稿不得新增或加重 error/warning，包括同一问题的规模。默认 editIntent=structure，禁止仅补 note 或加note后微改节点/边/容器文案冒充业务修改；用户明确只加说明时用 annotation。来源 PBS 的业务缺口应保留并确认。提交前核对内容与quality，提交后查看实际PNG与业务关系；不满足要求时继续修改同一图，不能把“保存成功/机器分数合格”当作业务与视觉已验收。
technical是独立技术架构图：节点用module、短技术名称label及technology小写标识（vue/nginx/springboot/mysql等），可选groupId将组件放进可移动逻辑组；不传图标URL/坐标，未知技术使用通用图标。少文字，description留业务属性，必要短items完整显示；自由移动/拉宽高后普通AI改字保留人工几何，只有明确relayout才全排。
流程/泳道使用动作和判断，架构使用模块和依赖（箭头合法），脑图用主题分类，数据流用来源/处理/去向。技术组件名和参数预算不能充当流程动作。items仅架构/技术架构（技术图最多6项短能力），badge仅架构/技术架构/数据流；短description与note同样受预算，不能搬正文逃避标题约束。
get_diagram 默认只返回纯内容和 revision。preview/create/patch/update/export 等待同一不可变修订的真实 PNG 和 png/svg/drawio/json/project.json 五制品。files 是 Runtime 验证后的本机绝对路径；resources 为 flymind://exports/{id}/{revision}/{exportId}/{format}。输出 PNG 和编辑链接给用户。默认等候最多25秒。saved=true 但导出失败/超时时绝不重新创建：queued/running使用export_diagram的jobId继续等候同一任务，failed使用retryJobId显式创建新导出任务，均需新导出requestId。两者不可同时传，沿用原快照/options。分组为当前列表归属。STDIO固定8MiB安全预算，resourceLimits说明可内联读取范围；超大SVG返回MCP_RESOURCE_TOO_LARGE且连接保留，使用真实files或认证下载。PNG若超预算previewStatus=too_large而exportStatus仍succeeded，使用files.png，不重建或裁剪源图。
get_rendering_config 返回真实 profile/preferences及该类型能力。当前configure_rendering公开入口只支持显式relayout:true及可选orientation，不承诺主题、配色、字体或坐标配置；这些字段即使旧schema列出也不表示已开放。要求expectedRevision、requestId和rendering，保存后导出；仅用户明确要求整体自动排版或横竖切换时调用，不用内容patch修改位置。
Web文件导入支持纯content JSON、单图完整v2/v3 project JSON、drawio（含常见压缩页；Web可先把多页文件拆成独立单页候选后逐页选择导入），以及转换为主题树的新版XMind（Web可按工作表拆分选择）和Markdown大纲。XMind仅保留主题标题和层级；Markdown仅支持标题和缩进列表，两者保存转换后的内容，不保留原始文件。多页或多工作表不会合并成一张图。人工导入可保留历史质量问题，不算AI新建合格。单源最多${capabilities.imports.maxSourceBytes}字节，base64 JSON请求最多${capabilities.imports.maxRequestBytes}字节，导入后XML最多${capabilities.imports.maxXMLBytes}字节。完整v2先无损迁移，完整v3保留人工渲染，新图使用新ID/时间且不继承组织/历史/回执。工作区备份走离线维护恢复；${capabilities.imports.drawio?'无业务元数据的drawio为仅画布，需显式映射后才供AI修改，仅画布提供PNG/SVG/drawio/project.json，无内容JSON。':'当前drawio/canvas-only能力未启用。'}损坏业务元数据明确拒绝，不伪造空content；服务端单页契约保持不变。
原生普通Delete可能保留关联悬空线，保存返回NATIVE_DELETE_INCOMPLETE并保留草稿；先原生撤销，再用Ctrl+Delete删除节点及全部关联线。脑图更多菜单的删除当前分支会确认所选主题及全部后代，可在当前原生会话撤销；服务器不静默级联。
mixed v2 只读，未迁移不提供原生预览或虚假编辑链接。组织操作使用同库分组与回收站；永久删除必须获得用户明确授权。`
export const guideData={guide:nativeGuide,standardVersion:DRAWING_STANDARD_VERSION,capabilities}
export type NativeApplicationGuide=z.infer<typeof nativeGuideOutput>
/** HTTP application authority; old contract shape is unchanged. Release metadata
 * lives in guide text so cached strict output schemas remain compatible. */
export async function applicationDrawingGuide(kind?:unknown,release?:CloudReleaseManifest):Promise<NativeApplicationGuide>{
 const parsed=kind===undefined?undefined:diagramKind.parse(kind),manifest=release??(await cloudMcpHandshake()).release
 const guide=nativeGuide.replace('files 是 Runtime 验证后的本机绝对路径；','云端 files 是经鉴权的下载链接，不返回服务器文件路径；')
 return nativeGuideOutput.parse({...guideData,guide:guide+'\n\n'+await drawingStandard()+'\n\n## 应用发布标识\n'+JSON.stringify({contractVersion:1,...manifest}),...(parsed?{sample:extractContent(sampleFor(parsed))}:{})})
}
