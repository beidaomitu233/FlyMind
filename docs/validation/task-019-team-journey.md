# 团队工作台验收

分支 `feature/TASK-007-studio`，提交基线 `73b599c`，测试对象包含工作区未提交改动。2026-12-12 双账号 14 项通过，两个真实 Chromium 上下文分别登录。登录、邀请、角色及成员变更由 Spring/Tomcat 处理，使用内存 H2、Redis 替身及独立 SQLite 图形库。

| 用户操作 | 核对结果 |
|---|---|
| 查看账号 ID，创建团队，按另一账号的六位 ID 邀请，对方接受 | 两个 ID 不重复且匹配控制面，邀请显示邀请人 ID，双方进入目标团队 |
| 创建、打开、互改一张流程图 | 双方无需重载即可读到对方写入的节点名，操作记录含两个不同操作者 |
| 离线编辑并恢复网络 | 另一端看到离线期间改过的节点，本机也恢复到已保存 |
| 两个独立登录会话同时向同一修订提交同一字段 | 接口返回 200 和 409，错误码 `COLLABORATION_CONFLICT`，修订只增一次，内容与获准写入者一致 |
| 跨个人空间读取、降为只读后写入、移除后读取 | 三项分别返回 403。只读端隐藏新增节点入口 |
| 移除后再打开旧链接 | 提示无访问权限，可以主动选择个人空间。切换后 URL 清除旧图 ID，列表不显示原团队图形。所有者刷新后保留已确认修订 |

## 复验

按 [控制面隔离验证](../cloud/U30_ACCOUNT_TEAMS_OVERVIEW.md) 的本机 UI 入口启动 `FlymindHttpRuntimeTest#serveIsolatedUiFixture`，指定全新私有输出目录，使用离线 Maven、JDK 17、Node 20。运行前准备工作台及管理端 dist。仅在连接文件报告 ready 后运行，使用测试目录作为首个参数。脚本只接受固定回环测试站点。可通过环境变量 `SPA_ROOT` 指定工作台构建目录。

```powershell
node --import tsx scripts/probes/task-019-team-journey.mjs output/u30-ui-private
```

结束后按入口文档在同一私有目录创建 stop 文件，确认 JUnit 正常退出。连接文件含测试凭据，不提交或分享。报告保存在 `output/playwright/task-019/java-journey.json`。本次两次 JUnit 进程均正常退出。

同一 Java 测试服务另完成本地浏览器授权与 STDIO MCP 验收，登录前拒绝、授权、建组建图与导出、同 ID 工作台打开、注销后拒绝均符合预期。诊断记录见 `output/playwright/task-019/java-mcp/workbench-report.json`。不据此推断真实模型绘图质量、生产 MySQL/Redis 性能或部署结果。

## 失效链接重新登录与小屏布局

使用回环身份夹具和包含登录逻辑修改的独立构建，访问带已失权团队和旧图参数的链接，完成登录后保留无权提示。主动选择已有工作区后打开工作台，地址仅含新团队参数。失权团队与旧图请求数均为零。

360 × 450 视口使用 13 个可用工作区，其中 12 个含连续英文长名称。运行 `node --import tsx scripts/studio-journey.mjs --workspace-return`，实测列表内容和可见宽度均为 320 px，页面宽度 360 px，退出按钮底边为 363 px。键盘可定位最后一项，退出、从失效链接重新登录并通过 Enter 返回工作台通过，未请求旧工作区及旧图。报告和截图保存在 `output/playwright/task-019/return/`。
