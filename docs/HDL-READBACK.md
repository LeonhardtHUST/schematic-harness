# 从 Yosys JSON 回读组合逻辑

[readYosys](../packages/hdl/read-yosys.js) 接受已解析的 Yosys 0.72 [write_json](https://yosyshq.readthedocs.io/projects/yosys/en/latest/cmd/index_backends.html#write-json-write-design-to-a-json-file) 对象，返回 `{logic, origins}`。函数只检查数据，不启动 Yosys，也不解析 Verilog 源码。它支持 M3 的网表导入步骤。生成可编辑原理图还需要器件映射和布局。

## 可接受的子集

- 仅一个明确标为 top 的模块，至少一个输出，端口为无符号标量 input 或 output。仅接受默认二进制字符串参数格式。
- 允许 `$and`、`$or`、`$xor`、`$not` 以及 `$_AND_`、`$_NAND_`、`$_OR_`、`$_NOR_`、`$_XOR_`、`$_NOT_`。核对每个引脚的方向、位数和参数。信号编号为不小于 2 的安全整数，二值常量为字符串 `"0"` 或 `"1"`。
- 同一信号可有多个名称或输出。拒绝重复驱动、无驱动网络和组合环，即使它们不影响输出。拒绝 X/Z、向量、额外模块、时序、存储器、未知单元及未建模的属性。位置属性只接受字符串 src，模块另有 top。
- 读入前的综合和优化可能改变结构、丢弃信号或掩盖隐式截断。网表通过检查只能说明当前表示落在上述范围，不能据此确认源语言或原器件封装。Yosys 单元名中的文件位置和 src 均作为数据保留。

## 使用和定位

在仓库根目录，使用已有的全加器网表执行下列模块代码。文件内容先经仓库的重复键检查。其他模块按其自身端口表提供输入。

```js
import { readFileSync } from 'node:fs';
import { parseUniqueJson } from './packages/core/json-text.js';
import { readYosys } from './packages/hdl/read-yosys.js';
import { evaluateLogic } from './packages/logic/index.js';

const json = parseUniqueJson(readFileSync('adder.json', 'utf8'));
const { logic, origins } = readYosys(json);
console.log(evaluateLogic(logic, { A: 1, B: 0, CIN: 1 }));
console.log(origins[origins.COUT.driver]);
```

输出端口通过 `driver` 指向节点或输入端口。其来源保留信号编号、别名与位置。门节点还记录单元名、类型、输入位编号和源码范围。标识符按信号编号生成，遇到端口重名时保留端口拼写。请通过映射追溯来源，不要假设重新综合后信号编号不变。

[定向测试](../tests/hdl/read-yosys.test.js)以独立小网表覆盖门函数、别名、常量和错误输入。运行 `node --test tests/hdl/read-yosys.test.js` 即可，无需外部 HDL 工具。全加器实测见[验证记录](evidence/hdl/README.md)。
