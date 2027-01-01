# 多层时序子模块的展开与组合证明

[tower.sv](tower.sv) 的 `lo` 和 `hi` 各实例化一次 `pair`，每个 `pair` 又有同名的 `a`、`b` 两级寄存器。参数按 `W → HI=W-1 → N=HI+1` 传入，端口交替使用升序和降序位段。四组寄存器在时钟上升沿同时更新，低电平异步复位。每一级都将输入与自己的旧值异或。

## 原始两位样例

- [Lean 4.8.0 回执](report.json) 对应 `W=2`。共 6 条实例路径、8 位状态、8 个异或门。源码到时序 IR 有 20 项审计目标，另 6 项覆盖实际导出的扁平 SV。26 项均无公理依赖。
- [独立仿真](tb.sv) 在 `W=1,2,3` 下枚举相邻两拍输入，每组先在时钟沿之间复位，再保持复位一拍，最后输入两拍数据、四拍零。Icarus 对原始 SV、扁平 SV 各采样 672 次。[测试](../../../../tests/hdl/nested.test.js) 逐次核对四组内部状态和输出，同时核对 IR 和回读扁平 SV 的求值结果。
- 10 个负例分别更改源码、参数、路径、状态、内外层绑定、时钟、导出边沿或定理。审计均拒绝。另有[跨层短接反例](../../../../formal/lean/nested/Bypass.lean)，将 `hi.a` 最高位的 D 直接接到 `data_1`。Lean 从全零状态和 `data=10` 推出 D 不同，证明错误候选无法满足原命题。测试接着输入 `00`，正确输出为 `00,00`，错线输出为 `00,10`。只检查第一拍会漏掉这个错误。

## 证明范围

[解析器](../../../../formal/lean/nested/Nested.lean) 逐层解析源码中的具名实参。每个子作用域按声明顺序连接整条总线，保留专用化的叶模块和所在路径。[组合定理](../../../../formal/lean/nested/LeafTrace.lean) 用树归纳将叶模块局部信号方程与展开后的网络对应，并证明不同叶路径的 Q 位互斥。具体候选须核对递归连接和寄存器序列与逐层展开一致。[最终定理](../../../../formal/lean/nested/VerifyNested.lean) 对任意初态和有限事件序列比较每一步的状态及输出。源码词法、完整解析和导出 SV 绑定到本次文件。JSON 解码和实例元数据比较在 [Lean 读取器](../../../../formal/lean/nested/ReadNested.lean) 中执行，嵌套定理本身从解码后的候选开始。[联合证明](../artifact-json/README.md)进一步检查同一份实例表和电气图稿的原文，将源码轨迹与按引脚提取的状态机逐步对应。

仅支持一个时钟、一个复位及一致的边沿、极性和复位类型。结构模块只声明端口、局部线和具名实例，时序行为写在叶模块中。前端最多接受 128 个模块定义（含顶层）、16 层结构模块和 128 个实例。累计展开的源码不超过 4,194,304 个字符。仍受已有位宽、名称和图规模限制。拒绝递归引用、未用模块、组合环、多驱动、缺失端口和控制信号混作数据。

## 宽位图稿和独立时序规约

[工作台下载件](../design/README.md)包含原始 SV、参数、图稿、证明清单和对各份输入的摘要。多层转换共有 20 + 13 + 14 + 16 项审计，单模块有 16 + 13 + 14 + 16 项。各组会引用相同的基础定理。下表的规约另行指定顶层和位宽，在空目录中重新编译四组证明并逐项比对下载件，再检查预期功能。

| 顶层                               | 结构                           | 独立规约与回执，数字为 W                                                                                                       |
| ---------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| [toggle](toggle.sv)                | 单模块，128 位异或累加器       | [128](toggle128-proof.json)                                                                                                    |
| [duo](duo.sv)                      | 3 层，3 条路径，2 个叶实例     | [64](duo64-proof.json)                                                                                                         |
| [tower](tower.sv)                  | 3 层，6 条路径，4 个叶实例     | [8](tower8-proof.json)、[16](tower16-proof.json)、[24](tower24-proof.json)、[32](tower32-proof.json)、[33](tower33-proof.json) |
| [rack](rack.sv)                    | 4 层，14 条路径，8 个叶实例    | [4](rack4-proof.json)、[8](rack8-proof.json)、[12](rack12-proof.json)、[16](rack16-proof.json)                                 |
| [panel](panel.sv)                  | 5 层，31 条路径，17 个叶实例   | [3](panel3-proof.json)、[12](panel12-proof.json)                                                                               |
| [capture](../registers/capture.sv) | 使能控制的两组寄存器和标志位   | [16](capture16-proof.json)、[24](capture24-proof.json)、[32](capture32-proof.json)、[34](capture34-proof.json)                 |
| [edge_capture](../design/edge.sv)  | 再增加变化检测与延迟一拍的输出 | [34](edge34-proof.json)                                                                                                        |

