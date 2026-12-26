# 从 Verilog-2005 源码提取组合逻辑

[readVerilog](../packages/hdl/read-verilog.js) 直接解析单个标量模块，返回 [Logic IR](../spec/logic-ir/README.md) 与源码位置。它只处理传入的字符串，不读取引用文件，也不启动预处理器、综合器或仿真器。已有 Yosys JSON 时可用[网表回读](HDL-READBACK.md)。

需要命名实例、参数或生成循环时用[层次入口](evidence/hdl/generate/README.md)。单时钟状态机用[时序入口](evidence/hdl/state-vector/README.md)。标量转换后的[门级优化](evidence/hdl/schedule/README.md)可另行生成调度见证并重放。

## 复现半加器

在仓库根目录运行以下命令，查看 [half.v](evidence/hdl/examples/half.v) 中 SUM 的驱动表达式和输入均为 1 时的输出。

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
import { readVerilog } from './packages/hdl/read-verilog.js';
import { evaluateLogic } from './packages/logic/index.js';

const source = readFileSync('docs/evidence/hdl/examples/half.v', 'utf8');
const { logic, origins } = readVerilog(source);
const driver = origins[origins.SUM.driver];
console.log(driver.line, driver.column, source.slice(driver.offset, driver.endOffset));
console.log(evaluateLogic(logic, { A: 1, B: 1 }));
JS
```

SUM 由第 2 行第 16 列的 `A ^ B` 驱动。两输入均为 1 时 SUM 为 0，COUT 为 1。若需可编辑图稿，可以使用[工作台](HDL-WEB.md)，或执行以下命令。每次导入使用一个新目录。

```sh
out="$(mktemp -d)"
node scripts/hdl-import.mjs docs/evidence/hdl/examples/half.v "$out/gates" gates
node scripts/hdl-import.mjs docs/evidence/hdl/examples/half.v "$out/packages" packages
```

[导入脚本](../scripts/hdl-import.mjs)保存 `logic.json`、`origins.json`、`interface.json`、`rebuilt.schematic.json` 和 `comparison.json`。导入成功返回 0。比较结果为 UNKNOWN 或 UNSUPPORTED 时返回 2，拒绝写入新工程。无效输入和转换错误也会非零退出。可选的 [`--lower-xor`](evidence/hdl/examples/README.md)会额外记录变换见证。仅 `PASS` 表示输入 Logic IR 和按生成图稿引脚重建的逻辑在[比较范围](HDL-EQUIVALENCE.md)内等价。这个检查没有验证源码解析器本身。需要独立核对时，可比较外部前端回读的同一份源码。

## 支持范围

| 位置       | 接受的形式                                                                                                                                                           |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 模块及端口 | 单个 `module`，ANSI 标量 `input`、`output`，可跟 `wire`。相邻同向端口可共用方向，至少一个输出。标识符匹配 `[A-Za-z_][A-Za-z0-9_$]*` 并排除 Verilog-2005 关键字。     |
| 网络       | 在引用前声明，可先使用后驱动。支持 `wire a,b;`、`wire a=x,b=y;` 和单个左值的 `assign`。每条非输入网恰好有一个驱动。                                                  |
| 原语       | 每条语句放一个门，可以命名实例。第一个参数为输出。支持单输入 `not` 和双输入 `and`、`nand`、`or`、`nor`、`xor`。                                                      |
| 表达式     | 括号、网络、`1'b0` 和 `1'b1`。按优先级从高到低支持 `~`、`&`、`^`、`\|`、`?:`。连续取反须写为 `~(~a)`。条件表达式右结合，按二值语义展开为反相器、两个与门和一个或门。 |
| 注释       | 支持行注释和块注释。遇到 `translate_off` 或 `translate_on` 标记即拒绝。                                                                                              |

拒绝隐式网络、重复声明、多驱动、输入被驱动、悬空网络和组合环，包括未连接至输出的支路。向量、位选、有符号数、未标位宽的常量、X/Z、三态、算术、过程块、时延、宏、层次实例和多模块源码均超出范围。源码上限为 1,048,576 个 UTF-16 码元和 120,000 个词元。表达式递归深度上限为 128。别名迭代解析，不随链长增加调用栈深度。

解析通过后，[器件映射](../packages/logic-devices/map-logic.js)另行检查端口和连线。裸门和混合芯片允许多个输出共用一个门驱动，使用 [outputAliases](HDL-MAPPING.md) 保留每个观察端。输入直通、常量直出或未使用的输入可以在 Logic IR 中表达，当前两种绘图模式会拒绝。

## 独立复验

`node scripts/hdl-prove.mjs FILE.v NEW.proof.json` 可独立复验标量解析结果，`--diagram FILE.logic.json` 将另一张图纳入证明。重放请用 `node scripts/hdl-prove.mjs --check NEW.proof.json`。普通导入不要求安装 Lean。[证明和预算](evidence/hdl/frontend/README.md)包括语法推导、实际解码图与全部输出的等价性，未验证所有 JS 诊断。

## 源码定位与复核

- `logic.nodes` 采用确定的拓扑顺序。命名线网尽量保留原名，匿名表达式节点使用 `$exprN`。输出端口用 `source` 指向最终驱动。
- `origins` 按端口名或节点 ID 索引。端口位置指向声明中的标识符，输出额外记录 `assignment` 和 `driver`。命名线网的节点位置指向驱动，`declaration` 指向线网声明。驱动区间不包含结尾分号。折叠的线网别名记录在驱动位置的 `aliases` 中。
- `line` 和 `column` 从 1 开始，CRLF 计一次换行。`offset` 和 `endOffset` 是从 0 开始的 UTF-16 半开区间，直接传给 `source.slice`。失败抛出 `VerilogError`，含 `code`、`line`、`column`、`offset` 和消息。
- [回归测试](../tests/hdl/read-verilog.test.js)逐字节复现全加器两种[导出写法](HDL-EXPORT.md)，逐项核对八个输入组合，并篡改进位门的一条输入线。比较器应在 A=0、B=1、CIN=1 时报告 COUT 不一致。任意输入源码重新导出时，端口顺序、排版和中间信号名可能改变。

```sh
node --test tests/hdl/read-verilog.test.js
```
