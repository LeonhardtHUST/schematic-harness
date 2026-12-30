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
