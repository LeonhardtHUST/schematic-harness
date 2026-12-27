# 核对层次展开见证与 Logic IR 原文

从仓库根目录运行，使用 Node 和 Lean 4.8.0。首条命令生成的目录须尚未创建。

```sh
src=docs/evidence/hdl/elaboration/choose.v
node scripts/hdl-hierarchy.mjs "$src" ./chosen choose packages --param MODE=1 --witness
node formal/lean/elaboration-json/replay.mjs --check "$src" ./chosen choose --param MODE=1
node formal/lean/elaboration-json/replay.mjs
```

[外部文件回执](choose.json)与[先前的展开证明](../elaboration/report.json)所用 `choose`、`MODE=1` 的三份文件摘要一致。[默认回放](report.json)另测紧凑格式和带缩进格式。两次分别选择不同的生成分支，第二次显式覆盖两个参数，并在源码中加入中文、四字节字符、引号、反斜杠、制表符和 CRLF。

## 内核检查了哪些内容

[见证解析器](../../../../formal/lean/elaboration-json/Witness.lean)读取 `elaboration.json` 的全部字符，解开源码内的转义，重新编码为 UTF-8 字节，与 Verilog 词法器实际读取的 `source.v` 逐字节核对。同时核对顶层、参数、原词元、展开词元和标量词元。`logic.json` 使用[时序检查器的组合图语法](../../../../formal/lean/temporal-json/Temporal.lean)单独解码，核对端口、位宽、驱动、门类型和有序操作数。

[组合定理](../../../../formal/lean/elaboration-json/WitnessProof.lean)将两份 JSON 的完整推导与 [`Hierarchy.Design.verified`](../../../../formal/lean/elaboration/CheckDesign.lean) 绑定到同一个候选。[审计](../../../../formal/lean/elaboration-json/WitnessAudit.lean)独立重读三个文件、检查目标类型并逐项查询公理。11 项均无公理依赖。

负例绕过 JS 和 Lean.Json。两份文件分别测试重复键、额外键、缺字段、尾随文本，另测重复参数及端口位宽错误。最后只在见证内嵌的源码前加一个空格，保留原文件、词元和逻辑图。原展开证明仍然通过，新定理 `WitnessProof.witness` 拒绝了错配。

## 范围

目前覆盖项目生成的 `hdl-elaboration/1` 和 `logic-ir/1.0`，要求字段顺序与导出器一致。见证字符串支持直接 UTF-8 和常用单字符转义，未覆盖 `\uXXXX`、任意等价改写、`hdl-vector/1`、实例清单或图稿。JS 仍负责前置诊断。文件读取、Lean 数据字面量构造和进程调度属于信任边界。每个输入须为不超过 8 MiB 的普通文件。单个 Lean 进程限 180 秒，内存参数为 1536 MiB。超出预算不能据此判断电路是否等价。
