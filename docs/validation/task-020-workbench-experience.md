# TASK-020 工作台体验验收记录

2026-12-12 · Devin-PM-B · **本地隔离验收完成**

## 结论

**TASK-020 工作台体验：已验收。**

1280×720、420×760 窄窗、640×360且 deviceScaleFactor=2（约等于 1280×720 的 200% 缩放）均无文档级水平溢出，侧栏开关、主题切换和导出入口均可见且落在视口内。深浅主题实测小字对比度全部达到 4.5:1 以上。键盘可完成创建、取消、工作区分组、搜索、行菜单、回收站和 SVG 导出；主要对话框/弹窗具备焦点进入、Tab 循环、Escape 关闭和焦点复位。加载启动卡延迟显现，实测无闪屏。

本任务仍只是本地验收版本：**未提交、未推送、未改版本号、未打标签、未触碰生产数据**。真实账号、真实模型、生产 MCP、多人和整栈资源验收不属于本任务范围。

## 分工与边界

- 本项目经理领取 TASK-020；开发实施由 `agent-experience` 完成，probe 由独立代理编写，PM 做集成审查、少量修复和最终验收。
- 允许范围：`WorkspaceSidebar`、`NativeStudio` 的体验/键盘/焦点接线、欢迎与导入弹窗、相关样式、TASK-020 测试和 probe。
- 未接管 Devin-PM-A 的 TASK-012/013/014；未修改登录、store/保存会话、Host/Viewport 性能、导出队列或服务端实现。
- `DrawioViewport.vue` 的加载延迟显现原有实现经审查已满足要求，本任务未修改该文件。
- 工作树存在 TASK-012/013/014、TASK-022、U 系列和此前已验收任务的并行脏文件；本记录只认定 TASK-020 范围内改动，未清理或回退其他改动。

## 运行环境

- 分支：`feature/TASK-007-studio`。
- Node：`C:\Users\12062\AppData\Local\nvm\v20.19.6\node.exe`（20.19.6）。
- 浏览器验收：隔离 fixture cloud + 本地 authority server + `dist` SPA；无生产访问，无外部网络请求。
- 验证串行执行，未并发启动多个 Chromium probe。

## 最终门槛证据

| 门槛 | 结果 | 证据 |
| --- | --- | --- |
| 完整构建 `npm run build` | 通过，exit 0；仅有既存 NativeStudio chunk >500 kB 提示 | `output/pmb-task020-build.log` |
| TASK-020 单元/静态测试 | **11/11 通过** | `output/pmb-task020-unit-final.log`、`tests/task020-workbench-experience.test.ts` |
| 相邻回归：onboarding/agent-connect/documentation、drawio-host、task-groups、import/export 定向套件 | **79/79 通过，0 失败** | `output/pmb-task020-adjacent-tests.log` |
| 真实浏览器 TASK-020 probe | **13/13 场景通过，errors=[]，external=[]** | `output/pmb-task020-browser.log`、`output/playwright/task-020-experience/report.json` |
| 视觉截图 | PM 已查看欢迎页、导入对话框、1280、420 窄窗和 200% 近似截图 | `output/playwright/task-020-experience/*.png` |
| 键盘导出 SVG | 实际下载 547,285 字节，内容包含 `<svg` | `output/playwright/task-020-experience/export-keyboard.svg` |

## 浏览器验收明细

`output/playwright/task-020-experience/report.json` 最终包含 13 个通过场景：

1. `welcome-1280-layout`：欢迎页无横向溢出，三张行动卡和六类创建按钮均在视口横向范围内。
2. `keyboard-create-cancel-focus-restore`：欢迎卡片 Enter 与 Ctrl+Alt+N 两条路径均能打开新建对话框、聚焦“新图名称”，Escape 取消后焦点回到原触发卡片。
3. `keyboard-group-create`：Ctrl+Alt+G 打开内联分组输入框，键盘创建“验收分组T020”，服务端分组记录存在。
4. `keyboard-create-in-group`：Ctrl+Alt+N 后只使用键盘输入名称、Tab 到原生分组 select、方向键选择分组并提交；云端记录的 `workspaceGroupId` 与新建分组一致。
5. `responsive-1280-open`：1280×720 打开图形时 `scrollWidth=clientWidth=1280`，无水平溢出。
6. `import-keyboard-focus-contrast`：导入对话框键盘打开后焦点在对话框内，Escape 关闭并复位到“导入到列表”；深浅主题均完成对比度测量。
7. `search-keyboard-open`：Ctrl+K 聚焦搜索框，Escape 关闭并复位到搜索触发按钮；重新搜索后 bounded Tab 可达结果行，Enter 打开图形。
8. `loading-boot-flash`：32 个采样、前 50ms 9 个采样；`earlyMaxOpacity=0`，加载遮罩在 6.5ms 出现后 50ms 内启动卡峰值仍为 0，实际 reveal delay 为 140ms。
9. `file-row-popup-keyboard`：键盘打开行更多菜单时弹窗 x=234、y=232，触发按钮 x=234、bottom=226；水平差 0、垂直间距 6px，不再落在视口左上角，焦点进入弹窗且 Escape 复位。
10. `trash-dialog-keyboard-focus-restore`：回收站键盘打开后焦点进入对话框，Escape 关闭并回到“回收站”按钮；同时覆盖侧栏单根组件中的 overlay 实际渲染路径。
11. `keyboard-export-svg`：Ctrl+Alt+E 聚焦“SVG 矢量图”，Escape 复位“导出”，再次进入后 Enter 实际下载 SVG。
12. `responsive-420-open`：420×760 下 `scrollWidth=clientWidth=420`；侧栏开关 x=6–38、主题切换 x=252–310、导出 x=339–414，均可见且不溢出。
13. `responsive-640x360-dsf2-open`：640×360、deviceScaleFactor=2 下 `scrollWidth=clientWidth=640`；三个受检控件均可见且不溢出。

