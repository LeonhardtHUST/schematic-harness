# 工作台导入和导出 Verilog

按[根目录说明](../README.md)启动并配对本地工作台。用[半加器](evidence/hdl/examples/half.v)可同时核对两种器件映射和两种导出写法。

1. 在左侧“文本绘图”中选择**导入 Verilog**。点**读取 .v 文件**选择 UTF-8 文件，或粘贴[支持的单模块源码](HDL-FRONTEND.md)。文件上限为 1 MiB。未编辑时，自动参考保留原始 UTF-8 BOM 和 CRLF，摘要与手动选择同一文件一致。编辑后以文本框内容为参考。解析出错时，提示中的行号和列号从 1 开始，输入框选中相应字符。
2. 选择 **SN74HC 芯片**或**裸逻辑门**，点**生成图稿**。半加器分别得到两片芯片或两个门。工作台从实际接线重新提取逻辑，只有[组合逻辑核对](HDL-EQUIVALENCE.md)返回 `PASS` 才载入新图稿。旧图稿有未保存修改时还需确认放弃。新图稿标题取模块名前 120 个字符，接口保留全名，初始状态为未保存。工作台导入沿用 100 个器件和 500 字符标识符的绘图限制，载入前还会核对保存请求大小。
3. 点画布下方的 **Verilog**，检查已填入的端口、电源和闲置单元，点**下载接口**保存 `half.interface.json`。半加器的芯片模式有六个闲置单元，裸门模式没有闲置单元。普通 Web 工程与接口文件分别保存，建议在编辑图稿前下载。
4. 选择连续赋值或结构级逻辑门，点**生成预览**。从“来源”中选择驱动 SUM 的 U1.A 或 G1，输入源码对应的位置为第 2 行第 16 列。点击预览中的源码行也可反查端口或引脚。点**下载 .v**保存当前预览。
5. 重新打开普通 Web 工程后，用**读取接口文件**恢复保存的接口，核对新图稿后再生成预览。也可以为其他图稿[手工填写接口](HDL-EXPORT.md)。

## 层次与时序 HDL

1. 点**层次与时序 HDL**，选择层次组合 Verilog、单模块时序 SV 或多实例时序 SV。读取 UTF-8 文件并填写顶层。多个参数用空格分开，例如 `W=2 MODE=1`。仅填写模块声明过的参数。
2. 导入[两级流水线](evidence/hdl/composition/pipeline.sv)时选择多实例时序 SV，顶层填 `pipeline`，参数填 `W=2`。选择 **SN74HC 芯片**，点**生成并核验**，得到两片 SN74HC74N 和一片 SN74HC86N。**裸门与寄存器芯片**只拆开组合逻辑。绘制时序图要求上升沿和低有效异步复位。其他受支持的单时钟控制可选**仅核验源码与 IR**。要试多层实例，导入 [tower.sv](evidence/hdl/nested/tower.sv)，把顶层改为 `tower`，保留 `W=2`。这张图有四片寄存器和两片异或芯片。
3. 关闭窗口，编辑并保存图稿。重新打开面板，核对源码、参数和映射，点**核验当前图稿**。保存图稿按服务端修订校验，未保存的编辑按草稿核验。工程不保存本次输入源码，请另存原件。
4. **下载 IR**保留生成时的候选，**下载 Lean 证明**保留原始源码、参数、图稿和回执。运行 `node scripts/hdl-design.mjs --check FILE.design.json` 重新展开和证明。见[浏览器下载样本](evidence/hdl/design/README.md)。

**宽位图稿**可用 [capture.sv](evidence/hdl/registers/capture.sv) 复验。选单模块时序 SV，填 `capture` 和 `W=34`，选 **SN74HC 芯片**，点**生成并核验**。[34 位下载件](evidence/hdl/design/capture34-indexed.design.json)有 98 片芯片、69 位状态和 272 门。也可从 [16 位](evidence/hdl/design/capture16-indexed.design.json)开始。四组核验共用一份输入。空闲槽位和可用内存充足时，两个 Lean 进程可同时编译互不依赖的模块。取消后等已启动的进程退出，再清理临时文件并释放槽位。

需要检查更多并行通道时，单模块可选 [toggle.sv](evidence/hdl/nested/toggle.sv)，顶层 `toggle`，参数 `W=128`。多实例时序可选 [duo.sv](evidence/hdl/nested/duo.sv)，顶层 `duo`，参数 `W=64`。两者都选择 **SN74HC 芯片**，各使用 96 片。前者有 128 条一级通道，后者有 64 条两级通道。

