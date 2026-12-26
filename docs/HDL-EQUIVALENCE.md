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
