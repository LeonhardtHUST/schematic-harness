# 工作台自动证明实测

Linux Chromium 读取真实文件，经配对服务生成图稿，自动调用 Lean 4.8.0。表中链接指向浏览器下载内容。按 [工作台操作](../../../HDL-WEB.md)可以重做测试。

| 输入                                     | 证明范围                                                                                      | 具名目标          |
| ---------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------- |
| [choose，MODE=1](hierarchy.design.json)  | CRLF 源码、展开规则、见证和 Logic IR 原文。封装接线另由 JS 回读                               | 22 + 11           |
| [capture，W=1](sequential.design.json)   | 单模块 SV、时序 IR、裸门图稿引脚、IR 与参数原文                                               | 16 + 13 + 14 + 16 |
| [capture，W=16](capture16.design.json)   | 单模块 SV、参数、128 个门、33 位状态、47 片芯片和 221 条导线记录。[工作台结果](capture16.png) | 16 + 13 + 14 + 16 |
| [pipeline，W=2](composition.design.json) | 两个有状态实例、同时采样和有限轨迹、[芯片接线](pipeline.png)、IR 与参数原文                   | 18 + 13 + 14 + 16 |

上表四份下载均为 `hdl-design/3`。另用同一 `pipeline` 在服务证明入口[仅核验源码与 IR](without-diagram.design.json)，18 + 14 + 16 项通过。这个回执有实例表，没有引脚结论。

各套件按同一份 IR 的 SHA-256 交叉核对。各具名目标均无公理依赖，计数包含不同套件共享的定理。[时序解码](../temporal-json/README.md)核对 IR 和参数。[层次解码](../elaboration-json/README.md)同时核对源文件、展开见证和逻辑图。[联合证明](../artifact-json/README.md)在同一次核验中读取多实例时序的实例表和时序图稿，检查它们是否与源码、参数和状态轨迹一致。层次组合的引脚仍由 JS 核对。平坦时序另有一项[同进程联合证明](../temporal-json/source.json)，它不计入上述证书。

[保存后复核](saved.png)使用服务端工程 r1。切换参数或收到 r2 通知后，旧下载失效。单图授权无法在请求中换入另一张图。离线重放只验证随附材料，工程身份与当前修订需向在线服务核实。[旧版证书](../windows-design/README.md)仍可按 `hdl-design/1` 的目标重放。[第二版](../dsh-desktop/README.md)同样保留原证明范围。工作台新请求只接受第三版。面板核对输入绑定、单模块时序的完整目标清单和共用模块摘要是否一致。下方的离线重放命令还会从本地源码重新计算模块摘要，并重新执行 Lean。

## 索引版时序图稿

工作台用无头 Chromium 经回环地址读入 SV、设置 W、选择封装图并下载证书。`--check` 随后从空目录重新运行 Lean，逐项比较四组回执。表中 W 链接到下载的证书，截图和重放记录单列。所有样例均为 `source-ir-pins`，覆盖从源码、参数、状态机到图稿原文和物理引脚的核验。

