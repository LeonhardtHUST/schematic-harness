# Linux HDL 与 Lean 重放

[工作流](../../../.github/workflows/ci.yml)中的 `hdl-lean` 作业在推送到 `main` 或收到拉取请求时运行。它与基础作业分开，在 GitHub 托管的 Ubuntu 24.04 x86_64 环境中串行执行下列步骤，整项限时 75 分钟。

| 检查                               | 失败时先看                                                                                                              |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Icarus 仿真、Yosys 回读和 SAT 比较 | [五个组合电路](examples/)的独立规格、两种映射和两种导出，以及 [SAT 反例](../../HDL-EQUIVALENCE.md)                      |
| 全加器                             | [实际导出与回读](README.md)的摘要、具名定理、公理清单和故障注入                                                         |
| XOR 替换                           | 原图和替换结果的绑定、四个 NAND 的接线、错误见证是否被拒绝，重放回执与[已审清单](examples/lowering-report.json)是否一致 |
| 时序样例                           | [触发器与计数器](clocked/)的状态转移、轨迹及错误复位等负例                                                              |
| AND/NOT 合并                       | [扇出与输出约束](fusion/)、冻结的五输出规约、改题和复用旧证明的负例                                                     |
| 层次与参数                         | [显式顶层](hierarchy/) W=3 的四张实际图及高位接错反例                                                                   |
| 通用时序 IR                        | [流水线与计数器](sequential/)的状态关系、复位、事件、轨迹及错误进位                                                     |
| 宿主归档                           | [DSH 与思源的六份导出](host-proof/)及实际输入、导出摘要、独立规约和故障注入                                             |
| 拓扑调度                           | [三段重排、合并、替换和删除](schedule/)的见证以及结构级实际回读                                                         |
| 命名生成块                         | [逐位连接](generate/)、实例路径、七张图及颠倒位序的负例                                                                 |
| 向量流水线                         | [旧状态、复位、位号和导出](state-vector/)，第三个事件的错线反例                                                         |
| 优化后的轨迹                       | [所有 D 及外部输出](schedule-trace/)是否受保护，漏掉一个 D 的跨周期反例                                                 |
| 输出逻辑锥                         | [八位流水线](cones/)的 32 个观察点、单步与轨迹，遗漏和错接的拒绝结果                                                    |
| 公共子表达式                       | [受保护根与别名](cse/)，错接寄存器与共同错误的独立规约                                                                  |
| 寄存器封装                         | [三种位宽、控制和引脚](registers/)，采样、复位和绕过流水线的负例                                                        |
| 等价证书                           | [两份覆盖树](certificate/)及未覆盖输入、末级错误的拒绝                                                                  |
| 标量前端                           | [未归档用户电路](frontend/)的字节、语法、图、参考和确切命题                                                             |
| 通用展开                           | [条件生成和位序](elaboration/)的操作语义、实际词元和 IR                                                                 |
| 单时钟前端                         | [SV 字节到轨迹](sv-frontend/)的控制、位序、D 和错误边沿                                                                 |
| 物理端子                           | [标量端子表](physical/)、完整编码、供电声明、端口和别名                                                                 |
| 多实例时序                         | [组合轨迹](composition/)、同时采样、独立状态、控制与实际展开                                                            |
| 大图核验                           | [逐输出检查](scaled/)、局部支持集、覆盖范围和单输出重放                                                                 |
| 时序原理图                         | [图稿回读](sequential-diagram/)、逐脚错接、旧文件与命题变更                                                             |
| 多层时序                           | [递归展开、独立状态与跨层接线反例](nested/)                                                                             |
| 大图候选 JSON                      | [分块重编码与原文一致性](scaled-json/)，忽略字段和过期文件两个负例                                                      |
| 时序 JSON                          | [原文、参数、状态机](temporal-json/)和单独运行的 [SV 联合定理](temporal-json/source.json)                               |
| 层次 JSON                          | [展开见证与逻辑图的原文及源码绑定](elaboration-json/)                                                                   |
| 实例表与时序图稿                   | [原文、嵌套状态机与引脚轨迹](artifact-json/)及重复字段、旧实例和错线反例                                                |

共二十八组 Lean 重放。前四组按各自脚本验收。其余二十四组由[统一入口](../../../formal/lean/check-reports.mjs)逐项重放，按 JSON 数据深比较。SV 联合定理运行 `node formal/lean/temporal-json/source.mjs`，对照 `source.json`。其他目录运行 `node formal/lean/<目录名>/replay.mjs`，对照 `report.json`。其中 `hosts` 对应 `host-proof`，`vector` 对应 `state-vector`。[真实宿主联调](hosts.md)需要本机安装包和隔离网络，单独执行。档案的程序化核对见[宿主回归](../../../tests/hdl/verification.test.js)。

## 环境与复现

作业使用与基础作业相同的 Vite+ 和 Node 版本，安装时冻结锁文件并禁用生命周期脚本。工具放在作业临时目录。工作流先校验 [Lean 4.8.0 Linux ZIP](https://github.com/leanprover/lean4/releases/tag/v4.8.0) 和 [Ubuntu Icarus 12.0-2build2](https://archive.ubuntu.com/ubuntu/pool/universe/i/iverilog/) 的 SHA-256，再解包。Python 3.12 只接受所列哈希匹配的二进制 wheel，版本见[支持矩阵](../../HDL-SUPPORT-MATRIX.md)。`YOSYS` 指向 YoWASP-Yosys，首次执行 `-V` 预热 WASM，降低冷启动导致 SAT 超时的风险。

已准备相同版本的工具时，在仓库根目录执行以下命令。确保 `lean`、`iverilog` 和 `vvp` 在 PATH 中。若只解包 Icarus，需将 `IVERILOG_BASE` 指向包内 `usr/lib/x86_64-linux-gnu/ivl`。若按支持矩阵安装 YoWASP，需导出其 `PYTHONPATH`、`XDG_CACHE_HOME` 和 `YOSYS`。

```sh
vp install --frozen-lockfile --ignore-scripts
"${YOSYS:-yowasp-yosys}" -V
SCHEMATIC_TEST_ICARUS=1 SCHEMATIC_TEST_HDL=1 SCHEMATIC_YOSYS_TEST=1 \
  vp exec node --test --test-concurrency=1 tests/hdl tests/equivalence tests/logic/fusion.test.js tests/logic/schedule.test.js tests/logic/cse.test.js
SCHEMATIC_TEST_PROOF=1 SCHEMATIC_EDITOR_BROWSER=$(command -v google-chrome) \
  vp exec node --test --test-concurrency=1 tests/hdl/user-proof.test.js tests/hdl/sequential-frontend.test.js tests/hdl/design.test.js tests/hdl/reader-review.test.js
vp exec node formal/lean/replay.mjs --full
vp exec node formal/lean/replay-lowering.mjs
vp exec node formal/lean/clocked/replay.mjs
vp exec node formal/lean/fusion/replay.mjs
vp exec node formal/lean/check-reports.mjs
```

作业使用 `pull_request` 和只读仓库权限，检出后不保留凭据。测试会执行当前提交中的代码和 HDL 样例。不要在携带密钥的开发环境直接重放未经审查的外部变更。

本地已核对工具归档和 wheel 的摘要、工作流 YAML 和 Bash 语法。GitHub 托管环境的安装、运行时间和最终结果以对应提交的 Actions 日志为准。
