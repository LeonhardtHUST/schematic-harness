# 逻辑交换包

[三片 SN74HC00N 全加器](adder/logical.json)保留 12 个门单元、42 个物理端子和 17 个网络。原件是仓库已有的[数字图稿](../../docs/evidence/multistage/adder/input.ir.json)，由九个 NAND 函数分配到三片器件。引脚分配和未用输入接地是该样例的设计选择。这里没有对原参考图执行图像识别。

## 导出和核对

在仓库根目录运行。导出只写入尚不存在的目录。核对会重新执行工作台的图稿、拓扑、器件引脚表和数字接口检查，再比较完整逻辑投影。

```sh
node scripts/hdl-exchange.mjs docs/evidence/multistage/adder/input.ir.json \
  docs/evidence/hdl/adder/interface.json examples/design-exchange/adder/identity.json adder-copy
node scripts/hdl-exchange.mjs --check adder-copy
node scripts/hdl-exchange.mjs --check examples/design-exchange/adder
```

`BOUND` 只说明本地输入与 `logical.json` 一致。此文件冻结在版本字符串 `"1"`，原始长度 13,068 字节，SHA-256 为 `013f4c45ebaad3d9b0147ce0a7271a1080bc6ed2fa44cd0dc518c25827a92951`，`proofs` 为空。核对失败返回 `UNKNOWN` 和非零退出码。调用方仍须按自己的可信版本核对摘要，防止整包被替换。

验收特定修订时，将独立取得的 `logical.json` 摘要传给 `--expect-sha256`。例如，核对已审三页样例：

```sh
node scripts/hdl-exchange.mjs --check examples/design-exchange/adder-pages \
  --expect-sha256 18b0825d44a2d9abb77383991d0dde641b90fbeb06229ae594ef1c2ea443dccc
```

摘要覆盖文件原始字节。文件或摘要不符时退出码为 2；摘要相符后仍须通过三份输入的重建比对。从待验包本身计算的摘要不能用来确认修订身份。

## 身份和接线

- [格式定义](logical.schema.json)使用 `design-logical/1.0`。原始 `schematic-ir/1.0` 保持不变。[身份表](adder/identity.json)绑定原件和接口的 SHA-256。逻辑文件再用 `file`、`sha256`、`bytes` 绑定三份原始文件。引用均为包根下的普通文件名，摘要按实际字节计算。
- 项目、设计和修订共同确定输入。三项均为 1 至 128 个 ASCII 字符，首字符为字母或数字，其余可包含点、下划线和连字符。原位号与网名可以使用中文。设计 ID 必须等于图稿的 `document_id`。作者分配器件、页面实例和网络的稳定 ID。位号或网名改变时，作者保留原 ID 并更新绑定和修订。程序拒绝缺项、重复、额外绑定和过期输入。单份图稿内位号全局唯一，页面归属取自身份表，不从同名标签推断跨页连接。
- `pkg-3.A` 是门单元，`pkg-3.1` 是物理脚。端子只能属于一个网络，电源脚的 `unitId` 为 `null`。DNP 标记保留全部端子。隐藏只允许显式标记的 7、14 脚，未指定显示方式的端子记为 `unspecified`。
- U3.B、C、D 的 4、5、9、10、12、13 脚接地。6、8、11 脚各占独立网络，意图为 `unusedOutput`。仅凭 `NC` 前缀不能判别空接。U3.A 的 1、2、3 脚仍参与进位计算。

## 适用范围

当前接收原生数字图稿、直接命名的标量端口和[六种组合逻辑器件](../../docs/HDL-DEVICES.md)。需要复核的图像、存在修订状态的草稿、概念门、寄存器和输出别名都不进入此版本。跨页、DNP 和隐藏电源属于测试变体，原件三片均装配在同一页。

Connect 管理 `design-exchange/1.0` 外层清单，核实项目、设计、修订及逻辑文件原始摘要，再处理器件库、封装、一脚多焊盘、核网、写入和回读。仅接收逻辑包时保持 `logical_only`。候选布线、装配后的可用性和实板测量均需独立证据。

## 跨页接线和不装配器件

[三页样例](adder-pages/logical.json)沿用[原件](adder/input.ir.json)的接线和署名，设计 ID 为 `nand-adder-pages`，修订为 `"1"`。[身份表](adder-pages/identity.json)把 U1、U2、U3 分别放在 `sheet-xor`、`sheet-sum`、`sheet-carry`。U1 和 U2 隐藏 7、14 脚，接地和供电记录完整。U3 的 6、8、11 脚各占一个独立网络。

导出时，每个网络必须恰有一条导线记录，带一个已声明的网名，列全该网端子，每脚只出现一次。[图稿](adder-pages/input.ir.json)中，X、NAB、NXC、GND 和 VCC 跨页连接。例如，X 的导线同时列出 U1.11、U2.1 和 U2.4。若拆成两条同名导线，即使标签作用域相同，导出器也会拒绝。样例不含图形坐标。

