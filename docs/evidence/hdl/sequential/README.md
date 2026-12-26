# 两级流水线和三位计数器的 SystemVerilog 往返

[时序 IR](../../../../spec/sequential-ir/README.md)复用现有组合逻辑图，对每个寄存器显式登记 Q、D 和复位值。默认入口支持一个时钟域和多个单比特寄存器。选择 [`--vector`](../state-vector/README.md) 可读写向量寄存器及其原始位号。Web 导入继续使用[标量组合前端](../../../HDL-FRONTEND.md)，时序 CLI 只生成逻辑和源码，不生成寄存器封装图。

## 复现

在仓库根目录运行，输出目录须尚未创建。

```sh
node scripts/hdl-sequential.mjs docs/evidence/hdl/sequential/pipeline.sv ./pipe --trace docs/evidence/hdl/sequential/events.json --lower-xor
node scripts/hdl-sequential.mjs ./pipe/sequential.json ./plain
node scripts/hdl-sequential.mjs docs/evidence/hdl/sequential/counter.sv ./counter
SCHEMATIC_TEST_HDL=1 node --test tests/hdl/sequential.test.js tests/hdl/sequential-cli.test.js
node formal/lean/sequential/replay.mjs
```

[转换命令](../../../../scripts/hdl-sequential.mjs)接收单个 `.sv` 或已校验的 `.json`。输出 `sequential.json`、`emitted.sv`、`readback.json` 和 `comparison.json`。SV 输入另有 `origins.json`。可选 `--trace` 按[事件样例](events.json)计算原图的 `samples.json`。`--lower-xor` 将组合部分的异或替换成四个 NAND，保留 `lowering.json` 见证。原图和回读图都比较全部下一状态与外部输出。比较结果为 FAIL 时退出码为 1，UNKNOWN 或 UNSUPPORTED 为 2。校验失败、预算超限均不创建结果目录。普通转换不执行源码。

[前端及导出器](../../../../packages/hdl/sequential.js)接受显式 `input logic` 和 `output logic` 标量端口、独立的 `logic` 声明、连续赋值和顺序明确的 `always_comb` 阻塞赋值。一个组合块内不能先读后写同一信号。末尾恰有一个 `always_ff`，事件表是时钟沿及可选的异步复位有效沿。`if (rst)` 或 `if (!rst_n)` 分支为所有寄存器提供 `1'b0` 或 `1'b1`，`else` 以非阻塞赋值写回同一组寄存器。每个分支允许一条语句或 `begin … end`。

数据表达式沿用标量逐位运算和三目选择。标识符限 128 个 ASCII 字符。声明顺序和时钟边沿被保留，内部名称及表达式可能改变。默认入口拒绝缺失复位、隐式保持、多个时钟、控制信号驱动数据、X/Z、过程延迟、向量和层次实例。带位宽参数的组合模块使用[另一入口](../hierarchy/README.md)。[早期时序试验](../clocked/README.md)的两个模板仍单独验证。

## 证据与信任边界

| 样例                       | 行为要求                                                                                       | 验证                                                                     |
| -------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| [pipeline.sv](pipeline.sv) | 上升沿采样，低有效异步复位到 (0,1)。使能时第一级采样 d，第二级采样旧的第一级。另有两位异或输出 | 每侧 32 个时钟转移和 16 个沿间复位事件。Lean 对照启用 XOR 替换的实际导出 |
| [counter.sv](counter.sv)   | 下降沿采样，高有效同步清零。使能时按自然数加一并模 8                                           | 每侧 32 个时钟转移。Lean 对照普通导出，独立检查二进制与自然数的状态关系  |

[仿真回归](../../../../tests/hdl/sequential.test.js)用合法时钟和复位到达每个旧状态。Icarus 12.0 分别编译原文、普通导出及 XOR 替换导出，检查旧值、沿间输入变化、有效沿后、反向沿后的观察值。两例合计 768 次观察，全部符合独立规约。异步改为同步或翻转采样沿均在预期时刻暴露。另有[接口及预算回归](../../../../tests/hdl/sequential-cli.test.js)。

[Lean 4.8.0 重放](../../../../formal/lean/sequential/replay.mjs)在全新目录重新生成实际文件、逐项比较导出和见证、编译并审计目标。两组共检查 9 + 4 项，均无公理依赖。含原 XOR 重放也检查的 `Check.matchesRule`。文件摘要、反例和命题名见[本轮回执](report.json)。

- [通用机器](../../../../formal/lean/sequential/Sequential.lean)将逐信号等价提升为同时写入和沿后输出等价，再归纳到任意有限事件序列。在机器、初态和事件相同时，原始门图与四 NAND 替换的轨迹相同，临时线初值任意。
- [流水线](../../../../formal/lean/sequential/Pipeline.lean)把上述规则应用到具体见证，另对源图和实际读回图证明单步及任意有限轨迹。将第二级 D 接到第一级 D，恰有八种转移失败。删除异步复位沿、复用旧文件或把轨迹命题换为 True 分别被解码、文件绑定和类型审计拒绝。
- [计数器](../../../../formal/lean/sequential/Count3.lean)证明不同状态表示间的通用轨迹精化。把高位进位从 c2 错接 c1 后，即使原图和导出同时改变且往返通过，独立模 8 规约仍在旧状态 1 和 5、复位无效且使能时拒绝。

证明从解码后的门指令及检查过的控制和接口开始。SystemVerilog 解析、JSON 解码、信号地址分配与文件生成仍依赖受审的实现。每个具体规约只对应表中所列版本。有限次仿真和按字节绑定分别检查模型偏差和产物身份。

参数化模块可使用[寄存器封装](../registers/README.md)核对控制线和编号引脚。另用[单时钟前端](../sv-frontend/README.md)从原文字节核对实际时序 IR，并证明事件轨迹。