前两张图各用 96 片封装，均有 128 位状态、128 个异或门。[`toggle`](../design/toggle128-indexed.design.json)把 128 路输入各送入一级寄存器，[`duo`](../design/duo64-indexed.design.json)把 64 路输入各送入两级。后者的顶层按降序声明 `data` 和 `out`，中间模块按升序声明输出，叶模块按升序声明输入。规约按端口位置检查每一位的来源。

`rack` 串接两个 `tower`。`panel` 的第一条路径只累积一位 `flag`，主通道显式传入 W，辅助通道省略参数，采用 `rack` 的默认宽度 4。两路数据各经过八级寄存器。W=12 时共有 1 + 8 × 12 + 8 × 4 = 129 位状态。主通道按 `data[W-1:0]` 排列，辅助通道将升序 `aux[0:3]` 按声明顺序接到降序 `check[3:0]`。

### 为什么另验功能

[轨迹定理](../../../../formal/lean/nested/TraceCase.lean)将同一个外部规约同时应用于源码的合法历史和从图稿端子提取的电路。比较涵盖任意初态、任意有限事件序列、每一步的全部状态和输出。规约独立指定端口顺序、位置和递推关系，不依赖生成的实例私有名。它检查的寄存器顺序、门形和两值事件模型有明确范围。换成另一种等价编码也可能无法匹配。物理延时、亚稳态和四值仿真不在这个模型内。

- [流水线的 12 项审计](../../../../formal/lean/nested/PipelineAudit.lean)逐位核对反馈。低电平异步复位清零。每个有效上升沿将本级旧值与前一级旧值异或，首级使用外部输入。[端口响应](../../../../formal/lean/nested/PipelineLatency.lean)还给出只看引脚就能验证的关系。复位保持无效时，经过一拍（`toggle`）、连续两拍（`duo`）、四拍（`tower`）或八拍（`rack` 和 `panel` 数据通道），每一位的末值等于起始输出与第一拍对应输入的异或。中间各拍输入可以任意变化。证明用相邻两段的异或消去公共项。`parity` 的间隔为一拍。
- [逐位隔离](../../../../formal/lean/nested/PipelineCase.lean)比较两次运行。两次从相同的任意初态开始，每个事件的时钟、复位和指定的输入位相同，其他输入任意变化。对应输出位在整条有限轨迹上必须逐次相同。这个结论允许复位、保持或下降沿。证明按反馈路径逐段传递状态位的完整历史，分别应用于源码和图稿引脚。
- [采样电路的 11 项审计](../../../../formal/lean/nested/CaptureAudit.lean)检查两组寄存器、使能和所有标志。复位时输出清零，内部 `stage` 置全一。有效上升沿且 `en=1` 时，`q` 读取旧 `stage`，`stage` 接收新数据。两次采样间允许任意多次下降沿、无边沿事件和禁用的上升沿。下一次使能时能从输出读到上次采样的字，复位后的第一次则读到全一。
- [采样通道的隔离证明](../../../../formal/lean/nested/CaptureCase.lean)要求两次运行从相同的任意初态开始，时钟、复位及 `en` 的序列相同。固定 `data[2+i]` 时，`q[W-1-i]` 在两条历史中的每一次读数都相同。比较 `tag`、`changed` 和 `previous` 等标志时，所有数据位都可以不同。
- `tag` 在每次上升沿采样 `en`。另有两个历史标志的 `edge_capture` 用满 100 片封装。任意初态下，连续三拍的使能值为 a、b、c 且无复位时，最后一拍的 `tag`、`changed`、`previous` 依次为 c、b 异或 c、a 异或 b。[板图投影](../../../../formal/lean/artifact-json/EdgeHistory.lean)还独立检查这三个端口。

