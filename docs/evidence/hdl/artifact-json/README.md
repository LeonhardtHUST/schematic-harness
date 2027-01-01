# 用 Lean 把实例表和图稿原文接到时序证明

[多层样例](report.json)以 [tower.sv](../nested/tower.sv) 为输入，核对 `source.sv`、`parameters.json`、`sequential.json`、`instances.json` 和 `diagram.json` 五份文件。六个实例、八位状态、六片芯片。16 项审计目标均无公理依赖。最后一个定理重新读取五份文件，防止候选换过之后继续复用之前的证明。

## 实际证明了什么

1. [解码器](../../../../formal/lean/artifact-json/ArtifactJSON.lean)核对两个新增文件的原文分块、全部词元和对象树。每个对象在转义解码后检查键名唯一。解析必须消费全部输入。对同一份输入，执行成功与语法推导存在等价，两个成功的推导产生相同的结果。
2. [实例表](../../../../formal/lean/artifact-json/ArtifactTables.lean)按源码产生的实例树重新计算每行的路径、模块名、参数、局部端口连接以及完整状态名。父行包含全部后代状态。同名叶实例在不同父实例中有各自的状态。
3. 图稿按字段检查端口、器件、封装引脚、供电、未用引脚和单元分配。每条线的引脚与网络标签须和引脚表一致，声明的网络集合须覆盖引脚和外部端口且没有多余项。索引只用来加快查找，`Artifact.wires` 证明检查与直接比较集合、排除重复引脚等价。
4. [联合定理](../../../../formal/lean/artifact-json/ArtifactLink.lean)要求时序 JSON 解码器和源码证明使用同一台状态机。图稿提取器使用相同的组合求值顺序，去掉参数声明，保留专化后的位宽、控制、状态和逻辑。在任意初态和有限事件序列下，源程序的状态与输出轨迹等于从这份图稿提取的物理板轨迹。[审计器](../../../../formal/lean/artifact-json/ArtifactAudit.lean)同时复查定理类型、输入和公理依赖。

## 归档与复验

| 输入                            | 核验范围                                                                                                         |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| [tower，W=2](report.json)       | 工作台导出的紧凑 JSON，包含多层实例和实体封装。默认重放还验证 11 个负例                                          |
| [pipeline，W=2](cli.json)       | 命令行导出的单层实例、参数、带缩进的时序 IR，以及从工程文件取出的三片芯片图稿                                    |
| [pipeline，W=2](pipeline.json)  | 只附实例表。把每行和端口字典的键顺序反转，键名 `path` 写为 `\u0070ath`，使用 CRLF。只证明到时序 IR               |
| [capture，W=1](capture.json)    | 单模块，不附实例表。核对触发器封装与概念门图稿                                                                   |
| [capture，W=8](capture8.json)   | 17 位状态、24 片芯片、115 条导线记录、90 条布线提示和 24,366 字节的图稿。按字段拆分检查                          |
| [capture，W=16](capture16.json) | 33 位状态、47 片芯片、221 条导线记录、178 条布线提示和 47,266 字节的图稿。联合检查源码、参数、时序 IR 和图稿原文 |

布线提示由时序 IR 生成。图稿中的导线记录保留物理端子，数量与提示不同。下文分别列出分段版和索引版的重放命令。工作台的 `--check` 按证书的模块清单选择对应模板，再用本地源码重算摘要。对仓库中没有保留的旧模板，仍需回到原提交重放。

单模块使用 [SV 前端](../sv-frontend/README.md)，单层和多层都使用[递归展开](../nested/README.md)。未提供的可选文件在命题中显式取 `none`，相应检查只要求缺省状态一致。核验范围见每份回执的 `receipts[0].hashes`，不能由目标数推断。

在仓库根目录使用 Lean 4.8.0 和 Node 运行。下面先重放默认样例，再核对实际导出件。

