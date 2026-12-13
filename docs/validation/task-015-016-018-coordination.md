# TASK-015 / TASK-016 / TASK-018 协调与验收记录

2026-12-12 · Devin-PM-B · **本地隔离验收完成**

## 结论

- **TASK-015 人工编辑：已验收**。脑图大纲双向同步、行内改名、拖放换父、分支折叠持久化/重开、连续录入与 IME 防护、多行缩进粘贴、独立说明、多选批量样式、正交折点与撤销/重做均通过定向测试；真实浏览器链路验证通过。
- **TASK-016 排版质量：已验收**。六类 × 5 张固定样本全部编译，机器门禁零缺陷；代表 PNG 已由 PM 逐张查看，对应 SVG 同步留存；局部改字不改变无关节点签名，锁定对象拒绝且源 XML 不变。
- **TASK-018 导入与导出：已验收**。多工作表/多页来源逐项选择、逐行损失提示、混合 20 套同源收敛为 20 图、坏文件独立失败、字体供应诊断、透明背景/倍数导出、project.json 往返可编辑均通过。

本批仍只是本地验收版本：**未提交、未推送、未改版本号、未打标签、未触碰生产数据**。真实账号、真实模型、生产 MCP、多人和整栈 1 GiB 资源验收不属于这三项范围。

## 分工边界

- 本项目经理领取 TASK-015、TASK-016、TASK-018；登记见 `docs/DEVELOPMENT_TRACKER.md`。
- Devin-PM-A 同时负责 TASK-012、TASK-013、TASK-014；本批未接管其本地登录、store/保存会话、Host/Viewport 性能与导出队列实现。
- 工作树存在 U 系列及 TASK-012/013/014 的并行脏文件；本 PM 未清理、未回退、未把其计入本批改动。

## 基线与运行环境

- 分支：`feature/TASK-007-studio`；基线 HEAD `73b599c`。
- 统一使用 Node 20.19.6：`C:\Users\12062\AppData\Local\nvm\v20.19.6\node.exe`。PATH 中 Node 22 会因 better-sqlite3 ABI 不匹配失败，不能作为业务失败。
- 本地验证串行执行；浏览器验收使用隔离 cloud fixture，不访问外网或生产服务。

## 最终门槛证据

| 门槛 | 结果 | 证据 |
| --- | --- | --- |
| 完整构建 `npm run build` | 通过，exit 0；vite 仅有既存 NativeStudio chunk >500 kB 提示 | `output/pmb-final-build.log` |
| 三项定向测试（编辑、排版、导入导出及相邻回归） | **78/78 通过，0 失败** | `output/pmb-final-targeted-tests.log` |
| 真实浏览器集成 probe | **6/6 场景通过，errors=[]，external=[]** | `output/pmb-task015-018-browser-final.log`、`output/playwright/task-015-018/report.json` |
| TASK-016 30 样本审计 | 30/30 compiled；`issues=0`、`gateOverflows=0`、`escapes=0`；TOTAL defects=0、compileFailures=0 | `output/pmb-task016-audit-final.log`、`output/task016/audit-report.json` |
| TASK-016 代表视觉图 | PM 已查看 8 张代表 PNG（对应 SVG 同步留存），无节点重叠、穿框或文字裁切；极端密集技术图线条较密但标签与端点可辨 | `output/task016/visual/` |
| 透明 2x PNG | 1506×900，alpha 通道存在，角像素 alpha=0；PM 已查看实际图片 | `output/playwright/task-015-018/mindmap-transparent-2x.png` |

### 整仓 `npm test` 的已知非本批问题

完整 `npm test` 第一阶段跑完 561 项：**558 通过、3 失败**，失败全部为 `tests/native-layout-feedback.test.ts` 的三项。证据：`output/pmb-full-test.log`。由于第一阶段返回失败，`&&` 后的 `package-cli`/`cloud-gateway-deployment` 未在同一命令中继续执行；PM 已单独运行这两项，**14 通过、1 跳过、0 失败**（`output/pmb-package-cloud-tests.log`）。

这三项不是本批回归：将**未修改的 HEAD 版** `NativeStudio.vue` 与原测试复制到隔离目录执行，仍然 3/3 失败（`output/pmb-layout-feedback-baseline-head.log`）。原因是该测试仍按旧的 `configureLayout(orientation)` 直接发起排版接口抽取源码，而 HEAD 中实现已经改为先准备 `pendingRendering`、确认后无参提交；这是基线中既存的测试夹具/实现口径不一致，属于排版反馈/TASK-014 相邻范围。本 PM 未为掩盖红灯改写该测试，也不把整仓全绿冒充成本批成果。

## TASK-015 验收明细

### 已验收能力

