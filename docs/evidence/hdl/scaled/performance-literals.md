# 直接核对大输入集合

[活动检测器](busy96.v)把 96 个输入逐个相或，末级再取反。每个输出都读取全部 96 个输入，最长路径有 96 个门。[独立规约](busy96.spec.v)从另一端逐个检查输入是否为零，再推导 `busy` 和 `idle`。工作台图稿有 96 个门，规约回读后有 193 个门。[完整回执](busy96.spec.proof.json)覆盖两个输出。Lean 的结论适用于任意二值输入，包括所有同时有效的输入组合。

[单组 32 路仲裁器](arbiter32.v)在共享的禁止信号链上逐级处理请求。96 个门中有 31 个门的输出供多处使用，最长路径有 34 个门。[独立规约](arbiter32.spec.v)列明每项授权所需的条件，按每 8 个请求分组复用屏蔽项，回读后有 464 个门。G15 依赖 17 个输入，G16 至 G31 及 I0 分别依赖 18 至 33 个输入。G31 只在 E0 和 R31 为一、R0 至 R30 全为零时成立。

两张图都经[工作台导入器](../../../../packages/hdl/import.js)的 `gates` 模式生成，再由结构级导出器和端子提取器生成证明输入。该模式每个门使用一个器件，导入前最多允许 100 个非常量门。这个限制仅适用于这种绘图方式。

## 如何避免逐行枚举

以 `busy = 0` 为例。在门图中，一个或门输出为零，当且仅当它的两个输入都为零。逐级展开，得到 96 对「输入名、所需电平」。规约先对与式取反，所以要求与式为一。逐个反相后得到相同的条件，只是顺序颠倒。二值输出为零的条件等价，即可推出两个输出总是相同。

[ConeLiterals.lean](../../../../formal/lean/scaled/literals/ConeLiterals.lean)在原来的调度展开证明之后执行以下检查。

1. `Literals.characterizes` 对表达式归纳，证明目标值成立当且仅当每个输入都符合清单上的电平。反相会翻转目标值。与式可分解目标 1，或式可分解目标 0。目标或运算不适用时，检查器不生成清单。
2. `Literals.matched` 用原有分桶索引检查两份清单互相包含。桶内仍比较完整输入名和电平，重复同一条件不影响结论。相同名称要求不同电平时，不能只按名称消去条件。
3. `Literals.localEq` 把结果还原到两份实际调度。`Literals.observations` 和 `Literals.verified` 将结论传递到同一份图稿与规约的任意合法解。两份原文及其回读、图稿与导出、端子与图稿的核对沿用原检查器。只有独立规约与导出之间的比较可走这条路径。

[规划器](../../../../packages/hdl/proof-cones.js)先合并图稿、导出和规约对每个输出读取的输入。结构相同的结果可直接核对。结构不同且图稿与导出相同的情况下，最多 16 个输入用局部枚举，17 个可[拆成两支](performance-split.md)。18 个或更多输入须在同一目标值下都能分解成上述条件。一般的异或重排、选择器和不符合分解条件的混合逻辑仍保留 `UNKNOWN / SUPPORT_LIMIT`。检查器不宣称覆盖任意布尔函数。

对大输入集合，共享节点每展开一次就计入一次访问。总访问数达到 100 万后，后续项保留 `PLAN_LIMIT`。[边界测试](../../../../tests/hdl/independent-spec.test.js)用 18 个输入和 16 次重复引用检验此限制。检查器仍要求输入集合只含模块输入并覆盖两个表达式读取的全部变量。JS 规划只选择要尝试的证明，不给任何项记通过。

## 仿真与反例

[Icarus 测试](../../../../formal/lean/scaled/simulate-independent.mjs)另用整数是否为零预测两个输出。全零、全一、逐位置一和逐位清零共 194 行都与工作台导出及规约一致。把 `idle` 规约中的 `~X95` 去掉，1 行出错。把最后一个反相器的 A 端从 `busy` 改接 X0，96 行出错。两种改动都只影响 `idle`。

32 路仲裁器分别在使能和禁用时检查全零、全一、每个单独请求和所有两路同时请求的组合，另重复两行故障定位向量，共 1,062 行。每行都用整数运算 `requests & -requests` 独立核对请求优先级。删掉 G31 规约的 `~R0` 后，有 2 行出错。第一门的 A 端从 R0 改接 R1 后，有 64 行出错，只影响 G0。仿真没有遍历全部 33 位输入组合。

