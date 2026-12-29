# 2 组 16 路仲裁器的分支证明

[新版回执](arbiter16.split.proof.json)证明了全部 34 个输出，22 项审计均无公理依赖。[门图输入](arbiter16.v)有 96 个门、34 个输入和 34 个输出。两个组各自用 16 个请求位和一个使能位。[独立规约](arbiter16.spec.v)列出每个输出所需的请求掩码，回读后有 576 个门。[原回执](arbiter16.spec.proof.json)证明了 30 项，剩下 G15、G31、I0、I1 都依赖 17 个输入，超过原有的单次枚举上限。

## 为什么两支就足够

以 G31 为例。端子图上，G31 要求 R31 有请求，并且沿共享前缀传下来的禁止信号为零。独立规约要求 E1 有效、R16 至 R30 全部无请求、R31 有请求。按输入名排序后，首位是 E1。检查器分别固定 E1 为 0 和 1，对两边的表达式做相同替换。每支还剩 16 个输入。禁用时两边都输出 0，可以立即结束。启用时只要有更高优先级的请求，也可以提前结束。

[ConeSplit.localEq](../../../../formal/lean/scaled/split/ConeSplit.lean)让 Lean 检查以下步骤。

1. 先核对输入清单，确认每个名称都属于模块输入，且覆盖两个展开表达式读取的全部变量。
2. 给每个表达式加一条设置首位的赋值，再运行原有的 [Prune.fast](../../../../formal/lean/scaled/wide/ConePrune.lean)、`Prune.pairEq` 和 `Scaled.localCorrect`。两个分支都必须通过，未赋值的输入仍可自由取值。
3. 给定任意完整输入，按该输入中首位的实际取值选用相应分支。先把这个位写回原值不改变表达式求值，结合 `Scaled.expandEq` 就能推出原始两份调度在这个输出上一致。

`ConeSplit.observations` 把逐项结果转回任意合法解的同名输出等价。`ConeSplit.verified` 另外要求独立规约确实存在。导出与回读、图稿与导出、规约与回读仍用原检查器，只有独立规约与导出这一对可拆分。原端子绑定和全输出覆盖定理保持不变。检查器不要求识别使能位，其他电路也按名称选首位，剪枝效果取决于具体函数。

## 资源和重放边界

结构相同的表达式仍可直接通过。对结构不同的表达式，每支最多 16 个自由输入。只有图稿与导出结构一致、与独立规约的联合输入恰为 17 个时，[规划器](../../../../packages/hdl/proof-cones.js)才允许拆一次。即使能提前结束，规划时也按两支共 131,072 行计算，四项合计 524,288 行。每次规划的 100 万行预算最多容纳 7 项，第 8 项起保留 `PLAN_LIMIT`。18 位及以上的非同构比较若能归约为[带极性的输入集合](performance-literals.md)，可单独证明。其余仍记 `SUPPORT_LIMIT`。

同一证明串行运行 Lean 子进程。每个进程仍限 120 秒、1536 MiB、单线程，重试最多 12 批，每批最多 30 秒，合计最多 120 秒。回执以 `ConeSplit.lean`、`ConeCircuit.lean`、`ConeAudit.lean` 的摘要绑定新路径。旧回执继续使用原模块组合和输入上限。显式选中一个输出时也会核对原回执的所有名称、输入集合、源码、模块和覆盖声明。

## 从空目录编译

测试使用 Linux x86_64、Node 26.15.1、Lean 4.8.0，限逻辑 CPU 6 至 9。各项从空目录编译，GNU time 记录用户态与内核态 CPU 秒数之和以及单个进程峰值常驻内存。各行来自一次运行，测量时的系统负载不同。

| 验证                                              | 通过输出 | 审计项 | 墙钟秒 | CPU 秒 |  峰值 KiB |
| ------------------------------------------------- | -------: | -----: | -----: | -----: | --------: |
| 从可编辑图稿新建                                  |  34 / 34 |     22 | 206.30 | 157.56 | 1,200,628 |
| 命令行重放新回执                                  |  34 / 34 |     22 | 131.88 | 120.35 | 1,323,604 |
| 本机配对工作台                                    |  34 / 34 |     22 | 150.35 | 127.84 | 1,435,944 |
| 单独重放 I1                                       |   1 / 34 |     21 | 180.96 | 133.71 | 1,232,848 |
| 重放原回执                                        |  30 / 34 |     18 | 162.93 | 130.13 | 1,373,480 |
| [错规约，遗漏 E1](arbiter16.disabled.proof.json)  |  33 / 34 |     21 | 170.65 | 151.55 | 1,287,228 |
| [错规约，遗漏 ~R31](arbiter16.enabled.proof.json) |  33 / 34 |     21 | 232.90 | 183.59 | 1,431,668 |
| 重放禁用支错规约                                  |  33 / 34 |     21 | 189.22 | 175.08 | 1,432,124 |
| 重放启用支错规约                                  |  33 / 34 |     21 | 212.95 | 182.55 | 1,431,608 |

