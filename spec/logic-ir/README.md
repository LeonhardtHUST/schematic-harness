# logic-ir/1.0 组合逻辑契约

M0 冻结以下最小语义和全加器端口。M1 新增[交换格式](logic-ir.schema.json)和[校验器与求值器](../../packages/logic/index.js)。现有两份规格保持不变。Lean 原型用两种内部表示做交叉验证，尚未实现本格式的通用读写。

## 数据与校验顺序

1. 顶层含 `ir_version`（固定为 `logic-ir/1.0`）、`module`（非空名称）、`ports` 和 `nodes` 两个数组。端口名和节点 ID 区分大小写，在模块内共用一个命名空间。禁止空白名称、额外字段和隐式端口。至少声明一个输出，允许仅靠常量驱动的电路没有输入。
2. 每个端口含 `name`、`direction`（`input` 或 `output`）和 `width`（整数 1）。输入名可直接作信号引用。每个输出另含唯一的 `source` 引用，输出名不能作为内部驱动源。
3. 每个节点含 `id`、`op` 和有序引用数组 `args`。首批操作为零元 `zero/one`、一元 `not` 和二元 `and/nand/or/nor/xor`。每个节点恰好驱动一个同名信号。允许扇出和重复操作数。检查引用存在、参数数量、单驱动及全图无环，包括未接到输出的节点。不得把悬空输入默认为零。
4. 按拓扑序求值，用布尔非、与、或、异或以及与非、或非的标准二值真值表。输出按名称匹配。器件、节点和端口的序列化顺序不参与等价判断。未知操作和非一位信号超出首期范围。
5. 来源映射单独保存，按节点 ID 关联一个或多个器件、单元、引脚、网络或 HDL 区间。供电与闲置端规则由封装检查负责，不能随逻辑优化删除对应检查。

## 调用与诊断

JSON Schema 只检查字段、方向、位宽和操作数数量。引用关系与环路还须调用校验器。以下三个入口都做完整校验，拒绝非普通数据、稀疏数组和访问器属性，不改写原图。

- `validateLogicIR(ir)` 成功返回原对象。
- `topologicalNodes(ir)` 返回新数组，元素引用原节点。按 ID 的 UTF-16 码元序选取遍历起点，按操作数顺序访问依赖，再加入当前节点。
- `evaluateLogic(ir, inputs)` 要求普通对象包含全部输入且无额外字段。值为数字 0 或 1，返回以输出名为键的数字对象。

失败时抛出 `LogicIRError`，含稳定的 `code`、字段位置 `path` 和诊断文本。例如 `UNKNOWN_REFERENCE` 指向无驱动的操作数，`COMBINATIONAL_CYCLE` 提供环内节点路径。

```js
import { evaluateLogic } from './packages/logic/index.js';

const ir = {
  ir_version: 'logic-ir/1.0',
  module: 'inv',
  ports: [
    { name: 'A', direction: 'input', width: 1 },
    { name: 'Y', direction: 'output', width: 1, source: 'n' },
  ],
  nodes: [{ id: 'n', op: 'not', args: ['A'] }],
};
evaluateLogic(ir, { A: 0 }); // { Y: 1 }
```

运行 `node tests/logic/logic.test.js` 可复核门真值表、4 位加法器 512 组输入、深链排序和坏图诊断。

## 固定样例 nand-full-adder

[输入 IR](../../docs/evidence/multistage/adder/input.ir.json) 的 `components[].terminals` 定义本试验的连接。U1–U3 均为 SN74HC00N，每片按 A/B/Y 读取 1/2/3、4/5/6、9/10/8、12/13/11。7 接 GND，14 接 VCC。U3B–D 六个输入接 GND，输出分别为 NC1–NC3。

| 端口 | 方向 | 位宽 | 约定 |
| --- | --- | --- | --- |
| A、B、CIN | input | 各 1 | 输入向量从左到右，允许全部八种组合 |
| SUM | output | 1 | 三位自然数和除以 2 的余数 |
| COUT | output | 1 | 三位自然数和除以 2 的整数商 |

按 SUM、COUT 排列，000 至 111 的期望输出依次为 00、10、10、01、10、01、01、11。U3.2 改接 NAB 必须命中 011、101。U3.4 改接 VCC 只违反闲置输入规则。[重放记录](../../docs/evidence/hdl/README.md)给出两个阶段的验证证据。