[仿真测试](../../../../tests/hdl/nested-wide.test.js)用独立的字级计算核对状态和端口，并用 Icarus 比较层次源码及扁平导出。历史标志覆盖全部八种连续三拍使能组合。图稿超过 100 片时仍可检验 IR，不能据此给出引脚证明。

### 显式位序和选通

同一张图可以符合一份规约，同时违反另一份。例子都基于四级 `tower W=8`，输入文件与下文的错线对照逐字节相同。用户可以用 `--lanes` 提交单独的 JSON 文件。工作台的常规下载保留四组转换证明，以下八项功能证明在命令行另行执行。

| 要求               | 工作台原件                                      | 独立文件                     | 直连要求                        | 指定位序                       |
| ------------------ | ----------------------------------------------- | ---------------------------- | ------------------------------- | ------------------------------ |
| 每级轮换三个位置   | [图稿](../design/rotated8-indexed.design.json)  | [位序](rotated8.lanes.json)  | [REFUTED](tower8-rotated.json)  | [PROVED](rotated8-proof.json)  |
| 顶层输入控制每一级 | [图稿](../design/selected8-indexed.design.json) | [位序](selected8.lanes.json) | [REFUTED](tower8-selected.json) | [PROVED](selected8-proof.json) |

文件中的 `model` 取 `tower`，`width` 与命令行的 W 一致。`lanes` 按叶模块 `d[0:W-1]` 的位置排列，必须给出 W 项。整数指定取数位置，首级的第 i 个位置对应顶层 `data[W-1-i]`，后三级从前一级的旧状态取数。`{"select":5,"yes":3,"no":1}` 在每一级都读顶层 `data[5]`，为 1 时取位置 3，为 0 时取位置 1。所有下标都在 0 到 W−1 之间。

[逐拍规约](../../../../formal/lean/nested/PipelineLanes.lean)在有效上升沿将选出的位与本级旧值异或，低有效异步复位时全部清零，其他事件保持状态。内核检查由与、或、非组成的选通逻辑与条件选择一致。[核验器](../../../../formal/lean/nested/LaneCase.lean)重新解码请求原文，将规约同时用于源码历史与图稿引脚恢复的电路，比较所有初态和有限事件序列下每一步的完整状态及输出。这里没有要求直连通道的隔离性，也不主张对任意等价门级改写都能自动认出。

[审计](../../../../formal/lean/nested/LaneAudit.lean)逐项核对八个命题的类型和公理清单。复用旧证明时，在请求末尾多加空格就会使原文绑定失败。另改一条取数线或选择线，重新编译时须在接线检查处失败。两份规约互换、删除图稿侧结论的独立变异测试也均被拒绝。

[Icarus 测试](../../../../tests/hdl/pipeline-lanes.test.js)分别从位序表计算四级旧状态的更新，与实际 SV 和按图稿引脚生成的 Verilog 对照。每张图含 796 个采样点，覆盖全部 256 种输入、时钟保持、下降沿和异步复位。将轮换改为直连，或将选通改接 `sel[6]`，分别有 530 和 386 个采样点的输出不同。两次都在首个有效沿出现内部差异，第四个有效沿才有外部差异。

### 错线对照

六份反例都从修改后的 SV 重新构图、提取、证明。每一份转换证明都通过，独立功能检查返回 `REFUTED`。负例中的拒绝定理同时约束源码历史与按端子恢复的电路。

| 修改                                                                                   | 可观察的差异                                                                                                                                   |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| [tower W=8](tower8-rotated.json) 将各级的 `d[1:3]` 循环置换为 `d[2], d[3], d[1]`       | 两次输入只改变 `data[5]`。第一拍内部状态偏移 1 就有差异，前三拍全部输出相同，第四拍 `out[6]` 分别为 0、1。                                     |
| [tower W=8](tower8-selected.json) 经中间模块把顶层选择信号接到每级的第二条通道         | 用同一对输入，`sel[5]` 决定本级读 `d[3]` 还是 `d[1]`。内部和端口首次出现差异的拍次与位段置换相同。                                             |
| [rack W=4](rack4-bypass.json) 将第二个 `tower` 的输入从 `link` 改接到 `data`           | 从全零状态连续送入 `1000`。首拍状态偏移 16 已不同，外部仍为零。错板第 4 至 7 拍输出 `1000`，第 8 拍回到零。正确图稿第 8 拍才出现 `1000`。      |
| [panel W=4](panel4-crossed.json) 将同宽的主通道与辅助通道输入互换                      | 保持 `data` 为零，两次试验仅将 `aux[0]` 从恒 0 改为恒 1。第 1 拍主通道状态偏移 1 不同。两次的 `out[3]` 在前 7 拍都是 0，第 8 拍分别为 0 和 1。 |
| [capture W=34](capture34-reset.json) 把 `stage` 的复位字改成全零                       | 在两拍之间复位，先禁用一拍，再使能一拍。第三个事件的 `q[0]` 为 0，预期为 1。                                                                   |
| [edge_capture W=34](edge34-early.json) 把 `previous` 的 D 从 `changed` 改成 `tag ^ en` | 100 片封装仍然合法，逻辑节点从 273 增到 274。使能依次为 0、0、1 时，第三拍读到 `previous=1`，预期为 0。                                        |

