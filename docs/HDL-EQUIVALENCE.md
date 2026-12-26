# 小规模组合逻辑的精确等价比较

[compareLogic](../packages/equivalence/index.js) 接受两个 [Logic IR](../spec/logic-ir/README.md) 对象。它按输入和输出端口的名称与方向对齐，忽略模块名、内部节点名称、结构与声明顺序。每侧校验并排序一次，再用 BigInt 的每一位表示一组输入，并行计算整张真值表。无外部进程或随机抽样。

## 比较原图与 HDL 回读图

在仓库根目录运行以下模块代码。例子使用实际导出文件产生的[归档网表](evidence/hdl/adder/assign.yosys.json)。

```js
import { readFileSync } from 'node:fs';
import { compareLogic } from './packages/equivalence/index.js';
import { checkPackage } from './packages/logic-devices/index.js';
import { readYosys } from './packages/hdl/read-yosys.js';

const read = (file) => JSON.parse(readFileSync('docs/evidence/' + file, 'utf8'));
const ir = read('multistage/adder/input.ir.json');
const left = checkPackage(ir, read('hdl/adder/interface.json')).logic;
const right = readYosys(read('hdl/adder/assign.yosys.json')).logic;
console.log(compareLogic(left, right)); // { status: 'PASS', checked: 8 }
```

## 结果和限制

| status      | 含义                                                                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| PASS        | 全部输出的每一位均相同。checked 为输入组合数，零输入电路也检查一组。                                                                             |
| FAIL        | checked 为按顺序查到首个反例的行号，从 1 起算。counterexample 含 inputs、left、right 和 differentOutputs，分别给出输入、两侧全部输出和差异端口。 |
| UNSUPPORTED | 接口不一致时 reason 为 INTERFACE_MISMATCH，并返回左右端口清单。无效图返回 side、字段 path 和校验错误码 reason。                                  |
| UNKNOWN     | 工作量超限，reason 为 BUDGET_EXCEEDED。与 UNSUPPORTED 一样，checked 为 0。                                                                       |

输入按名称的 UTF-16 码元升序排列，首个输入为高位，二进制从全零递增。把右图的 U3.2 从 NXC 改接 NAB，首个反例是第 4 行 011，COUT 从 1 变成 0。通过差异端口的 source 和[来源记录](HDL-READBACK.md)可继续追踪网表单元。

当前上限为 16 个输入，每个 ports 或 nodes 数组最多 50,000 项。输入组合数乘以输入数、两侧输出总数和两侧节点总数之和不得超过 33,554,432 位。该预算针对真值表，调用端仍需限制原始文件大小。逻辑等价不涵盖封装接线、布局或 HDL 解码的正确性，也不产生 Lean 证明。

运行 `node tests/equivalence/index.test.js` 复核全加器、八类门与标量求值器的交叉测试、端口和环路拒绝、常量电路以及第 65,536 行才出现差异的边界样例。

## 命令行比较与引脚定位

[比较命令](../scripts/hdl-compare.mjs)接收两个 Logic IR 和一个尚未创建的目录。默认只在进程内比较。每个输入文件须为至多 8 MiB 的 UTF-8 JSON 对象，继承仓库 JSON 解析器的重复键、嵌套层数及词元限制。可以附上[导出](HDL-EXPORT.md)或[回读](HDL-READBACK.md)时保存的 origins.json。

```sh
node scripts/hdl-compare.mjs --left-origins a/origins.json --right-origins b/origins.json a/logic.json b/logic.json comparison
```

退出码 0 表示 PASS，1 表示 FAIL，2 表示 UNKNOWN 或 UNSUPPORTED。文件读写、参数和解析错误也会非零退出，自动化调用应检查新目录内的 result.json。目录中保存两份 Logic IR 快照。发现差异时，还会为两侧分别生成采用连续赋值的 left.v 和 right.v。

`locations.left.COUT` 记录左侧 COUT 的驱动信号、输出赋值行及驱动定义行，行号从 1 开始，对应本次生成的 left.v。直接透传时指向输入声明行。附带的 `origin` 可能包含 U3.A 的输入网络和真实引脚，也可能是 Yosys 的单元、位编号和源区间。来源记录由调用者提供，仅辅助定位，不参与逻辑判定。驱动门是排查入口，上游任一连接错误也可能导致该输出变化。