```sh
vp exec node --test tests/hdl/json-artifacts.test.js
vp exec node formal/lean/artifact-json/replay.mjs

src=docs/evidence/hdl/composition/pipeline.sv
base=$(mktemp -d)
vp exec node scripts/hdl-sequential-hierarchy.mjs "$src" "$base/ir" pipeline --param W=2
vp exec node scripts/hdl-sequential-diagram.mjs "$base/ir/sequential.json" "$base/out" packages
vp exec node -e 'const fs = require("node:fs"); const { ir } = JSON.parse(fs.readFileSync(process.argv[1])); fs.writeFileSync(process.argv[2], JSON.stringify(ir));' "$base/out/rebuilt.schematic.json" "$base/diagram.json"
vp exec node formal/lean/artifact-json/replay.mjs --check "$src" pipeline --param W=2 \
  --ir "$base/ir/sequential.json" --instances "$base/ir/instances.json" --diagram "$base/diagram.json"
```

图稿超过 8192 个字符或布线提示超过 40 条时，[分段证明](../../../../formal/lean/artifact-json/ArtifactSections.lean)把十个顶层字段逐一交给同一套语法，内核再核对每一段的剩余词元和完整对象。引脚关系分别检查两个方向的集合包含关系和唯一性。这样可以在相同的内存限制下处理较大的图稿，最终命题和审计目标保持不变。

### 复验 16 位时序图稿

[`capture.sv`](../registers/capture.sv) 的输入按升序编号，内部寄存器和输出按降序编号。`W=16` 时，`stage` 和 `q` 各占 16 位，`tag` 占一位。17 片双 D 触发器的最后一片只使用 A 单元，另有 30 片组合逻辑芯片。证明覆盖任意初态和有限事件序列，包括使能保持、上升沿更新和低有效异步复位。

八位和十六位图稿的布线提示都超过 40 条，两份图稿共用大图证明。原流程检查十六位样例时，源码等价、物理提取和词法三个阶段都曾耗尽 1536 MiB 内存预算。新流程保留原命题和资源上限，分别处理三处开销。

- [源码](../../../../formal/lean/artifact-json/ArtifactSource.lean)使用已证明等价的调度检查，把输出表达式分成每组 8 项来核对。
- [物理提取](../../../../formal/lean/artifact-json/ArtifactDrawing.lean)按完整名称核对索引命中结果。[驱动关系](../../../../formal/lean/artifact-json/ArtifactDrivers.lean)每组检查 24 项。
- [词法](../../../../formal/lean/artifact-json/ArtifactScan.lean)分组处理 2,993 段原文。内核把结果与 14,740 个词元逐一比对，再检查完整对象和引脚关系。[分段定理](../../../../formal/lean/artifact-json/ArtifactChunks.lean)把各段拼成一次 `List.mapM` 的结果，最后一段包含全部剩余项。

以下命令从工作台导出的紧凑文本重建联合证明。把 `width` 改为 8 可重放上一档。这里只运行 `artifact-json`。完整工作台和独立前端、板图的实测结果见[十六位记录](../design/README.md)。

```sh
width=16
base=$(mktemp -d)
vp exec node --input-type=module - "$base" "$width" <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareDesign } from './packages/hdl/design.js';
const source = readFileSync('docs/evidence/hdl/registers/capture.sv', 'utf8');
const { files } = prepareDesign({
  source, kind: 'sequential', top: 'capture', params: ['W=' + process.argv[3]], mode: 'packages'
});
for (const [name, text] of Object.entries(files)) writeFileSync(join(process.argv[2], name), text);
JS
cat > "$base/timed" <<'SH'
#!/bin/bash
set -e
if [[ ${!#} == ArtifactAudit.lean ]]; then
  cp *.olean *.json source.sv *Audit.lean "$AUDIT_DIR/"
fi
exec /usr/bin/time -a -o "$AUDIT_DIR/stages.tsv" -f "${!#}\t%e\t%M\t%x" lean "$@"
SH
chmod +x "$base/timed"
mkdir "$base/audit"
AUDIT_DIR="$base/audit" SCHEMATIC_LEAN="$base/timed" \
  /usr/bin/time -v vp exec node formal/lean/artifact-json/replay.mjs --check "$base/source.sv" capture --param "W=$width" \
  --ir "$base/sequential.json" --diagram "$base/diagram.json"
```

