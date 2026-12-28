# 用 Lean 把实例表和图稿原文接到时序证明

[多层样例](report.json)以 [tower.sv](../nested/tower.sv) 为输入，核对 `source.sv`、`parameters.json`、`sequential.json`、`instances.json` 和 `diagram.json` 五份文件。六个实例、八位状态、六片芯片。16 项审计目标均无公理依赖。最后一个定理重新读取五份文件，防止候选换过之后继续复用之前的证明。

## 实际证明了什么

1. [解码器](../../../../formal/lean/artifact-json/ArtifactJSON.lean)核对两个新增文件的原文分块、全部词元和对象树。每个对象在转义解码后检查键名唯一。解析必须消费全部输入。对同一份输入，执行成功与语法推导存在等价，两个成功的推导产生相同的结果。
2. [实例表](../../../../formal/lean/artifact-json/ArtifactTables.lean)按源码产生的实例树重新计算每行的路径、模块名、参数、局部端口连接以及完整状态名。父行包含全部后代状态。同名叶实例在不同父实例中有各自的状态。
3. 图稿按字段检查端口、器件、封装引脚、供电、未用引脚和单元分配。每条线的引脚与网络标签须和引脚表一致，声明的网络集合须覆盖引脚和外部端口且没有多余项。索引只用来加快查找，`Artifact.wires` 证明检查与直接比较集合、排除重复引脚等价。
4. [联合定理](../../../../formal/lean/artifact-json/ArtifactLink.lean)要求时序 JSON 解码器和源码证明使用同一台状态机。图稿提取器使用相同的组合求值顺序，去掉参数声明，保留专化后的位宽、控制、状态和逻辑。在任意初态和有限事件序列下，源程序的状态与输出轨迹等于从这份图稿提取的物理板轨迹。[审计器](../../../../formal/lean/artifact-json/ArtifactAudit.lean)同时复查定理类型、输入和公理依赖。

## 归档与复验

| 输入                           | 核验范围                                                                                           |
| ------------------------------ | -------------------------------------------------------------------------------------------------- |
| [tower，W=2](report.json)      | 工作台导出的紧凑 JSON，包含多层实例和实体封装。默认重放还验证 11 个负例                            |
| [pipeline，W=2](cli.json)      | 命令行导出的单层实例、参数、带缩进的时序 IR，以及从工程文件取出的三片芯片图稿                      |
| [pipeline，W=2](pipeline.json) | 只附实例表。把每行和端口字典的键顺序反转，键名 `path` 写为 `\u0070ath`，使用 CRLF。只证明到时序 IR |
| [capture，W=1](capture.json)   | 单模块，不附实例表。核对触发器封装与概念门图稿                                                     |
| [capture，W=8](capture8.json)  | 17 位状态、24 片芯片、90 条布线提示和 24,366 字节的图稿。按字段拆分检查                            |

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

下面用工作台导出的紧凑文本重放八位样例。

```sh
base=$(mktemp -d)
vp exec node --input-type=module - "$base" <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareDesign } from './packages/hdl/design.js';
const source = readFileSync('docs/evidence/hdl/registers/capture.sv', 'utf8');
const { files } = prepareDesign({
  source, kind: 'sequential', top: 'capture', params: ['W=8'], mode: 'packages'
});
for (const [name, text] of Object.entries(files)) writeFileSync(join(process.argv[2], name), text);
JS
vp exec node formal/lean/artifact-json/replay.mjs --check "$base/source.sv" capture --param W=8 \
  --ir "$base/sequential.json" --diagram "$base/diagram.json"
```

本次在 Linux 上从空目录重放八位样例，`/usr/bin/time` 记录的耗时为 396.93 秒，最大常驻内存为 1,427,464 KiB。计时包含全套依赖的编译和独立审计。180 秒限制按单个 Lean 进程计算。

[负例](../../../../formal/lean/artifact-json/Rejected.lean)直接送入内核，覆盖重复键、转义后重名、缺字段、尾随文本、重复路径、内层时钟错接、导线未知字段、引脚重复和导线互换。另将两份原文各追加一次换行，已编译证明的重新绑定均失败。[测试](../../../../tests/hdl/json-artifacts.test.js)还从源码重建样例，比较实际输入摘要。

## 边界

- `--ir` 接受向量时序 IR，参数文件须在同一目录。至少提供实例表或图稿之一。图稿取生成的 `schematic-ir/1.0` 电气对象，不包含布局、图像像素、文件路径或宿主当前版本。
- 实例表和图稿允许对象键换序、JSON 空白、可打印 ASCII 的 `\u00xx` 转义和引号、斜杠、反斜杠转义。数组顺序仍参与比对。沿用逗号分块，字符串中不能含未转义的逗号。只接受项目生成的字段和类型。显示选项仅检查结构，不证明视觉效果。时序 IR 和参数仍遵守[原有字段顺序](../temporal-json/README.md)。
- JS 预检负责工程合法性检查。文件读取、数据字面量构造、脚本调度与摘要计算仍在信任边界内。每个输入上限 8 MiB，单个 Lean 进程限 180 秒，内存参数为 1536 MiB。超出预算时保持未验证。
