# 带独立功能规约的端子图验证

72 门和 96 门环形检测器沿用[上一轮](performance-bytes.md)的端子表，工作台导出的结构级 Verilog 与当时逐字节一致。这次为两张图另写了按位选择的规约，Lean 证明了全部输出。带共享前缀的仲裁器在每组请求数从 15 增至 16 后，有四个输出各需读取 17 个输入。本页保留原检查器的 30/34 部分证明和当时的测量。[按使能位分别验证两支](performance-split.md)后，34 项全部通过。读取更多输入时，部分电路也可以[直接核对输入名和电平](performance-literals.md)。

## 规约与覆盖

| 图稿输入                      | 独立规约                       | 实际门 / 规约回读门 | 最深门数 | 最大局部输入数 | 通过输出 | 回执                              |
| ----------------------------- | ------------------------------ | ------------------: | -------: | -------------: | -------: | --------------------------------- |
| [72 位变化检测](pinch72.v)    | [逐位选择](pinch72.spec.v)     |            72 / 360 |        1 |              2 |  72 / 72 | [完整](pinch72.spec.proof.json)   |
| [96 位变化检测](pinch96.v)    | [逐位选择](pinch96.spec.v)     |            96 / 480 |        1 |              2 |  96 / 96 | [完整](pinch96.spec.proof.json)   |
| [4 组 8 路仲裁](arbiter.v)    | [优先级掩码](arbiter.spec.v)   |            96 / 320 |       10 |              9 |  36 / 36 | [完整](arbiter.spec.proof.json)   |
| [2 组 15 路仲裁](arbiter15.v) | [优先级掩码](arbiter15.spec.v) |            90 / 510 |       17 |             16 |  32 / 32 | [完整](arbiter15.spec.proof.json) |
| [2 组 16 路仲裁](arbiter16.v) | [优先级掩码](arbiter16.spec.v) |            96 / 576 |       18 |             17 |  30 / 34 | [部分](arbiter16.spec.proof.json) |

检测器的每个门计算相邻输入的异或，末位绕回 X0。规约用当前位决定是否反相邻位。举例说，Y95 的规约写成 `X95 ? ~X0 : X0`。这两份规约均没有异或运算。

仲裁器先判断各组使能 E，再将编号最低的请求对应的授权位 G 置一。I 表示已使能且无请求。门图逐级传递“本组未使能或前面已有请求”，中间结果同时驱动授权和下一级。三图分别有 28、28、30 个被多个门使用的中间节点。规约分别列出每个 G 所需的使能、本路请求和全部较高优先级请求的反相，全程不引用中间节点。

16 路图中，G15、G31、I0、I1 都依赖本组 16 个请求位和一个使能位，且两边表达式的结构不同。四项均为 `UNKNOWN / SUPPORT_LIMIT`，整图为 `PARTIAL / CONE_LIMIT`。即使独立仿真把每组输入全部跑过，也不补发 Lean 结论。

每份完整回执都审计 19 项，部分回执审计 18 项，均无公理依赖。证明覆盖端子表原文及其电路、图稿门图、结构级导出、独立规约和两份回读图。接口按输入和输出分别核对同名端口，结论适用于任意二值输入。仅在全部输出通过时才有 `ConeCircuit.complete`。最左列的 HDL 通过 JS 导入为可编辑裸门图，Lean 的图稿侧起点是提取的端子表与门图。原始 HDL 到图稿的导入器、图形坐标以及每份规约本身是否符合设计意图，仍需另行核对。

## 如何降低证明开销

96 门检测器的初次试验把独立规约和导出一起交给原来的 `ConeInputs`。该进程在 120 秒被终止。4 组 8 路仲裁的另一项试验单独执行原 `Scaled.matchesOn`，内核在约 1,575,056 KiB 报内存不足。这两次都没有证明输出。

本轮保留每个 Lean 子进程的 `-s 65536 -j 1 -M 1536`、120 秒超时、每个输出最多 16 位局部枚举，以及原有的重试次数和时间限制。新建证明时，导出和规约合计超过 6 KiB 就分块读取。有独立规约时还按以下步骤检查。

