# 固定位宽总线、位选和连续切片

[readVector](../packages/hdl/read-vector.js) 将单模块无符号组合逻辑按位展开，再交给[标量前端](HDL-FRONTEND.md)校验。入口需显式选择。默认的 `readVerilog` 和工作台仍会拒绝带范围或位选的源码。

[命名生成循环](evidence/hdl/generate/README.md)通过层次 CLI 展开。[向量状态机](evidence/hdl/state-vector/README.md)通过 `hdl-sequential.mjs --vector` 导入。三者共用从声明左端到右端的[位号表](../packages/logic/packed-bits.js)，单模块组合入口保持原有语法。

## 从总线到图稿再导出

[lanes.v](evidence/hdl/vector/lanes.v) 同时使用降序输入 A、升序输入 B、非零起点的内部线网 T 和升序输出 Y。在仓库根目录执行以下命令，两个输出目录须尚未创建。

```sh
node scripts/hdl-import.mjs docs/evidence/hdl/vector/lanes.v ./lanes-gates gates --vector
node scripts/hdl-export.mjs ./lanes-gates/rebuilt.schematic.json ./lanes-gates/interface.json ./lanes-export --vector-source docs/evidence/hdl/vector/lanes.v
```

- 导入生成可编辑的裸门图稿、标量接口和 [Logic IR](../spec/logic-ir/README.md)，另存 `buses.json`。将 `gates` 换为 `packages` 并使用新目录可生成 SN74HC 芯片图。两种模式都从实际接线重新提取逻辑，与输入的标量 Logic IR 核对 256 组输入。
- 导出时，`--vector-source` 指定作为参照的原始模块。模块名和逻辑须与图稿匹配。若修改了功能，等价检查将阻止使用该参照导出。通过后，`assign.v` 和 `structural.v` 按原端口的声明顺序和位号恢复总线接口。中间线网名和排版可能改变。
- 省略 `--vector-source` 时，[导出器](HDL-EXPORT.md)保留标量端口。原图以及接口文件中的 A_3、B_0 等名称也保持标量形式。

## 位号和源码位置

```js
import { readFileSync } from 'node:fs';
import { readVector } from './packages/hdl/read-vector.js';

const source = readFileSync('docs/evidence/hdl/vector/lanes.v', 'utf8');
const { logic, buses, origins } = readVector(source);
console.log(logic.module, buses.B.bits);
const pos = origins.Y_4.assignment;
console.log(pos.line, source.slice(pos.offset, pos.endOffset));
```

`buses` 按原声明名索引，包含端口和内部线网。`direction` 为 `input`、`output` 或 `wire`。每个 `bits` 项含原位号 `index` 和展开名 `name`。位序始终从声明左端的最高有效位排到右端的最低有效位。

| 声明      | left | right | width | bits 对应的标量名  |
| --------- | ---- | ----- | ----- | ------------------ |
| `[3:0] A` | 3    | 0     | 4     | A_3、A_2、A_1、A_0 |
| `[0:3] B` | 0    | 3     | 4     | B_0、B_1、B_2、B_3 |
| `[7:4] T` | 7    | 4     | 4     | T_7、T_6、T_5、T_4 |
| `[4:7] Y` | 4    | 7     | 4     | Y_4、Y_5、Y_6、Y_7 |

因此 `assign T = A ^ B;` 的最高位是 T_7 = A_3 XOR B_0。第 4 行 `assign Y[4:5] = T[5:4] ^ 2'b10;` 把 T_5 取反送至 Y_4，把 T_4 原值送至 Y_5。两位的 `assignment` 指向同一原始语句，按标量名可再查各自的 `driver`。源码行列和区间沿用[标量定位规则](HDL-FRONTEND.md)。

标量端口保持原名，`left`、`right` 和 `index` 均为 `null`。`[0:0] s` 是单位宽向量，展开为 `s_0`。若已有同名标量，解析直接报告冲突。

