# TASK-012 真实安装与登录验收

2026-12-12。状态:开发侧本地限定验证完成,待 PM 审查验收。未提交、推送、改版本、打标签;未触碰生产与 `server/store.ts`、`src/drawing/`、`server/application/` 等其他代理辖区;工作区既有 U35/U40 未提交改动原样保留。

验证对象:干净 Windows 安装、登录、重启、注销、过期重登,以及真实 `@modelcontextprotocol/sdk` STDIO 客户端完成建分组、建图、改图、导出,工作台见同一 ID,注销后请求被拒,日志无令牌。授权控制面为**契约忠实 Node 夹具**(见未验证边界),不是真实 Java 服务。

## 验证结果总览

| 链路 | 命令 | 结果 | 证据 |
| --- | --- | --- | --- |
| 登录/重启/注销/过期重登(真实 Runtime 子进程) | `node --import tsx --test --test-concurrency=1 tests/task-012-install-login.test.ts` | 4/4 通过(25.3s) | `output/playwright/task-012/install-login-tests.tap` |
| 真实 STDIO MCP 客户端全链+运行时重启存续 | `node --import tsx --test --test-concurrency=1 tests/task-012-mcp-chain.test.ts` | 2/2 通过(18.9s) | `output/playwright/task-012/mcp-chain-tests.tap` |
| 干净安装探针(交付 tarball) | `node --import tsx scripts/probes/task-012-clean-install.mjs` | 14/14 步通过 | `output/playwright/task-012/install-report.json` |
| 真实浏览器工作台同 ID 探针 | `node --import tsx scripts/probes/task-012-workbench-ui.mjs` | 7/7 检查通过 | `output/playwright/task-012/workbench-report.json` + 3 张截图 |
| 回归:既有授权/实例/CLI 测试 | `tests/local-auth.test.ts` 8/8、`tests/local-auth-runtime.test.ts` 3/3、`tests/runtime-instance.test.ts` 16/16、`tests/package-cli.test.mjs` 4/4 | 全部通过,无破坏 | 命令行实时输出 |

测试均用 Node20(`v20.19.6`)运行;安装探针内被测安装链使用 PATH 解析的真实用户 Node(`C:\nvm4w\nodejs\node.exe`,v22.21.1),与真实用户安装/运行一致。全部子进程正常退出,临时目录自动清理,无自有常驻进程残留。

## 一、登录、重启、注销、过期重登(真实 Runtime 子进程)

`tests/task-012-install-login.test.ts` 每项测试独立 `mkdtemp` 数据/私有目录,`node --import tsx server/runtime.ts` 真实子进程(IPC ready/关停),HTTP 均为真实回环请求,浏览器形态(cookie+严格 Origin)与私有 Bearer 双通道:

1. **登录跨真实重启持久**:登录授权→完全停止 Runtime→新进程同数据目录重启→无需重新登录即可读;授权夹具确认**复用同一 deviceId 绑定、未重复签发 grant**。随后**注销跨进程持久**:注销后私有目录 `state.json` 不再含凭据,重启后仍 401。同账号重新登录恢复访问,且**旧 grant 被永久轮换**(2 条绑定记录,第一条 revoked)。
2. **设备 grant 过期**(grantTtlMs 2000):到期后业务读写均 401 `LOCAL_LOGIN_REQUIRED`;以 sqlite 内容取证**拒绝期间无任何业务写入**;重新登录轮换 grant 后恢复。授权夹具 `introspectionCount` 证明拒绝来自真实逐次在线内省而非本地缓存。
3. **父应用 session 过期级联**(sessionTtlMs 2000、grant 长寿命):父 session 到期后 grant 同步失效——证明 grant 依附父 session 的服务端语义;重新登录恢复。
4. **控制面故障关闭**:`setAvailable(false)` 后内省不可达,业务返回 503 `LOCAL_AUTH_UNAVAILABLE`(fail-closed);控制面恢复后**无需重新登录**即恢复。错误密码登录 401 且访问保持关闭。全程扫描 Runtime stderr 与拒绝响应,**无任何已签发 bearer 秘密泄漏**。

## 二、真实 MCP 客户端(STDIO `@modelcontextprotocol/sdk@1.32.1`)

`tests/task-012-mcp-chain.test.ts` 以真实 SDK `Client`+`StdioClientTransport` 拉起 `server/start.mjs`(非 mock、非直连函数),MCP 进程再按真实租约 spawn 共享 Runtime:

1. **全链**(15.1s):登录前 `list_diagrams` 被拒 `LOCAL_LOGIN_REQUIRED`→浏览器形态登录→`create_workspace_group`→`create_diagram`(真实 Chromium 渲染,`exportStatus:succeeded`,png/svg/drawio/json/project.json 五类制品均为**绝对路径且非空**,PNG 魔数 `89504e47` 校验)→`patch_diagram`(revision 1→2,改字保留几何)→`export_diagram` 再成功→**工作台 HTTP API 同库记录含同一 diagram id**→注销后 HTTP 401 且 MCP 主链 `LOCAL_LOGIN_REQUIRED`、sqlite 无写入→同账号重新登录后**同一 MCP 进程不重连即恢复**→扫描 Runtime 日志与 MCP stderr 无令牌。
2. **运行时重启存续**(3.1s):登录建组后显式 administrative 关停共享 Runtime,MCP 进程保持存活;首次调用按契约可能报一次连接类错误(未自动重放),但**绝不报 LOCAL_LOGIN_REQUIRED**;重试透明引导新 Runtime 实例(instanceId 确为新生),重启前建的分组可见,授权夹具确认**未重复签发 grant**。