U2 标为不装配（`dnp`），仍保留全部 14 脚。SUM 和 COUT 都依赖 U2。此包只核对逻辑接线（`logical_only`），不验证省去 U2 后的电路功能。`proofs` 为空，原件的证明不适用于本样例。

```sh
node scripts/hdl-exchange.mjs --check examples/design-exchange/adder-pages
node scripts/hdl-exchange.mjs examples/design-exchange/adder-pages/input.ir.json \
  examples/design-exchange/adder-pages/interface.json examples/design-exchange/adder-pages/identity.json adder-pages-copy
node scripts/hdl-exchange.mjs --check adder-pages-copy
```

## 带证明的全加器

[带证据的投影](adder/logical.verified.json)只改动 `proofs`。同一包中的 `logical.json` 保持冻结。以下命令只处理这一版全加器。使用[固定工具链](../../docs/evidence/hdl/ci.md#环境与复现)，将 `lean`、`iverilog` 和 `vvp` 放入 PATH，设置 `YOSYS`。

```sh
node scripts/hdl-exchange.mjs --prove-adder adder-run
node scripts/hdl-exchange.mjs --replay adder-run
node scripts/hdl-exchange.mjs --replay examples/design-exchange/adder
```

`--replay` 先核实原始输入和端子表，再在空目录中重建证明，最后逐字节核对包内七个固定文件。它只调用仓库中的验收程序。删除目标、伪造状态、改写引脚后重算摘要，或缺少工具，都不能得到 `PROVED`。`--check` 始终只核对基础投影，不能用于验收证明。

| 证据                                                        | 核对的命题和输入                                                                                                                                                                                                                                                                                         | 仍需信任或单独验收的部分                                                                                                                       |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| [全加器回读](adder/full-adder.receipt.json)                 | [12 项目标](../../docs/evidence/hdl/README.md#lean-验收目标)对每组布尔输入证明和位与进位符合自然数加法，三组闲置输入接地，抽取与回读相符。连续赋值、结构级 Verilog 各自仿真和回读。                                                                                                                      | 原件、Logic IR、Yosys 和回读图稿的 JSON 解码与编号。外部工具怎样把 Verilog 变成网表仍需信任。`parseCorrect` 只说明内部指令与表达式的求值一致。 |
| [端子证明](adder/pins.proof.json)                           | [23 项目标](../../formal/lean/physical/PinAudit.lean)含 `Pins.bound`。核对 22 行电气表和候选文本，按引脚重建全部单元。对实际 [assign.v](../../docs/evidence/hdl/adder/assign.v) 和[独立参考](../../docs/evidence/hdl/adder/majority.v)的字节做词法、标量语法与方程检查，证明对任意输入都有解且输出相同。 | 从 Schematic IR 取出电气字段的 [JS 投影](../../packages/hdl/pin-table.js)与器件真值表。此项没有读取结构级文件或证明 PCB 封装。                 |
| [时序图稿](../../docs/evidence/hdl/artifact-json/README.md) | 单独的 `ArtifactProof.correct` 绑定源码、参数、时序 IR、可选实例表和图稿原文。对同时带有图稿的样例，任意初态及有限事件序列的源码历史与端子恢复出的状态机相符。[独立规约](../../docs/evidence/hdl/nested/README.md)再核对指定功能。                                                                       | 时序样例有各自的版本与输入，不能把这些目标计入组合全加器。语义限于明确的单时钟二值子集。                                                       |

包内两份回执分别列出目标和公理依赖。另有一份[独立原件核验](../../docs/evidence/hdl/exchange/README.md)，在 23 项端子审计上增加 5 项。它用同一张电气表重建原始图稿、导线观察、接口、身份表和 `logical.json` 文本，证明参考、实际连续赋值和端子电路的每个二值输入都有解，所有解均满足 `SUM + 2 × COUT = A + B + CIN`。运行 `node formal/lean/exchange/replay.mjs` 可单独重放，不改变任何交换文件。

公理清单只适用于列出的定理。仍需信任数学规约、验收脚本、元程序、文件读取、工具链和 Lean 内核。宿主负责核对字节和摘要。页面归属由作者指定。图形几何、PCB 实现、实际传播延时、电压及模拟行为均需另行验收。

将进位驱动的第二个输入接到错误网络时，两个导出各在 `011` 和 `101` 失败。只改 U3.4 的接地会触发 `unusedGrounded`，全加功能仍成立。只对调 U1.A 的两个输入时，功能保持不变，`extractionExact` 能辨别顺序变化。另有过期回读和把命题改为 `True` 的拒绝对照，详见[测试](../../tests/hdl/adder-receipt.test.js)。