**多层图稿**须将所用模块合并到同一份 SV。按顺序拼接 [tower.sv](evidence/hdl/nested/tower.sv)、[rack.sv](evidence/hdl/nested/rack.sv)、[panel.sv](evidence/hdl/nested/panel.sv)，选多实例时序 SV，填 `panel` 和 `W=12`。主通路和辅助通路分别取 12 位和默认的 4 位。工作台下载件证明源码、IR 与图稿的对应关系。要核验外部行为，请另选与样例对应的[独立规约](evidence/hdl/nested/README.md)，例如在仓库根目录运行以下命令。

```sh
vp exec node formal/lean/artifact-json/replay.mjs --workbench-pipeline FILE.design.json panel W=12
```

该入口只接收本轮采用共享索引检查的 `tower`、`rack`、`panel`、`capture` 和 `edge_capture` 工作台证书。顶层和参数必须与下载件相符。程序会重新编译原证明，再核对指定的逐拍行为和端口性质。较早的证书仍可用上述 `--check` 命令重放原有结论。

`source-ir` 覆盖源码与 IR。层次组合图的接线另由映射器核对。`source-ir-pins` 还要求另一组 Lean 目标核对同一份时序 IR 与[图稿引脚](evidence/hdl/sequential-diagram/README.md)。布局、物理延迟和芯片实物均不在命题内。

当前证书为 `hdl-design/3`。它保留第二版的[时序 IR 和参数](evidence/hdl/temporal-json/README.md)或[展开见证与 Logic IR](evidence/hdl/elaboration-json/README.md)原文核验。多实例时序另查实例表，带时序图稿时另查图稿原文。[联合定理](evidence/hdl/artifact-json/README.md)将这几份输入与同一源码的轨迹和引脚对应起来。只核验 IR 时不含引脚结论。CLI 仍按第一版和第二版的原有范围重放旧文件。

时序 IR 仍要求项目导出器的字段顺序。实例表和图稿允许对象成员换序，数组次序有意义。独立重放时核对归档字节，因此同义改写也应重新生成证明。

在思源中，先保存至笔记，再点**核验当前图稿**。已保存附件用 `binding.document.asset` 标记，工作台工程用 `id` 和 `revision` 标记，未保存时按草稿处理。服务只核对收到的附件标识与图稿，离线证书不能证明笔记仍指向同一附件。

在 [DSH 原理图工作台](evidence/hdl/dsh-plugin/README.md)中，先用单图邀请码授权会话并读取图稿。读取会替换面板中的 IR，有未保存的修改时请先取消并另存。展开**层次与时序 HDL**，填入同一份源码、顶层、参数和器件选项，点**核验当前修订**。这个入口核对已保存的图稿。取消会使迟到的结果失效，正在执行的 Lean 检查可能继续到本组结束。

工作台和 DSH 面板检查当前输入、修订与关键证明目标。要复核全部目标、模块摘要和公理依赖，请下载证明后用上面的命令重放。

## 核验导出和定位反例

预览下方同时显示图稿与导出回读的穷举结果，以及导出字节是否匹配 Lean 归档。导入源码时，工作台自动将本次输入作为参考。重开工程后也可点**选择参考 .v**，载入不超过 1 MiB 的 UTF-8 标量文件，再点**生成预览**。两份电路按导出端口名比较。接口不匹配记 UNSUPPORTED，超出预算记 UNKNOWN。没有参考文件时不显示这项比较。

**下载核验记录**可保存 JSON，含导出、参考、IR、接口的摘要以及工程修订或思源附件标识。更改写法、接口、参考或图稿后须重新生成。工程修订通知断开时会清除旧回执，重连自动核对最新版本。打开思源历史时按当前查看的附件识别版本，未保存修改单列为草稿。思源外部更改在重新打开或保存冲突时发现。

发生差异时，面板列出首组反例输入、参考输出和实际输出。点**导出第 … 行**选中驱动表达式，点**定位引脚**关闭对话框并圈出对应引脚。两张同名门图只有一个操作数不同时，面板还可指出不一致的输入脚。高亮不写入工程或 SVG。

[归档匹配](evidence/hdl/verification/README.md)只表示当前导出与已审文件相同。生成预览后，服务还会自动用本机 Lean 4.8.0 检查当前文件。无需预先把电路放入归档。完成后点**下载 Lean 证明包**，用 `node scripts/hdl-prove.mjs --check FILE.proof.json` 重放。参见[实测和工具限制](evidence/hdl/frontend/README.md)。