## 三、干净 Windows 安装(交付 tarball 实测)

`scripts/probes/task-012-clean-install.mjs`,全新临时用户布局,**不依赖仓库任何已备资源**:

1. 先校验 `output/delivery/TASK-007/flymind-drawing-studio-1.0.0.tgz` 与 `SHA256SUMS.txt` 一致(`ff4a55ca…`,41,223,184 字节);
2. 真实 `npm install` 到全新 prefix(用户 PATH Node v22.21.1),校验 CLI 入口/编译 runtime/web bundle/.bin shim 存在;
3. `flymind setup` **真实联网下载固定资源**(draw.io WAR 校验解压、Noto CJK 字体、Chromium headless shell 1234,共约 500MB)并逐件在磁盘核实;同时断言**安装器从未写 stdout**(MCP 传输安全设计);
4. `flymind doctor` 通过且报告的浏览器路径真实存在;
5. 从**已安装包内** `bin/flymind.mjs mcp` 起真实 STDIO 链(cwd 故意置于包外):登录前拒绝→登录→建组→建图导出(PNG 508×1534 真实渲染)→改字(rev2)→工作台同 ID→注销拒绝→重登恢复→日志无令牌。

## 四、真实浏览器工作台同 ID(UI 级)

`scripts/probes/task-012-workbench-ui.mjs`:隐藏 Chromium 打开真实 Runtime 服务的 studio 页面,**真实填写手机号/密码登录并点击"授权本地工作区"**;随后 MCP 客户端在浏览器开着的情况下建组建图,刷新后:

- 侧栏 DOM 出现 `[data-workspace-group="<MCP组id>"]` 与 `[data-diagram-id="<MCP图id>"]`——**工作台视觉级同 ID 证据**;
- 点击行标题在真实画布打开,`.drawio-viewport-active` iframe 就绪、`data-status=ready`,网络请求携带同一 ID;
- `workbench-same-id.png` 可见流程图完整渲染、侧栏组/图选中、"已保存"状态;
- 点击"TASK012验收账号 · 退出"后回到登录页、画布 iframe 清零、业务 API 401、MCP `LOCAL_LOGIN_REQUIRED`。

## 五、发现并修复的真实产品缺陷(已修,仓内 bin/)

**缺陷**:干净安装探针首轮真实复现——`npm install` 的生命周期脚本(prebuild-install)经 `.cmd` shim 解析 **PATH 中的 node**;当安装期 PATH node 大版本与运行 MCP 的 node 大版本不一致时(文档甚至建议部分客户端配置绝对 `node + bin/flymind.mjs` 路径,用户切换 nvm 版本亦同),`better_sqlite3.node` 按错误 ABI 编译/下载,运行时仅表现为**分离 Runtime 日志里的 `ERR_DLOPEN_FAILED` 与所有 MCP 工具 opaque 失败**,用户无法诊断。

**修复**(`bin/flymind.mjs`,属本任务授权范围):新增 `checkNativeSqlite()`——注意 better-sqlite3 v12 **首次构造时才懒加载原生 addon**,仅 require 无效,故以 `:memory:` 库实际开合并关闭验证;`mcp|studio|login|logout|doctor` 全部前台 fail-fast,报 `NATIVE_NODE_MISMATCH` 并给出修复指引(同一 node 重装或 `npm rebuild better-sqlite3`);doctor JSON 新增 `nativeSqlite:true`。`setup` 作为修复路径不设卡。

**实测**:
- 仓内 dev 树(ABI-115 binary):node20 `doctor` 通过含 `nativeSqlite:true`;node22 `doctor` exit 1 报 `NATIVE_NODE_MISMATCH`(修复前 node22 错误地报 ok);
- 干净安装探针 step `native-abi-diagnostic-verified`:安装态树在同版本 node 下 `NATIVE_OK`,在 node20 下经仓内诊断子进程报 `NATIVE_NODE_MISMATCH`;
- `tests/package-cli.test.mjs` 4/4 回归通过。

**边界**:交付 tarball 1.0.0 先于本修复,探针验证的是 tarball 原样安装链(一致 node 下完全可用);诊断随下次打包生效。根治候选(随包附带双 ABI prebuild 或安装期钉死 node)属打包管线,已提请 PM 决策,不在本任务范围。

## 六、未验证边界(明确声明)