[逐拍证明](../../../../formal/lean/nested/PipelineSegment.lean)对两张八位错图都从 32 位全零状态开始，连续四个上升沿输入 `00010000` 或 `00110000`。求值器先提出两组候选轨迹，内核逐拍核实全部 32 位新状态和 8 位输出，才能沿用该拍结果。此前整条轨迹一次归约，两张图都触及 1,536 MiB 上限。相同激励还用于原始层次源码、引脚提取、扁平导出和 Icarus 的交叉检查。

[复位字和历史标志](../../../../formal/lean/nested/CaptureFault.lean)另验前两个事件的完整输出。复位字接错后，内部状态在首个事件已不同，历史标志提前一拍的图在前两次事件中连内部状态都相同。两张图都要到第三个事件才从端口读出错误。

[同宽错接证明](../../../../formal/lean/nested/PipelineCrossed.lean)从新的 50 片图稿恢复状态机，核对全部 65 个寄存器和输出位置，证明两个输入序列违反逐位隔离。仿真再把辅助通道从全零依次改成四种单位置一的输入。正常图和错接图各有 45 个事件，层次源码和按引脚读回的扁平导出各运行一次，Icarus 合计核对 180 组状态与输出。

[五层负例](panel-proof.json)另固定 W=3 和原图稿，依次改动原文、参数、私有路径、状态、时钟、默认位宽、继承参数、末位复位、接线表或引脚。另把另一叶实例的语法结果代入当前实例，再把绑定定理削弱为只读请求。13 项均须在对应的读取或内核检查处报错。常规正例还会将规约请求中的宽度加一并要求重审失败。

### 解析和资源限制

[多层语法证明](../../../../formal/lean/nested/NestedSyntax.lean)按模块名、实参和源码词元三者完全相等复用子证明。显式实参与省略参数的调用分别验证，同一模块的其他调用仍交给原语法。端口名和展开后的信号名各有一个去重目标。分别给这两个目标应用等价引理，可以避免把内层解析步骤误当作第二个目标。

[寄存器提取](../../../../formal/lean/artifact-json/ParseStep.lean)同时用于单模块和层次设计的叶模块。每条路径给出候选模块体，内核先检查原始词元是否被完整消费，再核对复位赋值、状态位、D 端和输出。复位查询用索引缩小搜索范围，再比较完整名称。定理对任意赋值列表证明与原先从头查找的结果一致。找不到信号时不会生成默认复位值。

[深层实例表](../../../../formal/lean/artifact-json/ArtifactDeep.lean)逐层证明索引查找和原表查找一致。五层的 `panel W=12` 和三层的 `duo W=64` 直接检查时都曾超出预算。因此，超过 64 位状态的层次图稿统一使用索引查询。

### 多层图稿的实测开销

下表记录每个宽度的一次工作台验证和另一次 `--check` 重放。前者包括上传、核验和浏览器下载，后者从空目录编译四组转换证明。并发数只指冷重放允许同时运行的 Lean 进程数。峰值用 GNU time 逐进程采样，单位为 KiB。语法列为 `NestedSyntax`，联合列为 `ArtifactProof`。最大值取本次重放的所有进程，两个进程的峰值不能相加当作整机峰值。独立行为规约另行执行。