1. [ConeActual](../../../../formal/lean/scaled/wide/ConeActual.lean)冻结整份候选，核对导出文本、回读和图稿调度。[ConeInputs](../../../../formal/lean/scaled/wide/ConeInputs.lean)单独核对规约原文、回读调度和接口，证明冻结的候选确实包含这份规约。两个进程分别释放归约所用的内存。
2. [ConePrepared](../../../../formal/lean/scaled/wide/ConePrepared.lean)为五份调度准备展开表达式。每张表都要由内核证明查表函数与原 `expand` 相等。预处理按表限制为 20,000 个树或表达式节点，超限回到原展开函数。准备阶段没有选择输出，也不授予任何等价结论。
3. [ConePrune](../../../../formal/lean/scaled/wide/ConePrune.lean)用部分赋值提前结束结果已经确定的分支。例如使能为零时，这一组所有授权都为零，无需继续枚举剩余请求。尚未赋值的输入保留为未知。只有两边都得到相同的确定值才能提前返回。Lean 证明任意完整赋值扩展都会保留该结果，再推出原来的 `splitEq` 和 `checkPair` 成立。
4. [ConeCircuit](../../../../formal/lean/scaled/wide/ConeCircuit.lean)对本批输出分别核对导出和回读、门图和导出、规约和回读、规约和导出。重试时仍核对输入支持集、实际文件绑定、端子提取和公理依赖。回执绑定全部编译模块的摘要。旧回执按记录的模块组合重放。

4 组 8 路仲裁的分步试验中，仅做部分赋值剪枝时，整批 `ConeCircuit` 用时 52.81 秒，峰值 839,132 KiB。再加入预处理后，一次性建表用时 28.33 秒，峰值 743,484 KiB，同一批输出比较用时 13.50 秒，峰值 679,584 KiB。重试复用已核对的表。两次测量时的并发负载不同。

## 反例和失败范围

把 [96 位规约](pinch96.spec.v)的最后一项改为 `X95 ? X0 : X0`。整批证明失败。此时[检查器](../../../../packages/hdl/proof-cones.js)在导出和规约的局部回读图上查找不一致的输入，再在两张完整回读图上分别求值。只给 X95 置一，其余输入为零，导出 Y95 为 1，错规约为 0。用 Icarus 也得到相同差异。

这条反例只提示先从哪里拆批，不能给任何输出记通过。诊断各项累计预算为 100 万，按局部输入行数乘以两图节点和端口数计费。实际首批 `ConeCircuit` 在 13.666 秒被内核拒绝。重试时其余 95 项一起通过，输出比较、文件审计、引脚证明依次耗时 13.980、5.886、1.949 秒。最终[部分回执](pinch96.fault.proof.json)只保留 Y95 为 `UNKNOWN / CHECK_FAILED`。反例在命令行结果的 `counterexample` 中给出，重放时重新求值。单凭超时或未通过的定理不能报告反例。

再从 [4 组 8 路规约](arbiter.spec.v)的 G31 删掉屏蔽项 `~R24`。仅置 E3、R24 和 R31 时，门图优先授权 R24，G31 为 0，错规约却给出 1。按端口名排序，G31 位于第 26 项。第一次重试证明前 25 项，第二次加上 G31 时失败，最后把前 25 项和后 10 项一起证明。[部分回执](arbiter.fault.proof.json)保留了全部 35 项正面结论。两次局部 JS 比较均为 `FAIL`，Lean 对相应输出保留 `UNKNOWN`。反例由完整回读图求值和独立仿真确认，Lean 在这里仅检查等价命题。

另用 96 位检测器的完整证明做 11 次负例。每次都要求对应 Lean 目标出现类型不匹配。超时、进程异常或内存不足均不算通过。全程耗时 347.14 秒，CPU 282.37 秒，峰值 1,445,956 KiB。

| 改动                                                                   | 拒绝位置                                     |
| ---------------------------------------------------------------------- | -------------------------------------------- |
| 规约末尾多一个空格                                                     | `ConeAudit.binding` 重读原文                 |
| 对导出、规约分别改第 256、257 字节，共四次，长度不变                   | `ConeAudit.binding`                          |
| Y95 的支持集删除 X95                                                   | `ConeCircuit` 无法构造 `Prune.pairEq` 的前提 |
| 换用错规约及对应候选生成展开表                                         | `Prepared.referenceEq`                       |
| 将已证端子表的第一门 A 从 X0 改到 X44                                  | `ConePins.binding`                           |
| 重新提取同一错线的端子表，仍与原图核对                                 | `ConeBoard.graphEq`                          |
| 重复添加完全相同的 X0 端口标签和网名                                   | `ConeBoard.assembleEq`                       |
| 将规约和回读中的 X0 同步更名为 UNBOUND，保持端口总数不变，重新冻结候选 | `ConeInputs.specPorts`                       |

