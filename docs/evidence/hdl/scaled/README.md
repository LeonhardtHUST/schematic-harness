# 从 HDL 原文逐输出重放 Lean 证明

在仓库根目录运行，需 Node 和 Lean 4.8.0。生成命令只写入新文件。`--diagram` 可指定一份独立的 `logic-ir/1.0`，省略时使用 JS 从原文读回的图。工作台还会附上端子表。在命令行可用 `--physical PINS.json` 提供同格式的二维字符串数组，配合图稿的 `--diagram` 使用。命令行先解析该数组，再写出紧凑的 `physical.json`。Lean 核对这份文件的原文，用户提供的空白和排版不在证明范围内。重放时直接取证书中保存的端子表。

```sh
d=docs/evidence/hdl/scaled
node scripts/hdl-prove-cones.mjs "$d/cascade.v" ./cascade.proof.json
node scripts/hdl-prove-cones.mjs "$d/neighbors.v" ./neighbors.proof.json --reference "$d/swapped.v"
node scripts/hdl-prove-cones.mjs --check "$d/partial.proof.json" --output Y11
node formal/lean/scaled/replay.mjs
```

[归档的部分证明](partial.proof.json)来自 [neighbors.v](neighbors.v) 与 [reverse.v](reverse.v)。两份源码都有 24 个输入和 25 个输出。Y0 至 Y23 各用相邻的两个输入，参考文件交换了异或的操作数。Lean 只需针对每个输出分别检查四种取值，结论适用于全部 24 位输入。Z 使用全部输入，参考文件将异或项倒序。当前检查器未对异或重新排序，24 位又超出了局部枚举的 16 位限制，所以保留 `Z / UNKNOWN / SUPPORT_LIMIT`。即使其他输出都已证明，整图仍显示 `PARTIAL`。

```sh
# 两条命令均返回退出码 2，表示整图证明尚未完成。第一条仍会保存部分证明。
node scripts/hdl-prove-cones.mjs "$d/neighbors.v" ./partial.json --reference "$d/reverse.v"
node scripts/hdl-prove-cones.mjs --check ./partial.json
```

生成和重放都可重复指定 `--output 名称`。显式选中的所有输出通过时命令返回 0。只选 Y11 时，回执中唯一的输出为 `Y11 / PROVED`，整图保持 `complete: false`。重放会重新读入完整原文并校验图稿门图、各份回读图、所有声明和调度，只有行为等价的计算限于选定输出。接收方还需对照工程确认收到的图、源码、版本和所选输出。文件没有数字签名。

## 一组输出未通过时

[三输出用例](mixed.v)导入工作台后生成结构级 Verilog。参考文件把 MIDDLE 的异或换成与，FIRST 和 THIRD 保持不变。整组证明未通过，检查器缩小范围，最终同时证明 FIRST 和 THIRD，MIDDLE 记录为 `UNKNOWN / CHECK_FAILED`。内核拒绝证明只说明本次未通过，不能单凭这个状态报告反例。

[带端子表的部分证明](mixed.proof.json)保留了导出文件、参考原文、物理接线和三个输出的结果。以下命令分别重放两项已证结果和单个输出。第一条命令报告 `PARTIAL` 并返回 2，第二条只检查 THIRD 的行为，验证通过时返回 0。

```sh
node scripts/hdl-prove-cones.mjs --check "$d/mixed.proof.json"
node scripts/hdl-prove-cones.mjs --check "$d/mixed.proof.json" --output THIRD
```

每次重试都把先前通过的输出纳入同一条新定理。只有整组通过定理类型检查、文件绑定和公理审计后才扩充已证集合。初次尝试后最多再检查 12 组，每组至多 30 秒，重试合计最多 120 秒。达到时间或内存上限记 `LIMIT`，用尽重试预算后未处理的输出记 `RETRY_LIMIT`。公共输入、调度或整张端子表都需要先通过，任一项失败则全部输出保持 `UNKNOWN`。

`cones.json` 的摘要绑定已证输出及其输入集合，`skipped.json` 的摘要单独绑定运行中未通过的输出及原因。默认重放重新证明全部正面结论，保留原有未完成记录。如果一个输出单独可证，但与先前的结果合在一起超过预算，本轮仍记为 `UNKNOWN`。可指定 `--output` 单独重试其中一项。本机超时由运行环境决定，重放不要求再次触发同一超时。

### 首批超时与单项重试

生成和重放均可用 `--initial-ms N` 将第一次输出证明的整批时间限制在 1 至 120000 毫秒内。计时从写入输出清单开始，包含本批定理和审计。未指定时沿用每个 Lean 子进程 120 秒的限制。公共输入检查和后续拆批各自计时。到达截止时间才返回的结果不计为成功。

在 Linux 上用未改动的 [mixed.v](mixed.v) 运行[超时测试](../../../../formal/lean/scaled/timeout.mjs)。脚本通过 Node 的 `child_process` 诊断通道观察实际进程退出情况。[回执](timeout.json)显示，首批设为 100 毫秒，第一次编译 `ConeCircuit` 时收到 `SIGKILL`，两次拆批正常退出。最终定理覆盖 FIRST 和 MIDDLE。THIRD 与前两项合在一起正好是超时的原批次，保留 `UNKNOWN / LIMIT`。默认重放核对这两项已证结果和原记录。单独重试 THIRD 也通过，所得定理只覆盖 THIRD。