## 对比度结果

probe 使用 WCAG 相对亮度算法并沿祖先链合成背景。最终报告 24 条对比度记录，所有可见小字均要求 ≥4.5:1。最低值如下：

| 键 | 浅色最低 | 深色最低 |
| --- | ---: | ---: |
| sidebar-file-name | 14.61 | 10.20 |
| sidebar-file-time | 5.29 | 4.88 |
| save-state | 5.94 | 6.23 |
| import-subtitle | 5.94 | 5.48 |
| import-drop-main/hint/compact | 5.65 | 5.86 |
| import-chip | 5.31 | 7.82 |

开发中进一步把浅色 ok/drawio 文本加深到 `#276f46`，把 error 文本加深到 `#a83f3f`，避免只以 4.5 边缘值通过。

## 实施摘要

- 新增 `src/drawing/ui/use-dialog-focus.ts`：统一对话框 invoker 捕获、顶层会话 Tab 循环、Escape 分发、焦点复位、可聚焦元素筛选、键盘点击判别和菜单位置钳制。
- `NativeStudio.vue`：新建、自动排版、待恢复内容、业务属性映射接入焦点陷阱；新增 Ctrl+Alt+N、Ctrl+Alt+E、Ctrl+G/Ctrl+Shift+G 页面快捷键；导出菜单键盘打开时聚焦首项，Escape 复位。
- `WorkspaceSidebar.vue`：键盘打开的 popup 锚定触发按钮而非 `(0,0)`；支持 ArrowUp/Down/Home/End、Escape 复位；Ctrl+K 不再从普通输入控件抢焦点，`/` 可打开搜索，Ctrl+Alt+G 可创建分组；侧栏分隔条具备 separator 语义和方向键调整；移除误导性 `role="tree"`，改用 list/group 语义。
- `NativeImportDialog.vue`、`NativeActivityDialog.vue`、回收站接入统一焦点陷阱；导入工作期间 Escape 仍按原规则拒绝关闭。
- `studio-appearance.css`、`WorkspaceFileRow.vue`：小字和导入状态 chip 改用深浅主题令牌，修复浅色低对比文本。
- 新增 `tests/task020-workbench-experience.test.ts` 与 `scripts/probes/task-020-workbench-experience.mjs`。

## PM 集成审查中发现并修复的问题

1. **浅色 ok/drawio chip 对比不足**：原 ok 文本约 4.40:1、drawio kind 约 4.34:1；已加深为 `#276f46`，浏览器实测 ok chip 5.31:1。
2. **窄宽下主题切换被隐藏**：原 `<1000px` 媒体规则隐藏 `.studio-appearance-switch`，与验收要求冲突；已移除，最终 420px 与 200% 近似环境均实测可见且不溢出。
3. **业务属性映射对话框遗漏焦点陷阱**：已补 `mappingPanel` 与 `useDialogFocus(mappingOpen, ...)`，Escape 走原 `closeMapping()` 守卫。
4. **侧栏组件多根导致 `v-show` 失效**：首次窄窗 probe 失败截图显示 420px 下侧栏仍打开（保留为 `output/playwright/task-020-experience/intermediate-responsive-420-failure.png`）。原因是回收站 overlay 被放在 `aside` 外，组件多根时外层 `v-show` 不能可靠作用。已将回收站 overlay 收回单根 `aside` 内，并用最终浏览器场景验证回收站仍可键盘打开/关闭。
5. **probe readiness 选择器误判**：`[data-status="ready"]` 在窄宽下按产品响应式规则隐藏，probe 原先用 visible 等待导致误失败。已改为等待该状态 attached；真正可见性门槛仍由前置的 active drawio iframe visible 等待承担，不是放宽产品验收。

## 已知边界与后续事项

- 200% 缩放使用 640×360、deviceScaleFactor=2 的确定性近似，不等价于操作系统级浏览器缩放 UI 的每一个像素细节；核心横向溢出和控件可见性已覆盖。
- Ctrl+G/Ctrl+Shift+G 的画布分组接线由静态测试和既有 `drawio-host` 协议测试覆盖；本 probe 未再做复杂鼠标框选手势。工作区“分组”能力已由 Ctrl+Alt+G 真实浏览器链路验收。
- 原生 select 下拉已展开时的 Escape 行为依赖浏览器事件派发；probe 覆盖的是方向键选择和对话框 Escape 取消主路径。
- 导入/活动对话框样式中的 `var(--fm-*, fallback)` fallback 保留旧浅色值，但当前产品始终在 native appearance 上下文提供正式 token，fallback 不参与实测结果。
- CloudStudio 的团队/账号对话框不属于 TASK-020 范围。
- 本任务验收不代表可发布；TASK-021 发布验收仍需 TASK-012/013/014 完成和单独授权。

## 剩余任务解锁评估

- TASK-017（真实 AI 与 MCP）和 TASK-019（团队协作）仍被 TASK-012/013 阻塞。
- TASK-021（发布验收）仍被 TASK-012/013/014 阻塞。
- TASK-022 由另一负责人推进，当前台账状态为阻塞。
- TASK-020 原本是 TASK-015/018 验收后已解锁的体验任务，现已完成；截至本记录时间，本 PM 名下没有新的已解锁未领取任务。