| 顶层          |                                    W | 状态位 | 逻辑节点 | 封装 | 导线 | 布线提示 | 实测                                                                  |
| ------------- | -----------------------------------: | -----: | -------: | ---: | ---: | -------: | --------------------------------------------------------------------- |
| toggle        | [128](toggle128-indexed.design.json) |    128 |      128 |   96 |  516 |      384 | [截图](toggle128-indexed.png) · [重放](toggle128-indexed-replay.json) |
| toggle        | [132](toggle132-indexed.design.json) |    132 |      132 |   99 |  532 |      396 | [截图](toggle132-indexed.png) · [重放](toggle132-indexed-replay.json) |
| duo           |      [64](duo64-indexed.design.json) |    128 |      128 |   96 |  452 |      320 | [截图](duo64-indexed.png) · [重放](duo64-indexed-replay.json)         |
| duo           |      [66](duo66-indexed.design.json) |    132 |      132 |   99 |  466 |      330 | [截图](duo66-indexed.png) · [重放](duo66-indexed-replay.json)         |
| capture       |  [16](capture16-indexed.design.json) |     33 |      128 |   47 |  221 |      178 | [截图](capture16-indexed.png) · [重放](capture16-indexed-replay.json) |
| capture       |  [24](capture24-indexed.design.json) |     49 |      192 |   69 |  321 |      266 | [截图](capture24-indexed.png) · [重放](capture24-indexed-replay.json) |
| capture       |  [32](capture32-indexed.design.json) |     65 |      256 |   92 |  427 |      354 | [截图](capture32-indexed.png) · [重放](capture32-indexed-replay.json) |
| capture       |  [34](capture34-indexed.design.json) |     69 |      272 |   98 |  455 |      376 | [截图](capture34-indexed.png) · [重放](capture34-indexed-replay.json) |
| edge_capture  |     [34](edge34-indexed.design.json) |     71 |      273 |  100 |  463 |      379 | [截图](edge34-indexed.png) · [重放](edge34-indexed-replay.json)       |
| tower         |      [8](tower8-indexed.design.json) |     32 |       32 |   24 |  108 |       72 | [截图](tower8-indexed.png) · [重放](tower8-indexed-replay.json)       |
| tower（轮换） |    [8](rotated8-indexed.design.json) |     32 |       32 |   24 |  108 |       72 | [截图](rotated8-indexed.png) · [重放](rotated8-indexed-replay.json)   |
| tower（选通） |   [8](selected8-indexed.design.json) |     32 |       48 |   28 |  126 |       88 | [截图](selected8-indexed.png) · [重放](selected8-indexed-replay.json) |
| tower         |    [16](tower16-indexed.design.json) |     64 |       64 |   48 |  212 |      144 | [截图](tower16-indexed.png) · [重放](tower16-indexed-replay.json)     |
| tower         |    [24](tower24-indexed.design.json) |     96 |       96 |   72 |  316 |      216 | [截图](tower24-indexed.png) · [重放](tower24-indexed-replay.json)     |
| tower         |    [32](tower32-indexed.design.json) |    128 |      128 |   96 |  420 |      288 | [截图](tower32-indexed.png) · [重放](tower32-indexed-replay.json)     |
| tower         |    [33](tower33-indexed.design.json) |    132 |      132 |   99 |  433 |      297 | [截图](tower33-indexed.png) · [重放](tower33-indexed-replay.json)     |
| rack          |       [4](rack4-indexed.design.json) |     32 |       32 |   24 |  104 |       68 | [截图](rack4-indexed.png) · [重放](rack4-indexed-replay.json)         |
| rack          |       [8](rack8-indexed.design.json) |     64 |       64 |   48 |  204 |      136 | [截图](rack8-indexed.png) · [重放](rack8-indexed-replay.json)         |
| rack          |     [12](rack12-indexed.design.json) |     96 |       96 |   72 |  304 |      204 | [截图](rack12-indexed.png) · [重放](rack12-indexed-replay.json)       |
| rack          |     [16](rack16-indexed.design.json) |    128 |      128 |   96 |  404 |      272 | [截图](rack16-indexed.png) · [重放](rack16-indexed-replay.json)       |
| panel         |      [3](panel3-indexed.design.json) |     57 |       57 |   44 |  188 |      122 | [截图](panel3-indexed.png) · [重放](panel3-indexed-replay.json)       |
| panel         |    [12](panel12-indexed.design.json) |    129 |      129 |   98 |  413 |      275 | [截图](panel12-indexed.png) · [重放](panel12-indexed-replay.json)     |

[toggle](../nested/toggle.sv) 让每位独立累加异或输入，[duo](../nested/duo.sv) 再让第二级采样第一级的旧值。两张最大图稿都有 132 位状态、132 个异或门和 99 片封装。工作台还会把单级的最后一个 D 端改接至相邻的驱动线，检查服务端验证和下载件重放能否拒绝这处错误。