```sh
vp exec node formal/lean/scaled/timeout.mjs
d=docs/evidence/hdl/scaled
# 本机的首批超时返回 2，仍会保存部分证明。
vp exec node scripts/hdl-prove-cones.mjs "$d/mixed.v" ./timeout.proof.json --initial-ms 100
vp exec node scripts/hdl-prove-cones.mjs --check ./timeout.proof.json --output THIRD
```

## Lean 检查和性能

- [ConeIndex.lean](../../../../formal/lean/scaled/ConeIndex.lean)把声明、网名和方程按八位标记分桶。桶内仍比较完整对象，包括方程右侧。`Scaled.scheduling` 证明索引检查与原先的 `HDL.certified` 对所有模块及调度给出相同布尔值。
- [ConeSchedule.lean](../../../../formal/lean/scaled/ConeSchedule.lean)先检查调度是否逐条等于原方程，驱动顺序是否为内部节点后接输出。若满足这两个条件，只对输入单独查重。每步写入时都须证明新名字未出现在输入和此前写入中，据此推出整个声明表无重复。`Scaled.readyEq` 证明通过后仍满足完整调度检查。其他情况使用原有算法。
- [ConeInputs.lean](../../../../formal/lean/scaled/ConeInputs.lean)分开核对词法、语法、各图的调度和接口。主文件的词法和语法先用 `kernelEq` 交给内核逐项归约，再由等式导出原检查结论，省去对长列表的第二次比较。仅当图稿的门图和调度都与回读结果相同时才复用调度证明。端口表完全相同可直接推出接口相同，顺序不同时仍核对两个方向的集合。全程不使用 `native_decide`。
- [ConeTheory.lean](../../../../formal/lean/scaled/ConeTheory.lean)按调度顺序把展开后的表达式存入分桶索引，桶内比较完整名字。`Scaled.expandEq` 证明对任意输入赋值和任意网名，查表结果与顺序执行相同。结构相同的表达式无需枚举。结构不同时，Lean 会检查给出的输入集合是否包含两边表达式读到的全部变量，随后验证所有局部取值。若指定参考文件，还要分别检查参考原文与其回读图、参考原文与导出原文。
- [ConeAudit.lean](../../../../formal/lean/scaled/ConeAudit.lean)重读实际文件和输出选择并核对定理类型。[ConeFull.lean](../../../../formal/lean/scaled/ConeFull.lean)只在所选输出覆盖全部观察端口时生成 `ConeCircuit.complete`，结论与标量前端的 `HDL.Verified` 相同。仅有逻辑图时完整证明审计 16 项，部分证明审计 15 项。提供端子表时再审计 3 项，各项均无公理依赖。
- [服务端](../../../../packages/hdl/proof-cones.js)沿用标量证明的原文、词元与候选大小限制。单个 Lean 进程限 120 秒、1536 MiB。每次规划最多访问 100 万个输入或节点引用，各输出输入列表的 JSON 文本合计最多 100 万字符，超出后相应输出标记 `PLAN_LIMIT`。缺少同名端口会标记 `PORT_MISMATCH`，整图的接口核对也会失败。

[回执](report.json)由 [重放脚本](../../../../formal/lean/scaled/replay.mjs)在临时空目录重建。额外测试向原文末尾加空格、从 Y0 的输入集合中删除一项、只证明 Y0 后请求完整证明，三项均被拒绝。另选取落入同一桶的两个输入名 `Aa` 和 `BB`，只把图中的异或门换成与门。声明和调度检查通过，等价证明被内核拒绝。交换两个输入端口的位置仍通过，直接在文件中重复一个输入则被拒绝。端子表的两项负例分别更改已证的端子表、把 FIRST 与门的 A 引脚改接 B。前者重读时失败，后者重新提取门图时失败。

### 本地运行记录

[72 门和 96 门复测](performance-bytes.md)记录长文件的递归错误、分步端子检查和完整证明。[上一轮](performance-pins.md)比较 47 门和 64 门两张图。[此前三组复测](performance.md)分别检查 128 输入、254 门的完整证明，三个输出中的错线隔离，以及从部分证明重放单个输出。

下表为此前逐输出证明与标量入口的对照，保留当时的数值供查阅。测试机为 Linux x86_64，Node 26.15.1，Lean 4.8.0。每次从空目录编译，用 GNU time 记录命令耗时和进程峰值常驻内存。