## 独立仿真

[Icarus 测试](../../../../formal/lean/scaled/simulate-independent.mjs)按固定信号名接线，直接运行工作台导出与独立规约。测试台另用整数循环移位与异或计算变化位，用 `requests & -requests` 选取最低有效请求。检测器覆盖全零、全一、逐位置一和逐位清零。下表的三种仲裁器每组跑遍全部局部输入，每组使用不同的起始偏移，并另加两行故障定位向量。各组之间没有穷举笛卡尔积。

Icarus Verilog 12.0 对下表五张图核对 197,466 行。再加上[32 路仲裁器和 96 输入活动检测器](performance-literals.md)，总计 198,722 行。七个正常电路均与各自的规约和算术结果一致。下列两列故障数分别统计对应变体与正常输出不同的向量。每次差异都只出现在预期的一个输出上。

| 电路       | 输入向量 | 错规约 | 错接线 |
| ---------- | -------: | -----: | -----: |
| 72 位检测  |      146 |     73 |      4 |
| 96 位检测  |      194 |     97 |      4 |
| 4 组 8 路  |      514 |      2 |    257 |
| 2 组 15 路 |   65,538 |      2 | 32,769 |
| 2 组 16 路 |  131,074 |      2 | 65,537 |

检测器错接 X44 后，只置 X0 即可使 Y0 从 1 变成 0。仲裁器把第一门输入 R0 改接下一组的首路请求，只置 E0 和 R0 即可使 G0 从 1 变成 0。错规约删掉最后一组末路授权所需的首路屏蔽项。测试从修改端子后的图稿重建导线并重新导出。

## 冷启动与重放

测试使用 Linux x86_64、Node 26.15.1 和 Lean 4.8.0，限制在逻辑 CPU 6 至 9。每次运行从空目录编译。GNU time 的 CPU 秒为用户态与内核态之和，峰值是单个进程的最大常驻内存。新建时从原始图稿输入重新导入、导出并提取端子表。重放时从回执恢复输入，核对所有模块、原文、图和输出选择并重建 Lean 证明。表中每格来自一次运行，各次负载不同，不能据此推断规模与耗时的比例。

| 样例            | 新建墙钟秒 | CPU 秒 |  峰值 KiB | 重放墙钟秒 | CPU 秒 |  峰值 KiB |
| --------------- | ---------: | -----: | --------: | ---------: | -----: | --------: |
| 72 位检测       |     306.37 | 213.23 | 1,147,196 |     191.81 | 174.84 | 1,155,920 |
| 96 位检测       |     421.35 | 258.20 | 1,445,752 |     182.85 | 173.26 | 1,430,176 |
| 4 组 8 路       |     224.34 | 162.36 |   822,872 |     129.60 | 121.17 |   860,428 |
| 2 组 15 路      |     147.59 | 134.65 | 1,206,528 |     236.66 | 151.38 |   957,040 |
| 2 组 16 路      |     147.72 | 136.30 | 1,191,692 |     184.67 | 128.96 | 1,084,492 |
| 96 位错规约     |     322.72 | 241.66 | 1,233,648 |     250.14 | 171.49 | 1,200,120 |
| 4 组 8 路错规约 |      96.61 | 100.86 | 1,077,840 |     112.70 | 111.06 |   979,356 |

后三份回执默认重放都退出 2，已证集合与记录一致。16 路图仍有四项超过局部枚举上限，两份错规约分别重算出原有的 Y95、G31 反例。新建 96 位完整证明时，`ConeActual` 用时 117.377 秒，离单进程上限很近。`ConeInputs`、`ConeBoard`、`ConePrepared`、`ConeCircuit` 依次耗时 95.565、81.126、33.842、14.738 秒。单项重放同样需要核对两份完整文本、接口和端子表。

只选正确规约的 Y95 时，第一次冷启动在并发负载下返回 `UNKNOWN / LIMIT`，没有已证结论。在同一预算下减少并发重试，Y95 通过，支持集为 X0 和 X95。整图保持 `PARTIAL / OUTPUT_SUBSET`。只选错误规约的 Y95 时，Lean 拒绝证明，检查器仍能单独找到上述反例。仅减少所选输出并不能保证降低峰值。

