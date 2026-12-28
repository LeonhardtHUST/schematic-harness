# 交接

[多级运放与跨芯片布线](evidence/multistage/README.md)验证了三份裸 IR 的三种输出。复验时运行 tests/multistage.test.js 和实图回读脚本。

render、confirm_execution 和 render_execute 共用画布排版。修改画布后需要重新确认对应的绘图源码。参见[实测与复验方法](evidence/automatic/README.md)。仅传 IR 时，三个后端都使用画布自动布局。

[0.2.0 实测](evidence/0.2.0/README.md)覆盖思源 Docker 与 RC 双后端。Schemdraw 的留白已增至 1.6，检查其他图稿时注意长网名和接地说明。

0.2.0 发布时请同时更新工作台和思源插件。思源只接收内置字体样式，变更字体时要一并更新样式摘要。DSH 从同一个上游版本同步字体、许可和编辑器。

服务与工作台共用本机回环端口 47831。主进程负责图稿、模型、复核和授权，浏览器只加载工作台、SDK 和编辑器模块。DSH 插件使用同一编辑器与操作层的锁定快照，可脱机处理会话中的 IR。每次发布先比较快照文件清单，再同步宿主适配和运行双仓回归。保持原 runner 协议和环境变量兼容。

重新配对后不可复用先前会话的人工复核权限。遇到 REVISION_CONFLICT 请先另存副本。思源以笔记内源文件为准，其嵌入会话无法访问 Web 工作空间及执行入口。[思源桌面网页实测](evidence/siyuan-3.9.0/README.md)已覆盖插入、重编辑、回退与停用后阅读。[Windows 原生端](evidence/siyuan-windows-3.9.0/README.md)也已通过，并验证深色主题下白底图片显示。仍需验证其他平台、DSH 对话到画布、外部 OIDC 回调与视觉模型、隔离执行和 Windows 安装。当前未实现从 DSH 自动拉起独立服务。

保留用户源证据，禁止从电路常识猜测连接，未核实图元不得宣称达标。API 密钥不进入项目、日志或测试快照。新仓使用 vp，中文 Angular 提交。禁止直接修改原始 spec。

## 图元资料

[符号审核](standards-audit/README.md)以本地参考包和原件为依据。交付仅含项目图形、对照编号、页码与校验摘要。复验用 `REFERENCE_ZIP` 和 `STANDARDS_DIR` 指向本地资料，勿把原件、索引或裁剪图放进仓库。检查图形时先看实际导出的 `symbol_reference`，不能用类型级历史记录代替发布审批。

## HDL 交接

[思源](evidence/hdl/siyuan-release/README.md)与 [DSH](evidence/hdl/dsh-release/README.md)下载件证明的是相同文件和各自的保存对象。交接时应同时核对附件或修订。[DSH 原生 Windows](evidence/hdl/dsh-native/README.md)另在私有桌面复核同一份图稿。启动夹具拦截系统协议注册。未测默认入口、系统安装、插件升级或模型登录。[思源 Windows](evidence/hdl/siyuan-native/README.md)仅完成离线文件核对。

[工作台](HDL-WEB.md)支持标量组合逻辑。普通 Web 和 DSH 交接图稿时另附 `interface.json`，需要定位原始 HDL 时还应保留源码及 CLI 导出的 `origins.json`。工程更改后重提取并重新验证。DSH 应使用带[层次与时序核验面板的下游插件](evidence/hdl/dsh-plugin/README.md)，按[文档桥测试](evidence/hdl/hosts.md)复核单图授权与修订。思源的 JSON 和 SVG 需作为同一版本的附件保留。新版附件可携带经电气 IR 摘要绑定的接口。两端实测记录和[宿主产物的独立规约验收](evidence/hdl/host-proof/README.md)分开交付。交接新修订时须按新版本重算[核验记录](evidence/hdl/verification/README.md)，同步保存对应样式的导出及参考文件。交接证明时附上原始参考、导出及 `.proof.json`，按[证明命令](evidence/hdl/frontend/README.md)重放，并核对实际图稿和证明范围。[层次与时序](evidence/hdl/design/README.md)另附原文、顶层、参数、实际 IR 和 `.design.json`，用 `node scripts/hdl-design.mjs --check FILE.design.json` 核验。当前证书为 `hdl-design/3`，附带时序或展开 JSON 原文核验。时序设计有实例表或图稿时，另核对[原文和引脚轨迹](evidence/hdl/artifact-json/README.md)。离线回执无法确认服务端最新修订或思源笔记当前附件。大图按[逐输出记录](evidence/hdl/scaled/README.md)交接，部分证明须保留所有未完成端口。[十六位工作台](evidence/hdl/design/README.md)的四组回执共用模块表。重放会按回执选择共享或独立流程，旧模块摘要不匹配时请在原提交重放。`hdl-cones/1` 按已保存的模块摘要选择对应检查器。开发验证工具不随应用分发，复核命令见[Linux 作业](evidence/hdl/ci.md)。
