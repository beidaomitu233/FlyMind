# TASK-037 Node 20/22 安装支持矩阵验收

2026-12-13 Devin-PM-B 集成验收。范围只覆盖 Windows 本地安装包的 Node.js 20/22 原生依赖供应与说明，不发布、不覆盖既有 TASK-033/TASK-035 制品。

## 根因与修复

TASK-012 终审发现 tarball 使用 `better-sqlite3 ^12.11.1`。上游 12.10.0/12.11.1 的 Windows x64 prebuild 已不含 Node 20 ABI v115；普通无 Visual Studio C++ 工作负载的机器会在 `prebuild-install` 失败后退回 `node-gyp` 并安装失败。

修复为将 `better-sqlite3` 精确固定为 **12.9.0**：

- `package.json` 与 `package-lock.json` 均为 `12.9.0`，不使用 `^`/`~` 浮动范围。
- 新增 `tests/task037-better-sqlite3-pin.test.ts`，防止未来无意放宽该原生依赖。
- 上游 release 资产复核 `output/task037/prebuild-matrix.json`：12.9.0 同时提供 Windows x64 `node-v115`（Node 20）和 `node-v127`（Node 22）；12.10.0/12.11.1 均无 v115。

## 候选制品

候选目录：`output/delivery/TASK-037/`。

- ZIP：`FlyMind-MCP-1.0.0-Windows.zip`，41,305,871 字节，SHA256 `b33af7d45df6d12817914f66cdc8281035e5e801ae5bc45887b2a89700f03fb9`。
- 内嵌/独立 tgz：`flymind-drawing-studio-1.0.0.tgz`，41,280,174 字节，SHA256 `93a4c660ddda566cc94042dad8b061b9726e5b8fe2a1e725ef4ad66eb87f5678`。
- ZIP 内嵌 tgz 与独立 tgz 哈希逐字节一致；ZIP 内 `docs/INSTALL_AND_USE.md` 含明确支持矩阵。
- 该候选是本地验收制品，不替换已验收的 TASK-035 交付，也不代表发布；其中安装矩阵说明文档当前是未入仓修正，正式运行时代码主体结构继承已推送树，fflate 0.8.3 供应链修复及文档当前仍未入仓；正式发布候选应由 TASK-021 从已审核干净源重建。

## 支持矩阵实测

最终候选 tgz 在全新 prefix 与全新 npm cache 下实测：

| 链路 | 结果 | 原生证据 |
|---|---|---|
| ZIP 外壳内 tgz + Node 20.19.6 / npm 10.8.2 | `npm install` 成功，168 包，无 node-gyp/Visual Studio 错误 | 新 cache 下载 `better-sqlite3-v12.9.0-node-v115-win32-x64.tar.gz`；内存库 smoke 返回 ABI `115`、版本 `12.9.0`；`fflate` 为 `0.8.3` |
| ZIP 外壳内 tgz + Node 22.21.1 / npm 10.9.4 | `npm install` 成功，168 包，无 node-gyp/Visual Studio 错误 | 新 cache 下载 `better-sqlite3-v12.9.0-node-v127-win32-x64.tar.gz`；内存库 smoke 返回 ABI `127`、版本 `12.9.0`；`fflate` 为 `0.8.3` |

证据：`output/task037/node20-install-final.log`、`output/task037/node22-install-final.log`、`output/task037/clean-node20-final/cache/_prebuilds/`、`output/task037/clean-node22-final/cache/_prebuilds/`。两路干净安装的生产依赖 `npm audit --omit=dev` 当前均为 0，见 `output/task037/npm-audit-clean-node20-final.json` 与 `output/task037/npm-audit-clean-node22-final.json`。

用户文档现在明确：ZIP 只是交付外壳，内部 tgz 含预编译 JavaScript/页面/绘图资源，但不内置 Node.js，也不是免 npm 的绿色运行包；Node 20/22 都通过 npm 安装，安装与运行必须保持同一 Node 大版本，换大版本需重装。

## 运行时链路复核

为确认修复后的完整安装链，使用参数化 `scripts/probes/task-012-clean-install.mjs`（不改变默认行为）执行了 Node 20 全链 probe：

- 第一版候选曾在宿主内存约 90% 占用窗口内于首图导出步骤以 `RENDER_MEMORY_PRESSURE` 失败。这是 TASK-014 内存保护按设计拒绝，不是 Node 20 ABI/安装失败。
- 最终候选先升级并重新构建 `fflate` 0.8.3（TASK-038），再以 exact bytes（tgz 41,280,174 字节，SHA256 `93a4c660ddda566cc94042dad8b061b9726e5b8fe2a1e725ef4ad66eb87f5678`）在宿主内存恢复后重跑，**14/14 steps 全部通过，runtime shutdown 为 202**：artifact digest、Node 20 npm install、setup、doctor、MCP 连接、未登录拒绝、浏览器登录、建图并真实导出 revision 1 PNG 508×1534、patch 到 revision 2、工作台同 ID、注销后 `LOCAL_LOGIN_REQUIRED`、重登恢复、日志无 fixture token。报告 `output/playwright/task-037/node20-clean-install-final/install-report.json`，日志 `output/task037/node20-full-probe-final.log`。
- 该 control plane 仍是契约 fixture，不是真实 Java/生产账号；最终 probe 未重新打开真实浏览器画布 UI，只通过工作台 HTTP/API 核对同一 diagram/group id。因此 TASK-012 的真实账号/生产边界仍不能宣称完成，但 Node20 本地安装→登录→MCP→渲染→注销链已在隔离夹具中通过。

## 本地回归

- pin 静态测试：`output/pmb-task037-pin-test.log`，1/1 通过。
- 仓库 Node20 原生模块已重建，`require('better-sqlite3')` smoke 通过；这是开发环境恢复步骤，不影响候选制品。
- SQLite/工作区定向回归：`output/pmb-task037-sqlite-regression.log`，15/15 通过（`sqlite`、`workspace`、`native-canvas-storage`）。

## 边界

- 只 pin 了造成 ABI 安装失败的 `better-sqlite3`；tarball 仍不包含 npm shrinkwrap，普通 JS 传递依赖按各自 semver 解析。这是本次任务允许的 “补锁或 pin better-sqlite3” 中的 pin 方案，不宣称全依赖树完全锁定。
- Node 26 不在 FlyMind `engines.node` 支持范围内，未纳入矩阵。
- `better-sqlite3` pin 与防回退测试已由并行 PM-A 随 `9aef116` 推送；`fflate` 0.8.3 修复、对应测试、本验收文档、安装矩阵说明和候选制品当前未入仓。本 PM 未执行提交或推送，未改版本号、未打标签、未触碰生产数据。