## 子集与限制

- ANSI 风格的 `input`、`output` 和独立的 `wire` 声明支持一维固定范围。同组名称继承范围。允许单个位选，连续切片的方向必须与所选信号的声明一致。在不同信号之间赋值时按有效位对齐，允许一边升序、另一边降序。
- 每条 `assign` 驱动一个目标，可以是整条总线、连续切片、位选或标量。右侧支持括号和逐位 `~`、`&`、`^`、`|`。每个操作数须与目标等宽。二进制常量须显式标宽并恰好写足对应数量的 0 或 1。不会自动补零、截断或复制单比特。
- 允许单输入 `not` 和双输入 `and`、`nand`、`or`、`nor`、`xor`，每条语句一个实例。每个引脚只能接标量信号或明确位选，不能直接接整条向量、切片、常量或表达式。
- 拒绝越界、反向切片、重叠驱动、未驱动位、隐式网络、组合环、X/Z、有符号数、算术、拼接、可变索引、条件表达式、过程块、宏和层次实例。每个非输入位必须恰好有一个驱动。解析通过后仍须满足[器件映射](HDL-MAPPING.md)和[比较预算](HDL-EQUIVALENCE.md)。
- 索引使用 0 至 65535 的无前导零十进制数。单个范围最多 256 位，全部声明合计最多 4096 位，展开后至多 64,000 个词元。标识符最多 128 个字符。端口名只允许 ASCII 字母、数字和下划线，不能以数字开头。内部线网允许非首字符的 `$`，例如导出器生成的 `_$expr1`。原文大小、词元和嵌套限制见[标量前端](HDL-FRONTEND.md)。

## 独立复核

用 `node formal/lean/elaboration/replay.mjs --vector FILE.v DIR` 核对原文字节、总线投影、标量表达式与 `DIR/logic.json`。[展开证明](evidence/hdl/elaboration/README.md)也可接收带顶层名和参数的层次模块。[时序向量](evidence/hdl/sv-frontend/README.md)另按事件序列检查状态位序。

[测试](../tests/hdl/vector.test.js)用独立的输入次序和输出公式遍历 256 组输入，覆盖裸门、芯片以及两种标量导出写法。将 T[5:4] 误接成同宽且合法的 T[7:6] 时，仅把 B_3 置 1 即可复现 Y_5 的差异。若将 B 的声明改为降序，同一输入会让 Y_5 和 Y_6 同时出错。

```sh
node --test tests/hdl/vector.test.js tests/hdl/packed.test.js
SCHEMATIC_TEST_HDL=1 node --test tests/hdl/vector.test.js tests/hdl/packed.test.js
```

第二条命令需要本地 Icarus Verilog，调用 `iverilog` 和 `vvp`。它用[手写测试台](evidence/hdl/vector/tb.v)独立连接原始总线和四份实际标量导出，逐行核对各自的 256 组结果。[总线导出测试](../tests/hdl/packed.test.js)另行对照四份还原接口后的文件与原始模块，并检查错误的位号映射和失效的参照源码是否被拒绝。日常导入和导出均不执行源码。这些回归覆盖具体实例，解析器和展开规则仍未经过形式化证明。

## 检查总线展开后的 XOR 替换

```sh
node scripts/hdl-import.mjs docs/evidence/hdl/vector/lanes.v ./lanes-nand gates --vector --lower-xor
node formal/lean/replay-lowering.mjs --check docs/evidence/hdl/vector/lanes.v ./lanes-nand
```

本例的六个 XOR 变为二十四个 NAND，256 组输入的重提取结果一致。[Lean 重放器](evidence/hdl/examples/README.md)核对位号表之后检查实际替换见证，六个目标无公理依赖。该见证的 SHA-256 为 `a0a6543b464a2e34b606e4fd84bab53f9a0d283a86d06334ddea49ad7e9fe804`。证明从展开后的单比特门图开始。