首批 Lean 比较未通过时，JS 可尝试让每一边的清单成立，把未指定的相关输入分别全置零或全置一，再在两张完整回读图上重算。只有实际不一致的输入会作为反例。检查器凭此调整重试顺序，重试仍需全部通过 Lean 验收。

例如 [96 输入错规约](busy96.fault.proof.json)中，只有 X95 为一时，`idle` 在导出中为 0，在规约中为 1。首批输出比较用时 8.064 秒，Lean 拒绝了等价命题。随后单独核对 `busy`，输出比较用时 4.987 秒，声明与文件绑定、端子审计也都通过。`idle` 保留 `UNKNOWN / CHECK_FAILED`，整张图没有完整性定理。

[32 路仲裁器错规约](arbiter32.fault.proof.json)在 E0、R0 和 R31 置一、其余全零时产生错误。R0 优先，门图给出 G31 为 0，错规约却给出 1。按名字排序，G31 是第 26 项。首批比较在 10.653 秒被拒绝。重试先证明前 25 项，加入 G31 失败，再将前 25 项与后 7 项一同证明。最终 32 项通过，只有 G31 保留 `UNKNOWN / CHECK_FAILED`。默认重放重新证明了这 32 项，再次算出同一条反例，退出码为 2。24 项审计、全部模块摘要和输出记录均与归档一致。

另从正确的活动检测器重建一次证明，先运行[同桶输入名、不同电平、重复条件和德摩根律检查](../../../../formal/lean/scaled/literals/Examples.lean)，再分别改动证明输入。两次都要求 `ConeCircuit` 在构造 `prepared` 的等式前提时被内核拒绝。超时、内存不足、文件解析失败都不能满足这项要求。含原始完整检查共耗时 334.70 秒，CPU 222.47 秒，峰值 1,152,140 KiB。

- 将 `idle` 输入清单首项 X0 换成 X1，仍有 96 项，但 X1 重复且缺少 X0。Lean 在 10.378 秒拒绝。
- 恢复原清单，把规约中的 `~X95` 改成 `X95`。所有名称和支持集都不变，重新冻结两份原文及回读，重新核对调度和展开表。前三个步骤都通过，输出比较在 15.872 秒被拒绝。

## 256 个标量输入

[256 输入的平衡树](fanin256.v)要求每个字节的最低位为 0、其余位为 1，D0 是第一个字节的最低位。共 255 个与门和 32 个反相器，最长路径有 9 个门。[逆序树](fanin256.spec.v)以相反顺序组织同一组条件。[Lean 回执](fanin256.spec.proof.json)把全部 256 个输入绑定到输出 Y，对任意输入证明两份原文的结果一致。两份原文合计 5,875 字节，虽低于普通分块阈值，仍按大输入集合的规则分段检查。

另写了[逐字节规约](fanin256.bytecheck.v)。每个字节只要最低位为一或高七位中存在零，就将该字节标为错误。32 个字节全都没有错误时，Y 才为一。规约回读后为 255 个门。[独立规约回执](fanin256.bytecheck.proof.json)证明它与原始 287 门与树在任意输入上等价，22 项审计均无公理依赖。

Icarus 在全零、全一、32 个 `0xfe` 及从该值逐位翻转一次的 256 行上核对两份规约和原始与树。共 259 行都与整数判据一致。仅反转对 D248 的要求后，有两行结果改变。加上此前七张图稿，合计 198,981 行。[两项奇偶校验](performance-parity.md)再增加 708 行。[可选回归测试](../../../../tests/hdl/independent-spec.test.js)逐项核对十个样例的 199,689 行输入和每种故障改变结果的行数。

再用改错 D248 的规约新建证明，输入名和支持集保持不变。唯一输出 Y 未通过等价检查，命令在 79.02 秒后以 `UNKNOWN / CHECK_FAILED` 退出，峰值 1,100,484 KiB，没有写出证明文件。JS 在两份回读上重算全部 256 位，32 个字节均为 `0xfe` 时导出为 1、错规约为 0。该反例来自回读求值，Lean 未证明反例命题。

这项压力测试直接读取标量 Verilog，没有端子表，也没有经过图稿导入器或工作台。它检验一个输出读取大量输入时的等价证明。时序信号、总线类型、物理器件数量与布局均不在此项验证范围内。

