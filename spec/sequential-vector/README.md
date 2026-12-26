# sequential-vector/1.0 向量时序 IR

[两位和八位实例](../../docs/evidence/hdl/state-vector/README.md)说明了从源码、图到首个差异事件的重放方法。向量 IR 由[标量状态机](../sequential-ir/README.md)与端口、寄存器位号表组成。原有 `sequential-ir/1.0` 文件仍然有效。

## 数据和位序

| 字段 | 含义 |
| --- | --- |
| `ir_version` | 固定为 `sequential-vector/1.0` |
| `core` | 完整的 `sequential-ir/1.0`。时钟、复位、组合图、逐位 Q 和 D 保留各自的校验规则 |
| `ports` | 按声明顺序列出全部外部端口，包含标量时钟和复位。按顺序展开必须与 `core.portOrder` 逐项相同 |
| `state` | 所有寄存器组。先按端口顺序列出输出寄存器，再按声明顺序列出内部寄存器。展开第 k 位绑定 `core.registers[k]` |

每组保存 `name`、`direction`、`left`、`right`、`width` 和 `bits`。`direction` 对于端口为 `input` 或 `output`，对于寄存器为 `state`。下标为 0 到 65535 的十进制整数，宽度最多 256 位。标量两端均为 `null`，单元素向量的两个下标相同。每一位有原始下标 `index` 与展开后名称 `name`。标量保持原名，向量在原名后加入下划线和下标。组合逻辑与时序前端共用[展开规则](../../packages/logic/packed-bits.js)。信号从左到右按有效位对齐，首位始终是最高位。

例如 `input logic [4:5] d` 绑定 `d_4`、`d_5`。赋给 `logic [2:1] a` 时，`a[2]` 取 `d[4]`，`a[1]` 取 `d[5]`。内部寄存器 Q 使用位名。输出寄存器第 k 位的 Q 独占 `__reg_k`，输出位必须由该 Q 驱动。源信号名不得以 `__reg_` 开头。D 的局部名在重写时可以改变。

[Schema](sequential-vector.schema.json)通过文件 URI 引用标量状态机，后者继续引用组合逻辑 Schema。依次离线注册这三个 Schema。`validateSequentialVector` 还检查双向绑定、端口方向、顺序、位号、控制隔离、寄存器别名和无环性。CLI 对单文件限制 8 MiB，源码另限 1,048,576 个字符和 120,000 个词元。向量前端的信号声明总计至多 4,096 位，按位展开的赋值至多 64,000 个词元。向量接口和状态表合计最多 4,096 位。

## 模块参数与特化

`readSequential(source, {vector:true, parameters:{W:8}})` 支持单模块头部的 `#(parameter integer W=3, HI=W+1)`。`integer` 可省略，后续声明可再次写 `parameter`。最多 128 个互异参数，不能与信号重名。默认表达式按声明顺序求值，可引用较早参数。范围两端、位选和切片也可用这些常量。每个表达式最多 16 项，按从左到右的加减运算求值，十进制常量、中间值及覆盖值均需在 0 到 65535 内。`'0` 和 `'1` 按赋值目标宽度填充。参数不进入运行时数据通路。

CLI 以 `--vector --param W=8` 指定源模块参数，可重复传不同名称。未知、重复、越界和宽度不符会拒绝。`--against` 端的源码使用其自身默认值。输出 `parameters.json` 记录最终绑定，`sequential-vector/1.0` 和行为级 SV 保留特化后的具体范围。`--registers` 或 `--registers-from` 可额外生成、复核受支持的寄存器封装。示例及限制见[参数化流水线与双触发器](../../docs/evidence/hdl/registers/README.md)。

## 事件、轨迹及比较

[runVectorTrace](../../packages/logic/sequential-vector.js) 接收 `{initial,events}`。`initial` 给定每个寄存器的初态。每项 `{event,inputs}` 需给齐数据输入和复位电平，时钟由事件表示。标量只接受数值 0 或 1。向量包括 `[1:1]`，统一用与声明等宽的二进制字符串。首字符对应左端，保留前导零。样例见[输入事件](../../docs/evidence/hdl/state-vector/events.json)。

- `edge` 先按复位优先级确定所有下一状态。未复位时所有 D 同时读取旧 Q，再一次更新所有寄存器。`assert` 仅用于两个时钟沿间的异步复位有效沿。
- 返回的每项 `{state,outputs}` 都在更新后采样，保持当前事件的数据输入。沿间输入变化、亚稳态和传播延迟须在其他模型中分析。事件数与组合图端口、节点总数的乘积不超过 1,000,000，标量观察数据仍受 8 MiB 预算约束。
- [compareSequentialVectors](../../packages/equivalence/sequential-vector.js) 先核对两端声明和状态映射，随后检查全部 D 和外部输出。整体比较超出预算时，逐个输出回溯左右两端的[组合逻辑锥](../../packages/equivalence/sequential-cones.js)，按两端依赖输入的并集穷举。每个并集最多 16 位，整次回退最多访问 100,000 个线网，两图合计真值列预算为 33,554,432 位。任一限制超出，结果为 UNKNOWN。`method: "output-cones"` 的 `completed` 记录通过的输出数，`checked` 记录各个局部真值表累计检查的行数。
- 局部差异先将未涉及的输入补零，再在两份完整组合图上求值。反馈给调用者的反例必须在全图复现。`differentBits` 按原位号指出下一状态位或输出位。组合图反例可能来自复位不可达的状态。
- 可选的实际轨迹检查从给定初态逐事件回放，`trace.index` 是首个差异的零基下标，`trace.differences` 列出变化的寄存器和输出。有效轨迹反例可证明行为不同。只有有限轨迹相符时，`trace.checked` 记已核对的事件数，不能代替全图验证或消除 UNKNOWN。

`PASS` 表明在相同初态和合法事件下具有相同寄存器值及输出。不同状态编码、多个时钟域、四值逻辑和任意外部 HDL 解析仍需独立验证。
