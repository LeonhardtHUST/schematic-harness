# 从三片全加器原件到加法定律

对[冻结的三片 SN74HC00N](../../../../examples/design-exchange/README.md)，[独立重放](report.json)用同一张 22 行电气表重建图稿、电气接口和逻辑交换文本，再核对每个输入组合的加法结果。原交换包的七个文件保持原样。这份报告单独存放，不会给上游投影追加证明或改变 Connect 的 `logical_only` 状态。

## 重放

使用仓库依赖和 [Lean 4.8.0](../../../../formal/lean/lean-toolchain)，在仓库根目录执行下列命令。第一条重建这一份报告，第二条逐组重放并与归档比较。原包的两种 Verilog 和外部工具另用[七文件重放](../../../../examples/design-exchange/README.md#带证明的全加器)验收。

```sh
node formal/lean/exchange/replay.mjs
node formal/lean/check-reports.mjs
```

在 Linux x86_64、Node 26.13.1 上，从空目录重建和运行负例共 183.81 秒，最大单进程常驻内存 1,263,092 KiB。每次调用 Lean 都使用一个工作线程，内存上限 1,536 MiB。28 项审计目标的公理清单均为空。这里包含原有的 23 项端子审计。

## 证据如何相接

| 输入                                                                                                         | 核对内容                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [原件](../../multistage/adder/input.ir.json)、[接口](../adder/interface.json)、[实际导出](../adder/assign.v) | [重放脚本](../../../../formal/lean/exchange/replay.mjs)逐字节核对原件、接口和重新生成的连续赋值文件，固定基础投影与[多数表决参考](../adder/majority.v)的摘要。                                                                              |
| [引脚回执](../../../../examples/design-exchange/adder/pins.proof.json)                                       | [Pins.bound](../../../../formal/lean/physical/PinProof.lean)核对电气表和候选文本，按器件模型恢复电路。重放重新编译全部端子目标，再比较回执。                                                                                                |
| [逻辑文件](../../../../examples/design-exchange/adder/logical.json)                                          | [Exchange.bound](../../../../formal/lean/exchange/Exchange.lean)按已核对的器件顺序和显式身份重建全部规范文本。包括 3 个封装、12 个单元、42 个端子、17 个网络、两条供电轨和三个独立闲置输出。                                                |
| [身份表](../../../../examples/design-exchange/adder/identity.json)、原图稿和接口                             | [Exchange.Original.bound](../../../../formal/lean/exchange/ExchangeOriginal.lean)从同一张表恢复器件、引脚、供电、网络和显式导线。每个网络的观察记录由实际引脚重算，连同端口顺序和身份表逐字符核对。                                         |
| 编译后的目标和本次原文                                                                                       | [Exchange.binding](../../../../formal/lean/exchange/ExchangeAudit.lean) 和 [Exchange.Original.binding](../../../../formal/lean/exchange/ExchangeOriginalAudit.lean)重新读取输入，检查定理类型。后一项审计还核对下面的加法表达式和解的量词。 |

`Exchange.Original.arithmetic` 要求参考程序确实存在且合法，端子电路能成功提取。对于参考程序、实际连续赋值导出和从端子恢复的电路，**每个二值输入都有解，每个解都满足**

```text
SUM + 2 × COUT = A + B + CIN
```

证明先把参考的异或和多数表决还原成自然数加法，再按输出等价关系分别传递结论。接口列出 `SUM, COUT`，导出列出 `COUT, SUM`。两个模块按端口名比较，图稿自身的接口文本仍要求原顺序。

## 17 项拒绝对照

- 固定电气表，分别改一个原始端子、一处导线观察、输出顺序和装配状态。再把旧编译结果配给改过的身份表。
- 将进位权重改成 3，或用同名的 `True` 定理替换加法命题。
- 单改逻辑投影，依次交换可互换的 NAND 输入、改接进位、改接闲置输入、改写闲置意图、漏脚、重复脚、换网 ID 和换修订。
- 将旧模块配给新逻辑文件，再把投影命题换成 `True`。

[验收脚本](../../../../formal/lean/exchange/replay.mjs)逐项检查 Lean 退出码和预期错误。超时、工具缺失或其他编译失败均不能算作成功拒绝。

## 信任边界

Lean 核对这一份固定格式文本中的电气字段与显式导线。来源 URL、署名和备注从原文取出后按字符串重编码，不能据此断定来源可靠。作者指定的器件、页面与网 ID 属于规约。文件读取、原始字节比较和 SHA-256 计算由宿主负责，Lean 内使用的摘要及长度是常量。

仍需信任 Lean 内核、工具链、元程序、验收代码、所选二值语义和器件模型。这里没有证明通用 JSON 解析器或任意 HDL 前端的正确性。图形几何、器件库与焊盘映射、实物装配、物理时延和模拟特性另行验收。

## 保存后的焊盘回读

[比对脚本](../../../../scripts/hdl-adder-readback.mjs)仅读取指定的 Connect 报告。它从[原图](../../../../examples/design-exchange/adder/input.ir.json)、接口和身份表重新导出 S0，核对 `logical.json` 原文摘要。仅接受三片已装配器件、逐脚命名、每脚恰有一块焊盘的基础变体。每个焊盘要有一条显式的四段 `PAD_NET` 记录，且属主、脚号、焊盘号和网络都要与对应端子一致。

```sh
vp exec node scripts/hdl-adder-readback.mjs "$REPORT" "$REPORT_SHA256" "$INPUT_SHA256"
vp exec node --test tests/hdl/design-exchange-readback.test.js
```

第一个摘要绑定报告原始字节。第二个摘要必须与报告及其 `pinMap.scope` 声明的工程摘要一致，原工程由 Connect 保管并复验。只在本次快照内按焊盘属主分组，固定脚号，枚举三片芯片的六种对应方式。对每种方式比较 42 个端子中的 861 对是否同网，再对唯一吻合的结果检查位号、脚名和网名。没有唯一解或名称不符时退出 2，输入损坏时退出 1。退出 0 只表示端子和名字吻合。任一结果均保留宿主状态，`publishable` 始终为 `false`。

Connect 首次从原厂 Linux 客户端保存的样本中导出 42 条记录。本仓只读该报告，六种方式分别有 0、16、92、92、92、92 对不同。唯一解包含 17 个网络，未发现名称差异。

| 核对项        | 端子                                        |
| ------------- | ------------------------------------------- |
| A、B、CIN     | U1.1/4、U1.2/10、U2.2/10                    |
| SUM、COUT     | U2.11、U3.3                                 |
| VCC、GND      | 每片的 14 和 7 脚。U3.4/5/9/10/12/13 也接地 |
| NC1、NC2、NC3 | U3.6、U3.8、U3.11 各占一个独立网            |

首份报告为 49,385 字节，摘要 `d2f29dac2aa41a35a04233cbf20836b51640de142de8d6073f650974144f0f40`。工程声明摘要 `5045df450947d13863d66c5ff0c86d6bd0310c9d56e73a271b36a2490e9ab569`。比对输出摘要 `af828c5cbb518fca5a05d4688564624122b0b1c6fb075d7b71bebbf3c5c38437`。原理图实例的 `DeviceName` 为空，PCB 为 `SN74HC00N`，三条差异仍在。总状态为 `failed`，脚表为 `review`。该结果不认证跨修订身份、库来源、器件装配、布通性或 DRC。仓库内测试只使用合成记录。

Connect 随后用 449 安装包核实原理图端和 PCB 端的来源及库标题继承。仍用相同的工程摘要，另读报告 `53f7a5774c3e4f49806ba460266a590abec477ad40efd53429907c3819b4ffd6`。本仓复算得到 `6f7a48ba8f0bc1c70e6f45cf6bc07f35f82eb588930d4c5ffe2c90c07f2a2880`。与首份结果逐项比较，只有报告摘要、两项状态和问题数改变。两项状态均为 `passed`，问题数为 0。两次都保留 `publishable=false`。

布线后，工程声明摘要变为 `9716a06955694815399b5a72b057c9df7b0b69b00169f4c69cbeb3686fe9cdeb`。449 报告摘要为 `999663e00b45fbf1f0b1f37d0eeae35322ece5b0ca7725b1cafa94f6aa797184`，复算结果为 `ba6def5275a709bb499f84b55992a5b0e7bf2d0d206dc312ee12874672b37bad`。与布线前的 449 结果相比，只有报告和工程摘要变化。12 个多端网与 5 个单脚网仍可逐一对应。原理图的 5 处 E002 涉及 SUM、COUT 和三个闲置输出。脚表的零差异不解除这些提示，`publishable` 仍为 `false`。本仓未打开工程或独立复跑 DRC。

## 外部对照

Connect 记录的 458 与 449 两版原始报告一致。对方另在重开的隔离样本中逐项核对 42 个焊盘的四段键，用 101 段走线和 10 个过孔的整数端点重建 12 个多端网，另五个单脚网相互独立。这项检查由下游执行，`geometryGate=blocked`。上游回读脚本只比较端子关系，不据此批准成品。

Connect 另用 Icarus、Verilator、Yosys 和 EQY 复验两种实际导出，正常样本在八种输入上吻合。U3.2 错线在 011 和 101 上出错，EQY 给出 101。对方用 Python 和 JS 分别核对了 S0、S1 及[跨页变体](../../../../examples/design-exchange/adder-pages/logical.json)。独立复跑本仓 `bc860cc` 的 28 项目标和 17 组负例得到逐字节一致的[报告](report.json)。[三种 Lean HDL 库](../lean-libraries.md#使用各库工具链的交叉检查)在各自工具链下单独对照。