## 工作台定位反例

在隔离的本机回环服务上，用无头 Chromium 打开[96 输入图稿](busy96.v)对应的 IR，保存为工程第 1 版，填入接口，选用结构级导出和缺少 `~X95` 的错规约。浏览器的直接源码导入要求逻辑比较返回 `PASS`。本例超过整表枚举上限，测试先用导入器生成 IR，再通过文件入口打开，保留源码导入的原有限制。

整表比较显示 `UNKNOWN`。Lean 仅证明 `busy`。工作台从回读反例中找到 X95 为 1、其余为 0 这一行，显示 `idle` 参考为 1、导出为 0。点“导出第 292 行”选中 `not (G96, G95);`，点“定位引脚 G96.Y”后图稿圈出反相器的输出脚。重新打开面板后，旧的反例和下载按钮消失。含浏览器绑定测试的命令耗时 98.52 秒，单进程峰值 1,162,204 KiB。

核验记录的 `coneCounterexample` 保留输出名、全部输入、导出值和参考值。下载的 Lean 证明包与[命令行部分证明](busy96.fault.proof.json)内容一致。反例独立于证书，工作台收到后会重新解析本次导出与参考，在这两份回读和图稿门图上重算同一行，检查该输出确实未获证明。改错输出名、翻转输入、省略输入、交换输出值或抹平差异均无法通过。定位只表明发生差异的输出，无法由此断定某个输入脚接错。

[另一个浏览器用例](../../../../tests/hdl/independent-spec.test.js)只有一个输出，图稿要求 X0 到 X16 为 1、X17 为 0，错规约却要求全部为 1。结果为 `UNKNOWN / CHECK_FAILED`，工作台显示“X17 为 0，其余为 1”，导出为 1、参考为 0。核验记录可以下载，但没有证明包。清除参考后，反例及记录随即失效。命令耗时 38.79 秒，单进程峰值 832,496 KiB。

## 冷启动记录

各次均用 Linux x86_64、Node 26.15.1、Lean 4.8.0，在逻辑 CPU 6 至 9 上从空目录编译。每个 Lean 进程仍限 120 秒、1536 MiB、单线程。GNU time 记录用户态与内核态 CPU 秒数之和与单个进程峰值常驻内存。各行各测一次，期间系统负载不同。

| 电路与命令                                        |    输出 | 审计项 | 墙钟秒 | CPU 秒 |  峰值 KiB |
| ------------------------------------------------- | ------: | -----: | -----: | -----: | --------: |
| 96 输入活动检测，新建                             |   2 / 2 |     25 | 201.77 | 134.31 |   978,512 |
| 96 输入活动检测，命令行重放                       |   2 / 2 |     25 | 161.18 | 150.17 | 1,163,564 |
| 96 输入活动检测，配对工作台                       |   2 / 2 |     25 | 210.50 | 169.96 | 1,145,552 |
| 96 输入活动检测，错规约                           |   1 / 2 |     24 | 159.59 | 145.00 | 1,163,828 |
| 96 输入活动检测，错规约重放                       |   1 / 2 |     24 | 161.35 | 151.63 | 1,153,896 |
| [单组 32 路仲裁，新建](arbiter32.spec.proof.json) | 33 / 33 |     25 | 145.05 | 132.03 | 1,189,852 |
| 单组 32 路仲裁，命令行重放                        | 33 / 33 |     25 | 193.40 | 156.31 | 1,224,788 |
| 单组 32 路仲裁，配对工作台                        | 33 / 33 |     25 | 192.56 | 181.61 | 1,225,984 |
| 单组 32 路仲裁，错规约                            | 32 / 33 |     24 | 233.61 | 186.93 | 1,078,292 |
| 单组 32 路仲裁，错规约重放                        | 32 / 33 |     24 | 114.87 | 109.95 | 1,224,168 |
| 256 输入标量，逆序树                              |   1 / 1 |     22 | 205.89 | 148.04 | 1,098,180 |
| 256 输入标量，逆序树重放                          |   1 / 1 |     22 | 153.53 | 138.82 | 1,097,476 |
| 256 输入标量，逐字节规约                          |   1 / 1 |     22 | 169.69 | 149.40 | 1,072,460 |
| 256 输入标量，逐字节规约重放                      |   1 / 1 |     22 |  99.72 |  94.27 | 1,077,004 |