| Y95 单项重放                               | 墙钟秒 | CPU 秒 |  峰值 KiB | 退出码 |
| ------------------------------------------ | -----: | -----: | --------: | -----: |
| 正确规约，超限                             | 224.31 | 143.63 | 1,424,116 |      2 |
| 正确规约，通过                             | 116.32 | 121.84 | 1,444,820 |      0 |
| 错规约，`UNKNOWN / CHECK_FAILED`           | 130.78 | 128.18 | 1,444,788 |      2 |
| 错规约，首批限 100 毫秒，`UNKNOWN / LIMIT` | 245.22 | 142.69 | 1,285,512 |      2 |

压测还发现，初次失败后若重试超时，末位可能因排在队尾而保留 `RETRY_LIMIT`，已有的反例会随之消失。检查器现将局部比较与 Lean 的完成状态分开。表中最后一行虽然超时，重新求值仍确认了 X95 置一时的输出差异。只有超时、两张回读图没有发现差异时，不会返回反例。

另用正确的 96 位规约，将首批截止时间设为 100 毫秒。首个 `ConeCircuit` 收到 `SIGKILL`。本次拆批在重试预算内核对了 81 项，Y82 记为 `LIMIT`，其后按端口名排序的 14 项记为 `RETRY_LIMIT`，没有报告逻辑反例。[这份回执](pinch96.timeout.proof.json)只记录当次覆盖，其他机器的拆批结果可能不同。整个过程耗时 397.67 秒，CPU 243.37 秒，峰值 1,425,844 KiB。

默认重放该回执，81 项再次通过，保留 15 项未完成记录，退出 2。耗时 150.37 秒，CPU 148.20 秒，峰值 1,436,896 KiB。单独重试 Y82 后，Lean 对 X82 和 X83 的全部取值给出通过结论，仅有这一项记入本次结果。耗时 134.80 秒，CPU 130.87 秒，峰值 1,434,600 KiB。

### 工作台与旧回执

[工作台联调脚本](../../../../formal/lean/scaled/paired-spec.mjs)在本机回环地址启动临时服务，用配对客户端保存第 1 版图稿，发起 `verifyDocument`，再由工作台 `checkBinding` 核对下载内容。两份仲裁器回执与上表的新建回执完全一致。两次 JS 回读和参考比较均为 `UNKNOWN`，Lean 分别给出完整和部分结论。只改规约末尾空格或将文档另存为第 2 版后，旧结果都未通过绑定。服务也拒绝了针对旧版的证明请求。该测试使用内存工作区，不经过浏览器或桌面。

此外还从旧回执重放了三张没有独立规约的端子图，逐一核对原检查器和原结论。三份回执均未改动。另在没有端子表的临时输入中，为短异或模块提供一份带 2,048 个汉字注释、交换输入声明顺序的选择表达式规约。新建和重放均通过 16 项审计。

| 工作台或旧回执                  | 核对结果           | 墙钟秒 | CPU 秒 |  峰值 KiB |
| ------------------------------- | ------------------ | -----: | -----: | --------: |
| 工作台 2 组 15 路               | 32 / 32，19 项审计 | 115.34 |  98.14 | 1,314,052 |
| 工作台 2 组 16 路               | 30 / 34，18 项审计 | 114.41 | 116.22 | 1,435,360 |
| [64 位检测](pinch.proof.json)   | 64 / 64            | 191.63 | 113.74 | 1,138,204 |
| [72 位检测](pinch72.proof.json) | 72 / 72            | 171.53 | 108.19 | 1,056,248 |
| [96 位检测](pinch96.proof.json) | 96 / 96            | 106.28 | 106.72 | 1,444,944 |

## 同时核对候选 JSON 原文

普通逐输出回执用 JS 重建候选并核对摘要。为了把规范编码本身也交给 Lean，这次另从同一张图新建证明。附加的[联合定理](../../../../formal/lean/scaled/wide/ConeJoint.lean)同时要求三件事。

1. 从冻结对象重新编码的 `candidate.json` 与文件逐字符相等。
2. 独立规约确实存在。
3. 同一候选、端子表和输出清单满足原有的 `ConePins.Bound`，包含端子表原文核对、接线提取和所选输出等价。

先用原来的[候选原文检查器](../scaled-json/README.md)尝试。它在 2 组 15 路样例上耗尽内存，进程峰值为 1,575,912 KiB。在 96 位检测器上则遇到表达式递归上限。换用分块字节读取后，检查器读入了 84,891 字节的候选，但在合并检查字段时仍耗尽内存。

