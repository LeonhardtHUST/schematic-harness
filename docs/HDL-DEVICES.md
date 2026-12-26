# 从数字芯片引脚提取 Logic IR

[提取入口](../packages/logic-devices/index.js)从原理图的 `terminals` 读取信号连接，按型号校验 `package_units`，再把每个物理单元映射到一个[逻辑节点](../spec/logic-ir/README.md)。端口、供电及闲置单元由调用方明确声明，见[全加器接口](evidence/hdl/adder/interface.json)。

## 调用约定

在仓库根目录执行以下模块代码，可从真实样例计算一组输入。

```js
import { readFileSync } from 'node:fs';
import { checkPackage } from './packages/logic-devices/index.js';
import { evaluateLogic } from './packages/logic/index.js';

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const { logic, origins } = checkPackage(
  read('docs/evidence/multistage/adder/input.ir.json'),
  read('docs/evidence/hdl/adder/interface.json'),
);
console.log(evaluateLogic(logic, { A: 1, B: 0, CIN: 1 })); // { SUM: 0, COUT: 1 }
console.log(origins['U3.A'].pins.Y); // '3'
```

- `module` 指定模块名，`inputs` 与 `outputs` 列出端口同名网络，`ground` 和 `power` 分别声明逻辑 0 和 1 的供电网络。这些网络必须互不重复。纯抽象门图允许省略没有接入任何门的电源网络。单元 ID 采用位号加字母，如 `U3.A`。作为门输入使用的供电网络在 Logic IR 中以原名创建常量节点。端口和节点共享名称空间。
- `extractLogic(ir, contract)` 保留所有门，包括闲置单元。它校验网络声明与观察的一致性、单元引脚、供电和全图驱动关系。图像来源需要 verified 或 author-confirmed 状态。未决交叉点、待确认项和未观察引脚会阻止提取。保留已决交点记录时，目标、决议与用户确认必须匹配。由共享协议校验当前会话签发的复核记录。结果包含按拓扑排序的 `logic` 和按节点 ID 查找的 `origins`。门的来源记录位号、型号、单元、角色到实脚的映射、按 A/B 排列的输入网络和输出网络。常量只记录网络名。
- `checkPackage(ir, contract)` 在上述检查基础上按 `unused` 列表逐项核对闲置接线，成功时返回相同的两项结果。当前接口约定所有无扇出且未接输出端口的单元都要列入 `unused`，各输入必须接地，输出必须单独成网。该接地规则来自样例约定。导出应使用此入口，诊断功能与接线差异时可单独调用 `extractLogic`。

## 已核对的 PDIP-14 型号

[引脚库](../packages/logic-devices/sn74hc.js)采用 TI 数据手册第 3 页 N 封装引脚表，全部型号 7 脚接地，14 脚接正电源。下表按单元 A 起顺序列出输入和输出脚号。型号与 `logic_basic.<操作>` 类型必须同时匹配。

| TI 数据手册及版本                                               | 操作 | 单元引脚（A/B/Y，反相器为 A/Y）  |
| --------------------------------------------------------------- | ---- | -------------------------------- |
| [SN74HC00N · H](https://www.ti.com/lit/ds/symlink/sn74hc00.pdf) | nand | 1/2/3，4/5/6，9/10/8，12/13/11   |
| [SN74HC02N · G](https://www.ti.com/lit/ds/symlink/sn74hc02.pdf) | nor  | 2/3/1，5/6/4，8/9/10，11/12/13   |
| [SN74HC04N · H](https://www.ti.com/lit/ds/symlink/sn74hc04.pdf) | not  | 1/2，3/4，5/6，9/8，11/10，13/12 |
| [SN74HC08N · J](https://www.ti.com/lit/ds/symlink/sn74hc08.pdf) | and  | 同 SN74HC00N                     |
| [SN74HC32N · F](https://www.ti.com/lit/ds/symlink/sn74hc32.pdf) | or   | 同 SN74HC00N                     |
| [SN74HC86N · F](https://www.ti.com/lit/ds/symlink/sn74hc86.pdf) | xor  | 同 SN74HC00N                     |

本模块只处理二值组合逻辑与上述封装的接线，不判断电压、延迟或驱动能力。Web 器件栏中的六款芯片模板也从这份引脚库生成。手动添加时，含供电在内的全部 14 个引脚均未连接。裸门另有 AND、OR、NOT、NAND、NOR、XOR 六种模板。

## 验收

运行 `node --test tests/logic-devices`。[测试](../tests/logic-devices/packages.test.js)覆盖六款芯片的各单元、单片四级级联的 32 组输入、全加器八组输入及接线故障。错接测试同时移动观察记录里的引脚，避免把观察冲突误记为功能反例。将 U3.2 接到 NAB 时仅 011 和 101 进位错误。将 U3.4 接到 VCC 时八组输出均正确，封装检查仍会定位到 U3.4。