[capture](../registers/capture.sv) 的数据输入、内部寄存器和输出采用不同的位编号。它检查 16 项源码、13 项板图、14 项时序和 16 项联合目标，共 59 项。多层样例的源码组另检查实例树和组合语义，共 20 + 13 + 14 + 16 = 63 项。[tower](../nested/tower.sv)、[rack](../nested/rack.sv)、[panel](../nested/panel.sv) 的最长路径分别有三、四、五层，含顶层模块，实例表分别有 6、14、31 行。各组均无公理依赖，计数包含共享目标。

五层的 panel W=12 含一位独立状态、一条 12 位主通道和一条固定 4 位的辅助通道，共 129 个寄存器。[多层证明记录](../nested/README.md)列出各图稿冷重放、实例表和独立时序规约的实测结果。

[图稿上限测试](../../../../tests/hdl/design.test.js)还检查 toggle W=133、duo W=67、capture W=35、tower W=34、rack W=17 和 panel W=13。这六份图稿都超过 100 个封装，工作台拒绝绘图，但可以展开为 IR。此项测试没有为越界图稿签发证明。

### 恰好 100 个封装

[edge_capture](edge.sv) 在 W=34 时增加两个寄存器。`changed` 记录使能位在本次上升沿是否发生变化，`previous` 记录上一拍的 `changed`。图稿恰好用满 100 个封装。再把历史延长两拍，状态位从 71 增至 73，逻辑仍有 273 个节点。新增一片双触发器就会触发绘图上限。