在 Linux 上用 GNU time 记录每个进程的耗时、最大常驻内存和退出码。上面的脚本把记录写到 `$base/audit/stages.tsv`，并保留审计所需的临时文件。每个阶段的时间取各进程之和，内存取最大值。机器上同时有其他任务，单次测量只用于定位开销。

| 阶段                     | W=8 秒 | W=8 峰值 KiB | W=16 秒 | W=16 峰值 KiB |
| ------------------------ | -----: | -----------: | ------: | ------------: |
| 物理板提取               |  28.45 |      764,520 |  119.98 |     1,360,064 |
| SV 源码                  |  17.64 |      758,836 |   49.55 |     1,178,232 |
| 时序 IR                  |   8.14 |      739,624 |   22.42 |       912,412 |
| 图稿分段、词法、语法     |  32.29 |    1,032,124 |   79.20 |     1,491,284 |
| 引脚和连通性             |  21.03 |      875,848 |   50.28 |     1,289,552 |
| 联合定理与审计           |   3.43 |      529,764 |    4.22 |       543,900 |
| 从空目录重放，含依赖编译 | 195.21 |    1,032,124 |  444.83 |     1,491,284 |

八位样例另做了一次对照，沿用原来的 SV 和物理板证明模板，使用相同的新图稿解析过程。对照组从空目录重放用了 383.22 秒，峰值为 1,196,308 KiB。两次重放的四份输入摘要、16 个目标和无公理检查结果相同。耗时差别主要来自 `SVEvidence.lean`，从 126.36 秒降到 16.75 秒。十六位样例的内存峰值出现在 `ArtifactFields.lean`，最大单进程耗时出现在 `ArtifactDrivers.lean`，为 70.90 秒。

### 工作台的数组分段检查

[原十六位证书](../design/capture16.design.json)在布线提示超过 90 条时采用 [ArtifactArrays](../../../../formal/lean/artifact-json/ArtifactArrays.lean)。它为器件数组和导线数组分别计算一个候选切点。前半段必须在逗号后结束，后半段沿用原解析器和剩余的步数预算。`Wide.prefixOk` 和 `Wide.halves` 把这两段还原到原来的 `items` 语法。内核核对切点两侧的原始词元、数组顺序和剩余输入，最后仍证明 `Wide.complete`。独立联合重放保留原有的字段证明和模块摘要。

同一份十六位输入分别跑两次完整工作台测试。沿用原字段检查时，`ArtifactFields.lean` 的峰值为 1,492,928 KiB。换成数组分段后，同一阶段为 1,121,188 KiB，下降约 25%。该阶段在临时目录中仍以 `ArtifactFields.lean` 编译，证书记录 `ArtifactArrays.lean` 的源码摘要。此时最占内存的是 `ArtifactDrivers.lean`，为 1,501,796 KiB。分段降低了语法检查的峰值，整条证明仍接近 1,536 MiB 的单进程上限。

另在工作台生成的编译目录副本中重查 `Wide.prefixOk`、`Wide.halves`、`Wide.part5`、`Wide.part7` 和 `Wide.complete`，均无公理依赖。分别给源码或 IR 追加换行，源码和时序审计器拒绝对应的旧证明。改接 U17.2、互换末两条导线引脚或给图稿追加换行，板图和联合审计器均拒绝旧证明。恢复原文后，联合审计的 16 项检查重新通过。

以下命令使用上节生成的四份文件。前两条分别运行独立审计器，用 `--segmented` 选择大图证明模板。第三条重跑工作台共用的编译和审计过程。重放完整下载包的命令见[工作台记录](../design/README.md)。

