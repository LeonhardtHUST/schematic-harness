# sequential-ir/1.0 单时钟二值状态机

这个格式给[组合逻辑图](../logic-ir/README.md)指定寄存器边界。状态反馈跨过一次采样事件，单次组合求值仍须全图无环。首个[使用实例](../../docs/evidence/hdl/sequential/README.md)从 SystemVerilog 生成 JSON，随后以 JSON 为输入再次导出。

## 数据契约

| 字段 | 含义 |
| --- | --- |
| `ir_version` | 固定为 `sequential-ir/1.0` |
| `clock` | `name` 为唯一时钟端口。`edge` 取 `posedge` 或 `negedge` |
| `reset` | `name` 为独立复位端口。`kind` 取 `sync` 或 `async`。`active` 是有效电平 0 或 1 |
| `logic` | 完整的 `logic-ir/1.0`，描述从旧状态和数据输入到下一状态及对外输出的组合关系 |
| `registers` | 至少一项。每项 `name` 唯一引用一个逻辑输入 Q，`next` 唯一引用一个逻辑输出 D，`reset` 为该位复位值 |
| `portOrder` | 模块的所有外部端口，按原声明顺序排列，不能遗漏、重复或列入内部 Q/D 端口 |

除 Q 之外的逻辑输入为外部数据，除 D 之外的逻辑输出为可观察输出，至少保留一个。D 端口必须分开命名，允许底层驱动相同。Q 直接对外输出时使用单独的输出别名。时钟和复位不能出现在组合图中。端口顺序约束也适用于按位置连接的外部调用者。

[JSON Schema](sequential-ir.schema.json)联合[组合逻辑 Schema](../logic-ir/logic-ir.schema.json)检查结构。加载时按文件 URI 注册两个 schema，避免网络解析。跨字段一致性、信号引用和无环性由 [validateSequentialIR](../../packages/logic/sequential.js)检查。`sequentialInterface` 返回数据输入、可观察输出与状态名。完整拒绝条件见[校验回归](../../tests/hdl/sequential.test.js)。

`--registers` 或 `--registers-from` 可对上升沿、低有效异步复位的标量或向量 IR 生成、回读[双触发器封装和结构化 SV](../../docs/evidence/hdl/registers/README.md)。仅显式请求该映射时增加器件对控制信号的限制。

## 初态、事件和采样

`runTrace(ir, {initial, events})` 要求显式给出每个 Q 的二值初态。它表示一次实验的前提，不给实际器件指定上电值。事件为 `{event, inputs}`。每次都要给齐数据和复位电平，时钟由事件本身表示。未知值和缺失信号都会报错。

1. `edge` 代表指定采样沿。复位有效时优先写入每一位的复位值。否则用同一份旧状态和输入求出所有 D，再同时更新所有 Q。
2. `assert` 仅用于异步复位有效时，允许在两个时钟沿之间触发。同步复位拒绝此事件。异步释放本身不更新 Q。该抽象记录已发生的事件，不从连续波形推断边沿。调用方须列出所有有效断言。
3. 每次更新后，用新 Q 和保持不变的输入重新求值，记录 `{state, outputs}`。输出反映非阻塞赋值及组合逻辑稳定后的值，没有额外一拍延迟。空序列返回空数组。物理传播时间、建立保持时间、亚稳态和竞争行为不在模型中。

[compareSequentialCuts](../../packages/equivalence/sequential.js)要求边沿、控制名及极性、复位类型、端口顺序、状态名和复位值一致。它按 Q 对齐 D，再对所有状态与数据组合逐位比较 D 和外部输出。`stateDrivers` 给出诊断名。PASS 足以保证相同初态和事件序列的行为一致。FAIL 给出组合差异，该状态可能不可达，不能直接当作从复位可达的外部反例。不同编码或控制接口返回 UNSUPPORTED，超出[穷举预算](../../docs/HDL-EQUIVALENCE.md)返回 UNKNOWN。

一次轨迹的事件数乘逻辑节点及端口总数上限为 1,000,000。按每帧字段名长度及 JSON 开销估算的观察结果上限为 8 Mi 个字符。CLI 另外逐文件核对 8 MiB 字节限制。
