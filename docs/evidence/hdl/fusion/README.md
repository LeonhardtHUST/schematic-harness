# 带扇出检查的 AND、NOT 合并

[interlock.v](interlock.v) 有三位输入、五位输出和十个门。两处 AND 的结果只交给一个 NOT，可以各换成一个 NAND。另外两处必须保留。线网 `bc` 有两个 NOT 消费者，线网 `ac` 虽然只接一个 NOT，还直接接到模块输出 `TAP`。合并后剩八个门。保留的 NAND 输出可以驱动多个下游引脚。

## 复现

在仓库根目录使用 Node 及 [Lean 4.8.0](../../../../formal/lean/lean-toolchain)，输出目录须尚未创建。

```sh
node scripts/hdl-fuse.mjs docs/evidence/hdl/fusion/interlock.v ./fused
node formal/lean/fusion/replay.mjs --check docs/evidence/hdl/fusion/interlock.v ./fused
node formal/lean/fusion/replay.mjs
SCHEMATIC_TEST_HDL=1 node --test tests/logic/fusion.test.js
```

- [CLI](../../../../scripts/hdl-fuse.mjs) 使用[标量前端](../../../HDL-FRONTEND.md)。[转换器](../../../../packages/logic/fusion.js) 在拓扑排序后把可删除的 AND 延迟到唯一消费者之前，记录每个删除和保留的节点。目标图与原图、结构级 Verilog 回读与原图均须通过[穷举比较](../../../HDL-EQUIVALENCE.md)，预算不足时不生成目录。输出包含 `fusion.json`（源图、目标图和见证）、`logic.json`（目标图）、`comparison.json` 和 `structural.v`。
- [重放器](../../../../formal/lean/fusion/replay.mjs) 的 `--check` 模式适用于上述 CLI 生成的目录。逐项核对源图、端口和操作数，重读实际输出并检查七条通用及实例目标。只读取固定文件名，每个文件上限 8 MiB。在空临时目录中编译当前仓库的证明，不执行输入 HDL 或证据目录里的程序。
- 无参数重放使用固定样例，另验端口顺序和行为规约，共九条具名目标，均无公理依赖。最后运行故障注入，并与 Linux x86_64 的[回执](report.json)核对版本、目标、反例和各文件 SHA-256。`--print` 可打印本次生成的回执供人工审阅，跳过与旧回执的比较。
- [回归](../../../../tests/logic/fusion.test.js)包含非邻接节点、重复引用、别名、输入变化和输出目录保护。设置 `SCHEMATIC_TEST_HDL=1` 时另用 Icarus Verilog 12.0 对固定原件和实际导出各仿真八行，五位结果均与独立公式一致。

## Lean 的结论

1. [Fusion.lean](../../../../formal/lean/fusion/Fusion.lean) 证明单次合并最多改变被移除的内部线，后续指令若不读取该线就不会传播差异。对任意长度的保留及合并序列归纳，若每条被删线都不再被读取且未接模块输出，任意初始状态下每个输出均保持原值。
2. [VerifyFusion.lean](../../../../formal/lean/fusion/VerifyFusion.lean) 用[共享解码器](../../../../formal/lean/GateDecoder.lean)检查拓扑顺序、门的参数数目和端口。见证只提供分段建议。Lean 重建完整的源指令、目标指令及见证，检查扇出条件并将通用定理应用到实际结果。[审计](../../../../formal/lean/fusion/AuditFusion.lean)逐条核对命题类型和公理清单，重新读取完整文本绑定已编译证明。
3. [Interlock.lean](../../../../formal/lean/fusion/Interlock.lean) 与[独立审计](../../../../formal/lean/fusion/AuditInterlock.lean)另验原始和合并后电路都满足设计规约。按 A、B、C 的八种组合证明 `Y = B & (A | C)`、`Z = B & (A ^ C)`、`TAP = A & C`、`INV = ~TAP` 和 `SHARED = ~(B & C)`。

## 错误注入

| 改动                      | 预期且实测的结果                                                          |
| ------------------------- | ------------------------------------------------------------------------- |
| 强制合并 `bc` 或 `ac`     | 前者违反后续读取条件，后者违反输出观察条件，均触发 `admissible` 失败      |
| 首个 NAND 的输入 A 改接 C | `matchesRule` 失败。输入 011 时，Z 从 1 变成 0                            |
| 两份图同时对调 TAP 和 INV | 旧证明未通过文件绑定。重新编译后两图仍等价，独立行为规约在输入 000 即失败 |
| 把等价命题改成 True       | 编译通过，目标类型审计拒绝                                                |

证明从解码后的有序门指令开始。HDL 解析、拓扑重排、JSON 解码、名称对应关系和 Verilog 导出仍依赖独立检查。每个实例的规则证明只承诺保留可观察输出，固定样例以外的设计意图需要另行提供规约。
