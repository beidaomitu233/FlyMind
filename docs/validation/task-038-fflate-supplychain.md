# TASK-038 fflate ZIP64 DoS 依赖修复验收

2026-12-13 Devin-PM-B。该问题在 TASK-037 干净安装审计中发现：`fflate` 被精确固定在 0.8.2，落入 GHSA-px8p-9vwx-vf98（畸形 ZIP64 可致 `unzipSync` 无限循环）的影响范围。产品不仅在 build/probe 中使用它，`scripts/setup-drawio-runtime.mjs` 解压运行资源、前端导入 ZIP/drawio 压缩包也使用它，因此不能作为 dev-only 问题忽略。

## 修复

- `fflate` 从精确 `0.8.2` 升级到精确 **0.8.3**。0.8.3 发布时间为 2026-05-16，已超出新发布版本观察期；没有采用 2026-12-07 刚发布的 0.8.4。
- 新增 `tests/task038-fflate-pin.test.ts`，固定 manifest/lockfile 一致性并防止回退到受影响版本。
- 不放宽为 `^` 范围，避免供应链结果继续漂移。

## 验证

| 项目 | 结果 |
|---|---:|
| pin 静态测试 | 1/1 通过 |
| 依赖升级后的完整前端/服务端构建 | 通过 |
| ZIP/导入/package-cli 定向回归 | 33/33 通过 |
| 修复前干净安装 npm audit（生产依赖） | 2 moderate（fflate 及 FlyMind 自身受影响条目） |
| 修复后 Node20 干净安装 npm audit（生产依赖） | 0 |
| 修复后 Node22 干净安装 npm audit（生产依赖） | 0 |

证据：

- `output/pmb-task038-fflate-pin-test.log`
- `output/pmb-task038-build.log`
- `output/pmb-task038-npm-ls.log`
- `output/pmb-task037-fflate-regression.log`
- `output/task037/npm-audit-clean-node22.json`（修复前，2 moderate）
- `output/task037/npm-audit-clean-node20-final.json`（修复后，0）
- `output/task037/npm-audit-clean-node22-final.json`（修复后，0）
- `output/task037/npm-audit-repo-lock-after-fflate.json`（仓库开发 lockfile 剩余 8 项，作为后续边界）

Node20/22 安装矩阵与完整 Node20 运行链复用 TASK-037 最终候选证据；fflate 0.8.3 已包含在同一最终 tarball/ZIP 中。最终 tgz SHA256 `93a4c660ddda566cc94042dad8b061b9726e5b8fe2a1e725ef4ad66eb87f5678`；Node20 exact-bytes 全链 14/14、runtime shutdown 202，通过报告 `output/playwright/task-037/node20-clean-install-final/install-report.json`。

## 边界

- 仓库开发 lockfile 在修复 fflate 后仍审计出 8 项既有告警（5 moderate、2 high、1 critical，主要为 zod/express/hono/cross-spawn 等锁定传递依赖）；这些锁定版本不进入 tarball 的干净安装解析结果，本次只验收当前干净安装生产依赖审计为零以及 ZIP64 advisory 已消除。开发 lockfile 的全面升级应另列发布硬化任务，不在本批混改。
- 依赖修复和文档在写入本记录时尚未由本 PM 提交/推送。
