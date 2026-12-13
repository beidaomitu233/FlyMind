# TASK-017 独立绘图评测协调记录

2026-12-13 Devin-PM-B 在 TASK-022 验收等待窗口内恢复三份缺失样本语料；本文件只记录当前评测进展与阻断，不表示 TASK-017 已验收。真实账号、真实 MCP 联调和最终发布仍按 TASK-012/013/014 的前置状态执行。

## 样本语料恢复

- 新增 `tests/fixtures/agent-evaluation/process.json`：5 个流程图、5 个泳道图。
- 新增 `tests/fixtures/agent-evaluation/structure.json`：5 个应用架构图、5 个技术架构图。
- 新增 `tests/fixtures/agent-evaluation/information.json`：5 个思维导图、5 个数据流图。
- 三份文件合计 30 个首图样本，并各带一次增量修改 operations；不含坐标、样式、presentation 或文档时间。
- PM 独立轻量校验 `output/pmb-task017-all-lightvalidate.log`：30/30 初始和增量后 `inspectDrawing` 均为 100 分、0 error/warning，operations 可应用且产生真实变更。

## 独立盲审结果

两名未参与生成的审查代理分别复核：

- process + structure：17/20 可直接交付。10/10 流程与泳道、5/5 技术架构通过；`eval-architecture-1/3/5` 被指出提示中强调的仓储/配送、质量闭环、学情协同关系缺少显式连线。
- information：10/10 可直接交付。另提示全语料增量形态偏“新增节点/插入校验点”，多样性不足；这不构成单个样本错误，但后续评分解读需注明。

因此当前业务内容盲审上限为 **27/30 = 90%**；架构三例是否应按严格口径判失败仍需第二意见或修正后复审。不能把该结果写成已通过双人盲审。

## 首次全量渲染 harness

2026-12-13 15:40 左右运行：

```bash
node --import tsx scripts/probes/task-017-agent-evaluation.mjs
```

证据：`output/pmb-task017-full-harness.log`、`output/playwright/task-017/full/report.json`。结果为 **0/30**，不能直接当作模型绘图质量结论，因为大量失败发生在产品/评测基础设施层：

1. 渲染服务随机监听端口抽中 Chromium 受限端口 10080，`page.goto` 报 `net::ERR_UNSAFE_PORT`；同一 renderer 生命周期内所有渲染失败。根因见 `server/rendering/renderer.ts` 的 `listen(0)` 与浏览器受限端口策略。
2. 多个脑图增量插入以父节点而不是最外兄弟为锚，新增子主题落到兄弟另一侧，父边穿无关节点或非正交。
3. 若干反馈/逆向边与正向边共用通道，触发 `OPPOSITE_ROUTE_OVERLAP`；这不是内容 schema 错误。
4. 部分短组内连线的 72×31px 标签无通道，触发 `ROUTING_LABEL_NO_SPACE`。
5. `eval-architecture-3` 的密集分组新增触发 `LOCAL_CONTAINER_NO_SPACE`，属于安全拒绝而非静默错误；harness 是否计为模型失败需单独裁定。

正在进行的窄修复只针对上述产品/评测阻断，完成后必须用同一批 30 对样本重新运行完整 harness，并分别报告端口基础设施、渲染布局、业务盲审三类结果。

## 边界

- 不提交、不推送、不改版本号、不打标签、不触碰生产数据。
- 样本由独立代理生成，PM 只做格式、质量和验收协调；后续若为通过 harness 而修改样本，必须保留修改前后盲审口径，不能掩盖首轮模型能力。
- `equipment.json` 与 TASK-017-B 六图种实测另行计数，不纳入本 30 对全量覆盖率。

## 窄修进展（2026-12-13 16:20 后）

- 渲染端口问题已由 `server/rendering/chromium-loopback.ts` 与 `server/rendering/renderer.ts` 窄修：监听 OS 分配端口后按 Chromium 固定受限端口表过滤，受限实例先关闭再重试，最多 16 次；失败显式报 `LOOPBACK_PORT_UNAVAILABLE`，不回落到不安全端口。
- PM 独立运行 `tests/chromium-loopback.test.ts`：4/4 通过，证据 `output/pmb-task017-port-fix-test.log`。
- 路由通道窄修已覆盖 technical/architecture/dataflow 的反向共线重试、泳道增量 offender refinement，以及仅限无人工不可变路由的编译期短边绕行；PM 独立运行 `tests/task017-routing-channels.test.ts`：10/10 通过，证据 `output/pmb-task017-routing-focused.log`。
- 这些结果只说明对应单元/夹具通道通过；TASK-017 仍需等脑图落点和技术分组增长问题处理后，重新跑完整 30 对 harness 并人工查看代表 PNG。

## 盲审共识与评测口径更新

第二名独立审查代理已对全部 30 对样本复核，结论与第一名审查在关键争议上完全一致：

- process：10/10 可直接交付。
- information：10/10 可直接交付。
- structure：7/10 可直接交付；5/5 技术架构通过，`eval-architecture-1/3/5` 因提示要求强调的核心协作关系缺少显式连线而不可直接交付。
- 严格合计 **27/30 = 90%**。这正好达到“双人盲审至少 90% 可直接交付”的下限，不能四舍五入或写成超过 90%；三例失败是模型内容质量结论的一部分，不能为提高分数事后改掉。

评测 harness 已把 `UNREADABLE_ASPECT_RATIO` 记录为 `advisories` 而不是硬失败，与引擎 `assertNativeLayout` 对该启发式的既有过滤口径一致；节点重叠、穿框、标签冲突、反向共线、非正交和文字溢出仍是硬门禁。