```sh
vp exec node formal/lean/sv-frontend/replay.mjs --check "$base/source.sv" --vector --segmented \
  --param W=16 --ir "$base/sequential.json"
vp exec node formal/lean/sequential-diagram/replay.mjs --check "$base/sequential.json" \
  "$base/diagram.json" --segmented
mkdir "$base/workbench"
AUDIT_DIR="$base/workbench" SCHEMATIC_LEAN="$base/timed" \
  vp exec node formal/lean/artifact-json/replay.mjs --workbench-classic --check "$base/source.sv" capture \
    --param W=16 --ir "$base/sequential.json" --diagram "$base/diagram.json"
(
  cd "$base/workbench" || exit 1
  printf '%s\n' 'import ArtifactFields' '#print axioms Wide.prefixOk' '#print axioms Wide.halves' \
    '#print axioms Wide.part5' '#print axioms Wide.part7' '#print axioms Wide.complete' > CheckArrays.lean
  LEAN_PATH="$PWD" lean -j 1 -s 65536 -M 1536 CheckArrays.lean
)
```

### 索引版的驱动关系与寄存器

[工作台](../design/README.md)仍证明原来的 `Diagram.driver`。旧版对每个驱动重新扫描线名、负载和门列表。[ArtifactIndexed](../../../../formal/lean/artifact-json/ArtifactIndexed.lean)把它们按名称索引，查到候选后再比较完整名称。`findGateEq` 证明查找结果等于原列表的首个匹配项，`sameDriver` 证明每个节点的提取结果与原函数一致。`DiagramProof.implementation` 仍覆盖完整的调度列表。

超过 64 个寄存器时，联合证明和独立板图审计都用 [ArtifactBanks](../../../../formal/lean/artifact-json/ArtifactBanks.lean)沿双 D 触发器的封装边界分四段检查。每个切点前的寄存器数为偶数。`Bank.join` 证明拼接时下一段的起始芯片号恰好增加已检查的封装数。最后一片即使只用一个通道，也要核对空闲端。索引仅用于查找 Q 所属网络，器件上的 D、时钟、置位、复位和空闲引脚仍按原编号读取。

[驱动对照](driver-profile.json)固定 W=16 的原始输入、提取结果和 `implementation` 命题，按旧、新、新、旧的顺序各启一个 Lean 进程。[寄存器对照](register-profile.json)固定 W=32 的 65 个寄存器，依次测四种 `channels` 证明，再倒序重复。这个样例刚好需要为最后一位再分配一片双触发器。表中取每种方法两次测量的较大值。峰值为进程最大常驻内存，心跳数取定理前后 `IO.getNumHeartbeats` 的差值。它们只衡量对应模块和定理，整轮峰值另见[工作台记录](../design/README.md)。

| 核验        | 方法         |  峰值 KiB |      心跳数 |
| ----------- | ------------ | --------: | ----------: |
| W=16 驱动   | 逐项扫描     | 1,318,912 | 247,039,910 |
| W=16 驱动   | 名称索引     |   693,236 |  15,786,467 |
| W=32 寄存器 | 直接检查     | 1,329,068 |  48,686,987 |
| W=32 寄存器 | 两段         | 1,022,020 |  51,103,353 |
| W=32 寄存器 | 四段         |   833,736 |  56,086,296 |
| W=32 寄存器 | 四段并索引 Q |   738,096 |  46,496,633 |

驱动关系的峰值下降 47.4%，心跳数减少 93.6%。寄存器仅分段会增加心跳数，加入 Q 索引后两项都低于直接检查。两次直接检查的峰值相差约 350 MiB，说明单次测量有明显波动。