| 显示                              | 可以据此判断的内容                                       |
| --------------------------------- | -------------------------------------------------------- |
| `PROVED diagram-export-reference` | 证明覆盖当前图稿提取的门图、导出文件和选中的参考         |
| `PROVED diagram-export`           | 仅覆盖图稿与导出。参考不符时仍显示 FAIL 和反例           |
| `PARTIAL`                         | 已核验列出的输出。其余端口仍为 UNKNOWN，不能判定整图等价 |
| `UNKNOWN` 或 `UNAVAILABLE`        | 没有获得本次证明。可查看已完成的回读、参考比较和归档结果 |

输入超过 16 个或逻辑节点达到 24 个时，标量预览改走[逐输出核验](evidence/hdl/scaled/README.md)。重放某个输出可用 `node scripts/hdl-prove-cones.mjs --check FILE.proof.json --output Y11`。带 `ConePins.correct` 的回执还检查图稿端子表。若只有部分输出通过，保留已证部分，失败或超时输出不能计入全图等价。较小图稿的新版证明还含[端子表和 JSON 原文](evidence/hdl/physical/README.md)，以 `Pins.bound` 为准。

对有独立规约的大图，即使无法穷举整图，工作台也会尝试为尚未证明的输出寻找反例。浏览器会从当前图稿重新提取端子和门图，对照实际导出原文生成行号，再用完整输入重算图稿、导出和参考的值。例如[96 输入活动检测器](evidence/hdl/scaled/busy96.fault.proof.json)在 `X95=1` 且其余输入均为 0 时，`idle` 的导出值为 0，错规约为 1。可定位到 `G96.Y`，另一个输出仍有证明。[96 输入奇偶校验器](evidence/hdl/scaled/performance-parity.md)还能对照不同分组顺序的异或树。反例属于仿真诊断。浏览器核对回执清单与输入摘要，完整的模块字节和定理检查由本地重放完成。

Reader 图稿须先解决各个交点，再对完整接线填写复核说明。单独更改状态或复制旧会话记录无法授权导出。实测见[半加器复核](evidence/hdl/reader/README.md)。

设置 `SCHEMATIC_LEAN` 指向本地可执行文件，留空可关闭，未设置时查找 PATH。工具只在服务端运行。单图授权只能核验保存的当前版本。图稿或参考变化会清空证明和下载按钮。下载的证书含对应文件原文。

## 会话和验证边界

- 更改导入源码或映射模式、取消对话框、切换图稿都会让尚未完成的旧导入失效。无法解析、无法映射、比较结果未知或取消放弃修改时，原图稿保留。
- [思源插件](evidence/hdl/siyuan/README.md)会在保存前重新验证非空接口，并将接口文本与其绑定电气 IR 的摘要写入工程附件。只调布局可以保留接口。打开时摘要匹配才恢复接口文本，仍须重新生成预览。旧工程和摘要错配的附件可手动导入接口。
- 修改接口或切换写法立即清空预览并停用 .v 下载。修改过的接口须重新生成预览并通过校验后才能下载。关闭导出对话框会清除预览。改动电气 IR 或切换工程会清除旧接口及导入时的源码位置。
- 原文行列只在本次导入后可用。图稿的 `ir.source.logic_units` 连接器件单元和 Logic IR 节点，位置来自解析结果 `origins`。如需长期保存来源，使用[命令行导入](HDL-FRONTEND.md)。
- 客户端调用 `client.operate('import_verilog', undefined, { source, mode })`，其中 `mode` 为 `packages` 或 `gates`。请求不携带当前工程的 IR。导入、比较和预览均在本地按数据处理，不执行 HDL。普通导入比较只核对映射前后的二值组合逻辑。按图证明另从文件字节检查受支持的标量文法和行为。两者均不涉及物理时序。

## 浏览器复测

设置 `SCHEMATIC_EDITOR_BROWSER` 指向本机 Chromium 可执行文件，然后执行以下命令。未配置路径时，浏览器用例会跳过。

```sh
node --test tests/hdl-ui.test.js
```

[测试](../tests/hdl-ui.test.js)使用临时回环端口，检查两种映射、接口及源码下载、原文定位、窄屏对话框、错误行列、过期响应、未知结果、取消覆盖和工程切换。
