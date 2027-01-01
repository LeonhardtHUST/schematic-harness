# 迁移验收记录

[多级运放与跨芯片布线](evidence/multistage/README.md)验证了三份裸 IR 的三种输出。复验时运行 tests/multistage.test.js 和实图回读脚本。

[原契约](../spec/delivery-v1.0/acceptance.yaml) 和 [原仓分层证据](https://github.com/LeonhardtHUST/dsh-electronic-schematic/blob/8cfdff3/docs/ACCEPTANCE.md) 继续有效。此处只说明新仓覆盖面，未将历史结论移植成新平台的 PASS。

| 场景    | 本地复验入口与缺口                                                                               |
| ------- | ------------------------------------------------------------------------------------------------ |
| T01–T02 | tests/core、tests/render 的 RLC 与运放夹具。实际渲染器回读待补。                                 |
| T03–T07 | IR 生命周期、证据、交点和服务会话绑定测试。真图、混用图和独立人工复核待补。                      |
| T08–T10 | 共享供电、上拉与 ADC 多域夹具。                                                                  |
| T11–T14 | packages/model-gateway、tests/service.test.js 的模型准入、输出校验和严格预设测试。真实服务待补。 |
| T15     | 仿真门禁、网表和 Runner 协议测试。未自动执行生成物。                                             |
| T16–T17 | DSH 宿主会话与配置仍在原仓验收。                                                                 |
| T18     | RC、反相放大器及 SN74HC00N 三种输出已实测。                                                      |

运行 vp run test。浏览器路径未配置时两类浏览器套件跳过。浏览器中的思源父页面为模拟宿主。

[独立真实宿主验收](evidence/siyuan-3.9.0/README.md)使用思源 3.9.0 Docker 和 Chromium，单独运行，不计入上述模拟测试。

[Windows 原生客户端](evidence/siyuan-windows-3.9.0/README.md)在思源 3.9.0 商店版通过插图、编辑、回退与独立图片阅读。此前 Docker 验收使用白底修改前的版本，两个入口摘要分别见对应报告。

0.2.0 的标注顺序、自动避让与工程回读见 `tests/labels.test.js` 和 `packages/editor/editor.test.js`。浏览器测试覆盖拖动、键盘保存、重新打开、恢复自动标注、窄屏侧栏和思源嵌入。思源插件另测内置字体样式校验。上述两份记录来自旧版插件。[0.2.0 实测](evidence/0.2.0/README.md)补充了思源 Docker 的完整操作、附件回读及 T18 的 RC 对照图。[共用画布的实际输出](evidence/automatic/README.md)检查了五组裸 IR 的 17 条导线路径和 92 个文本元素。RLC 和运放的完整电气回读仍待复验。

## HDL 组合逻辑

[全量测试和绘图基线](evidence/hdl/baseline.md)、[语言与工具矩阵](HDL-SUPPORT-MATRIX.md)及[Lean 全加器重放](evidence/hdl/README.md)独立于原迁移里程碑验收。

[全加器](evidence/hdl/README.md)的两份实际导出文件均完成 Icarus 仿真、Yosys 回读、JS 求值和 Lean 审计。每种写法各通过 12 项无公理依赖的 Lean 目标，包括引脚映射、独立规约、回读和重建。对调有序输入、接错进位、改变闲置端、错用旧证明及改写目标均有定向负例。内部 AND/NOT 指令转换另有通用解析定理。

[浏览器测试](../tests/hdl-ui.test.js)覆盖接口文件、两种预览和下载、引脚来源、窄屏和旧预览失效。[命令行回归](../tests/hdl/export-cli.test.js)拒绝伪造的复核记录、重复 JSON 键和覆盖旧目录。[逆向回归](../tests/hdl/roundtrip.test.js)核对归档网表、布线、渲染、重新导出、精确比较和首个反例。

- [五个组合样例](evidence/hdl/examples/README.md)分别在裸门和物理芯片图上重新提取。Icarus 核对原始及导出文件共 2,700 行，Yosys 回读 20 份导出。两种映射的网络更名、断线、重连和再次导出均有回归。绘图验收见[混合映射](HDL-MAPPING.md)。
- [等价检查](HDL-EQUIVALENCE.md)覆盖预算内穷举及显式启用的 17 输入 SAT 正反例。SAT 返回的反例须用 JS 重新验证。超时和伪结果不能算通过。
- [XOR 替换](evidence/hdl/examples/README.md)通过任意长门列表的通用证明和五个实际见证核对。六条具名目标无公理依赖。负例包括中间线接错、两图同时交换输出、临时线冲突、过期证明和改题。
- [总线样例](HDL-VECTOR.md)按原始输入位序核对 256 种输入，覆盖升降序、位选、同向切片及非零起点。两种映射各导出两份标量及两份总线文件，Icarus 全部逐行通过。总线展开后的六个 XOR 通过独立 Lean 见证检查。
- [带扇出检查的合并](evidence/hdl/fusion/README.md)将五输出电路从十个门缩为八个。共享和直接输出的中间线保持可见。Lean 检查变换前提和实际结果，Icarus 复核原件及导出共 16 行。
- [层次与参数](evidence/hdl/hierarchy/README.md)用两种位宽、两种映射生成四张图。Icarus 核对原文和八份导出共 1,600 行。Lean 核对展开、引脚与文件回读。
- [早期时序模板](evidence/hdl/clocked/README.md)保留六条目标和 372 个上升沿的回归。[独立的 SystemVerilog 入口](evidence/hdl/sequential/README.md)现支持单时钟、多寄存器和同步或异步复位。Lean 验证有限轨迹和 XOR 替换，Icarus 检查流水线、计数器原文与导出共 768 个观察点。
- [跨宿主测试](evidence/hdl/hosts.md)包括模块回归和隔离环境中的真实 [DSH Web](evidence/hdl/dsh/README.md) 与[思源](evidence/hdl/siyuan/README.md)。两种半加器和一份混合门图稿经过保存和冲突检查。[独立规约](evidence/hdl/host-proof/README.md)复核三份输入和六份归档导出。

### 拓扑调度、向量时序与宿主核验

- [组合优化](evidence/hdl/schedule/README.md)在三阶段共交换六次，经过一次融合、一次 XOR 替换和一次无用门删除。Icarus 复核 16 行。Lean 核对 17 项门级目标和 [8 项轨迹目标](evidence/hdl/schedule-trace/README.md)，拒绝抵消的非法交换及遗漏 D。两位状态机由验证模型提供，另测 48 次转移。
- [定界 generate-for](evidence/hdl/generate/README.md)用四种位宽和三种生成写法完成 1,892 行仿真。Lean 核对 15 项，覆盖逐位实例化规律及 W=3 的展开表、两种提取和四份导出。两端同时反接位序仍会被独立规约拒绝。
- [两位及八位向量流水线](evidence/hdl/state-vector/README.md)的六份文件共通过 6,156 个 Icarus 观察点。两位错线文件在 1,024 个观察点中有 320 个偏差，与故障模型一致。两位回执含 10 项目标。[八位证明](evidence/hdl/cones/README.md)另核对 11 项。32 个逻辑锥覆盖全部 D 和外部输出，验证 72 门原图与 96 门实际回读图的任意有限轨迹。
- [三次宿主联调](evidence/hdl/verification/README.md)分别定位到双芯片 U2.2、裸门 G1.Y 和思源 G5.Y。DSH 在插件中保存 r4，独立工作台撤销 r3 的核验记录。思源另用错参考检查导出匹配 Lean 归档时仍能显示比较失败。

### 从原始 HDL 到本次用户证明

| 验收对象                                                                                       | 实测与拒绝结果                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [标量前端](evidence/hdl/frontend/README.md)                                                    | 16 项目标无公理依赖。用未归档输入分别生成结构级裸门与芯片图连续赋值证明。改动源字节、单独篡改候选门、改变参考或弱化命题均拒绝。显式空图和错配的下载证书也被拒绝                   |
| [层次与参数](evidence/hdl/elaboration/README.md)                                               | 22 项目标无公理依赖。检查两臂和独立总线，注入词元、展开、标量与图错误。Icarus 在两种映射、两种分支和三种位宽下检查 840 行                                                         |
| [公共子表达式](evidence/hdl/cse/README.md)和[端口别名](HDL-MAPPING.md)                         | 13 项目标无公理依赖。两个 D 和五个输出保序，六个门缩为三个。跨寄存器误替换及错误参考被拒绝。别名共享一根物理网，在两种映射和两种写法中保持观察端                                  |
| [时序前端](evidence/hdl/sv-frontend/README.md)和[寄存器封装](evidence/hdl/registers/README.md) | 两组分别审计 16、12 项，均无公理依赖。八位实例的两份回执绑定同一原文、参数和 IR，含 17 个状态位、64 个组合门。三种位宽合计 4,869 个 Icarus 采样，另逐个检查 210 个错接端子        |
| [大图等价](evidence/hdl/certificate/README.md)                                                 | 两个 17 输入样例各用 18 个叶覆盖全部 131,072 组输入。Lean 独立核对 7 项目标，均无公理依赖。改变末级门会产生反例，缺少分支不能通过                                                 |
| [真实宿主](evidence/hdl/frontend/README.md#实际宿主)                                           | DSH Web 原生面板和思源内嵌工作台均下载了三方证明。改坏设计或参考后仍报告 FAIL，留下仅覆盖图稿和导出的证明。Windows 原生 Node 与 Edge 连接 WSL 服务，实际下载后独立重放并定位 U4.6 |

八位源文件到轨迹的检查单独运行。默认 CI 检查三份时序文件，另由 JS 复算八位产物摘要，避免将其计作 CI 已重放的宽例。

```sh
node formal/lean/sv-frontend/replay.mjs --check docs/evidence/hdl/registers/capture.sv --vector --param W=8
```

### 6c2d7b7 的端子、规模、时序组合与绘图

| 对象                                                                                               | 实测                                                                                                 | 边界                                                   |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| [标量端子表](evidence/hdl/physical/README.md)                                                      | 23 项无公理依赖，11 个负例。包括未声明供电、错误端子、重复别名、过期文件和多余字段                   | 从图稿提取端子表仍由 JS 执行                           |
| [按输出证明](evidence/hdl/scaled/README.md)                                                        | 128 输入、254 门、3 输出本机一次冷编译 52.29 秒。另一例 24 项通过，Z 记为 UNKNOWN，单独重放 Y11 通过 | 全部输出完成才写入完整性定理。整批内核超时仍为 UNKNOWN |
| [有状态子模块](evidence/hdl/composition/README.md)                                                 | 18 项源码目标与 6 项导出目标无公理依赖。拒绝 12 个负例。Icarus 另测 1,536 次采样                     | 顶层只直接实例化单时钟模块                             |
| [时序原理图](evidence/hdl/sequential-diagram/README.md)                                            | 2 位流水线与 8 位捕获器各审计 13 项，无公理依赖。两种映射拒绝 262 个逐脚错误                         | 信任 JSON 解码与器件模型，未证明延迟                   |
| [工作台](evidence/hdl/design/README.md)与[Windows Electron](evidence/hdl/windows-design/README.md) | 下载、独立重放、修订冲突、修改参数后撤回旧记录                                                       | Electron 使用专用窗口，未启动 DSH 或思源的桌面发行包   |
| [人工复核](evidence/hdl/reader/README.md)                                                          | 独立读图后保留无点交叉的疑问。确认交点后仍不能导出，整图复核后四组输入和 23 项证明通过               | 一张图，使用独立读图代理，未访问生产 OIDC 网关         |
| [符号库](evidence/symbols/README.md)                                                               | 23 个器件、53 种样例，4 个角度共 212 个姿态和 1,344 个可见引脚。两个机械后端都编译并回读实图         | 只核对图形、文字、触点和引脚映射，未授予标准合规标记   |

### ec854c4 的阶段验收

| 范围     | 实际材料与结论                                                                                                                                                                                                                                                                                                                                             |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 解码     | [时序 IR](evidence/hdl/temporal-json/README.md) 14 项，平坦 SV 联合证明 8 项，[展开见证和 Logic IR](evidence/hdl/elaboration-json/README.md) 11 项。重复键、额外字段、错误位宽和过期原文均有负例。要求项目字段顺序                                                                                                                                         |
| 原文联验 | [实例表与图稿](evidence/hdl/artifact-json/README.md)新增 16 项无公理目标和 11 个负例。另验[八位图稿](evidence/hdl/artifact-json/capture8.json)的 17 位状态和 24 片芯片。保留对象成员顺序变化与转义键的正例，拒绝别名重复、交换线网和旧文件复用。                                                                                                           |
| 多层组合 | [tower](evidence/hdl/nested/README.md) 20 项源码和 6 项扁平导出目标均无公理依赖。W 为 1、2、3 时，Icarus 对原始和导出 SV 各采样 672 次。跨层错线在第二拍暴露                                                                                                                                                                                               |
| 大图     | [同机对照](evidence/hdl/scaled/performance.md)两次整图峰值内存均下降 11.1%。47 门的[端子表核验](evidence/hdl/scaled/README.md)实测 24/25 和 25/25。三输出错门例可独立重放 FIRST、THIRD。[真实超时](evidence/hdl/scaled/timeout.json)限制首批输出证明为 100 毫秒，超时后分别重试。另查[两份候选原文](evidence/hdl/scaled-json/README.md)，11 项均无公理依赖 |
| 工作台   | [新版回执](evidence/hdl/design/README.md)核验层次组合、单模块和多实例时序。复核时须匹配参数、实例表、候选 IR 和图稿。旧版不补发解码结论                                                                                                                                                                                                                    |
| 桌面     | [思源](evidence/hdl/siyuan-desktop/README.md)和 [DSH](evidence/hdl/dsh-desktop/README.md)使用同一张六片芯片图，绑定各自的附件或修订。另用[正式插件](evidence/hdl/dsh-plugin/README.md)在隔离配置验收安装、重启、会话切换和取消。DSH 界面以开发模式运行                                                                                                     |
| 符号     | [标准审核](standards-audit/README.md)复核 53 个画布样例、六类标记、24 个编号。[默认画法修正五处](evidence/symbols/revised.png)，四个兼容样例匹配旧图形。30 份独立 IR、两个严格预设、三个后端均拒绝发布                                                                                                                                                     |

### 本轮验收

以 `a277e61` 为基线。大图的四组转换证明核对实现的一致性，独立规约另行核对功能。下列结果仅覆盖列出的电路、输入和宿主环境。

| 项目                                                                      | 实测结果及范围                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [三片全加器](../examples/design-exchange/README.md)                       | 冻结 42 个端子、17 个网络和三组闲置输出。两种真实导出分别核对 12 项回读目标。连续赋值另用端子表与多数表决参考核对 23 项。物理焊盘映射与写入未纳入。                                                                                         |
| [驱动关系](evidence/hdl/artifact-json/README.md#索引版的驱动关系与寄存器) | 固定 16 位输入做交替复测，最大单进程峰值由 1,318,912 降到 693,236 KiB，降幅 47.4%，心跳数减少 93.6%。核验仍比较完整名称，索引冲突、末位错接、跨段重名和旧回执均有负例                                                                       |
| [工作台下载](evidence/hdl/design/README.md)                               | 16 份实际下载均经独立冷重放。5 份单模块各 59 项，11 份多层各 63 项，公理依赖为空。四组之间共享部分目标。覆盖 34 位及 100 片封装的单模块、33 位四级流水线、16 位八级流水线和五层 129 位状态图。超过 100 片拒绝生成图稿                       |
| [独立时序规约](evidence/hdl/nested/README.md)                             | 从下载件核验任意初态和任意有限事件序列的两值行为。单模块另有 9 项目标，多层另有 12 项，包含逐位隔离。跨层旁路、同宽总线互换、复位字错误、历史标志提前一拍四份改图的转换证明均通过，独立规约均给出 `REFUTED`。另在五层图上核验 11 项故障注入 |
| [独立组合规约](evidence/hdl/scaled/README.md)                             | 72、96 门端子图、32 路仲裁及 96 输入活动检测器检查实际输出和端子。活动检测器的错误规约只影响 `idle`，工作台重算反例并定位到 `G96.Y`。两份 256 输入规约覆盖标量 Verilog，未提供物理端子。没有输出获证时 CLI 不写文件                         |
| [大图原文](evidence/hdl/scaled-json/README.md)                            | 254 门样例在相同内存预算下连续三次完整重放通过。四个字段分别核对，最终仍须匹配整份原文，忽略字段和过期文件两类负例均被拒绝                                                                                                                  |
| [图元](standards-audit/README.md)                                         | 23 个器件、53 个样例和六类标记逐项核对，四个朝向共 224 格。212 种器件姿态在两种 SVG 模式下分别检查 1,344 个可见引脚。两种严格预设共 180 次拒绝，严格放行 0 项。另核对 IEEE Classic 画布与实际下载路径                                       |
| [读图](evidence/symbols/README.md)                                        | 半加器沿用用户确认。六门混合图和含三处带点分叉、两处无点交叉的样图均按图模拟复核，保留原始读图疑问。两份导出各通过 23 项 Lean 目标。未调用生产视觉模型，未将模拟答卷计为人工复核                                                            |
| [Windows 客户端](evidence/hdl/hosts.md)                                   | 思源 3.9.1 商店版前端连接同版隔离 WSL 内核，DSH 0.2.2-rc.5 使用离线插件和临时配置。两端在非输入桌面验证保存、重启、核验、下载和冷重放。DSH 原插件的标签碰撞和临时布局对照分别报告                                                           |

### 以 a277e61 为终点的验收

| 项目                                                                                   | 实测结果及范围                                                                                                                                                                              |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [十六位工作台](evidence/hdl/design/README.md)                                          | `capture W=16` 对应 33 位状态、47 片芯片，完成 16 + 13 + 14 + 16 项审计，公理列表为空。从空目录重放通过。改接末位、遗漏任意目标和混用模块摘要都被拒绝。另验共享证明取消、清理和并发位置释放 |
| [长文件和端子表](evidence/hdl/scaled/performance-bytes.md)                             | 72 和 96 门各自的所有输出均通过。19 项审计无公理依赖。另验 47、64 门兼容、六处故障注入、跨块 UTF-8 和单独重放 Y95。两张新图未提供独立规约                                                   |
| [图元审核](standards-audit/README.md)                                                  | 53 个样例、212 种姿态、1,344 个引脚检查，159 个分后端摘要。四页图册和混合门图的 SVG、PDF 均回读通过。两个严格预设共 180 次拒绝，未授予标准认证                                              |
| [半加器](evidence/hdl/reader/README.md)和[混合门图](evidence/symbols/README.md)        | 半加器复用原人工裁定。从新图独立读出六种门和 17 个信号端子，保留无点交叉及三个标准族疑问。按生成图模拟复核，导出、对照原文和 Lean 检查均通过。未调用生产视觉模型                            |
| [DSH](evidence/hdl/dsh-native/README.md)和[思源](evidence/hdl/siyuan-native/README.md) | DSH 发行版临时副本在 Windows 私有桌面重启、切换会话，拒绝错参和过期修订，记录取消断开。`tower W=2` 下载件独立重放通过。思源商店版 3.9.1 核对六个关键文件与插件清单，未启动 GUI              |

### 以 536cba2 为终点的上轮验收

| 项目                                                                                      | 结果与范围                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [时序图稿联合重放](evidence/hdl/artifact-json/README.md)                                  | `capture W=16` 的四份原文、33 位状态、47 片芯片、221 条导线记录和 178 条布线提示。16 项目标和另测的三条引脚定理均无公理依赖。单进程限制 1,536 MiB，实测峰值 1,491,284 KiB。独立重放 444.83 秒，工作台十六位全流程待验                                 |
| [端子表对照](evidence/hdl/scaled/performance-pins.md)                                     | 64 门、128 端口样例从超限到 64 个输出全部通过，19 项审计均无公理依赖。47 门样例四轮均通过 25 个输出，接线检查心跳减少 46.1%，计入索引模块后合计减少 12.9%。另验旧证书、错误端子、同桶不同名及部分结果。72 门探测仍触及递归限制                        |
| [标准审核](standards-audit/README.md)                                                     | 25 份原件与本地参考包匹配，检查 3,424 个图形位置，逐项核对项目引用的 46 个编号或条款。28 个局部吻合样例、20 个封装、4 个兼容变体及 1 个开关状态，四向共 212 种姿态、1,344 个可见引脚。三后端实图和 180 个严格预设拒绝用例通过。原件和包内索引均不分发 |
| [读图复验](evidence/hdl/reader/README.md)                                                 | 原始半加器答卷直接预览。同一会话按原有人工复核记录确认后可导出三个后端，旧会话凭据和未决连接仍被拒绝。工作台快速下载跟随实际预设。生产 Reader 准确率未测                                                                                              |
| [思源](evidence/hdl/siyuan-release/README.md)和 [DSH](evidence/hdl/dsh-release/README.md) | 发行版在 Xvfb 中分别重启、切换图稿、取消请求并下载 `tower W=2` 证明。五份文件摘要及四组证明一致，分别绑定笔记附件与工程修订。DSH 使用 Wine 和离线插件目录。未测试原生 Windows 安装或在线升级                                                          |

### 历史 Linux 联合复测

在 Linux x86_64、Node 26.15.1 中运行。先按[工具环境](evidence/hdl/ci.md)设置 Lean、Icarus、Yosys 路径，DSH 测试仅指定已复核的本地源码目录。浏览器为 Playwright 缓存的 Chromium 构建 1234。浏览器命令串行运行在与 [DSH 测试](evidence/hdl/dsh/README.md)相同的临时网络环境，只有回环和无外网路由的 dummy 接口。

```sh
SCHEMATIC_DSH_REPO="$(cd ../dsh-electronic-schematic && pwd)" \
  SCHEMATIC_TEST_ICARUS=1 SCHEMATIC_TEST_HDL=1 SCHEMATIC_YOSYS_TEST=1 \
  vp exec node --test --test-concurrency=3 tests packages plugins
SCHEMATIC_LEAN='' SCHEMATIC_EDITOR_BROWSER="$HOME/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome" \
  vp exec node --test --test-concurrency=1 tests/browser.test.js packages/editor/browser.test.js tests/hdl-ui.test.js
SCHEMATIC_TEST_PROOF=1 SCHEMATIC_EDITOR_BROWSER="$HOME/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome" \
  vp exec node --test --test-concurrency=1 tests/hdl/user-proof.test.js tests/hdl/sequential-frontend.test.js tests/hdl/design.test.js tests/hdl/reader-review.test.js
vp check
vp run build
```

本轮全量命令列出 1,059 项，1,035 项通过，零失败。按名称对照，24 个条件项均在专项测试中通过。无 Lean 的浏览器组补齐 11 项，读图补齐 5 项，设计证明补齐 5 项，用户证明与前端补齐 3 项。首轮发现菜单分隔符不符合仓库检查，修正后重跑全量通过。多实例时序第一次装载页面超时，待静态模块更新完成后独立复测通过。另在 `SCHEMATIC_TEST_PROOF=1` 下运行 `tests/hdl/design-cancel.test.js`，检查真实 Lean 进程的阶段间取消。

以下为 `536cba2` 的历史对照。

上轮全量命令列出 1,042 项，1,022 项通过，零失败，另有 20 项需要浏览器或 Lean。按测试名称核对，关闭 Lean 的浏览器组通过 14 项，补齐 11 项。开启 Lean 的测试组首轮通过 20 项，单模块时序和多实例流水线的两个浏览器页面在等待证明时崩溃。待大图基准结束后，按顺序复跑两项均通过。该组累计 22 个不同测试通过，补齐其余 9 项。三组的重复用例只计一次。

两份桌面下载件分别独立重放，均为 `PROVED / hdl-design/3 / source-ir-pins`。四组目标数为 20、13、14、16，含共享定理，公理列表均为空。核对标准资料时另测错误参考包和错误的 IEEE 91 异或门页码，校验器均拒绝。

以下为 `ec854c4` 的历史对照。

- [28 组 Lean 重放](evidence/hdl/ci.md)全部通过。前 4 组按各自脚本验收，另 24 组按 JSON 内容与归档逐项比较。大图、候选 JSON 和图稿原文另开一组进程，合并日志后按清单核对，未漏项。
- [128 输入、254 门的对照](evidence/hdl/scaled/performance.md)按 A、B、B、A 排序，整图峰值内存两次均下降 11.1%。另测固定区段的 Lean 心跳计数，下降 26.8%。宿主有并行任务，未据此推算固定加速比。
- [桌面验收](evidence/hdl/hosts.md)保留思源和 DSH 测试插件的第二版记录。下游 `39b9eb2` 通过宿主 CLI 安装，重启后拒绝错图、取消核验、下载 `tower` 的四组证明并拒绝过期修订。逐项核对五份输入摘要、63 个具名目标与模块列表。在新目录独立重放实际下载件，返回 `PROVED`，各组均无公理依赖。桌面与浏览器下载件按各自的文档标识和修订验收。
- 格式、lint、源码包和思源插件构建均通过。用 `dist/SHA256SUMS` 复核两份归档。以上为本地验收，尚无远程 CI 回执。