| 输入                                                                              | 旧标量证明                             | 按输出证明            | 时间     | 峰值内存      |
| --------------------------------------------------------------------------------- | -------------------------------------- | --------------------- | -------- | ------------- |
| [cascade.v](cascade.v)，128 个输入、254 门、3 个共享中间结果的输出                | 触发递归限制                           | 3 个输出全部通过      | 52.29 秒 | 1,250,564 KiB |
| [neighbors.v](neighbors.v) 与 [swapped.v](swapped.v)，24 个输入、47 门、25 个输出 | 全局输入超过 16 位，结构不同时无法证明 | 25 个输出全部通过     | 26.05 秒 | 715,688 KiB   |
| [neighbors.v](neighbors.v) 与 [reverse.v](reverse.v)                              | 未运行                                 | 24 个输出通过，Z 超限 | 23.87 秒 | 715,584 KiB   |
| 从部分证明中选择 Y11                                                              | 旧入口不提供输出选择                   | Y11 通过              | 22.67 秒 | 715,244 KiB   |

### 工作台调用

[ConeBoard.lean](../../../../formal/lean/scaled/ConeBoard.lean)按规范格式重编码端子表并逐字符核对 `physical.json`。它复用既有的器件、引脚和供电定义，对大集合执行分桶检查。`ConeBoard.checkEq` 证明对任何端子表和门图，检查结果与原先的 `Pins.checked` 相同。[ConePins.lean](../../../../formal/lean/scaled/ConePins.lean)证明从端子表提取的电路在已选输出上与导出的 HDL 一致。即便只有部分输出通过，也需要先核对整张表。

[ConeLookup.lean](../../../../formal/lean/scaled/ConeLookup.lean)给端口标签、驱动端和负载建索引。端口标签一次解析完再查重，避免处理每一对标签时都重建其余键的列表。桶内仍按完整名字查找。`getEq` 证明查找结果与原始列表相同，即使两个名字落在同一桶，或同一键出现多次。驱动端、端口和标签的唯一性另行检查。

[64 门用例](pinch.v)的每个输出是两个相邻输入的异或，最后一门连接 X63 和 X0。下面两条命令分别重放[整图证明](pinch.proof.json)，以及从裸门图重新导出并检查三种错误。第二条命令检查端子表与定理的绑定，还会把第一门的 A 引脚从 X0 改接同桶的 X44，再单独尝试重复一对标签。旧端子表、接错线和重复键都应被拒绝。

```sh
vp exec node scripts/hdl-prove-cones.mjs --check docs/evidence/hdl/scaled/pinch.proof.json
vp exec node formal/lean/scaled/pins.mjs
```

旧版带端子表的回执只在重放时使用[归档检查器](../../../../formal/lean/scaled/legacy/ConeBoard.lean)。启动 Lean 前先核对整套模块名及源码摘要。删除新版回执中的索引模块、混入旧版检查器或更改证明目标均会被拒绝。两版都审计相同的三个端子表目标。新生成的回执始终使用索引模块。

当导出文件或参考文件超过 6 KiB 时，检查器分块表示原始字节，分步核对元件、接线和方程。[72 门回执](pinch72.proof.json)和 [96 门回执](pinch96.proof.json)均证明了全部输出。见[运行记录和负例](performance-bytes.md)。

[工作台回归脚本](../../../../formal/lean/scaled/workbench.mjs)将 neighbors 导入裸门图，再按真实导出接口生成结构级 Verilog。24 位输入超出了工作台直接枚举的范围，图稿回读和参考比较均显示 `UNKNOWN`。[实际回执](workbench.json)中，指定 swapped 后 Lean 证明了全部 25 个输出，改用 reverse 后只证明 24 个。两例均核对 47 个门的端子表。修改端子或在证书中交换两个输出的名字，工作台都拒绝下载。这项测试直接调用工作台的操作层和证明服务，不经过浏览器。

```sh
node formal/lean/scaled/workbench.mjs
```

## 入口差分

[共用用例](../../../../tests/hdl/scale.test.js)把相同原文交给六个前端，并分别检查标识符、位宽和源码长度的临界值。这组差分直接调用 JS 前端，Lean 另用各组冻结文件重放。

| 语法                                            | 接受入口             |
| ----------------------------------------------- | -------------------- |
| 标量连续赋值                                    | 标量证明、向量、层次 |
| 带 UTF-8 BOM 的标量文件，或带条件运算的标量赋值 | 标量证明             |
| 等宽向量连续赋值                                | 向量、层次           |
| 参数化组合模块                                  | 层次                 |
| 单个标量 `always_ff`                            | 单时钟、向量时序     |
| 向量寄存器和填充值                              | 向量时序             |
| 两个有状态实例                                  | 层次时序             |
| 条件综合注释                                    | 六个入口均拒绝       |

标量证明限定单个词元 256 个字符。其余五个入口的标识符上限为 128。支持向量的四个入口都在 256 位通过、257 位拒绝。分词器用 JS 字符串长度限制输入，标量证明入口另按 UTF-8 字节数检查 1 MiB 上限，两者在长中文注释处可能不同。

逐输出证明仍依赖端口适配和从图稿生成端子表的过程。`cascade.v` 和带 `swapped.v` 参考的 `neighbors.v` 另经[候选原文核验](../scaled-json/README.md)，按输入摘要对照。普通逐输出回执本身不包含这项检查。未提供端子表的旧凭证和命令行用例只覆盖逻辑图。它只覆盖受支持的二值标量组合语义。时序轨迹与层次展开分别由对应检查器处理。
