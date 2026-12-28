# 工作台自动证明实测

Linux Chromium 读取真实文件，经配对服务生成图稿，自动调用 Lean 4.8.0。表中链接指向浏览器下载内容。按 [工作台操作](../../../HDL-WEB.md)可以重做测试。

| 输入                                     | 证明范围                                                                    | 具名目标          |
| ---------------------------------------- | --------------------------------------------------------------------------- | ----------------- |
| [choose，MODE=1](hierarchy.design.json)  | CRLF 源码、展开规则、见证和 Logic IR 原文。封装接线另由 JS 回读             | 22 + 11           |
| [capture，W=1](sequential.design.json)   | 单模块 SV、时序 IR、裸门图稿引脚、IR 与参数原文                             | 16 + 13 + 14 + 16 |
| [pipeline，W=2](composition.design.json) | 两个有状态实例、同时采样和有限轨迹、[芯片接线](pipeline.png)、IR 与参数原文 | 18 + 13 + 14 + 16 |

三份下载均为 `hdl-design/3`。另用同一 `pipeline` 在服务证明入口[仅核验源码与 IR](without-diagram.design.json)，18 + 14 + 16 项通过。这个回执有实例表，没有引脚结论。

各套件独立编译，按同一份 IR 的 SHA-256 交叉核对。各具名目标均无公理依赖，计数包含不同套件共享的定理。[时序解码](../temporal-json/README.md)核对 IR 和参数。[层次解码](../elaboration-json/README.md)同时核对源文件、展开见证和逻辑图。新增的[联合证明](../artifact-json/README.md)在同一次核验中读取多实例时序的实例表和时序图稿，检查它们是否与源码、参数和状态轨迹一致。层次组合的引脚仍由 JS 核对。平坦时序另有一项[同进程联合证明](../temporal-json/source.json)，它不计入上述证书。

[保存后复核](saved.png)使用服务端工程 r1。切换参数或收到 r2 通知后，旧下载失效。单图授权无法在请求中换入另一张图。离线重放只验证随附材料，工程身份与当前修订需向在线服务核实。[旧版证书](../windows-design/README.md)仍可按 `hdl-design/1` 的目标重放。[第二版](../dsh-desktop/README.md)同样保留原证明范围。工作台新请求只接受第三版。面板校验输入绑定和必要目标，完整的目标清单、模块摘要及证明须用下方命令复核。

## 复验

```sh
d=docs/evidence/hdl/design
node scripts/hdl-design.mjs --check "$d/hierarchy.design.json"
node scripts/hdl-design.mjs --check "$d/sequential.design.json"
node scripts/hdl-design.mjs --check "$d/composition.design.json"
node scripts/hdl-design.mjs --check "$d/without-diagram.design.json"
SCHEMATIC_TEST_PROOF=1 SCHEMATIC_EDITOR_BROWSER=/path/to/chrome \
  vp exec node --test --test-concurrency=1 tests/hdl/design.test.js
```

[测试](../../../../tests/hdl/design.test.js)还覆盖过期摘要、篡改参数、器件错接、两侧同时遗漏共享摘要和停用 Lean。另经服务接口核验[大图样例](../scaled/README.md)的部分证明与单输出重放。重放程序只执行仓库内固定的 Lean 文件。下载包包含源码和接线，交接前请确认接收方有权查看。