工作台测试还把 U19 的 2 脚从 `changed` 改接到 `D35`，让 `previous` 绕过 `changed` 寄存器。在线验证和离线重放都拒绝了这张改动过的图稿。另用 [Lean 单独检查三个标志位](../artifact-json/README.md#最后一片双触发器)，核验这处错接会导致哪个引脚的驱动关系不成立，以及哪组输入可以观察到提前输出。

六个事件覆盖异步复位、使能、保持和数据总线的两个端点。时序 IR 和板图读回的输出与手算结果逐拍一致。在 Icarus 中分别仿真 SV 源码、由板图读回后导出的 HDL 和带 36 片双触发器模型的网表，三者都通过。将 `previous` 改成直接采样 `tag ^ en` 后，复位仍正确，第一个时钟沿就提前输出了 1。手算结果用于检查这六个事件的功能，Lean 则核对源码、时序 IR 和引脚模型在任意有限事件序列上的一致性。

```sh
SCHEMATIC_TEST_HDL=1 vp exec node --test --test-name-pattern '100-package' tests/hdl/design.test.js
```

### 下载校验

[轮换和选通图](../nested/README.md#显式位序和选通)各附一份独立的预期接线。四组转换证明只检查设计从原文到引脚的一致性，功能是否正确还取决于选择的规约。修改规约时要重新运行独立检查。

工作台按封装编号和单元顺序检查每一位的时钟、预置和清零脚，同时检查供电脚及空闲单元。验证已打开的文档时，界面可直接从源码恢复寄存器顺序。把 U1 的 PRE 与 CLR 调换，再对调 U17 的另一对，整体复位值计数不变。即使把导线和全部图稿摘要一起更新，预检仍会拒绝。仅改变器件排列顺序的对照可以通过。

[下载校验](../../../../packages/hdl/design-binding.js)要求共享编译的四份清单都列出每个必要模块。旧版独立编译的回执也必须同时含本套件的证明和审计器。把 tower W=8 或新旧 capture W=16 的四份回执都删到只剩各自的审计器，工作台会拒绝。另用八份历史下载检查第一至第三版的独立清单，覆盖层次、单模块、多实例和仅核验 IR 四种情况。这一步只核对清单和输入，核对本地模块的实际摘要仍须运行 `--check`。

本轮对 42 份实际下载运行离线预检，全部通过。对其中 29 份共享编译的下载，反转板图模块清单、时钟、复位、每项参数覆盖以及解码和联合回执中参数副本的字段顺序，得到的输入文件逐字节相同。[回归测试](../../../../tests/hdl/json-artifacts.test.js)还检查缺键、多键、改值、交换目标顺序和调换 `parameters.json` 原文字段顺序，均被拒绝。

用 tower W=8 在命令行复测时，只调整模块、时钟、复位和参数覆盖的字段顺序，`--check` 从空目录跑完 63 项，结果与[原重放记录](tower8-indexed-replay.json)一致。再把板图清单中的 `ArtifactIndexed.lean` 摘要改为 64 个零，命令在启动 Lean 前返回 `UNKNOWN`。

### 冷重放的内存峰值

计时从 `scripts/hdl-design.mjs --check` 启动到输出重放结果为止。GNU time 记录的峰值取单个进程的最大常驻内存。并行时两个进程的内存可能同时增长，表中不能据此推算整机所需内存。当前每个 Lean 进程仍限 180 秒和 1,536 MiB，共享编译限 600 秒。

下表保留驱动索引和寄存器分段两轮实验的数据。当时时序证明一次核对整份 IR，索引版使用的 `ArtifactTemporal.lean` 摘要以 `5010d3a0` 开头。

| 下载                              | 并发位置 |     秒 | 驱动模块峰值 KiB | 整轮最大单进程 KiB |
| --------------------------------- | -------: | -----: | ---------------: | -----------------: |
| capture W=16，原版                |        1 | 588.35 |        1,514,160 |          1,514,160 |
| capture W=16，索引版              |        1 | 408.94 |          819,392 |          1,074,236 |
| capture W=16，索引版              |        2 | 169.63 |          807,404 |          1,065,436 |
| capture W=24                      |        2 | 167.58 |          973,120 |          1,149,116 |
| capture W=32，直接检查寄存器      |        2 | 219.25 |        1,137,620 |          1,344,948 |
| capture W=32，分段检查寄存器      |        2 | 200.94 |        1,136,536 |          1,347,536 |
| capture W=34，直接检查寄存器      |        2 | 180.04 |        1,178,216 |          1,441,544 |
| capture W=34，分段检查寄存器      |        2 | 194.66 |        1,180,432 |          1,397,184 |
| edge_capture W=34，直接检查寄存器 |        1 | 423.87 |        1,181,384 |          1,473,096 |
| edge_capture W=34，分段检查寄存器 |        2 | 235.98 |        1,188,896 |          1,417,188 |

十六位的两份下载只有证明模块清单不同，输入、图稿、审计目标和重放回执完全一致。比较两次串行重放，驱动模块峰值下降约 46%，整轮最大单进程内存下降约 29%。[驱动及寄存器对照](../artifact-json/README.md)单独固定命题和输入，测量两种实现的心跳数和内存。

寄存器分段后，capture W=34 的整轮最大单进程内存下降约 3.1%，edge_capture W=34 下降约 3.8%。这轮实验中，W=32 的峰值两次都出现在时序解码，前后相差不到 0.2%。板图提取节省的内存不能直接换算成整轮收益。

工作台只在至少有两个可用处理器、4 GiB 可用内存和两个空闲位置时并行编译互不依赖的模块。单模块图稿还需至少 178 条布线提示，多层图稿至少 91 条。其余情况串行运行。

十六位并行复测时有一次沙箱拒绝启动 Lean 计时脚本，报 `spawnSync … EPERM`。此前只完成了两次版本查询，未编译模块或生成证明。表中记录的是随后用相同输入在隔离网络命名空间中成功重放的结果。

在 Linux 上可以用下面的命令复测单个下载。每行记录耗时、峰值 KiB、退出码、并发位置数和临时模块名。索引版的 `DiagramProof.lean` 实际编译 [ArtifactLayout](../../../../formal/lean/artifact-json/ArtifactLayout.lean)。状态位不超过 64 时，`ArtifactDrivers.lean` 对应 [ArtifactIndexed](../../../../formal/lean/artifact-json/ArtifactIndexed.lean)。从第 65 位起，`ArtifactIndexed.lean` 单独编译，`ArtifactDrivers.lean` 对应 [ArtifactBanks](../../../../formal/lean/artifact-json/ArtifactBanks.lean) 的分段寄存器证明。

```sh
timing=$(mktemp -d)
cat > "$timing/meter" <<'SH'
#!/bin/bash
exec /usr/bin/time -a -o "$(dirname "$0")/lean.tsv" \
  -f "%e\t%M\t%x\t$SCHEMATIC_AUDIT_JOBS\t${!#}" lean "$@"
SH
chmod +x "$timing/meter"
SCHEMATIC_LEAN="$timing/meter" /usr/bin/time -v vp exec node scripts/hdl-design.mjs \
  --check docs/evidence/hdl/design/capture34-indexed.design.json
sort -k2,2nr "$timing/lean.tsv" | head
```

### 分段检查寄存器后的工作台实测

触发分段的门槛从 81 位降到 65 位。重新用无头 Chromium 下载证书后，逐项比较新旧下载，四份模块清单各增加 `ArtifactBanks.lean`。源码、图稿、输入摘要和 59 项审计目标保持一致。下表记录当时从浏览器测试启动到验收完成的结果，内存单位为 KiB。

| 下载              |     秒 |      驱动 |  寄存器 |  板图提取 | 最大单进程 |
| ----------------- | -----: | --------: | ------: | --------: | ---------: |
| capture W=32      | 302.25 | 1,137,196 | 756,036 | 1,104,032 |  1,346,988 |
| capture W=34      | 347.77 | 1,175,564 | 765,252 | 1,159,884 |  1,393,436 |
| edge_capture W=34 | 411.70 | 1,185,496 | 779,752 | 1,174,084 |  1,413,204 |

三份图稿的峰值都出现在时序解码。原先直接检查寄存器时，edge_capture 的工作台测试用时 356.05 秒，峰值出现在板图提取，达 1,468,516 KiB。分段后，板图提取的峰值下降 20%，整轮最大单进程内存下降 3.8%。旧版使用两个并发位置，本轮两份 capture 下载也用两个位置。服务为本轮 edge_capture 选择了串行，耗时不能直接比较。

### 按字段核对时序 IR 后的工作台实测

将 [ArtifactTemporal](../../../../formal/lean/artifact-json/ArtifactTemporal.lean) 改为[逐段证明每个字段和剩余词元](../artifact-json/README.md#按字段证明时序-ir-解码)后，再用无头 Chromium 通过回环服务下载图稿并从空目录重放。按仓库格式逐字节比较，只有四份模块清单中的模板摘要从 `5010d3a0…` 变成 `07b4425e…`。源码、参数、图稿、两组提示摘要、59 项目标和冷重放回执均未改变。

表中内存单位为 KiB。并发位置按浏览器测试、冷重放的顺序列出。两列时序解码数值来自改动前后的冷重放，最后一列给出新版冷重放中占用内存最多的模块。测试期间主机负载变化较大，耗时仅用于复验。

| 图稿              | 并发位置 | 浏览器用时（秒） | 浏览器峰值 | 重放用时（秒） | 原时序解码 | 新时序解码 | 冷重放峰值 | 峰值模块       |
| ----------------- | -------: | ---------------: | ---------: | -------------: | ---------: | ---------: | ---------: | -------------- |
| capture W=16      |      2/2 |           183.77 |  1,074,536 |         250.04 |    941,908 |    835,260 |  1,065,376 | `ArtifactScan` |
| capture W=24      |      2/1 |           356.06 |  1,112,384 |         567.39 |  1,149,116 |    960,124 |  1,118,900 | `ArtifactScan` |
| capture W=32      |      2/2 |           221.30 |  1,239,856 |         213.51 |  1,347,536 |  1,140,140 |  1,253,216 | `ArtifactPins` |
| capture W=34      |      1/2 |           338.93 |  1,327,432 |         203.08 |  1,397,184 |  1,176,876 |  1,327,728 | `ArtifactPins` |
| edge_capture W=34 |      2/2 |           200.00 |  1,353,432 |         481.73 |  1,417,188 |  1,187,012 |  1,328,160 | `ArtifactScan` |

五张图稿的时序解码峰值下降了 11.3% 至 16.4%。在恰好 100 片的 edge_capture 上，时序解码峰值下降 16.2%，整轮冷重放峰值下降 6.3%。capture W=16 的整轮峰值几乎不变，W=24 下降 2.6%。这三次冷重放的峰值都出现在图稿词法分析。capture W=32 和 W=34 的峰值出现在引脚核对，整轮分别下降 7.0% 和 5.0%。

### 三十二位和三十四位独立审计

以下三个检查器各自在空目录中运行。两种位宽各保留直接和分段检查寄存器的板图回执，逐项核对审计目标与工作台输入。独立前端的 `hints.json` 省略 `top`，板图的同名文件只包含布线提示。[回归测试](../../../../tests/hdl/json-artifacts.test.js)分别计算这些文件的摘要。

| 检查器               | W=32                                                  | W=34                                                  | W=34 秒 | W=34 峰值 KiB |
| -------------------- | ----------------------------------------------------- | ----------------------------------------------------- | ------: | ------------: |
| SV 前端              | [16 项](capture32-indexed-source.json)                | [16 项](capture34-indexed-source.json)                |  104.32 |     1,063,600 |
| 板图，直接检查寄存器 | [13 项](../artifact-json/capture32-direct-board.json) | [13 项](../artifact-json/capture34-direct-board.json) |  143.81 |     1,435,632 |
| 板图，分段检查寄存器 | [13 项](capture32-indexed-board.json)                 | [13 项](capture34-indexed-board.json)                 |   98.11 |     1,180,716 |
| 时序，按字段检查 IR  | [14 项](capture32-indexed-temporal.json)              | [14 项](capture34-indexed-temporal.json)              |   58.24 |     1,177,224 |

分段后，W=34 的独立板图审计峰值下降约 17.8%。其中驱动关系、寄存器和板图提取分别使用 1,180,716、773,272、1,167,660 KiB。W=32 的独立板图审计用时 93.39 秒，峰值 1,138,088 KiB。两次均以驱动关系占用最多内存。

独立时序审计读取本轮工作台使用的 `sequential.json` 和 `parameters.json`，在空目录中重新编译。W=32 用时 49.24 秒，峰值 1,140,104 KiB。W=34 原先整段检查 IR 用时 125.28 秒，峰值 1,389,256 KiB。按字段检查后峰值下降 15.3%。两份独立时序回执都只有 `ArtifactTemporal.lean` 的摘要变化，14 项目标和输入绑定保持一致。

按[联合证明记录](../artifact-json/README.md)中“复验 16 位时序图稿”的命令，设 `width=32` 或 `width=34`，执行到生成 `$base` 下的输入文件即可。之后运行以下三条命令。

```sh
vp exec node formal/lean/sv-frontend/replay.mjs --check "$base/source.sv" --vector --indexed \
  --param "W=$width" --ir "$base/sequential.json"
vp exec node formal/lean/sequential-diagram/replay.mjs --check "$base/sequential.json" \
  "$base/diagram.json" --indexed
vp exec node formal/lean/temporal-json/replay.mjs --indexed --check "$base/sequential.json" \
  "$base/parameters.json"
```

## 十六位工作台实测

无头 Chromium 151.0.7922.34 在隔离的 Linux 网络和进程命名空间内，通过回环地址配对工作台。测试打开 [capture.sv](../registers/capture.sv)，选择单模块时序、`W=16` 和 `packages`。浏览器收到 `PROVED` 后下载 IR 和证书。测试把 IR 与重新展开的状态机逐项比对，再把参数改为 `W=3`，旧证书下载随即失效。把 U17 的 2 脚从 D32 改到 D31，服务拒绝请求，离线重放也拒绝这份图稿。上述操作针对工作台草稿，未涉及 Windows 桌面窗口。

[工作台入口](../../../../packages/hdl/design.js)对布线提示超过 40 条的单模块时序图稿调用[联合检查器](../../../../formal/lean/artifact-json/replay.mjs)。它在空目录中编译一次源码证明、物理提取和时序解码，再把它们接到联合证明。四个审计器各自用新 Lean 进程复核定理类型、原文绑定和公理依赖。检查板图时，`hints.json` 提供布线记录，检查源码时改为词元和参数覆盖。四项回执列出本次共同使用的全部 Lean 模块，重放会重建并逐项比较整份证书。

三次从空目录生成的证书按相同缩进写出后逐字节一致。仓库按项目规则格式化 JSON，工作台实际下载为紧凑 JSON 加一个换行符。[下载测试](../../../../tests/hdl/design.test.js)直接将该文件的字节与归档按下载格式序列化后的内容比对。测试依次从原证书中删去一项审计目标，59 次都被工作台拒绝。交换两个模块的摘要、删除审计器、驱动或数组证明模块，或让两个字段解析模板同时出现在清单中，也会使证书失效。

另用同一浏览器载入工作台的校验代码，检查仓库中第一版到第三版的 13 份设计证书，全部通过。删除驱动或数组模块的两份十六位证书都被拒绝。这轮兼容性检查只核对输入和回执，未逐份重跑 Lean。

[独立 SV 证明](capture16-source.json)和[独立板图证明](capture16-board.json)分别从空目录运行。两次使用的实际输入与工作台相同。独立前端的词元提示省去工作台用的 `top` 字段，[测试](../../../../tests/hdl/json-artifacts.test.js)分别检查两种提示的摘要。计时使用 GNU time，包含启动、编译和验收。峰值取单进程最大常驻内存，Lean 使用 `-j 1 -s 65536 -M 1536`，每个进程限时 180 秒。不同任务并行运行，耗时仅供本机复验参考。

| 核验                                  | 目标 |     秒 |  峰值 KiB |
| ------------------------------------- | ---: | -----: | --------: |
| 工作台无头浏览器测试                  |   59 | 364.24 | 1,501,796 |
| [证书离线重放](capture16-replay.json) |   59 | 322.22 | 1,536,980 |
| 独立前端                              |   16 |  90.35 | 1,188,320 |
| 独立板图                              |   13 | 206.01 | 1,538,068 |

[取消回归](../../../../tests/hdl/design-cancel.test.js)在共享证明执行中断开请求。服务在本次任务的临时目录写入取消标记，等待已启动的 Lean 模块结束，再跳过后续模块。测试核对内外两层临时目录均已清理，并验证两个并发位置都能再次接受任务。独立旧流程仍按证明组检查取消。桌面端的 HTTP 断开另见 [Windows 记录](../dsh-native/README.md)。

## 复验

```sh
d=docs/evidence/hdl/design
node scripts/hdl-design.mjs --check "$d/hierarchy.design.json"
node scripts/hdl-design.mjs --check "$d/sequential.design.json"
node scripts/hdl-design.mjs --check "$d/capture16.design.json"
node scripts/hdl-design.mjs --check "$d/composition.design.json"
node scripts/hdl-design.mjs --check "$d/without-diagram.design.json"
for cert in "$d"/*-indexed.design.json; do
  vp exec node scripts/hdl-design.mjs --check "$cert" || exit 1
done
SCHEMATIC_TEST_PROOF=1 SCHEMATIC_EDITOR_BROWSER=/path/to/chrome \
  vp exec node --test --test-concurrency=1 tests/hdl/design.test.js
```

[测试](../../../../tests/hdl/design.test.js)还覆盖过期摘要、篡改参数、器件错接、两侧同时遗漏共享摘要和停用 Lean。另经服务接口核验[大图样例](../scaled/README.md)的部分证明与单输出重放。重放程序只执行仓库内固定的 Lean 文件。下载包包含源码和接线，交接前请确认接收方有权查看。