1. **大纲与画布同步**
   - 点击大纲行定位并选中画布节点；画布选择反向高亮大纲。
   - 双击行内改名，Enter 提交、Escape 取消；中文输入法合成 Enter 不误提交。
   - 集成中发现并修复真实产品缺陷：draw.io `selectNode` 与 typing shim 会抢走父窗口大纲输入框焦点，导致行内改名刚出现即失焦。现在大纲定位不再夺取键盘焦点，并安装父窗口焦点保护；浏览器 probe 已实际完成改名。
2. **拖放换父**
   - 脑图非根 topic 可在 outline 中 HTML5 拖放换父；自身、后代、根、note、缺失目标等均有前置反馈，服务端权威校验兜底。
   - 浏览器 probe 验证“子项改”从分支一拖到分支二后，保存记录中的 `parentId` 正确。
3. **分支折叠**
   - 折叠状态持久化为主 topic mxCell `collapsed="1"`；后代及关联边只写派生 `visible="0"`，不删除业务节点。
   - 嵌套折叠、撤销/重做、重开恢复、折叠中插入自动展开、陈旧 visibility reconciliation 均有测试。
   - 浏览器 probe 折叠分支二后刷新重开，保存记录仍包含 `collapsed="1"` 和子节点 `visible="0"`。
4. **连续录入与 IME**
   - Tab 子主题、Enter 同级主题；50 次连续插入产生 50 个唯一且连通的主题，无碰撞。
   - `isComposing`、keyCode 229、repeat 与输入控件均被排除；普通真实 Tab 仍可用。
   - 浏览器 probe 验证多行缩进文本 `粘贴根\n  粘贴子` 经 Ctrl+V 一次粘贴为完整树并保存。
5. **说明、批量样式、正交折点**
   - “说明”创建独立 note，不伪造父子或连接线；投影后仍可编辑。
   - 多选业务节点可批量修改填充/边框/文字/字号，仅写原生 style key，保留 `fmId/fmType/fmKind/fmRole`，一次事务可撤销。
   - 正交业务线拖动直线段生成原生可移动折点；端点拖空被拒，不产生悬空业务边；手工折点在无关 patch 后保留。

### 浏览器场景结果

`output/playwright/task-015-018/report.json`：

- `mindmap-outline-insert-rename-reparent`：4 个节点，插入、改名、拖放换父均保存正确。
- `mindmap-multiline-paste`：粘贴根/粘贴子均落库。
- `mindmap-fold-persist-reopen`：刷新重开后折叠状态仍正确，revision 8。
- `mindmap-batch-style-save`：两个选中主题填充色保存为 `#ff0000`。

### 边界

- 未使用真实系统输入法硬件链路；IME 验收使用合成状态/keyCode 229/repeat 的确定性单元测试，另以真实浏览器普通中文输入链路补充。
- note 按当前权威内容标准保持独立说明；若未来要“语义附着到所选节点”，需要单独设计模型字段与投影规则。

## TASK-016 验收明细

### 样本矩阵与机器门禁

固定样本共 30 张：flowchart、swimlane、architecture、mindmap、technical、dataflow 六类，各覆盖 long text、return/feedback、dense merge、manual geometry、locked object（mindmap 使用 deep 样本补足固定矩阵）。

最终审计结果：

- 30/30 编译成功。
- `inspectNativeLayout`：0 overlap、0 route-through-shape、0 opposite-route overlap、0 controlled escape。
- compile gate `measureTextOverflow`：0。
- projection roundtrip content hash：全部一致。
- 锁定对象 patch 拒绝且源 XML 不变；局部改字后非目标节点 `cellSignature` 完全一致，且 `assertNoWorseLocalLayout` 通过。

### 文字溢出测量差异的裁定

开发期独立 probe 曾在 architecture/technical/dataflow 样本上报告若干 `legacyProbeOverflows`。PM 复核后裁定为**测量方法差异，不是产品缺陷**：

- 独立 probe 对每个顶点统一套用普通节点 padding，误把 architecture owner/group 容器与 controlled 子字段重复测量；
- 编译门禁使用 `measureTextOverflow` 的共享角色预算，只测量 node main、controlled title/body/item/badge、edge label、decoration title、lane/phase title；
- 最终审计中正式门禁为 0，PM 查看代表 PNG 未发现裁切。审计脚本已把旧值明确标为 `legacyProbeOverflows`，避免再被误读为验收失败。

### 人工视觉复核

PM 查看了以下代表 PNG（对应 SVG 同步留存）：

- `t16-flow-long`、`t16-flow-return`：长文换行完整，回退线走外围独立通道，标签可读。
- `t16-swim-dense`：三路汇合在泳道/阶段内无节点重叠，汇入端点可读。
- `t16-arch-long`、`t16-arch-dense`：长文卡片和密集依赖无框线重叠；密集线束仍属极端样本，但标签与依赖端点可辨。
- `t16-data-long`：长描述卡片完整换行，链路标签未裁切。
- `t16-mind-deep`：深层纵链无重叠，结构清晰。
- `t16-tech-dense`：多服务汇聚场景机器门禁为零；视觉上连接线较密，但图标、标签和目标端点仍可辨，满足本批固定样本验收口径。