## 全量渲染 harness 复跑结果

2026-12-13 17:31，使用修复后的端口、路由、脑图落点、技术容器增长与受控技术重排逻辑，串行运行：

```bash
node --import tsx scripts/probes/task-017-agent-evaluation.mjs
```

结果：**30/30 通过，`completeCoverage:true`**。证据：

- 日志：`output/pmb-task017-full-harness-after.log`，退出码 0。
- 报告：`output/playwright/task-017/full/report.json`，`passed:30`、`total:30`。
- 每例均完成创建、增量修改、修订 1→2、两次实际 PNG 渲染、原生 XML 投影回读和硬布局门禁。
- 硬门禁错误为 0；`eval-dataflow-2` 增量后仅有 1 条 `UNREADABLE_ASPECT_RATIO` advisory，已单独记录。
- PM 已人工查看代表 PNG：`eval-flowchart-3-2`、`eval-swimlane-5-2`、`eval-architecture-3-2`、`eval-technical-2-2`、`eval-mindmap-5-2`、`eval-dataflow-1-2`。代表图无明显节点/标签重叠、无可见文字裁切，反馈边走外侧独立通道，脑图新增主题未穿过分支。

这证明当前产品链路可以完整渲染并修改 30 对样本；它不抹除盲审确认的 3/30 业务内容失败，也不代表真实生产 MCP 或真实账号已完成验收。

## TASK-017-B 设备借用六图种实测

2026-12-13 17:52，`tests/fixtures/agent-evaluation/equipment.json` 已扩为同一实验室设备借用业务的 6 份样本，顺序为 flowchart、swimlane、architecture、technical、mindmap、dataflow。串行运行：

```bash
node --import tsx scripts/probes/task-017-agent-evaluation.mjs --equipment-six < tests/fixtures/agent-evaluation/equipment.json
```

结果：**6/6 通过**，证据 `output/playwright/task-017/equipment-six/report.json` 与 `output/pmb-task017-equipment-six-harness-after.log`（退出码 0）。六份样本归入同一个工作区分组 `group_task_079aa2f6749b192e0060f00adefcc813`；每份均完成修订 1→2、实际 PNG 渲染、投影回读和硬布局门禁，错误为 0。

增量几何口径：

- flowchart、technical、mindmap、dataflow 的既有节点均无移动、无改样式。
- architecture 允许生成式分层为新增模块重排，移动限于 `borrowCenter/approvalService/borrowRegister`。
- 首轮泳道实测暴露一个真实产品缺陷：在同一泳道/阶段插入“登记借用 → 扫码核验 → 交付设备”时，补丁把扫码追加到交付下方，导致 `扫码 → 交付` 反向向上。已窄修为：新节点有同交叉点后继时占用后继原槽位，后继及更低同格节点按 64px 节奏下移，行高只向后传播；前置节点不动，锁定后继拒绝提交。
- 因此泳道允许 `deliver/use/returnDev/inspect/done` 的下游表行重流；harness 仍强制扫码视觉顺序在交付之前、登记节点不动、不得移动非下游节点、不得改样式。这不是放宽成任意移动。

PM 已人工查看六类增量 PNG。代表结果：泳道扫码在交付上方且回线仍在左侧外部通道；流程图扫码支线不越出背景；架构新增扫码核验位于业务层；技术架构 MinIO 与 Spring API 连线可读；脑图扫码归入交付准备；数据流扫码写入登记台账，未破坏原有反馈回写。

## 泳道插入修复后的 process 套组复跑

泳道插入顺序窄修后，为避免把修复前 30/30 报告冒充为当前代码证据，2026-12-13 18:00 串行复跑受影响的 process 套组：

```bash
node --import tsx scripts/probes/task-017-agent-evaluation.mjs process
```

结果：**10/10 通过**，证据 `output/playwright/task-017/process/report.json` 与 `output/pmb-task017-process-harness-after-swimlane.log`（退出码 0）。该套组覆盖 5 个流程图和 5 个泳道创建/增改/实际渲染/投影回读；硬布局问题为 0。未受该窄修影响的 architecture、technical、mindmap、dataflow 仍以 17:31 的 30/30 全量报告为证据；两组证据不能合并宣称为“同一时刻一次完整 30/30 重跑”。

## 集成回归与构建

2026-12-13 18:03 前后，PM 对当前工作树独立完成：

- `output/pmb-task017-targeted-regressions.log`：端口、路由、脑图落点、技术容器增长、技术重排、泳道插入及相邻排版/插入回归 **154/154 通过**。
- `output/pmb-task017-swimlane-insertion-tests-final.log`：泳道插入专项 **6/6 通过**，覆盖视觉顺序、限定移动范围、多后继选择、无后继追加保持旧行为、feedback 不算正向插入后继和锁定后继拒绝。
- `output/pmb-integrated-build-task017-036.log`：`npm run build` 退出码 0，包含 vue-tsc、server tsc、vite 和 package build。
- 新增专项测试已登记进 `package.json` 的显式 `npm test` 列表：Chromium 端口、TASK-017 五项、TASK-020、TASK-036。

边界仍未改变：30 对 harness 证明当前离线样本在产品链路中可创建/增改/渲染；盲审内容质量严格为 27/30=90%；原始 TASK-017 还要求真实 AI/MCP、取消/超时/旧修订零误写和预览/确认一致等联调证据，不能仅由本 harness 冒充。
