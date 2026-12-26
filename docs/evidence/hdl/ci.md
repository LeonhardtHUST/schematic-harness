# Linux HDL 与 Lean 重放

[工作流](../../../.github/workflows/ci.yml)中的 `hdl-lean` 作业在推送到 `main` 或收到拉取请求时运行。它与基础作业分开，在 GitHub 托管的 Ubuntu 24.04 x86_64 环境中串行执行下列步骤，整项限时 30 分钟。

| 检查                               | 失败时先看                                                                                                              |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Icarus 仿真、Yosys 回读和 SAT 比较 | [五个组合电路](examples/)的独立规格、两种映射和两种导出，以及 [SAT 反例](../../HDL-EQUIVALENCE.md)                      |
| 全加器                             | [实际导出与回读](README.md)的摘要、具名定理、公理清单和故障注入                                                         |
| XOR 替换                           | 原图和替换结果的绑定、四个 NAND 的接线、错误见证是否被拒绝，重放回执与[已审清单](examples/lowering-report.json)是否一致 |
| 时序样例                           | [触发器与计数器](clocked/)的状态转移、轨迹及错误复位等负例                                                              |

## 环境与复现

作业使用与基础作业相同的 Vite+ 和 Node 版本，安装时冻结锁文件并禁用生命周期脚本。工具放在作业临时目录。工作流先校验 [Lean 4.8.0 Linux ZIP](https://github.com/leanprover/lean4/releases/tag/v4.8.0) 和 [Ubuntu Icarus 12.0-2build2](https://archive.ubuntu.com/ubuntu/pool/universe/i/iverilog/) 的 SHA-256，再解包。Python 3.12 只接受所列哈希匹配的二进制 wheel，版本见[支持矩阵](../../HDL-SUPPORT-MATRIX.md)。`YOSYS` 指向 YoWASP-Yosys，首次执行 `-V` 预热 WASM，降低冷启动导致 SAT 超时的风险。

已准备相同版本的工具时，在仓库根目录执行以下命令。确保 `lean`、`iverilog` 和 `vvp` 在 PATH 中。若只解包 Icarus，需将 `IVERILOG_BASE` 指向包内 `usr/lib/x86_64-linux-gnu/ivl`。若按支持矩阵安装 YoWASP，需导出其 `PYTHONPATH`、`XDG_CACHE_HOME` 和 `YOSYS`。

```sh
vp install --frozen-lockfile --ignore-scripts
"${YOSYS:-yowasp-yosys}" -V
SCHEMATIC_TEST_ICARUS=1 SCHEMATIC_TEST_HDL=1 SCHEMATIC_YOSYS_TEST=1 \
  vp exec node --test --test-concurrency=1 tests/hdl tests/equivalence
vp exec node formal/lean/replay.mjs --full
vp exec node formal/lean/replay-lowering.mjs
vp exec node formal/lean/clocked/replay.mjs
```

作业使用 `pull_request` 和只读仓库权限，检出后不保留凭据。测试会执行当前提交中的代码和 HDL 样例。不要在携带密钥的开发环境直接重放未经审查的外部变更。

本地已核对工具归档和 wheel 的摘要、工作流 YAML 和 Bash 语法。GitHub 托管环境的安装、运行时间和最终结果以对应提交的 Actions 日志为准。