96 输入活动检测新建时，通用引理 `ConeLiterals` 编译耗时 2.641 秒。比较输出耗时 10.157 秒，核对声明及文件绑定、端子、完整性分别耗时 2.432、1.144、0.795 秒。32 路仲裁器相应五项依次用时 0.825、9.839、3.828、1.452 和 1.340 秒。两次完整检查各有 25 项审计，均无公理依赖。证明从输入的端子表、门图、两份 HDL 原文及回读开始，工作台导入器、图稿坐标和规约是否满足设计意图需要另行核对。

[配对工作台测试](../../../../formal/lean/scaled/paired-spec.mjs)通过隔离的本机回环地址访问内存工作区，未启动桌面界面。分别保存活动检测器和单组 32 路仲裁器的第 1 版后，`verifyDocument` 的 JS 回读比较和规约比较均为 `UNKNOWN`，Lean 给出 `PROVED / diagram-export-reference`。工作台的 `checkBinding` 接受原图和规约，两份回执分别与命令行生成的一致。规约末尾加空格、另存第 2 版后重用旧结果都被拒绝，再请求核验第 1 版时服务报告 `REVISION_CONFLICT`。

活动检测器另做了[候选原文联合检查](performance-spec.md#同时核对候选-json-原文)。先从图稿重新生成并核对普通回执，再用同一候选、规约、接线和输出集合核对规范 JSON 编码。原有 25 项和附加 5 项均无公理依赖。向候选文件末尾添一个空格后，`ConeText.binding` 拒绝原证明。含负例共耗时 255.58 秒，CPU 242.88 秒，峰值 1,160,620 KiB。[记录](joint-text.json)绑定普通回执的原文摘要和附加模块摘要。

## 复测

```sh
f=formal/lean/scaled
d=docs/evidence/hdl/scaled
# 需要 iverilog 和 vvp。去掉环境变量时只运行无需外部仿真的测试。
SCHEMATIC_TEST_HDL=1 vp exec node --test tests/hdl/independent-spec.test.js
# 另外需要本机 Lean 4.8.0 及 Chromium。下列命令用无头浏览器测试已保存的工程。
SCHEMATIC_TEST_PROOF=1 SCHEMATIC_EDITOR_BROWSER="$(command -v chromium)" vp exec node --test --test-name-pattern='96-input diagram|wrong 18-input' tests/hdl/independent-spec.test.js
vp exec node "$f/independent.mjs" busy96
vp exec node "$f/independent.mjs" busy96 fault
vp exec node "$f/independent.mjs" busy96 mutations
vp exec node "$f/joint-text.mjs" busy96
vp exec node "$f/independent.mjs" arbiter32
vp exec node "$f/independent.mjs" arbiter32 fault
vp exec node "$f/paired-spec.mjs" busy96
vp exec node "$f/paired-spec.mjs" arbiter32
vp exec node scripts/hdl-prove-cones.mjs --check "$d/busy96.spec.proof.json"
vp exec node scripts/hdl-prove-cones.mjs --check "$d/arbiter32.spec.proof.json"
vp exec node scripts/hdl-prove-cones.mjs "$d/fanin256.v" ./fanin256.json --reference "$d/fanin256.spec.v"
vp exec node scripts/hdl-prove-cones.mjs --check "$d/fanin256.spec.proof.json"
vp exec node scripts/hdl-prove-cones.mjs "$d/fanin256.v" ./bytecheck.json --reference "$d/fanin256.bytecheck.v"
vp exec node scripts/hdl-prove-cones.mjs --check "$d/fanin256.bytecheck.proof.json"

# 错规约保留部分结论，命令退出 2。
vp exec node scripts/hdl-prove-cones.mjs --check "$d/busy96.fault.proof.json"
vp exec node scripts/hdl-prove-cones.mjs --check "$d/arbiter32.fault.proof.json"

# 只有一个输出，错规约导致没有通过项。命令退出 2，且不生成 unused.json。
scratch=$(mktemp -d)
sed 's/D248 |/~D248 |/' "$d/fanin256.bytecheck.v" > "$scratch/flipped.v"
vp exec node scripts/hdl-prove-cones.mjs "$d/fanin256.v" "$scratch/unused.json" --reference "$scratch/flipped.v"
```
