# 定界 generate-for 的位序、实例和导出验证

[位掩码样例](stripes.v)把 `A[W:1]`、`B[0:W-1]` 按有效位配对。每次迭代实例化一个 `stripe`，实现 `Y = A | ~B`。当 W 为 3 时，最先生成的 `stripes.lanes[0].u` 连接 `A[3]`、`B[0]` 和 `Y[3]`，最后一个实例连接 `A[1]`、`B[2]` 和 `Y[1]`。

## 从源码生成图稿

在仓库根目录执行，目标目录须尚未创建。沿用[层次化 Verilog 命令](../hierarchy/README.md)，两种映射分别生成可编辑图稿、接口及保留顶层位号的两种扁平导出。第一条使用默认 W=3，第二条覆盖为四位。

```sh
node scripts/hdl-hierarchy.mjs docs/evidence/hdl/generate/stripes.v ./stripes-parts stripes packages
node scripts/hdl-hierarchy.mjs docs/evidence/hdl/generate/stripes.v ./stripes-gates stripes gates --param W=4
```

- `generate.json` 仅在有生成块时输出，按深度优先顺序逐次记录块路径、变量、实际下标 `index`、从零起算的序号 `ordinal`、边界、步长、局部线网和源码范围。递减循环的下标与序号可以不同。
- `instances.json` 中生成作用域及其子模块的 `connections` 按端口标注实际信号、求值后的位选或区间以及原文范围。`selection` 为空表示整个信号，单值表示位选，双值保留切片方向。字面量单独记录。`origins.json` 记录各驱动的生成路径，可经 `pins.json` 与图稿的 `ir.source.logic_units` 追踪物理单元。
- [层次前端](../../../../packages/hdl/read-hierarchy.js)允许模块级或 `generate … endgenerate` 区域开头的 `genvar` 声明，也允许命名循环直接作为模块项以及 `for (genvar i = …)`。每个循环必须使用 `begin : 名称 … end`。初始化值和界限只含十进制数、参数或外围循环的下标及受限加减。条件为同一变量与界限的 `<`、`<=`、`>` 或 `>=` 比较。更新只能是方向一致的 `i = i + 1` 或 `i = i - 1`。
- 块内允许局部 `wire`、连续赋值、标量门、按名连接的模块和嵌套命名循环。子模块按自身参数重新求值。生成块只在展开时存在。导出不重建循环结构。
- 同一作用域的重复标签、遮蔽已声明名称、重用活跃的循环变量、越界选择和方向不符均会被拒绝。当前子集也明确拒绝零次迭代、空块、`++`、`--` 和非单位步长。另可使用[命名条件生成](../elaboration/README.md)。单个设计至多展开 256 个生成块，嵌套至多 32 级，路径最多 512 个字符，另受[实例、词元和位数预算](../hierarchy/README.md)约束。

## 独立复验

```sh
SCHEMATIC_TEST_HDL=1 node --test --test-concurrency=1 tests/hdl/generate.test.js tests/hdl/hierarchy.test.js
node formal/lean/generate/replay.mjs
```

[生成回归](../../../../tests/hdl/generate.test.js)以独立整数运算 `a | ((2**W - 1) - b)` 为规约，核对展开逻辑、图稿电气检查、引脚提取和实际回读。Icarus 12.0 用[测试台](tb.v)分别编译原始参数化源码和四份实际导出。四种位宽合计 1,700 行。另对行内变量、区域声明、隐式生成三种写法各检查 64 行。

| W   | 每份输入组合 | 原文及四份导出的仿真行数 |
| --- | ------------ | ------------------------ |
| 1   | 4            | 20                       |
| 2   | 16           | 80                       |
| 3   | 64           | 320                      |
| 4   | 256          | 1,280                    |

[Lean 重放器](../../../../formal/lean/generate/replay.mjs)在空目录重新生成 W=3 的两张图稿。它逐一读取实际文件，比较两种映射共用的位号表和实例表，从图稿重提取逻辑，分别解析四份导出。[证明](../../../../formal/lean/generate/Stripes.lean)和[独立审计](../../../../formal/lean/generate/AuditStripes.lean)共核对 15 条具名目标，均无公理依赖，结果见[回执](report.json)。

1. 对任意长度 n、起始计数 k，证明展开列表长度为 n，且序号 i 小于 n 时的四元组为 `(k+i, n-i, k+i, n-i)`。各分量依次表示循环下标、X 所接的 A 位、E 所接的 B 位、Z 所驱动的 Y 位。对任意接线列表再验证门函数与布尔规约等价。
2. Lean 从本次生成的文件中直接读取 `generate.json` 和 `instances.json`。逐块核对循环方向、计数、路径和端口名称，再证明实际连接表等于 `unroll 3 0`、长度恰好为 3、每个合法序号均有预期连接。
3. 分别证明展开图、裸门和芯片图的引脚提取结果、四份 HDL 回读图满足同一个独立公式。输入位和内部线网初值任意。审计器核对定理类型、公理清单及重新读取的完整见证。

## 定向故障

- 只把第一项 E 的元数据改为 B 的第 1 位。电路行为仍正确，连接表证明失败。
- 在原文中把 `B[i]` 改为 `B[W-1-i]`，两张图稿及四份导出都通过内部比较。七张解码图的独立行为证明和连接表证明均拒绝。`A=000`、`B=001` 时，正确值 `110` 变为 `011`。
- 只改芯片图导出的 `assign.v`，把 `B[0]` 改接 `B[1]`。仅该文件的行为目标失败，差异为 `Y[3]`。
- 只改源文件注释会使旧证明的文件绑定失效。把索引定理换成 `True` 仍可编译，但独立类型检查拒绝。

任意长度结论适用于上面定义的逐位接线模式。文件和七张图的证明针对 W=3 的固定样例。Verilog 解析、通用层次展开、画图与物理提取尚由交叉测试覆盖。