[分段证明](../../../../formal/lean/scaled/wide/ConeText.lean)复用逐输出检查已经读取的候选。先证明 9 段拼接的结果等于原编码 `Pins.bundle`，再逐段检查每个字段以及从该段至文件末尾的全部字符。规约的门列表在第 192、384 项切开，最后一段保留所有剩余节点，包括不足一组和超过 576 项的情况。分段处的逗号和空列表也有通用证明。Lean 4.8 的部分列表引理用到了 `propext`，这里用列表归纳重新证明了所需的结合律和分配律。

[联合核对记录](joint-text.json)绑定普通回执的完整字节和新增的四个 Lean 模块。它不改变工作台原有回执的范围。只有另外运行[联合脚本](../../../../formal/lean/scaled/joint-text.mjs)才能附加这五项审计。规范编码要求字段顺序、转义和空白完全一致，文件读取和字面量构造仍在信任边界内。对 `cones.json` 只核对解码后的名称和输入集合，不主张 Lean 证明了它的字节编码。

96 位变化检测器以同一端子表、导出、独立规约和 96 项输出做冷启动联合检查。原有 19 项和新增的 5 项均无公理依赖。再向 `candidate.json` 末尾加一个空格，解码结果不变，`ConeText.binding` 仍拒绝旧证明。连同负例共耗时 407.03 秒，CPU 321.06 秒，峰值 1,423,924 KiB。[2 组 16 路仲裁器](performance-split.md)和[96 输入活动检测器](performance-literals.md)也通过了同样的附加检查和空格负例。普通回执仍按各自原定范围验收。

## 复测命令

从仓库根目录运行。Lean 的可执行文件可通过 `SCHEMATIC_LEAN` 指定。仿真另需 `iverilog` 和 `vvp`，非默认安装目录可设 `IVERILOG_BASE`。

```sh
d=docs/evidence/hdl/scaled
f=formal/lean/scaled
vp exec node tests/hdl/independent-spec.test.js
vp exec node tests/hdl/scale.test.js
vp exec node "$f/simulate-independent.mjs"

# 由图稿新建，与已保存的回执逐项对照。16 路图使用新版分支证明。
for case in pinch72 pinch96 arbiter arbiter15 arbiter16; do
  vp exec node "$f/independent.mjs" "$case"
done
vp exec node "$f/joint-text.mjs" pinch96
vp exec node "$f/independent.mjs" pinch96 mutations
vp exec node "$f/independent.mjs" pinch96 fault
vp exec node "$f/independent.mjs" arbiter fault
vp exec node "$f/independent.mjs" pinch96 timeout
vp exec node "$f/paired-spec.mjs" arbiter15
vp exec node "$f/paired-spec.mjs" arbiter16

# 重放时，完整通过或明确选择的输出全部通过才退出 0。
for case in pinch72 pinch96 arbiter arbiter15; do
  vp exec node scripts/hdl-prove-cones.mjs --check "$d/$case.spec.proof.json"
done
vp exec node scripts/hdl-prove-cones.mjs --check "$d/arbiter16.split.proof.json"
vp exec node scripts/hdl-prove-cones.mjs --check "$d/pinch96.spec.proof.json" --output Y95
vp exec node scripts/hdl-prove-cones.mjs --check "$d/pinch96.timeout.proof.json" --output Y82
for case in pinch pinch72 pinch96; do
  vp exec node scripts/hdl-prove-cones.mjs --check "$d/$case.proof.json"
done

# 以下各项预期退出 2。整图保存部分结论，单独核对错误位则没有已证输出。
vp exec node scripts/hdl-prove-cones.mjs --check "$d/arbiter16.spec.proof.json"
vp exec node scripts/hdl-prove-cones.mjs --check "$d/arbiter.fault.proof.json"
vp exec node scripts/hdl-prove-cones.mjs --check "$d/pinch96.fault.proof.json"
vp exec node scripts/hdl-prove-cones.mjs --check "$d/pinch96.fault.proof.json" --output Y95
vp exec node scripts/hdl-prove-cones.mjs --check "$d/pinch96.fault.proof.json" --output Y95 --initial-ms 100
vp exec node scripts/hdl-prove-cones.mjs --check "$d/pinch96.timeout.proof.json"
```

[复测脚本](../../../../formal/lean/scaled/independent.mjs)可在模式后附加一个新路径保存当次回执，例如 `vp exec node formal/lean/scaled/independent.mjs pinch96 full ./my-check.json`。已存在的文件不会被覆盖。
