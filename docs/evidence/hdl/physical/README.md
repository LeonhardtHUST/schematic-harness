# 从端子表核对标量 Verilog

[回执](report.json)用 [pair.v](../frontend/pair.v) 映射的封装图、接口、实际导出和原文作输入。Lean 4.8.0 检查 23 个声明，均无公理依赖。复验时在仓库根目录运行以下命令。

```sh
node formal/lean/physical/replay.mjs
node scripts/hdl-prove.mjs --check docs/evidence/hdl/windows-design/scalar.proof.json
```

## 证明内容

1. [投影器](../../../../packages/hdl/pin-table.js)取出模块、供电、输入输出、闲置单元、网络、别名和端口名。每个器件保留身份、信号脚、电源脚、必接脚和单元映射五行。证明包携带这份表和候选门图。
2. [Encoded.lean](../../../../formal/lean/physical/Encoded.lean)从解码值重新拼写两份紧凑 JSON。`Pins.exactText` 把分段匹配与完整字符序列相等联系起来。多余字段、不同的转义或增删空白都会改变核验结果。这里要求项目指定的编码，未实现通用 JSON 解析器的正确性证明。
3. [PinLogic.lean](../../../../formal/lean/physical/PinLogic.lean)独立识别六种逻辑门及 SN74HC00N、02N、04N、08N、32N、86N 六种封装。按脚号和单元角色重建驱动关系，核对电源网声明、闲置输入、唯一驱动、输出别名和端口双射。普通合法端口名必须保持不变。对需要改名的端口，显式映射属于输入规约。
4. [Pins.bound](../../../../formal/lean/physical/PinProof.lean)要求两份 JSON 逐字符对应，实际 HDL 通过[标量前端](../frontend/README.md)验证，且由端子表提取的模块与实际导出等价。[独立审计](../../../../formal/lean/physical/PinAudit.lean)重读文件、核对命题和公理依赖。

[故障注入](../../../../formal/lean/physical/replay.mjs)覆盖输入错接、电源接反、电源网漏声明、脚号过期、别名遮蔽、重复别名、端口重名、闲置输入错接、等值异写、旧表复用和候选 JSON 多余字段，共 11 项。

## 适用范围

图稿完整性检查、从工程提取这些行、器件模型和文件读取仍需信任。工作台根据当前图稿、接口与导出端口重新计算表，独立重放只核对包内材料。端子证明适用于工作台生成且含 `physical` 和 `Pins.bound` 的标量记录。旧标量证书、[按输出证明](../scaled/README.md)及仅传入 Logic IR 的命令行证明没有这项保证。