1. **授权控制面为契约忠实 Node 夹具,非真实 Java**。夹具实现 `docs/cloud/LOCAL_AUTH_GATE.md` 记载的线上语义:不透明应用 session+过期、父 session 撤销级联 grant、唯一 binding_key 轮换永久撤销旧票、内省校验 grant 存在/过期/父 session/精确绑定、`fm_local_` 目标令牌隔离。差异:夹具内存明文存 token(真实为 SHA-256,线上不可见)、revoke 未校验 body 绑定(gate 恒发正确绑定,不影响结论)、密码重置/成员移除/团队停用级联未逐项演练(与父 session 级联同一机制类)。真实 Java 闭环需 MySQL+Redis+javac/maven 环境,本机无 Maven,沿用 docs 记载的既有边界;jar(`c6bc7a00…`)未动。
2. `explorer.exe` 真实弹出浏览器未自动化验证(交互行为);CLI 打开 URL 的拼接逻辑已审查,cookie/Origin/Host 同源边界由 HTTP 级证据覆盖。
3. 干净安装探针的下载依赖公网(GitHub 发布件与 playwright CDN);本轮实测通过,不声明离线可装。安装基数含 npm 缓存命中可能性(`_prebuilds` 已有 v12.11.1-v127 缓存),但 WAR/Chromium/字体均重新真实下载校验。
4. viewer 只读角色、多团队选择 UI 流、Linux/macOS 不在本次范围(本产品 Windows-only);Node 版本间切换后的自动恢复未实现(现为明确报错+修复指引)。
5. 内存占用:测试按错峰执行,峰时值机空闲内存 1.7–3.4GB,未触发预算压力;未做整栈 1GiB 口径测量(属 U40 范围)。

## 文件清单(本次新增/修改)

- 新增 `tests/task-012-authority-fixture.ts`(契约夹具+令牌泄漏扫描)
- 新增 `tests/task-012-install-login.test.ts`(4 项生命周期集成测试)
- 新增 `tests/task-012-mcp-chain.test.ts`(2 项真实 STDIO MCP 测试)
- 新增 `scripts/probes/task-012-clean-install.mjs`、`scripts/probes/task-012-workbench-ui.mjs`、`scripts/probes/task-012-native-check-child.mjs`
- 修改 `bin/flymind.mjs`(仅新增 `checkNativeSqlite()` 及调用点、doctor 输出字段;既有行为不变,package-cli 回归 4/4)
- 证据:`output/playwright/task-012/`(install-report.json、workbench-report.json、workbench-*.png×3、两份 .tap)

## PM 复核决议（2026-12-12 PM-A）

1. **定向回归复测**：`task-012-install-login` 4/4、`task-012-mcp-chain` 2/2 在最终内容版本复测通过；package-cli 等认证回归 31/31 通过。
2. **14 步安装证据核验**：`output/playwright/task-012/install-report.json` 逐步核对通过；真实浏览器截图（登录页、工作区、会话恢复）人工核验真实有效，非静态伪造。
3. **diff 审查**：`bin/flymind.mjs` 新增 `checkNativeSqlite()` 以 `createRequire` 真实打开/关闭 `:memory:` 数据库，`ERR_DLOPEN_FAILED`/`NODE_MODULE_VERSION` 不匹配报中文 `NATIVE_NODE_MISMATCH`，其余报 `NATIVE_DEPENDENCY_BROKEN`；doctor 增加 `nativeSqlite:true`；既有行为不变。夹具线协议与真实 Java 控制面静态比对一致，gate.ts 客户端契约语义一致。
4. **ERR_DLOPEN_FAILED 定位**：已确认为 Node ABI/安装环境问题（仓库 node_modules 按 Node 20 ABI 构建，shell 默认 Node 22），非业务回归；这也解释了仓库测试与用户全新安装可使用不同 Node 大版本的原因。仓库测试固定使用 v20.19.6。
5. **最终集成复测**：2026-12-12 集成树 TASK-012 定向 6/6（install-login 4 + mcp-chain 2）通过。未提交、未推送、未发布；tarball 干净安装最终复验待内存测量窗口结束后补跑并记录于此。

## 终验补记（2026-12-13 PM-A / SA3 干净环境终验）

tarball（41,223,184B，SHA256 ff4a55ca…a72e，解包 363/363 文件一致）干净环境终验完成：Node 22.21.1 下 install-setup 10/10、runtime-mcp-ui 21/21（登录持久/注销/轮换 grant/级联 introspection/断连恢复/fail-closed）、真实 STDIO MCP 18 工具链、UI 首次授权 3/3，全部通过。**但发现真实包装缺陷**：Node 20.19.6 干净安装失败——tarball 无锁、better-sqlite3 浮动 ^12.11.1，v12.11.1 无 v115 win32-x64 prebuild（PM 独立复验 HEAD 404，v127 302 存在），无 VS C++ 工具链机器编译回退失败。不得伪造为通过；已登记 TASK-037 跟踪修复（锁版本/engines 声明/文档矩阵）。边界保留：控制面为契约夹具非真实 Java，未验证多团队/viewer/Linux/macOS/生产账号。证据 output/task012-final/REPORT.md。

