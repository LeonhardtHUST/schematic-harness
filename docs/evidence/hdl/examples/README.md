# 五个组合电路的往返和 XOR 替换证明

[输入前端](../../../HDL-FRONTEND.md)将五份手写 Verilog 转为标量 Logic IR。每份分别生成[裸门和芯片图](../../../HDL-MAPPING.md)，检查 ERC 和实际引脚，从两张图各导出连续赋值和结构级 Verilog。测试从文件重新读取二十份导出结果。四位加法器的每一位都有独立端口，最低位标为 0。

| 输入                   | 独立规格                                                        | 输入组合数 | 可选替换的 XOR 数 |
| ---------------------- | --------------------------------------------------------------- | ---------: | ----------------: |
| [half.v](half.v)       | SUM、COUT 为两数之和的低位和高位                                |          4 |                 1 |
| [mux.v](mux.v)         | S 为 1 取 D1，否则取 D0                                         |          8 |                 0 |
| [mixed.v](mixed.v)     | AND、OR、NOT、NAND、NOR、XOR 混合电路，按冻结的八行双输出表比较 |          8 |                 1 |
| [decode3.v](decode3.v) | 输入索引对应的唯一输出位为 1                                    |          8 |                 0 |
| [add4.v](add4.v)       | 低四位加高四位再加进位，检查全部五位结果                        |        512 |                 8 |

五个样例合计 540 种输入。Linux x86_64 上，Icarus Verilog 12.0 对 5 份原始和 20 份实际导出文件共比较 2,700 行，全部符合规格。Yosys 0.72 在每次读入前清除上一个设计，回读 20 份导出均与原图等价。外部测试只编译仓库固定样例和测试生成的文件。

```sh
node --test tests/hdl/examples.test.js tests/hdl/edit.test.js tests/logic-devices/map-logic.test.js
SCHEMATIC_TEST_HDL=1 node --test tests/hdl/examples.test.js
```

[独立规格与仿真台](../../../../tests/hdl/examples.test.js)通过名称接线，JS 标量求值结果和 Icarus 的输出均须逐行命中规格。另有[全加器的独立规约](../README.md)及[编辑后重导出](../../../../tests/hdl/edit.test.js)测试。

## 让 Lean 检查实际替换

```sh
node scripts/hdl-import.mjs docs/evidence/hdl/examples/add4.v ./add4-packages packages --lower-xor
node formal/lean/replay-lowering.mjs --check docs/evidence/hdl/examples/add4.v ./add4-packages
node formal/lean/replay-lowering.mjs
node formal/lean/replay-lowering.mjs ./proof-bundle
node formal/lean/replay-lowering.mjs --verify ./proof-bundle
```

第一条命令只进行 JavaScript 转换、校验和比较。默认保留 XOR，加上 `--lower-xor` 才替换。每个 XOR 的前三个 NAND 驱动新鲜临时线，第四个驱动原输出。其他门保持原操作。选择 `packages` 会分配混合封装，替换后仍含其他门的电路不能直接选择纯 `nand` 模式。新增的 `lowering.json` 含来源图、实际传入映射器的目标图以及每个被替换节点的三条临时线。`lowering-comparison.json` 比较替换前后，`comparison.json` 比较替换后和重建图。

第二条命令验证指定 .v 文件与导入目录。它重新解析原文，核对来源、目标、映射、重建接线的行为与两个比较结果，在临时目录编译本仓库的 Lean 文件。只读取固定文件名，每个文件上限 8 MiB。若目录包含 `buses.json`，还会按总线语法复查位号表。它不会执行用户的 HDL 或读取其 Lean 缓存。定理范围仍限替换规则。

后三条命令分别用于临时重放、保存新证据包和复核已有包。需要 [Lean 4.8.0](../../../../formal/lean/lean-toolchain) 和仓库依赖，无需 Yosys 或 Icarus。[重放器](../../../../formal/lean/replay-lowering.mjs)依次调用 CLI，核对来源图、目标图、封装重提取和穷举结果。每个样例从落盘见证生成各自的证明。复核只用本次检出的可信代码和固定文件名，在隔离的临时目录从头构建，逐项核对摘要和回执。不会载入证据包内的编译缓存或执行包内的程序。复核要求相同工具链和平台版本字符串。见本轮[回执和 SHA-256 清单](lowering-report.json)。

| 文件                                                               | 验收目标                                                                                                                                                       |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Lowering.lean](../../../../formal/lean/Lowering.lean)             | `fourNand` 证明局部门函数。`expandCorrect` 证明替换一步保留所有原始信号。`lowerCorrect` 对任意长指令列表归纳，前提是初态在所有原始信号上一致，辅助线初值任意。 |
| [VerifyLowering.lean](../../../../formal/lean/VerifyLowering.lean) | 解码拓扑序、操作数、端口、位宽和辅助线归属。`matchesRule` 检查实际目标图恰等于规定变换。`preserves` 把通用定理应用到这个具体目标。                             |
| [AuditLowering.lean](../../../../formal/lean/AuditLowering.lean)   | 独立核对通用定理与两条具体定理的完整类型。`binding` 重新读取见证文本和归一化指令，检查与已编译对象相同。                                                       |

六条具名定理均无公理依赖。十个 XOR 实际替换为四十个 NAND。无 XOR 的两个样例检查空替换也保持原图。对半加器注入以下错误。

- 将第三个 NAND 第一输入从 B 改为 A，JS 找到 A=0、B=1 时 SUM 从 1 变 0。旧证明的文件绑定和重新编译后的结构命题均失败。
- 同时交换两图的 SUM、COUT 驱动。两图仍等价，归一化的门列表也相同，完整文件绑定会拒绝旧证明。
- 临时线重用输入 A，见证解码器拒绝。将 `preserves` 命题换成 True，编译和空公理检查仍通过，独立类型核对拒绝。

定理覆盖解码后的指令变换。按信号名和操作码解码、原始 HDL 解析、器件模型、布局和仿真工具仍需单独信任或检查。五例的行为规格由独立测试核对。这里的规则证明无法单独判定输入电路是否满足设计者的意图。