另在 capture W=34 上对 `implementation` 试用 `Chunks.block`，按整段、两段、四段、四段、两段、整段的顺序复验同一命题。六次均无公理依赖。各方法取两次的较大值，峰值依次为 1,181,072、1,116,404 和 1,115,964 KiB，心跳数为 35,500,500、49,313,238 和 68,417,027。驱动分段最多只省约 5.5% 内存，心跳数至少增加 38%。因此只对寄存器分段，驱动列表仍整体核验。

[BankAudit](../../../../formal/lean/artifact-json/BankAudit.lean)核对 `schematic` 确实引用 `channels`。将 U33 空闲 B 通道的 12 脚从 GND 改接到 VCC 后，寄存器提取返回 `none`。以下命令需要 Lean 4.8.0 和 GNU time。

```sh
vp exec node formal/lean/artifact-json/driver-profile.mjs
vp exec node formal/lean/artifact-json/driver-profile.mjs --registers
```

### 最后一片双触发器

[BankBoundary](../../../../formal/lean/artifact-json/BankBoundary.lean)复验实际图稿的驱动、通道、板图提取和板图正确性。另有三个命题专查末片。最后一段必须含一个有效通道和三个空闲引脚名。保留原图却从结果中漏报末通道，提取结果无法与之相等。直接移除末片，提取返回 `none`。每份回执的这 7 项均无公理依赖，单列于工作台的目标计数之外。

下表是同一台机器上三个阶段的单进程最大常驻内存，单位为 KiB。各列按实际编译的模板命名。

| 图稿与回执                                        | 寄存器 | 末片 | ArtifactIndexed | ArtifactBanks | ArtifactLayout |
| ------------------------------------------------- | -----: | ---- | --------------: | ------------: | -------------: |
| [capture W=32](capture32-indexed-boundary.json)   |     65 | U33  |       1,129,316 |       748,232 |      1,096,520 |
| [capture W=34](capture34-indexed-boundary.json)   |     69 | U35  |       1,171,948 |       764,432 |      1,158,868 |
| [edge_capture W=34](edge34-indexed-boundary.json) |     71 | U36  |       1,190,740 |       784,468 |        999,348 |
| [panel W=12](panel12-indexed-boundary.json)       |    129 | U65  |       1,208,536 |       913,776 |      1,134,492 |

[EdgeHistory](../../../../formal/lean/artifact-json/EdgeHistory.lean)对恰好 100 片的 [edge_capture](../design/edge.sv) 多查 8 项。它绑定板图、原始 IR、接线提示和端口位序，复用 [Pipeline](../../../../formal/lean/nested/Pipeline.lean) 的状态位定位和求值定理，单独检查 `tag`、`changed` 和 `previous`。低电平复位立即清零。复位无效时，每个上升沿分别采样当前使能、旧 `tag` 与当前使能的异或，以及旧 `changed`。其余事件保持状态。证明覆盖任意初态和有限事件序列，范围是解码后的时序 IR 与提取的板图在这三位上的行为。

