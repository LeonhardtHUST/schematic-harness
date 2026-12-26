# 层次化 Verilog 的参数展开与逐件证明

[三层样例](nested.v)在一个文件中定义 `nested`、`lane` 和 `mix`。顶层让两个 `lane` 分别处理低 W 位和最高一位。每个 `lane` 把参数 `BITS-1` 传给自己的 `mix`。两条输入总线的下标方向相反。独立规约按有效位对齐，要求 `Y = A & ~B`。

## 从源码到可编辑图稿

在仓库根目录执行以下命令，输出目录须尚未创建。第一条采用默认参数 W=2，第二条通过命名参数把 W 改为 3。

```sh
node scripts/hdl-hierarchy.mjs docs/evidence/hdl/hierarchy/nested.v ./nested-gates nested gates
node scripts/hdl-hierarchy.mjs docs/evidence/hdl/hierarchy/nested.v ./nested-parts nested packages --param W=3
```

[命令行](../../../../scripts/hdl-hierarchy.mjs)只生成和回读数据。它将指定顶层的实例树展开为单个组合电路，生成裸门或混合芯片图，经实际引脚提取后以两种写法重新导出。只有重建图和两个导出的回读结果分别与原展开图等价，才创建输出目录。超过[等价检查预算](../../../HDL-EQUIVALENCE.md)时返回 UNKNOWN，退出码为 2。

- `rebuilt.schematic.json` 保存可编辑的 IR 与布局。可在工作台重开，导出时另载入 `interface.json`。
- `logic.json` 是按位展开的顶层电路。`origins.json` 记录每个驱动节点的实例路径和原始文本区间。`instances.json` 记录每次实例化的位置、参数值、局部信号和展开名。`buses.json` 列出展开名与有效位的对应关系。
- `pins.json` 按图稿中的器件和单元给出物理引脚。通过图稿的 `ir.source.logic_units` 可查到对应的展开节点 ID。初次生成的来源映射只对该版本图稿有效。
- `assign.v` 和 `structural.v` 是固定位宽、保留顶层总线的单模块文件。各自的 `.map.json` 标注生成文件位置。`comparison.json` 保存原展开图与重建图的比较结果。导出不恢复参数声明或模块层次。

[readHierarchy](../../../../packages/hdl/read-hierarchy.js) 的调用示例如下。同一条 XOR 语句的行号相同，可按 `instancePath` 区分高低位实例。

```js
import { readFileSync } from 'node:fs';
import { readHierarchy } from './packages/hdl/read-hierarchy.js';

const source = readFileSync('docs/evidence/hdl/hierarchy/nested.v', 'utf8');
const { logic, instances, origins } = readHierarchy(source, {
  top: 'nested',
  parameters: { W: 3 },
});
console.log(instances.map(({ path, parameters }) => [path, parameters]));
for (const { op, id } of logic.nodes) {
  if (op === 'xor') console.log(id, origins[id].instancePath, origins[id].line);
}
```

## 支持范围

- 显式选择单文件中的一个顶层。允许前向引用模块，按当前实例的参数值展开可达子树。未选模块也须能解析声明和局部引用，只有可达实例执行参数求值、端口匹配和电路检查。
- ANSI 端口、`wire`、连续赋值、六种标量门及[受限总线运算](../../../HDL-VECTOR.md)。局部信号须先声明。命名端口完整连接到整条信号、固定位选或同向切片。输入也可接等宽、逐位写全的二进制常量。拒绝位宽不符、隐式网络、反向切片、悬空驱动、多驱动、组合环及递归实例。
- 头部 `#(parameter ...)` 可带 `integer`。按名覆盖参数，命令行可重复传入不同名称的 `--param`。范围和参数表达式限非负十进制数、已声明参数以及二元加减。默认值可引用前面的参数。表达式至多 16 项，中间结果和终值均限 0 至 65535。数据运算不接受参数常量。
- 每个模块至多 128 个参数。含顶层至多 256 个实例、32 层，路径最长 512 字符。展开后至多 64,000 个词元，向量按位拆分仍受 256 位单信号、4,096 位总量和 64,000 个标量词元限制。子模块的每个端口都占用内部线网。最终制图还须满足[器件映射约束](../../../HDL-MAPPING.md)。
- 当前入口另支持[定界的命名 generate-for](../generate/README.md)和[条件生成](../elaboration/README.md)。暂不支持跨文件引用、宏、位置参数、位置端口、实例数组、跨层信号访问或过程块。工作台的直接源码导入仍按[标量语法](../../../HDL-FRONTEND.md)处理。

## 独立复验

```sh
node --test tests/hdl/hierarchy.test.js
SCHEMATIC_TEST_HDL=1 node --test tests/hdl/hierarchy.test.js
node formal/lean/hierarchy/replay.mjs
```

[回归](../../../../tests/hdl/hierarchy.test.js)从生成目录重新读取图稿、接口和实际导出文件，检查 ERC、端口与源位置。启用外部工具时，Icarus Verilog 12.0 使用[独立测试台](tb.v)编译原始层次源码以及每个参数配置的四份导出。输出按行对照独立的按位掩码规约。

| 顶层参数 | 接口宽度 | 输入组合 | 实际仿真行数 |
| -------- | -------: | -------: | -----------: |
| W=2      |     3 位 |       64 |          320 |
| W=3      |     4 位 |      256 |        1,280 |

[Lean 重放器](../../../../formal/lean/hierarchy/replay.mjs)在空临时目录中重建 W=3 的封装图。[行为证明](../../../../formal/lean/hierarchy/Nested.lean)用固定端口名绑定输入和输出，证明单个位及任意长布尔对列表的恒等式。随后分别证明展开图、引脚重提取图、连续赋值回读图和结构级回读图在任意输入和任意内部初值下输出四个规定位。最高位须为 `A[3] & ~B[0]`，最低位须为 `A[0] & ~B[3]`。

[独立审计](../../../../formal/lean/hierarchy/AuditNested.lean)核对六个行为命题的完整类型，重读含原始文件和四张解码图的见证文本并检查绑定。七个具名目标均无公理依赖。[Linux 上的 Lean 4.8.0 回执](report.json)列出文件摘要和两个反例。

- 交换顶层高位的 X 与 M，所有往返比较仍然通过。只有 B[0] 为 1 时，错误电路将 Y[3] 从 0 变为 1。四张图的行为证明都拒绝这一接线。
- 仅在 `assign.v` 中将最高位 XOR 的 B[0] 改接 B[1]，重新读取该文件。仅连续赋值回读图的行为目标失败。
- 只改原文注释时，旧证明的文本绑定失败。将连续赋值目标改为 `True` 后仍能编译，独立类型检查会拒绝。

另可用已有的 [XOR 替换证明](../examples/README.md)核验刚生成的四位导出。四个 XOR 在 256 组输入上通过重建比较，替换见证通过六项审计。

```sh
node scripts/hdl-import.mjs ./nested-parts/assign.v ./nested-lowered packages --vector --lower-xor
node formal/lean/replay-lowering.mjs --check ./nested-parts/assign.v ./nested-lowered
```

逐件证明从解码后的门图开始。源码解析、参数展开、按引脚提取和文件解码仍由交叉测试覆盖。任意长列表上的恒等式仅说明逐位门函数。通用展开与指定参数下的原文验证见[展开证明](../elaboration/README.md)。