新建时，`ConeSplit` 的通用引理用时 0.487 秒。核对输出、声明和文件绑定、端子、全输出覆盖分别用时 10.868、2.809、1.359、1.610 秒。新旧回执的端子表、原文、候选图和规约完全相同。工作台导入器、坐标和设计意图仍在证明范围之外。

[配对客户端](../../../../formal/lean/scaled/paired-spec.mjs)在本机回环服务的内存工作区保存第 1 版图稿，调用 `verifyDocument` 并用工作台的 `checkBinding` 核对原图、端口、导出文本、独立规约和回执。两次普通 JS 比较均为 `UNKNOWN`，Lean 给出 `PROVED / diagram-export-reference`，下载的回执与命令行新建结果一致。只在规约后加一个空格，或者另存为第 2 版，旧结果都无法通过绑定。服务也拒绝了针对旧版的请求。此次联调不涉及桌面界面。

单项重放的 I1 覆盖 17 个输入，命令退出 0，整张图保留 `PARTIAL / OUTPUT_SUBSET`。原回执按旧模块组合重放，命令退出 2。两项都没有完整性定理。

另从空目录重建 34 项证明，然后将候选 JSON 规范编码、独立规约和端子表放入[同一条定理](performance-spec.md#同时核对候选-json-原文)。原有 22 项及附加 5 项审计均无公理依赖。只在候选末尾加一个空格，Lean 就拒绝重用原证明。[联合记录](joint-text.json)绑定了新回执和附加模块。含负例共耗时 373.77 秒，CPU 321.18 秒，峰值 1,358,776 KiB。

## 改动一支，检查另一支

I1 只在 E1 有效且同组无请求时为 1。分别在规约里删掉使能条件 E1 或末位屏蔽项 `~R31`。第一次只在禁用支出错，全零输入下门图给出 0，错规约给出 1。第二次只在启用支出错，仅置 E1 和 R31 时门图给出 0，错规约给出 1。[Icarus](../../../../formal/lean/scaled/simulate-independent.mjs)逐行核对两支的故障条件，131,074 行中分别命中 2 行和 1 行。

两次 Lean 整批比较均失败。拆批后同一条定理覆盖其余 33 项，I1 为 `UNKNOWN / CHECK_FAILED`。两份回执都没有 `ConeCircuit.complete`。默认重放重新证明了各自的 33 项，命令均退出 2。两次都从完整回读图重新算出了原先的反例。

另从正确规约重新建证，再对证明输入做两项改动。将 G15 的输入清单中的 E0 换为另一组的 E1，名称数仍为 17，Lean 拒绝构造 `prepared` 的前提。删掉 G31 后，余下 33 项通过，但 `ConeFull` 无法推出整图覆盖。两项都要求实际命中相应内核错误，超时不计。连同原证明共耗时 348.88 秒，CPU 197.90 秒，峰值 1,035,140 KiB。

## 复测命令

```sh
d=docs/evidence/hdl/scaled
f=formal/lean/scaled
vp exec node tests/hdl/independent-spec.test.js
vp exec node tests/hdl/scale.test.js
vp exec node "$f/independent.mjs" arbiter16
vp exec node scripts/hdl-prove-cones.mjs --check "$d/arbiter16.split.proof.json"
vp exec node scripts/hdl-prove-cones.mjs --check "$d/arbiter16.split.proof.json" --output I1
vp exec node "$f/paired-spec.mjs" arbiter16
vp exec node "$f/joint-text.mjs" arbiter16
vp exec node "$f/independent.mjs" arbiter16 mutations
vp exec node "$f/independent.mjs" arbiter16 disabled
vp exec node "$f/independent.mjs" arbiter16 enabled
vp exec node "$f/simulate-independent.mjs"

# 以下三次重放均应返回 2，分别保留 30/34、33/34、33/34。
vp exec node scripts/hdl-prove-cones.mjs --check "$d/arbiter16.spec.proof.json"
vp exec node scripts/hdl-prove-cones.mjs --check "$d/arbiter16.disabled.proof.json"
vp exec node scripts/hdl-prove-cones.mjs --check "$d/arbiter16.enabled.proof.json"
```