## 超出真值表预算时显式启用 Yosys SAT

```sh
node scripts/hdl-compare.mjs --sat a/logic.json b/logic.json sat-comparison
```

[compareWithSat](../packages/equivalence/sat.js) 默认禁用外部程序。仅在传入 `{ enableSat: true }` 或命令行指定 `--sat`、两图校验成功、接口相同且超出真值表预算时，才会调用开发机上的 Yosys。每个数组的 50,000 项硬上限仍有效。此开发脚本没有接入工作台。请将 YOSYS 环境变量设为可信的 Yosys 0.72 可执行程序，默认从 PATH 查找 yowasp-yosys，安装方法见[工具矩阵](HDL-SUPPORT-MATRIX.md)。

1. 先按端口名排序，在私有临时目录中用固定标识符重建两侧电路并生成比较模块。输入 i0、i1 等与 result.json 中的 inputs 同序。原始标识符、来源路径和用户 HDL 片段均不写入执行文件。
2. 运行固定脚本，检查各输出逐位异或的归约或能否为 1。SAT 求解限时 30 秒，进程限时 60 秒。超时、启动失败、日志不完整、返回状态异常或求解结果矛盾均为 UNKNOWN。
3. Yosys 报告无反例时返回 PASS。找到反例时读取完整的二值 WaveJSON 输入，调用原始 Logic IR 的标量求值器重新计算。仅在输出确有差异时返回 FAIL，无法确认的见证返回 UNKNOWN。
4. 结果含 `method: "yosys-sat"`，checked 仅计经 JS 单独重算的输入组数，PASS 为 0，FAIL 为 1。SAT 可能报告任一有效反例。命令行另存 miter.v、check.ys、yosys.log 以及求解器生成的 witness.json。单独使用 `--sat` 得到的 PASS 依赖发射器和 Yosys。

从仓库根目录独立重放已归档的 FAIL，无需外部程序。

```js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replayWitness } from './packages/equivalence/sat.js';
const load = (name) => JSON.parse(readFileSync('sat-comparison/' + name + '.json', 'utf8'));
const { counterexample } = load('result');
assert.deepEqual(
  replayWitness(load('left.logic'), load('right.logic'), counterexample.inputs),
  counterexample,
);
```

[CLI 与 SAT 测试](../tests/equivalence/sat.test.js)覆盖超时、伪成功、无效见证、文件覆盖保护和差异定位。运行 `SCHEMATIC_YOSYS_TEST=1 node --test --test-concurrency=1 tests/equivalence/` 可同时启用真实工具验收。Linux 上使用 Yosys 0.72（fef57373c）实测 9 项通过。17 输入 AND 链在端口、门和操作数顺序打乱后通过，将末门改成 OR 后仅 Y 有差异，返回的输入已独立重放。

## 独立核对大图等价

```sh
node scripts/hdl-compare.mjs --sat --certificate left.json right.json proof
node formal/lean/certificate/replay.mjs --check proof
```

第一步仅在原比较通过、成功生成[输入覆盖树](evidence/hdl/certificate/README.md)且 JS 检查通过后写出证书。原有反例保留，证书不足或超预算返回 UNKNOWN。第二步由 Lean 独立核对拓扑、每个分支及全部输出，不读取求解器日志作为证明。该命令证明两份解码后的 Logic IR 等价。源文件到门图的证明请用[前端核验](evidence/hdl/frontend/README.md)。

## 向量时序电路

[向量比较器](../spec/sequential-vector/README.md)先检查寄存器对应关系、时钟和复位，再比较每个下一状态输入 D 及外部输出。整图超出穷举预算时，分别追踪每对观察点依赖的输入，取两端并集后枚举。局部反例必须在整图上复现。任一观察点未能完成时，不会给出整图通过的结论。

[八位流水线](evidence/hdl/cones/README.md)有 25 位组合输入，按 32 个观察点分解后只需检查 176 行局部赋值。Lean 独立验证分解方法及该样例两图的时序等价。[漏掉 D 的反例](evidence/hdl/schedule-trace/README.md)说明外部端口在某一拍相同不足以推出后续行为相同。
