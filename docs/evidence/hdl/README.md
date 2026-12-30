# 从实际引脚到可编辑工程的全加器验证

[原件与加法定律](exchange/README.md)用同一张电气表核对图稿、显式导线、逻辑交换包和端口算术，列出 28 项目标及 17 项拒绝对照。

扩展验收见[混合门、加法器、选择器、译码器与 XOR 规则证明](examples/README.md)、[同步复位与轨迹证明](clocked/README.md)和[隔离重放作业](ci.md)。

从[原始 Schematic IR](../multistage/adder/input.ir.json)和[接口](adder/interface.json)出发，工作台和命令行共用 `verilog` 操作。两种自动生成的源码均通过独立仿真。Yosys 将每份文件展开为 9 个 AND 和 9 个 NOT，重新分配到三片 SN74HC00N 后得到[可编辑工程](adder/rebuilt.schematic.json)。新内部网络名和原图不同。

| 实际导出                     | Icarus / Yosys eval / JS 回读 | HDL SHA-256                                                        | Yosys JSON SHA-256                                                                            |
| ---------------------------- | ----------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| [连续赋值](adder/assign.v)   | 各 8/8                        | `64cb6d655c6ab08f2dfbf3dc8cfebac8c46c2cb65ed50f1a22aeffb70d5dbab1` | [`865990941c54ad23387396d97dad5ad457dc9aa5474d89154b33ea2f4d5e9283`](adder/assign.yosys.json) |
| [结构级](adder/structural.v) | 各 8/8                        | `95e07027b5c03eb58c8942c9d13231c50234b0752c1369ee9403d3c1f2f4bd1b` | `59c15644b381759058125a5105af6394d0b1237d4f9ba5aa818fb7f32f0401ec`                            |

[回归测试](../../../tests/hdl/roundtrip.test.js)从归档的连续赋值网表重新生成工程。实测 38 条布线、32 个折点、长度 4864，未发现交叉、重叠、误触或器件穿越。三种渲染输出的 SVG 与可编辑工程快照一致，CircuiTikZ 和 Schemdraw 另检查源码生成。此次未执行 TeX 或 Python 绘图源码。M0 [手写对照](yosys/adder.v)和[旧版测试基线](baseline.md)单列。

## 重放方式

在仓库根目录运行。使用 Linux x86_64、Node 26.15.1、[Lean 4.8.0](../../../formal/lean/lean-toolchain)（df668f00e6c0）。第一条只需要仓库依赖和 Lean。第二条另需 [Yosys 0.72](../../HDL-SUPPORT-MATRIX.md) 的 yowasp-yosys 或设置 YOSYS。第三条再加 [Icarus Verilog 12.0](../../HDL-EXPORT.md) 的 iverilog 和 vvp。只在开发环境中对仓库内固定样例运行。

```sh
node formal/lean/replay.mjs
node formal/lean/replay.mjs --yosys
node formal/lean/replay.mjs --full
```

[脚本](../../../formal/lean/replay.mjs)为每次执行新建临时目录，重新导出并记录摘要。开启 HDL 回读时检查生成字节与归档一致。Icarus 和 Yosys 从同一份落盘源码工作，脚本核对摘要。各阶段不复用旧证明缓存。运行结束清理临时副本。需要保留文件时使用[导出说明](../../HDL-EXPORT.md)和[逆向映射](../../HDL-NAND-MAPPING.md)的独立命令。

要取得机器可读回执，使用 `node formal/lean/replay.mjs --full --json`。只有两种导出、回读、12 项目标和 8 项拒绝对照全部通过，才会输出一份 JSON。Icarus 与 Yosys 各自必须返回八组完整的二值输出。多余观测、未知值和错误的输出名会使检查失败。

[逻辑交换包](../../../examples/design-exchange/README.md)另用工作台的标量前端证明实际 `assign.v`、[多数表决参考](adder/majority.v)和全部引脚的电气投影。两份回执绑定同一个 `assign.v`。下列固定网表定理与通用引脚证明分开验收。

## Lean 验收目标

两种输出各重放以下 12 条具名目标，均无公理依赖。表中后七条需要开启 HDL 回读。只验证[固定的接口和数学规约](../../../spec/logic-ir/README.md)，不引入第三方 HDL 库。选型依据见[三个库的兼容性试验](lean-libraries.md)。

| 文件                                               | 定理                                 | 验证对象                                                                                                                      |
| -------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| [Program](../../../formal/lean/Program.lean)       | parseCorrect                         | 对任意长度的已排序 AND/NOT 指令和任意三个布尔输入，解析为表达式再解释与直接执行相同，包含无效引用的失败。由指令列表归纳证明。 |
| [Adder](../../../formal/lean/Adder.lean)           | fullAdder、unusedGrounded            | 源引脚图两位输出分别等于自然数加法的余数和商，三个闲置门的六个操作数均引用地。                                                |
| [Extraction](../../../formal/lean/Extraction.lean) | extractionExact、logicSpec           | 将实际导出的 Logic IR 按单元编号还原，其有序驱动引用与原图一致，推得加法规约。                                                |
| [Readback](../../../formal/lean/Readback.lean)     | equivalent、readbackSpec、parsedSpec | 回读程序与源图的输出等价。直接执行与解析后求值均满足规约。                                                                    |
| [Audit](../../../formal/lean/Audit.lean)           | artifacts、emitted                   | 重新读取三个输入文件，核对闭合数据与已编译对象，并证明回读结果与中间图等价。                                                  |
| Audit                                              | rebuiltExact、roundtripSpec          | 从生成工程重新解码物理引脚，检查本例归一化后的门和输出引用一致，推得重建电路满足规约。                                        |

## 必须命中预期阶段的负例

- 仅修改源端 U3.2 为 NAB，fullAdder 在 011、101 被拒，接地证明仍通过。仅修改 U3.4 为 VCC，接地证明失败而 fullAdder 通过。JS 测试同步修改导线观察记录，Lean 的独立输入只取端子。
- 交换中间图 U1.A 的两个操作数。NAND 功能不变，extractionExact 能检测有序引脚映射已改变。
- 对两种 HDL 的 U3.A 驱动行分别注入同样的进位错误。Icarus、Yosys、JS 和 Lean 均定位 011、101，顺序为 A、B、CIN。错误网表配上旧的正确证明对象时，artifacts 也应失败。
- 将 parsedSpec 的命题替换成 True。名称、编译与无公理检查仍通过，独立 Audit 模块比较未展开的定理类型后拒绝该结果。

## 信任边界

上表的 12 项证明从已解码的数据开始。尚需信任原始规约、器件引脚表、JSON 解码与编号、Yosys 的 Verilog 前端、验收脚本和 Lean 工具链。parseCorrect 只覆盖内部指令到布尔表达式的转换。它没有证明第三方 Verilog 解析器正确。摘要用于绑定本次输入，不能推出语义。Audit 面向受审的仓库代码，不能隔离恶意 Lean 元程序或阻止同时篡改规约和验收器。原图接线由 terminals 决定，几何、实际时延、电压和模拟特性均在这些定理之外。
