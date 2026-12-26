# 用 SN74HC00N 重建 NAND 网络

M3 原型 [mapNand](../packages/logic-devices/map-nand.js) 接收单比特 Logic IR。它能把 NAND 门及可直接合并的 AND、NOT 门分配到 SN74HC00N 封装，并产生带引脚网络和导线观察记录的可编辑 Schematic IR。函数只在内存中处理数据，不会运行 HDL 工具。

## 从网表到画布

在仓库根目录执行，目标目录必须尚未创建。打开其中的 `rebuilt.schematic.json` 可以继续编辑。目录还包含接口文件、网表逻辑及其来源表。

```sh
node scripts/hdl-import.mjs docs/evidence/hdl/adder/assign.yosys.json ./adder-rebuilt
```

[命令行工具](../scripts/hdl-import.mjs)对 [Yosys 0.72 标量网表](HDL-READBACK.md)默认选择 `nand`，对[标量 .v 源码](HDL-FRONTEND.md)默认选择 `packages`。也可以显式传入 `gates` 或 `packages` 进行[混合映射](HDL-MAPPING.md)。复现归档时，将[连续赋值样例](evidence/hdl/adder/assign.v)复制到临时目录命名为 adder.v，在该目录对这份受信源码执行下列命令。文件名和工具版本都会影响网表中的来源记录。

```sh
yowasp-yosys -p 'read_verilog -noautowire adder.v; hierarchy -check -top adder; check -assert; write_json adder.json'
```

## 调用模块

在仓库根目录，使用已有全加器 [Yosys 网表](HDL-READBACK.md)执行以下模块代码。

```js
import { readFileSync } from 'node:fs';
import { parseUniqueJson } from './packages/core/json-text.js';
import { readYosys } from './packages/hdl/read-yosys.js';
import { mapNand } from './packages/logic-devices/map-nand.js';
import { checkPackage } from './packages/logic-devices/index.js';
import { evaluateLogic } from './packages/logic/index.js';
import { prepare } from './packages/editor/model.js';

const { logic, origins } = readYosys(parseUniqueJson(readFileSync('adder.json', 'utf8')));
const { ir, contract } = mapNand(logic);
const project = prepare({ ir });
const rebuilt = checkPackage(project.ir, contract).logic;
console.log(evaluateLogic(rebuilt, { A: 1, B: 0, CIN: 1 }));
console.log(ir.source.logic_units['U3.A'].map((id) => origins[id]));
```

保留 `contract` 供后续[端口和封装检查](HDL-DEVICES.md)。`ir.source.logic_units` 按新单元 ID 记录映射时的逻辑节点 ID。直接 NAND 对应一个节点，合并后的 NAND 对应按 AND、NOT 排列的两个节点，补齐的闲置门对应空数组。原有位号、内部网络名、引脚排列及布局都可能变化。映射关系仅描述生成时刻。

## 支持范围

- 校验全部节点后，按确定的拓扑顺序将每四个门分配到一片芯片。仅当 AND 有且仅有一个使用者且该使用者是 NOT 时才合并。输出端口也计入使用者。
- 7 脚接 GND，14 脚接 VCC。每个闲置门的两个输入接地，输出单独成网。输入图中已有的双输入接地且无扇出的 NAND 可以保留。其他无用逻辑、参与运算的常量和非 NAND 结构会报错。
- 端口名使用 ASCII 字母或下划线开头，后续只含字母、数字和下划线。保留 GND、VCC 及仓库禁止的对象键。未使用的输入、直接透传和多个输出共用同一源暂不支持。内部生成的网络名避开端口名。
- 当前支持模块和命令行调用。不能从门级图恢复原设备的电气参数、原始源码或原有布局。

运行 `node --test tests/logic-devices/map-nand.test.js` 验证单片及三片样例、器件乱序、布局、重提取和不支持的接法。实际全加器从 18 个回读单元合并为 9 个有效门，分配到 3 片芯片，补齐 3 个闲置门。重提取后八组输入均符合自然数加法规约。
