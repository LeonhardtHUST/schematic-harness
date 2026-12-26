# 单时钟 SystemVerilog 的逐文件证明

[验证器](../../../../formal/lean/sv-frontend/replay.mjs)接受用户的单模块源文件。它在 Lean 4.8.0 中重放原始字节、语法推导和组合方程，并证明同一初态下任意有限事件序列的寄存器及输出相同。一个文件成功只覆盖该次参数特化和实际读取的 IR。

## 验证自己的文件

在仓库根目录运行。使用 `--vector` 启用向量和参数语法。省略 `--ir` 会在全新临时目录中调用 `scripts/hdl-sequential.mjs`，读取它实际写出的 `sequential.json`。提供 `--ir` 时始终验证该文件。参数化源还需要它同目录的 `parameters.json`。重复 `--param` 指定不同参数。

```sh
node formal/lean/sv-frontend/replay.mjs --check docs/evidence/hdl/sequential/counter.sv

node scripts/hdl-sequential.mjs docs/evidence/hdl/registers/capture.sv /tmp/capture3 --vector --param W=3
node formal/lean/sv-frontend/replay.mjs --check docs/evidence/hdl/registers/capture.sv --vector --param W=3 --ir /tmp/capture3/sequential.json
```

成功时退出码为 0，标准输出为 JSON。`receipts` 记录模块、参数、时钟、复位、状态和门数，以及原始字节、词元提示及实际输入文件的摘要。`goals` 和 `axioms` 记录验收目标及公理结果。参数表不存在的非参数模块以 `{}` 为绑定。只有完成全部编译、证明及审计后才会输出回执。拒绝、超时和内存超限都不能推断逻辑不等价。

## 证明涵盖的步骤

1. [词法](../../../../formal/lean/frontend/Lexer.lean)在源文件的原始字节上重放。Lean 证明 JS 提供的词元串覆盖完整文件。注释可含 UTF-8 文字。文件来源与命令行参数还会在审计时重新读取。
2. [位宽与表达式](../../../../formal/lean/sv-frontend/SVBits.lean)和[时序语法](../../../../formal/lean/sv-frontend/SVGrammar.lean)独立求值按声明顺序绑定的参数，展开升降序总线、位选、切片、二进制常量及 `'0`、`'1`，按位构造方程。`SV.parses` 证明可执行识别与关系语法一致，最后一个词元后必须没有剩余输入。语法检查连续赋值、`always_comb` 块内的阻塞依赖，以及单个 `always_ff` 的边沿、复位优先级、完整复位与非阻塞写入。
3. [实际 IR 解码](../../../../formal/lean/sv-frontend/ReadSV.lean)与独立解析结果对照。内核核对模块、端口次序、声明方向、原始位号、每一位的 Q、D、复位值及控制配置。参与语义比较的集合包括全部隐藏 D 与可见输出。
4. [组合方程证明](../../../../formal/lean/frontend/Equivalence.lean)复核两边方程和候选拓扑顺序，证明每份输入都有解、所有解的观察值相同。结构展开不一致时，公共组合输入不超过 16 位才能使用穷举分支。
5. [轨迹证明](../../../../formal/lean/sv-frontend/SVTrace.lean)用同一组旧 Q 计算所有 D，按有效边沿及复位类型同时更新，再用新 Q 计算观察量。事件可指定上升沿、下降沿或沿间采样，并给定复位电平与数据。`SV.traces` 从组合等价和接口一致推导任意有限轨迹一致。
6. [内核检查](../../../../formal/lean/sv-frontend/SVEvidence.lean)与[独立审计](../../../../formal/lean/sv-frontend/SVAudit.lean)检查原始文件绑定、关键命题类型和公理依赖。用户文件只作为数据读入，不拼接到 Lean 源码。

## 固定回放与负例

```sh
node formal/lean/sv-frontend/replay.mjs
SCHEMATIC_TEST_PROOF=1 node --test tests/hdl/sequential-frontend.test.js
```

总回放与[冻结回执](report.json)按 JSON 值比较。每个正例的 16 个审计目标均无公理依赖。

| 输入                               | 位数 | 门数 | 主要覆盖点                                   |
| ---------------------------------- | ---- | ---- | -------------------------------------------- |
| [count3](../sequential/counter.sv) | 3    | 5    | 标量、下降沿、高有效同步复位、块内依赖       |
| [pipe2](../state-vector/lanes.sv)  | 4    | 18   | 两级向量、升降序和非零下标、保持、观察端口   |
| [capture](../registers/capture.sv) | 7    | 24   | W=3、依赖参数 HI=4、填充常量、异步低有效复位 |

最后一例另有四次直接反证，每次证明 `¬ SV.Verified b`，并独立核对公理输出。

- [词元过期](../../../../formal/lean/sv-frontend/WrongBytes.lean)将文件首词改为 `modulf`，保持原词元提示。词法唯一性排除了旧提示。
- [接口不一致](../../../../formal/lean/sv-frontend/WrongInterface.lean)分别反转时钟边沿、反转数据总线方向。第二例同步修正展开位名顺序及扁平端口表，结构校验仍然成功。
- [错误的 D](../../../../formal/lean/sv-frontend/WrongD.lean)将 `q[2]` 的 D 接到 `en`。仅 `en` 为 1、其余数据和旧状态为 0 时，原规约要求 `_seq0` 为 0，候选为 1。两份显式赋值逐条满足各自的全部方程，这个反例指向组合切口，未断言从复位可达。

另外检查追加注释后的过期文件绑定、错误的 `parameters.json` 以及将核心定理换成 `True`。独立的[临时用户样例测试](../../../../tests/hdl/sequential-frontend.test.js)含 UTF-8 注释、参数化切片、异步高有效复位和下降沿，验证非目录内文件并拒绝改过边沿的合法 IR。

## 八位实例

```sh
node formal/lean/sv-frontend/replay.mjs --check docs/evidence/hdl/registers/capture.sv --vector --param W=8
```

[八位独立回执](capture8.json)记录了 17 个状态位、64 个门和 16 项无公理审计。此命令单独运行，默认三例不含该次高开销归约。普通测试会重新生成此实例并核对全部输入摘要。源文件、参数与时序 IR 的摘要逐一匹配[寄存器证明](../registers/report.json)的 W=8 输入。同一组产物分别经过源文件到状态机、状态机到封装模型两次证明。

为控制内核内存开销，`goodAppend` 证明可将相邻两段拓扑检查合并。后段继承前段全部已定义线网。`combine` 对可观察输出和 D 分组检查并合成完整命题。分组边界分别为第 32、64 条方程和第 8、16、24 个观察端，最后一组覆盖全部剩余项。

## 适用范围

输入须处于仓库支持的[单时钟标量](../../../../spec/sequential-ir/README.md)或[向量](../../../../spec/sequential-vector/README.md)子集。文件为无 BOM 的 UTF-8。Lean 还会求值被覆盖参数的默认式。默认式本身越界时，即使覆盖值合法也会拒绝。每个 Lean 子进程设 300 秒超时、单线程和 `-M 2048` 内存预算。实际通过规模受表达式展开、声明数量及核验成本影响。

这里证明的是具体文件在上述可执行二值语义中的一致性。受信边界仍包括 Lean 内核、文件和 JSON 读取、IR 字段解码及数据重化。它没有证明整个 JS 实现、完整 IEEE SystemVerilog 语义、四值仿真、器件时序或物理布线。行为级导出、封装映射及独立 Icarus 测试另见[寄存器验收](../registers/README.md)。
