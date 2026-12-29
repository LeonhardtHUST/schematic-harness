# 核对大规模组合电路的候选原文

从项目根目录运行，使用 Node 和 Lean 4.8.0。

```sh
node formal/lean/scaled-json/replay.mjs
node --test tests/hdl/scaled-json.test.js
```

已有候选可用 `node formal/lean/scaled-json/replay.mjs --check DIR`。目录中放 `actual.v`、`reference.v` 和 `candidate.json`。没有参考电路时保留空的 `reference.v`，JSON 的 `reference` 取 `null`。

[回执](report.json)中的两组输入与[分锥证明](../scaled/report.json)使用相同的 Verilog 和 JSON。测试分别重建三份文件，核对字节数、SHA-256 和共享模块摘要。

| 电路          | 参考文件    | 输入数 | 门数 | JSON 字节数 |
| ------------- | ----------- | -----: | ---: | ----------: |
| `neighbors.v` | `swapped.v` |     24 |   47 |      18,717 |
| `cascade.v`   | 无          |    128 |  254 |      45,956 |

## 证明如何衔接

[分块定理](../../../../formal/lean/scaled-json/ScaledJSON.lean)沿用 [`Pins.bundle`](../../../../formal/lean/physical/Encoded.lean) 的规范编码，分别处理图稿逻辑、实际文件词元、实际逻辑和可选参考电路。每组聚合 128 段短字符串。`ScaledText.lossless` 证明聚合保留全部字符，耗尽分组预算后也会保留余下文本。`ScaledText.same` 证明按字段拆开、合并后仍与原有编码完全相同。

[字段检查](../../../../formal/lean/scaled-json/ScaledParts.lean)核对从 [`readBundleFiles`](../../../../formal/lean/frontend/ReadArtifact.lean) 得到的对象。读取器提供的各组字符串只是提示，Lean 内核分别复算。图稿与实际逻辑相同的候选可以复用同一个等式证明。

[完整性定理](../../../../formal/lean/scaled-json/ScaledCheck.lean)证明 `(Pins.bundle frozen).bind String.data = frozen.1.data`，覆盖文件从首字符到末字符。[审计](../../../../formal/lean/scaled-json/ScaledAudit.lean)核对命题、重读三份文件，并检查 11 项定理的公理依赖。负例分别在原文末尾添加换行和插入读取器会忽略的字段，检验旧证明绑定和新候选的逐字符核对。

## 大图字段检查的内存复测

`cascade.v` 的四个分量存在嵌套二元组中。直接比较两个投影时，Lean 可能先比较它们所在的整个二元组。修订后的 [ScaledParts.lean](../../../../formal/lean/scaled-json/ScaledParts.lean) 先用 `change` 展开当前分量的定义，再交给内核核对。四条等式的陈述、完整文件的等式和审计器都保留原样。

在 Lean 4.8.0、`-j 1 -s 65536 -M 1536` 下，原版同一组输入既有成功记录，也曾在词元检查时达到 1,573,552 KiB 并中止。修订后三次从空目录执行整条重放命令，两个样例的 11 项审计和两种错误注入均通过。三次输出逐字节相同。与旧归档做 JSON 深比较时，仅 `ScaledParts.lean` 的摘要发生变化。

| 复测 | 254 门字段检查峰值（KiB） | 整轮最大单进程（KiB） | 两例及负例总耗时（秒） |
| ---- | ------------------------: | --------------------: | ---------------------: |
| 1    |                 1,233,512 |             1,305,188 |                  45.09 |
| 2    |                 1,234,856 |             1,305,224 |                  45.02 |
| 3    |                 1,234,856 |             1,305,176 |                  53.86 |

## 范围

此入口要求与项目紧凑编码完全相同的字段顺序、引号和空白。输出关系、原文件词法及门求值由独立的[分锥证明](../scaled/README.md)检查。这里只核对候选的规范编码，未覆盖 `cones.json`、`physical.json` 或任意 JSON 解析器的行为。文件读取与字面量构造仍在信任边界内。单个输入文件上限为 8 MiB。Lean 进程串行执行，每个进程限 180 秒，内存参数为 1536 MiB。资源耗尽时不签发回执。
