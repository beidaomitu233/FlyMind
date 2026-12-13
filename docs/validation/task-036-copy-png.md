# TASK-036 复制整图到剪贴板验收

2026-12-13 Devin-PM-B 集成验收。范围仅限工作台导出交互与导出控制器交付方式；不修改节点复制、服务端导出队列、版本号或生产数据。

## 实现口径

- 导出菜单新增“复制 PNG”，与普通导出项同为原生 button，可键盘聚焦；导出不可用或任务进行中保持禁用。
- 复制路径复用 `savedExportRevision`：先捕获并 flush，只有当前编辑已保存、非 dirty 且 ready 的修订才能导出。
- 复制与下载共用同一个 `NativeExportController`、任务队列、requestId 恢复、缓存、透明背景/清晰度和工作区/图形/修订校验；`delivery` 不参与缓存身份，因为字节完全相同。
- PNG 字节成功后通过 `ClipboardItem({'image/png':blob})` 写入剪贴板。API 缺失、权限拒绝或写入失败时，同一个已渲染 blob 自动回退为下载，不丢弃导出结果。
- 代次失效时不补写迟到下载；复制失败后的显式“重试导出”仍保留 copy 交付方式。

## 验证结果

| 项目 | 结果 |
|---|---:|
| `npm run build`（含 vue-tsc、server tsc、vite、package build） | 通过 |
| TASK-036 复制控制器单测 | 7/7 通过 |
| 复制单测 + 导出相邻回归 | 55/55 通过 |
| 真实浏览器隔离验收 | 2/2 场景通过 |
| 页面未捕获错误 / 外部请求 | 0 / 0 |

证据：

- 构建：`output/pmb-integrated-build-task017-036.log`
- 单测：`output/pmb-task036-copy-unit-final.log`
- 相邻回归：`output/pmb-task036-export-regressions-final.log`
- 浏览器日志与报告：`output/pmb-task036-browser-final.log`、`output/playwright/task-036/report.json`
- 图片证据：`output/playwright/task-036/copy-success.png`、`copy-fallback.png`

真实浏览器链路覆盖：隔离团队登录，创建流程图并编辑到 revision 2，设置透明背景和 2x 清晰度，点击“复制 PNG”。浏览器自动化授权剪贴板后，`navigator.clipboard.read()` 实际读回 `image/png`；PNG 168,588 字节、876×774、角像素 alpha=0，未触发下载。随后强制 `clipboard.write` 拒绝，再次点击同一项，产品自动下载同一 PNG；下载字节与剪贴板读回字节逐字节一致，状态明确提示“剪贴板写入失败，已改为下载 PNG”。

## 边界

- 浏览器权限由自动化预先授予；真实浏览器若因 Safari/用户激活/权限策略拒绝，验收口径就是自动回退下载而不是强写剪贴板。
- 成功状态暂复用现有导出状态条样式，未额外做成功色视觉 polish。
- 本验收为隔离夹具，不代表生产账号、生产 MCP 或发布链路已验收。
