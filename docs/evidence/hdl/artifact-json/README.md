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

布线提示由时序 IR 生成。图稿中的导线记录保留物理端子，数量与提示不同。分段证明的 Lean 模块摘要已改变。若旧版工作台证书使用了这一分支，请在生成证书的提交上重放，或用当前版本重新生成。旧版逐输出证书的兼容重放只适用于 `hdl-cones/1`。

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

[十六位工作台](../design/README.md)在布线提示超过 90 条时采用 [ArtifactArrays](../../../../formal/lean/artifact-json/ArtifactArrays.lean)。它为器件数组和导线数组分别计算一个候选切点。前半段必须在逗号后结束，后半段沿用原解析器和剩余的步数预算。`Wide.prefixOk` 和 `Wide.halves` 把这两段还原到原来的 `items` 语法。内核核对切点两侧的原始词元、数组顺序和剩余输入，最后仍证明 `Wide.complete`。独立联合重放保留原有的字段证明和模块摘要。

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
  vp exec node formal/lean/artifact-json/replay.mjs --workbench --check "$base/source.sv" capture \
    --param W=16 --ir "$base/sequential.json" --diagram "$base/diagram.json"
(
  cd "$base/workbench" || exit 1
  printf '%s\n' 'import ArtifactFields' '#print axioms Wide.prefixOk' '#print axioms Wide.halves' \
    '#print axioms Wide.part5' '#print axioms Wide.part7' '#print axioms Wide.complete' > CheckArrays.lean
  LEAN_PATH="$PWD" lean -j 1 -s 65536 -M 1536 CheckArrays.lean
)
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
