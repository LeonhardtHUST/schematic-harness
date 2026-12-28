# 带端子表的 72 门和 96 门证明

[72 门](pinch72.proof.json)和 [96 门](pinch96.proof.json)的全部输出均已通过 Lean 4.8.0 核验。两份回执都保留原有 19 个审计目标，均无公理依赖。每份证明覆盖端子表提取的电路、逻辑图、结构级导出文本和回读图。这两例没有独立参考文件，不能据此断言电路满足外部规格。

## 两处限制

在 `536cba2` 上，[72 门输入](pinch72.v)经过裸门图导入和结构级导出后，`actual.v` 有 6,573 字节。`ConeInputs` 报 `deep recursion was detected at 'expression equality test'`。仅保留 `noncomputable def frozen : Bundle := readBundleFiles` 也能复现，错误发生在词法检查之前。原来的字节列表会生成一条很深的 `List.cons` 表达式。

新建证明时，导出文件或参考文件只要有一份超过 6 KiB，就在临时目录的 `ReadArtifact.lean` 顶部加一行固定的 `import ConeBytes`。[ConeBytes.lean](../../../../formal/lean/scaled/ConeBytes.lean)每 256 字节生成一个短列表，内核先拼回原来的字节序列，再按原有规则检查词法和语法。分块不改变 HDL 文本，也不要求词元在块内结束。回执同时绑定新模块和包含该导入行的读取器，重放时按记录选择本机模块，逐个核对摘要。

只改字节表达式后，72 门通过，但同构的 80 门图在 `ConeBoard.wiring` 达到内存上限。[分步端子检查](../../../../formal/lean/scaled/wide/ConeBoard.lean)把一次内核归约分成三次。先核对每个元件的接线，再用这些元件核对完整提取结果，最后按完整方程比对图稿。中间值由读取器提供，内核分别检查 `partsEq`、`assembleEq`、`graphEq`。`checkEq` 仍证明对任意表格和图，优化后的检查与 `Pins.checked` 相同。原文校验、完整输出覆盖和公理审计均保留。

## 冷启动实测

从[原始 72 门](pinch72.v)和[原始 96 门](pinch96.v)分别导入裸门图，用工作台的 `verilog` 操作生成结构级代码，从同一张图提取 `pinTable`，再调用 `proveCones`。每次从空目录编译，不含下述负例。Linux x86_64、Node 26.15.1、Lean 4.8.0，限定逻辑 CPU 6 至 9。每个 Lean 进程仍使用 `-s 65536 -j 1 -M 1536`，超时仍为 120 秒。

| 门数 | 结构级字节数 | 输出通过 | 墙钟秒 | CPU 秒 | 单进程峰值 KiB | ConeInputs 秒 | ConeBoard 秒 |
| ---: | -----------: | -------: | -----: | -----: | -------------: | ------------: | -----------: |
|   72 |        6,573 |    72/72 | 113.16 | 135.06 |      1,032,788 |        37.937 |       32.152 |
|   96 |        8,781 |    96/96 | 106.91 | 118.39 |      1,445,752 |        33.123 |       27.824 |

GNU time 记录墙钟时间、用户态与内核态 CPU 时间之和、单进程峰值常驻内存。阶段时间从 Node 创建子进程计到退出。两次启动前的一分钟平均负载分别为 10.50 和 15.15，宿主有并发任务。每种规模只测了一次，不能用这两行推算增速或最大门数。

## 复核

以下命令重放完整回执，再从图稿重新生成 72 门证明并执行负例。默认不传门数时，[端子测试](../../../../formal/lean/scaled/pins.mjs)仍检查 64 门，也可传入 96。

```sh
d=docs/evidence/hdl/scaled
vp exec node scripts/hdl-prove-cones.mjs --check "$d/pinch.proof.json"
vp exec node scripts/hdl-prove-cones.mjs --check "$d/pinch72.proof.json"
vp exec node scripts/hdl-prove-cones.mjs --check "$d/pinch96.proof.json"
vp exec node formal/lean/scaled/pins.mjs 72
vp exec node tests/hdl/scale.test.js
```

从空目录重放时，72 门耗时 71.06 秒，单进程峰值 885,628 KiB。96 门耗时 86.67 秒，峰值 1,443,824 KiB。两份回执的输出清单、19 项审计、空公理列表和所有摘要都与重新检查的结果一致。

另用 `vp exec node scripts/hdl-prove-cones.mjs --check docs/evidence/hdl/scaled/pinch96.proof.json --output Y95` 重放末位。耗时 90.19 秒，峰值 1,037,432 KiB。仅 Y95 通过，依赖 X0 与 X95，整图仍为 `PARTIAL / OUTPUT_SUBSET`，`complete` 为假。

兼容性复测沿用原来的 47 门和 64 门图。用 [neighbors.v](neighbors.v) 导入 47 门裸门图，对照 [swapped.v](swapped.v)，25 个输出全部通过，生成的回执与上一轮 B1 完全相同。重放[原有 64 门回执](pinch.proof.json)通过 64 个输出。两次都核对了全部 19 项审计，耗时分别为 57.74 秒和 67.51 秒。

72 门端子测试重新生成了相同的回执，并通过六项负例。分别改动原文偏移 255、256 和末尾的单个字节，三次都在重读原文时被拒绝。把第一门的 A 引脚从 X0 接到同桶的 X44，已证端子表的绑定检查和重新提取后的门图比对都拒绝了错线。最后在原表中重复一对标签，`assembleEq` 拒绝了重复键。测试要求 Lean 在对应目标上报告类型不匹配，超时或资源不足不计为通过。

另用一条异或赋值检查只有参考文件较长的情况。原文为 `module sample(input A,B,output Y); assign Y = A ^ B; endmodule` 加一个换行，共 63 字节。参考文件在开头加上 `'/*' + '中'.repeat(2048) + '*/\n'`，共 6,212 字节，首个分块边界落在一个 UTF-8 字符内部。用 `--reference` 比较这两份原文，单输出通过，16 项审计均无公理依赖。该例不含端子表。
