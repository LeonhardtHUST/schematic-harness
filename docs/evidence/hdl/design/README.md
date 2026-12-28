# 工作台自动证明实测

Linux Chromium 读取真实文件，经配对服务生成图稿，自动调用 Lean 4.8.0。表中链接指向浏览器下载内容。按 [工作台操作](../../../HDL-WEB.md)可以重做测试。

| 输入                                     | 证明范围                                                                                      | 具名目标          |
| ---------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------- |
| [choose，MODE=1](hierarchy.design.json)  | CRLF 源码、展开规则、见证和 Logic IR 原文。封装接线另由 JS 回读                               | 22 + 11           |
| [capture，W=1](sequential.design.json)   | 单模块 SV、时序 IR、裸门图稿引脚、IR 与参数原文                                               | 16 + 13 + 14 + 16 |
| [capture，W=16](capture16.design.json)   | 单模块 SV、参数、128 个门、33 位状态、47 片芯片和 221 条导线记录。[工作台结果](capture16.png) | 16 + 13 + 14 + 16 |
| [pipeline，W=2](composition.design.json) | 两个有状态实例、同时采样和有限轨迹、[芯片接线](pipeline.png)、IR 与参数原文                   | 18 + 13 + 14 + 16 |

四份下载均为 `hdl-design/3`。另用同一 `pipeline` 在服务证明入口[仅核验源码与 IR](without-diagram.design.json)，18 + 14 + 16 项通过。这个回执有实例表，没有引脚结论。

各套件按同一份 IR 的 SHA-256 交叉核对。各具名目标均无公理依赖，计数包含不同套件共享的定理。[时序解码](../temporal-json/README.md)核对 IR 和参数。[层次解码](../elaboration-json/README.md)同时核对源文件、展开见证和逻辑图。[联合证明](../artifact-json/README.md)在同一次核验中读取多实例时序的实例表和时序图稿，检查它们是否与源码、参数和状态轨迹一致。层次组合的引脚仍由 JS 核对。平坦时序另有一项[同进程联合证明](../temporal-json/source.json)，它不计入上述证书。

[保存后复核](saved.png)使用服务端工程 r1。切换参数或收到 r2 通知后，旧下载失效。单图授权无法在请求中换入另一张图。离线重放只验证随附材料，工程身份与当前修订需向在线服务核实。[旧版证书](../windows-design/README.md)仍可按 `hdl-design/1` 的目标重放。[第二版](../dsh-desktop/README.md)同样保留原证明范围。工作台新请求只接受第三版。面板核对输入绑定、单模块时序的完整目标清单和共用模块摘要是否一致。下方的离线重放命令还会从本地源码重新计算模块摘要，并重新执行 Lean。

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
SCHEMATIC_TEST_PROOF=1 SCHEMATIC_EDITOR_BROWSER=/path/to/chrome \
  vp exec node --test --test-concurrency=1 tests/hdl/design.test.js
```

[测试](../../../../tests/hdl/design.test.js)还覆盖过期摘要、篡改参数、器件错接、两侧同时遗漏共享摘要和停用 Lean。另经服务接口核验[大图样例](../scaled/README.md)的部分证明与单输出重放。重放程序只执行仓库内固定的 Lean 文件。下载包包含源码和接线，交接前请确认接收方有权查看。