## TASK-018 验收明细

### 已验收能力

1. **多工作表/多页选择性导入**
   - XMind 每张工作表、drawio 每页拆成独立候选行，用户可逐行勾选。
   - 浏览器 probe 拖入 1 个双工作表 XMind 与 1 个双页 drawio，共出现 4 行；仅选择第一张工作表和第一页，最终只创建“需求中心”和“双页 · 概览页”，未创建未选中的第二表/第二页。
2. **损失逐行提示**
   - XMind 关系线、备注/标注、标签、图标、链接/附件、图片、边界/概要、样式等损失逐 sheet 统计；Markdown 语法损失逐文件提示。
   - 浏览器 probe 的 XMind 夹具包含备注，导入对话框实际显示“备注或标注不保留”提示。
   - 服务端 preview 增加只读字体供应诊断：不支持字体提示导出将被拒绝，别名字体提示由固定 Noto Sans CJK SC 替代；诊断不改文档内容。
3. **同源去重与坏文件隔离**
   - 混合 20 套 project/content/drawio/png/svg 同源文件只落库 20 图；重试和同 requestId 不增殖。
   - content json 与 project.json 属于同一业务源时收敛到同一导入图，不建第二张。
   - 坏文件/坏页独立失败，不影响其他候选。
4. **导出元数据、透明背景与项目往返**
   - `background:'transparent'` 与 `scale` 经校验、队列、worker 到 renderer 原样传递；缓存键包含 options，不会用白色缓存回答透明请求。
   - manifest 记录 options、warnings、runtime/font supply、文档创建/修改时间、导出时间、revision/hash。
   - project.json 重新导入后内容完整，可 `update_node` 改字并 `saveEditor` 保存；drawio source 导出为 byte-identical XML。
   - 浏览器 probe 实际下载透明 2x PNG：1506×900，角像素 alpha=0。

### 边界

- 服务端契约仍只接受单页 drawio；多页拆分发生在 Web 客户端，压缩多页的压缩载荷原样保留并由服务端逐页展开。
- 无业务元数据的 canvas-only drawio 只能按字节/内容指纹去重；不同序列化字节不强行判定同源。
- 字体诊断是导入前只读提示，最终导出仍以 renderer 固定字体供应执法为准。

## 集成审查中由 PM 退回/修复的问题

1. **大纲改名焦点被 draw.io 抢走**：浏览器 probe 稳定复现；PM 定位到 `graph.container.focus()` 与 `EditorUi.showTypingShim`，已在产品代码修复并增加回归测试。
2. **多行粘贴 handler 过度拦截**：原实现对手写 `ClipboardEvent` 类型判断过宽，导致 probe/真实输入路径差异；已收紧为只处理纯 `text/plain`，HTML/图片/draw.io 内部剪贴板继续走原生路径。
3. **TASK-016 溢出测量口径混乱**：已将正式门禁与旧独立 probe 分离命名，并按实际 PNG 裁定非缺陷。
4. **TASK-018 UI 接线补齐**：导出 controller 已支持 options 后，NativeStudio 导出菜单完成透明背景与清晰度传递；真实浏览器下载验证通过。

## 文件范围摘要

本批主要产品改动集中在：

- `src/drawing/engine/drawio-host/topic-editing.ts`
- `src/drawing/ui/DiagramOutline.vue`
- `src/drawing/ui/NativeStudio.vue` 的大纲/属性/导出 options 接线区
- `src/drawing/core/model.ts`
- `src/drawing/engine/drawio/{architecture-layout,controlled,local-layout,routing,technical-layout}.ts`
- `src/drawing/services/{import-files,import-outline,native-export-controller}.ts`
- `src/drawing/ui/NativeImportDialog.vue`
- `server/application/native-imports.ts`
- `server/mcp-native/guide.ts`

新增/更新测试与 probe 包括 `tests/task015-*`、`tests/task016-layout-quality.test.ts`、`tests/task018-*`、`tests/drawio-topic-paste.test.ts`、`tests/native-import-batch.test.ts`、`scripts/probes/task-015-018-browser.mjs`、`scripts/probes/task016-layout-audit.mjs` 与 `tests/fixtures/task016-layout/`。

## 后续交接建议

1. Devin-PM-A 继续 TASK-012/013/014 时，请先处理或明确豁免基线即失败的 `native-layout-feedback` 三项测试，避免整仓红灯掩盖新回归。
2. TASK-020 可复用本批真实浏览器 probe 的隔离 cloud fixture；不要把它改造成生产访问。
3. 若后续引入真正的语义附件/注释附着模型，需要单独评审内容模型、投影、撤销与迁移，不应复用 mindmap `parentId` 或业务 edge 伪装。
4. 本批验收不代表可发布；发布仍需 TASK-021 的干净源构建、安装验证、备份恢复与明确授权。