| 图稿     | 工作台秒数 | 冷重放秒数 | 并发数 |  语法峰值 |  联合峰值 | 最大单进程 |
| -------- | ---------: | ---------: | -----: | --------: | --------: | ---------: |
| tower 8  |     222.66 |     137.78 |      1 |   714,780 |   590,572 |  1,016,452 |
| tower 16 |     241.30 |     200.41 |      2 |   852,088 |   690,068 |  1,149,396 |
| tower 24 |     395.29 |     202.09 |      2 | 1,070,056 |   851,352 |  1,114,116 |
| tower 32 |     281.40 |     212.01 |      2 | 1,358,892 | 1,076,456 |  1,358,892 |
| tower 33 |     194.57 |     307.69 |      2 | 1,397,824 | 1,106,928 |  1,397,824 |
| rack 4   |     260.15 |     119.39 |      1 |   697,372 |   639,164 |  1,018,348 |
| rack 8   |     271.60 |     148.84 |      2 |   735,592 |   746,792 |  1,167,056 |
| rack 12  |     157.51 |     342.77 |      2 |   802,220 |   767,384 |  1,091,000 |
| rack 16  |     486.09 |     210.15 |      2 |   890,296 |   828,568 |  1,307,740 |
| panel 3  |     273.89 |     166.64 |      2 |   758,280 |   940,960 |  1,124,920 |
| panel 12 |     341.61 |     309.97 |      2 |   904,088 | 1,166,392 |  1,327,368 |

同机还在运行其他验证。一次 `tower W=32` 的工作台请求超过 600 秒总预算，在 605.09 秒时返回 `LIMIT`，没有发放证书。上表给出稍后双进程重试和串行重放的记录。负载和并发度都会影响耗时。规模最大的 `tower W=33`、`rack W=16`、`panel W=12` 在冷重放中均由 `TemporalProof` 占用最多内存。单模块的[驱动和整轮开销](../design/README.md#冷重放的内存峰值)另列。

## 复验

逐张重放时使用表中对应的文件、顶层名和 W。`--check` 检查下载件的四组转换证明。`--workbench-pipeline` 再加独立规约，仅接受上表七种顶层和索引版证书。两条命令都要从项目根目录执行。

```sh
folder=docs/evidence/hdl/design
vp exec node scripts/hdl-design.mjs --check "$folder/panel12-indexed.design.json"
checker=formal/lean/artifact-json/replay.mjs
vp exec node "$checker" --workbench-pipeline "$folder/toggle128-indexed.design.json" toggle W=128
vp exec node "$checker" --workbench-pipeline "$folder/duo64-indexed.design.json" duo W=64
vp exec node "$checker" --workbench-pipeline "$folder/panel12-indexed.design.json" panel W=12
vp exec node "$checker" --workbench-pipeline "$folder/edge34-indexed.design.json" edge_capture W=34
for key in rotated8 selected8; do
  vp exec node "$checker" --workbench-pipeline "$folder/$key-indexed.design.json" tower W=8 \
    --lanes "docs/evidence/hdl/nested/$key.lanes.json"
done
vp exec node "$checker" --workbench-nested-controls
vp exec node "$checker" --workbench-bypass
vp exec node "$checker" --workbench-crossed
vp exec node "$checker" --workbench-rotated
vp exec node "$checker" --workbench-selected
vp exec node "$checker" --workbench-reset-fault
vp exec node "$checker" --workbench-early
SCHEMATIC_TEST_HDL=1 vp exec node --test --test-concurrency=1 tests/hdl/nested-wide.test.js tests/hdl/pipeline-spec.test.js tests/hdl/pipeline-lanes.test.js
```

单独导入 `toggle.sv` 或 `duo.sv` 即可使用相应的顶层。其余三种层次图稿按 [tower.sv](tower.sv)、[rack.sv](rack.sv)、[panel.sv](panel.sv) 的次序拼接，读到需要的顶层为止。保留每个文件末尾的换行，额外空行会改变源码摘要。

### 小图与独立前端

在仓库根目录运行，需 Lean 4.8.0、Node、Icarus 和 `vvp`。默认验证归档样例并执行负例。指定文件时使用同一个顶层和参数，保留 IR 同目录的 `instances.json` 和 `parameters.json`。

```sh
node formal/lean/nested/replay.mjs
SCHEMATIC_TEST_HDL=1 vp exec node --test tests/hdl/composition.test.js tests/hdl/nested.test.js
src=docs/evidence/hdl/nested/tower.sv
out=$(mktemp -d)/tower
node scripts/hdl-sequential-hierarchy.mjs "$src" "$out" tower --param W=2
node formal/lean/nested/replay.mjs --check "$src" tower --param W=2 \
  --ir "$out/sequential.json" --emitted "$out/emitted.sv"
```
