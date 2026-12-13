# AI 助手

服务端同时配置 `FLYMIND_AI_BASE_URL`、`FLYMIND_AI_MODEL` 和 `FLYMIND_AI_API_KEY` 后启用助手。地址为兼容 OpenAI 的 API 基址，例如 `https://example.com/v1`；仅接受 HTTPS 或本机回环 HTTP，不接受凭据、查询参数、片段或跳转。密钥只存服务端环境变量，不返回浏览器或写入项目文件。模型会接收本次提示、对话历史及修改时的当前业务内容；使用前应确认服务提供方和数据处理约定。

`GET /studio-api/native/assistant` 返回 `{enabled:boolean}`。`POST /studio-api/native/assistant/preview` 接收 `{prompt,kind,id?,expectedRevision?,selection?,history?}`；创建不提供 `id` 和 `expectedRevision`，修改必须同时提供图形 ID 和当前修订。返回 `{content,operations?,summary,xml}`；xml 为已校验的只读预览，修改的 operations 可用于 `POST /studio-api/native/ai/diagrams/:id/content-patch`，创建的 content 可用于 `POST /studio-api/native/ai/diagrams`。两种提交均需要独立 requestId，创建还须提供 workspaceGroupId 或 taskName。预览不会保存，用户确认后才调用已有提交接口；修订冲突需重新预览。

助手仅向有图形写权限的用户开放。模型使用当前绘图标准中对应类型的规则、文字预算和增量修改要求。首次提案未通过结构或质量校验时，服务端仅发送有限的脱敏校验提示，最多自动修正一次；两次尝试共享 30 秒总预算和并发限制。请求和响应也有大小限制，每次提案均经过内容、操作、质量和渲染校验；无配置、模型失败、修订变化或验证失败时不创建或修改图形。仅业务图形支持修改；仅画布图需先映射业务内容。

## 编辑范围与预览

编辑时，非空 `selection` 指向原图中的业务对象。允许修改所选节点、所选连线以及新建的关联节点和连线。可以把新节点接到选中节点上，或将选中节点的出边拆分以插入新步骤。未选对象不能被删除、改名、改写属性或因级联操作丢失。新增分支必须与选区关联。选区已失效时需重新选择。用户可以显式改为整图范围，此时传空选区，仍须遵守增量修改和修订校验。新建图形不传选区。

确认前，助手根据当前内容与预览结果计算增删改清单，模型摘要仅作补充。取消预览保留原始需求，未确认不写库。
