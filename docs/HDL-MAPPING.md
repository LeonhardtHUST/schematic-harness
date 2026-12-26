# 从 Logic IR 生成混合门原理图

用同一份 [mixed.v](evidence/hdl/examples/mixed.v) 生成两种工程。第一份展示信号经过哪些门，第二份展示应连接到哪片芯片的哪个引脚。两个目标目录须尚未创建。

```sh
node scripts/hdl-import.mjs docs/evidence/hdl/examples/mixed.v ./mixed-gates gates
node scripts/hdl-import.mjs docs/evidence/hdl/examples/mixed.v ./mixed-packages packages
```

打开 `rebuilt.schematic.json` 可以编辑图纸。保留 `interface.json` 用于重提取和导出。每个目录中的 `comparison.json` 记录输入逻辑与按实际引脚重建的逻辑是否一致。该样例有三个输入，两种映射都应检查八组取值。

## 映射与重提取

[mapLogic](../packages/logic-devices/map-logic.js) 校验单比特组合图并按确定的拓扑顺序分配器件。重排输入的端口或节点数组不会改变结果。两种模式都支持一个信号供多个门使用，也允许同一信号同时输出并驱动后级。

| 模式       | mixed.v 的器件             | 接线规则                                                                                       |
| ---------- | -------------------------- | ---------------------------------------------------------------------------------------------- |
| `gates`    | 6 个抽象门                 | 输入为 A、B，反相器仅有 A。输出为 Y。没有封装或电源引脚。                                      |
| `packages` | 6 片 PDIP-14，共 26 个单元 | 同种门依次填充同一片芯片。7 脚接 GND，14 脚接 VCC。20 个闲置单元的输入接地，输出分别独立成网。 |

NAND、NOR、NOT、AND、OR、XOR 分别使用 SN74HC00N、02N、04N、08N、32N、86N，完整型号与管脚依据见[器件语义](HDL-DEVICES.md)。NOT 每片六个单元，其他每片四个。NOR 和 NOT 使用各自的引脚表。[旧 NAND 映射](HDL-NAND-MAPPING.md)保留仅合并单扇出 AND 和 NOT 的行为。混合映射直接保留这两个门。

```js
import { readFileSync } from 'node:fs';
import { readVerilog } from './packages/hdl/read-verilog.js';
import { mapLogic } from './packages/logic-devices/map-logic.js';
import { checkPackage } from './packages/logic-devices/index.js';
import { compareLogic } from './packages/equivalence/index.js';
import { prepare } from './packages/editor/model.js';
import { renderSchematic } from './packages/render/index.js';

const { logic } = readVerilog(readFileSync('docs/evidence/hdl/examples/mixed.v', 'utf8'));
const { ir, contract } = mapLogic(logic, { mode: 'packages' });
const project = prepare({ ir });
const rebuilt = checkPackage(project.ir, contract);
console.log(compareLogic(logic, rebuilt.logic));
console.log(rebuilt.origins['U1.A']);
console.log(renderSchematic(ir, { layout: project.layout, backend: 'svg' }).svg);
```

`ir.source.logic_units` 关联生成时的器件单元与输入节点 ID。补齐单元对应空数组。导入图的网络更名、接线、断线或器件增删会清空原单元来源映射，并从端子重新生成派生的导线记录。只更新与编辑前端子完全一致的生成记录，保留图片来源、复核历史和有冲突的观察数据。编辑后应重新调用 `checkPackage`，从当前器件、引脚和网络提取 `logic` 与 `origins`。重提取会核对闲置输入接地、闲置输出不被使用以及供电脚接法。输出功能是否仍正确需另行比较。

### 支持边界

- 多位电路要先展开为命名的单比特端口。端口名以 ASCII 字母或下划线起始，后续可包含数字。保留 GND、VCC、`__proto__`、`prototype` 和 `constructor`。内部网络名、闲置输出名与抽象门编号避开已占用端口。
- 常量 0 和 1 可作为门输入。直接透传输入、多个输出共用同一个源、常量直接输出、未使用输入、未使用常量以及输入未全部接地的无扇出门均报错。
- 画布按依赖层次排列抽象门，优先按信号流安排封装。芯片横排无法布通时，布线器会另试错开封装并增加走线通道。专用布局最多处理 48 个元件、10 片芯片和 160 个引脚，找不到路径或超出限制时可能退回通用布局。大图仍需人工检查交叉与标注。
- SVG、CircuiTikZ 和 Schemdraw 使用同一画布几何。导出接口返回 SVG 预览，后两者还返回源码。候选符号未经标准认证。检查范围为二值组合逻辑和指定接线，不含传播延迟、负载、电压与制造可行性。

## 验收

```sh
node --test tests/logic-devices/map-logic.test.js tests/hdl/examples.test.js tests/hdl/roundtrip.test.js
```

[映射测试](../tests/logic-devices/map-logic.test.js)在两种模式下检查六门混合电路、半加器、二选一、四位加法器和 3 到 8 译码器。十份自动布局均检查不同网络的重叠、端点误接、导线穿过元件及重复走线，允许独立导线在中段正交交叉。测试还核对六门混合图和两片芯片驱动一个抽象反相器的三种导出。独立的[样例测试](../tests/hdl/examples.test.js)比较输入输出规格及两种 Verilog 写法，[冻结工程测试](../tests/hdl/roundtrip.test.js)复查旧 NAND 全加器。
