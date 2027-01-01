# 从时序 JSON 原文到状态机

从仓库根目录运行，使用 Node 和 Lean 4.8.0。首条命令生成的目录须尚未创建。

```sh
src=docs/evidence/hdl/registers/capture.sv
node scripts/hdl-sequential.mjs "$src" ./capture8 --vector --param W=8
node formal/lean/temporal-json/replay.mjs --check ./capture8/sequential.json ./capture8/parameters.json
node formal/lean/temporal-json/replay.mjs
node formal/lean/temporal-json/replay.mjs --indexed
```

[默认回放](report.json)覆盖紧凑的标量计数器和带缩进的三位向量电路。未指定参数文件时使用 `{}`。[外部文件回执](capture8.json)覆盖 21,103 字节、17 个寄存器、64 个逻辑节点的八位电路。时序 IR 摘要与[源文件证明](../sv-frontend/capture8.json)和[引脚证明](../sequential-diagram/capture8.json)一致，参数文件摘要也与源文件证明一致。

## 工作台大图的分段检查

[分段解码](../../../../formal/lean/artifact-json/ArtifactTemporal.lean)先证明原解析器读取一段词元的结果，再拿精确的剩余序列检查下一段。向量 IR 逐段核对端口、状态、控制字段、寄存器和逻辑图。最后一段须留下两个右花括号，外层读完后不能剩下词元。标量 IR 沿用原语法。分段只改变等式的证明方法，`TemporalProof.correct` 的命题与[原版](../../../../formal/lean/temporal-json/TemporalProof.lean)相同。

[分段回执](indexed.json)用同一个审计器核对原来的计数器和采样电路。另将输入网名从 `en` 改为 `logic`，不传参数。该名字只出现在 IR 中。读取器必须同时匹配键和冒号，才能把它与后面的同名字段区分开。三个样例各检查 14 个目标，公理依赖为空。12 项负例包含删除寄存器复位字段和交换两个寄存器的 D 输入后复用旧证明。后一份 IR 自身仍能通过 JS 预检。

同一版 Lean 4.8.0 采用 `-j 1 -s 65536 -M 1536`。下表只列 `TemporalProof.lean` 子进程。两次编译使用相同原文，均包含词法、语法和整份解码证明，另行运行 14 项审计。

| 输入                                                      | 整段解码峰值 KiB | 分段解码峰值 KiB |  降幅 |
| --------------------------------------------------------- | ---------------: | ---------------: | ----: |
| [edge_capture W=34](../design/edge34-indexed.design.json) |        1,417,188 |        1,182,368 | 16.6% |
| [panel W=12](../design/panel12-indexed.design.json)       |        1,440,692 |        1,095,192 | 24.0% |

[完整图稿重放](../design/README.md#冷重放的内存峰值)还要编译驱动、引脚和源码模块。其他模块可成为新的峰值，整轮降幅另计。

## 证明内容

[解码器](../../../../formal/lean/temporal-json/Temporal.lean)按逗号分块并保留分隔符，降低内核处理长字符串时的开销。`Temporal.lossless` 对任意字符列表证明分块后可逐字符还原。每个块必须完全通过扫描，两个文件的全部词元必须被语法消费。检查内容包括版本、参数、端口位序、状态位序、时钟、复位、寄存器驱动和组合门。`Temporal.exactDecode` 证明执行结果与完整语法推导双向对应。`Temporal.unique` 证明相同输入至多产生一台机器。

[具体证明](../../../../formal/lean/temporal-json/TemporalProof.lean)核验实际词元及解码结果。[读取器](../../../../formal/lean/temporal-json/ReadTemporal.lean)用 Lean.Json 提供候选，内核检查此候选是否满足独立语法。[审计器](../../../../formal/lean/temporal-json/TemporalAudit.lean)重读原文，重新调用 SV 与组合层次前端共用的 `SV.readIR`，证明输出与独立解码相同。14 项均无公理依赖。`Temporal.traces` 的前提包括同一机器的 SV 源文件证明。单独检查 JSON 不提供这个前提。

默认回放的 10 项负例覆盖重复键、缺字段、未知字段、非法复位位、错位宽、错位号、尾随文本、重复参数、旧证明复用及命题弱化。前八项直接向 Lean 内核提交解码失败命题，绕过 JS 和 Lean.Json。

## 范围

适用格式为项目输出的 `sequential-ir/1.0`、`sequential-vector/1.0` 和参数对象。接受紧凑格式和 JSON 空白，字段顺序须与导出器一致，名称使用不含逗号和转义的 ASCII。参数按文件顺序读取，十进制范围为 0 至 65535。JS 预检仍负责电气合法性。文件读取、Lean 数据字面量构造和进程调度属于信任边界。每个输入须为不超过 8 MiB 的普通文件。单个 Lean 进程限 180 秒，内存参数为 1536 MiB。超时或超出预算的结果保持未验证。

需要核对多层实例或图稿引脚时，使用[实例表与图稿联合证明](../artifact-json/README.md)。它复用本页的状态机解码结论，并核对附带的电气对象。

## 联合证明 SV 与时序 IR

```sh
node formal/lean/temporal-json/source.mjs
node formal/lean/temporal-json/source.mjs --check docs/evidence/hdl/registers/capture.sv --vector --param W=3
```

指定 `--ir DIR/sequential.json` 可核对已有候选，参数文件放在同一目录。省略 `--ir` 时运行真实 CLI 生成候选。联合入口使用 [SV 前端](../../../../formal/lean/sv-frontend/SVProof.lean)的扁平模块子集。

[联合定理](../../../../formal/lean/temporal-json/TemporalLink.lean)在同一个 Lean 检查环境中导入原有 SV 证明和新 JSON 证明，核对向量模式和整台状态机。对相同原文可推导出的任意机器、任意初态和任意有限事件序列，证明其轨迹与源文件的轨迹一致。最后重新读取两组输入，核对原文绑定。

[三位样例](source.json)沿用 `sv-frontend` 的源码及提示文件和 `temporal-json` 的两份原始 JSON。8 项检查均无公理依赖。负例只翻转 JSON 的复位极性，重建 JSON 证明，保留原有 SV 证明。翻转后的 JSON 仍能独立通过解码检查，`TemporalLink.machine` 检出了两台机器的差异。