将 U19 的 2 脚从 `changed` 改接到 `D35` 后，通道仍能读出，但驱动核对返回 `none`。若三个连续上升沿的使能依次为 0、0、1，且复位始终无效，第三拍的输出必须是 `tag=1`、`changed=1`、`previous=0`。定理排除了末位也为 1 的结果。此处的负例直接调用 Lean 引脚和驱动模型，另有[工作台与 Icarus 测试](../design/README.md#恰好-100-个封装)。

[15 项独立验收](edge34-indexed-boundary.json)从空目录运行 131.65 秒，最大单进程常驻内存 1,190,740 KiB。其中 `EdgeHistory.lean` 用时 8.17 秒，峰值 722,776 KiB。全部目标均无公理依赖。

保留了 [W=32](capture32-direct-board.json) 和 [W=34](capture34-direct-board.json) 直接检查寄存器时的独立板图回执。[测试](../../../../tests/hdl/json-artifacts.test.js)核对分段前后的回执，只允许新增 `ArtifactBanks.lean`，输入、目标和其余模块摘要保持一致。W=34 直接检查时，`ArtifactLayout` 峰值为 1,435,632 KiB。上表的分段实验中，该阶段下降 19.3%，板图峰值转到驱动模块。整轮内存另见[工作台记录](../design/README.md)。

以下命令各从空目录编译相应图稿的板图模块。如需记录分阶段用量，可按[工作台记录](../design/README.md)设置 `SCHEMATIC_LEAN`。

```sh
for key in capture32-indexed capture34-indexed edge34-indexed panel12-indexed; do
  vp exec node formal/lean/artifact-json/driver-profile.mjs --boundary "$key" || exit 1
done
```

### 按字段证明时序 IR 解码

[ArtifactTemporal](../../../../formal/lean/artifact-json/ArtifactTemporal.lean) 中的 `consumed` 要求每段同时证明读出的值和交给下一段的剩余词元。这样可以分开检查端口、状态、寄存器和逻辑图，同时保留 `TemporalProof.correct` 的完整命题。[分段解码记录](../temporal-json/README.md#工作台大图的分段检查)列出标量回退、同名字段测试和完整模块的内存峰值。

固定 100 片和五层图稿的 IR 与参数，在 Lean 4.8.0 上编译完整的 `TemporalProof.lean`，再用原审计器核对全部 14 项，均无公理依赖。另一次运行在 `slices` 前和 `correct` 后读取 `IO.getNumHeartbeats`，只用来计数。

| 图稿                                                      |    整段心跳 |    分段心跳 | 心跳增幅 | 模块峰值降幅 |
| --------------------------------------------------------- | ----------: | ----------: | -------: | -----------: |
| [edge_capture W=34](../design/edge34-indexed.design.json) | 151,002,044 | 164,042,831 |     8.6% |        16.6% |
| [panel W=12](../design/panel12-indexed.design.json)       | 174,532,816 | 188,024,985 |     7.7% |        24.0% |

两例都以增加心跳数换取更低的内存峰值。[工作台记录](../design/README.md#按字段核对时序-ir-后的工作台实测)另列从空目录重放所有模块的峰值。

用无参数的小样例复验同名信号，向量和非向量两条路径均通过。删除寄存器的 `reset` 或在文件末尾追加 `null`，读取器拒绝输入。把寄存器的 `next` 改接到另一个信号再复用旧证明，`binding`、`raw` 和 `readIR` 都失败。另在逻辑图中加入多余字段，或直接把 `null` 追加到词元流再断言解码成功，Lean 内核均拒绝。

还试过在 capture W=34 上把词法和语法证明分到两个进程。原先单进程独立审计峰值为 1,389,256 KiB。先编译 `parts` 和 `tokens` 时，峰值为 1,345,024 KiB。先编译 `config`、`params` 和 `ir` 时为 1,395,156 KiB，先单独编译 `ir` 时为 1,395,788 KiB。三次均通过原有 14 项时序审计。收益随分组变化，工作台保留了单个证明模块。

### 大图的原文和引脚

当前工作台按逻辑布线提示数选择图稿解析证明。提示数等于数据输入位数、寄存器数和逻辑节点数之和，与图面导线条数不同。共享编译从 41 条提示开始。到 90 条用字段检查，91 至 177 条用数组分段，178 条起用 [ArtifactRender](../../../../formal/lean/artifact-json/ArtifactRender.lean)。它先核对值的深度和键唯一性，再把大字段生成的词元与原始词元逐项比较。若不能按此方法核对，则尝试原解析器。两条路径都必须证明 `Wide.complete`。

[ArtifactRouted](../../../../formal/lean/artifact-json/ArtifactRouted.lean)用候选位置重排引脚与网络的配对。`PinOrder.preserved` 证明即使位置冲突或提示不足，重排也不会漏掉配对。内核核对重排结果，并检查各段内部及段间的引脚唯一性。

[ArtifactDeep](../../../../formal/lean/artifact-json/ArtifactDeep.lean)用于超过 64 个寄存器且最长实例路径至少四层的图稿，层数包含顶层模块。它递归核对整棵实例树和每层重命名。`tableEq` 证明索引生成的每一行都与原表一致，包括父实例所含的状态名。`instanceTable` 最终仍须与解码后的原始实例表相等。

[索引版反例回执](indexed-controls.json)保留 W=16 的四组审计和 13 项负例。[内核测试](../../../../formal/lean/artifact-json/IndexedRejected.lean)覆盖 D32 改接 D31、名称索引冲突、跨段重复引脚、重复 JSON 键和超深值。对源码、IR、参数、图稿、词元提示和接线提示逐一追加换行，旧证明均无法重新绑定。另改接 U17.2，跳过 JS 预检并从头编译，驱动定理失败。最后只在临时目录将该定理换成公理，`schematic`、`evidence` 和 `correct` 均报告该依赖。恢复原定理后，板图和联合审计重新通过。

换用按字段检查时序 IR 的证明后，整组串行复验用时 250.90 秒，最大单进程常驻内存为 1,074,936 KiB，出现在 `ArtifactScan.lean`。与原回执逐字节比较，只有 `ArtifactTemporal.lean` 的摘要改变。

```sh
vp exec node formal/lean/artifact-json/replay.mjs --workbench-controls
```

### 负例

十六位样例中第 33 个触发器的数据输入端是 `U17.2`。[JS 预检](../../../../tests/hdl/json-artifacts.test.js)会拒绝把它从 `D32` 改接到 `D31`，也会拒绝互换最后两条导线的引脚。

[引脚反例](../../../../formal/lean/artifact-json/Faults16.lean)绕过 JS 预检，固定十六位板图的器件引脚表，在导线记录中分别改动 `U17.2` 所属网络、互换 `U47.2` 和 `U47.10`。原图中所有观测到的引脚与网络配对都在器件引脚表内。分别改动后，两次集合包含检查都得到 `false`。这三条定理独立于 16 项常规审计目标，均无公理依赖。

```sh
LEAN_PATH="$base/audit" lean -j 1 -s 65536 -M 1536 formal/lean/artifact-json/Faults16.lean
```

重用已编译的证明时，分别对上述两种改线和在图稿末尾追加换行重跑审计，三次都在 `ArtifactAudit.binding` 出现类型不匹配。恢复原文后，16 项检查全部通过。下面以追加换行为例。

```sh
(
  cd "$base/audit" || exit 1
  printf '\n' >> diagram.json
  LEAN_PATH="$PWD" lean -j 1 -s 65536 -M 1536 ArtifactAudit.lean
)
```

[负例](../../../../formal/lean/artifact-json/Rejected.lean)直接送入内核，覆盖重复键、转义后重名、缺字段、尾随文本、重复路径、内层时钟错接、导线未知字段、引脚重复和导线互换。另将两份原文各追加一次换行，已编译证明的重新绑定均失败。[测试](../../../../tests/hdl/json-artifacts.test.js)还从源码重建样例，比较实际输入摘要。

## 边界

- `--ir` 接受向量时序 IR，参数文件须在同一目录。至少提供实例表或图稿之一。图稿取生成的 `schematic-ir/1.0` 电气对象，不包含布局、图像像素、文件路径或宿主当前版本。
- 实例表和图稿允许对象键换序、JSON 空白、可打印 ASCII 的 `\u00xx` 转义和引号、斜杠、反斜杠转义。数组顺序仍参与比对。沿用逗号分块，字符串中不能含未转义的逗号。只接受项目生成的字段和类型。显示选项仅检查结构，不证明视觉效果。时序 IR 和参数仍遵守[原有字段顺序](../temporal-json/README.md)。
- JS 预检负责工程合法性检查。文件读取、数据字面量构造、脚本调度与摘要计算仍在信任边界内。每个输入上限 8 MiB，单个 Lean 进程限 180 秒，内存参数为 1536 MiB。超出预算时保持未验证。
