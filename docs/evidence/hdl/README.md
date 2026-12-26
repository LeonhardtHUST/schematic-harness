# HDL M0 全加器验证记录

本轮验证[固定规约](../../../spec/logic-ir/README.md)和两个独立解码的候选，使用 Linux x86_64、Node 26.15.1、Lean 4.8.0（df668f00e6c0）与 Yosys 0.72。另见[回归与绘图基线](baseline.md)和[语言支持、工具版本及安装方法](../../HDL-SUPPORT-MATRIX.md)。

## 重放

仓库根目录执行。安装匹配 [lean-toolchain](../../../formal/lean/lean-toolchain) 的 Lean 或使用已有该版本的 elan。无需 Mathlib 或 Lake 构建。仅检查原理图时使用第一条。第二条另需将固定版本的 yowasp-yosys 放入 PATH，或通过 YOSYS 指定程序并按支持矩阵设置 PYTHONPATH 和 XDG_CACHE_HOME。

```sh
node formal/lean/replay.mjs
node formal/lean/replay.mjs --yosys
```

[重放脚本](../../../formal/lean/replay.mjs)在新的临时目录编译，输出文件摘要，核对成功定理的无公理报告以及负例的具体假命题。工具异常、语法错误或无关证明失败不能单独满足反例要求。负例只修改临时副本。Yosys 探针另保留并打印两个临时工作目录以便复查。

## 实测结果

[Adder.lean](../../../formal/lean/Adder.lean) 在展开阶段读取真实 IR，检查芯片型号、单元引脚、供电和驱动，构造 12 条 NAND 指令。[Readback.lean](../../../formal/lean/Readback.lean) 读取[手写 Verilog](yosys/adder.v) 的 Yosys JSON，按拓扑序解释 9 个 AND 与 9 个 NOT。两个求值器均对无效引用返回失败。三个布尔输入逐一分类，在内核中用 decide 检查八组结果。

| 定理 | 结论 | Lean 回执 |
| --- | --- | --- |
| fullAdder | 原图门图的 SUM、COUT 等于自然数加法规约 | 通过，无公理依赖 |
| unusedGrounded | 最后三个 NAND 的六个操作数均引用 GND | 通过，无公理依赖 |
| equivalent | 回读程序和原图门图对每组输入输出一致 | 通过，无公理依赖 |
| readbackSpec | 由 equivalent 和 fullAdder 推出回读程序满足规约 | 通过，无公理依赖 |

- 单改源图 U3.2 为 NAB，fullAdder 恰在 011、101 被拒，unusedGrounded 通过。
- 单改 U3.4 为 VCC，unusedGrounded 被拒，fullAdder 仍通过。
- 保持源图不变，单改 Verilog 的 COUT 操作数。Yosys eval 和 Lean equivalent 均定位到 011、101。两组进位均应为 1，实际为 0。

本次输入 IR 的 SHA-256 为 `32816b0012cbfe4965f82976dbfa46500161ff1967d8db521645b1039219af84`，手写 HDL 为 `ace7c49b1e4126f40fa7a18530f9100ffaf8c58fcb9a0b6984c4d09ce213b01a`。正反网表摘要见[支持矩阵](../../HDL-SUPPORT-MATRIX.md)，联合重放结果一致。

## 信任边界与下一步

本轮从解码后的闭合数据起证。引脚定义、两个 JSON 解码器及其数据引用、Yosys 展开、规约和重放脚本均须信任。未验证图形观察记录、真实芯片电气行为或任意 HDL 源码。源图解码仅支持本样例的单元顺序，回读仅覆盖固定工具生成的单比特 AND/NOT 网表。不能以此接收任意外部网表。

重放使用仓库内受审代码。摘要用于追踪，脚本未实现对不受信任证明提交的独立命题比对。M1 应补通用排序、来源映射和畸形输入测试。M2 须替换手写 HDL，绑定真实导出字节并增加独立仿真。第三方 Lean HDL 库的实装比较、带复位触发器试验、独立验收器和跨平台复测仍待完成。
