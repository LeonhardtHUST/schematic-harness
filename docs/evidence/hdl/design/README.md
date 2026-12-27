# 工作台自动证明实测

Linux Chromium 读取真实文件，经配对服务生成图稿，自动调用 Lean 4.8.0。表中链接指向浏览器下载内容。按 [工作台操作](../../../HDL-WEB.md)可以重做测试。

| 输入                                     | 证明范围                                                                           | 具名目标 |
| ---------------------------------------- | ---------------------------------------------------------------------------------- | -------- |
| [choose，MODE=1](hierarchy.design.json)  | 层次组合源码使用 CRLF，按原文与展开见证核对 Logic IR。封装图另经 JS 映射和回读核对 | 22       |
| [capture，W=1](sequential.design.json)   | 单模块时序源码到时序 IR，再从时序 IR 到含裸门的图稿引脚                            | 16 + 13  |
| [pipeline，W=2](composition.design.json) | 两个有状态实例，展开、同时采样和有限轨迹，再核对[芯片图](pipeline.png)的接线       | 18 + 13  |

两组时序检查都绑定同一份 `sequential.json` 摘要。各证书的具名目标均无公理依赖，时序图的 JSON 解码仍在信任范围内。[保存后复核](saved.png)取服务端工程 r1。切换参数或收到 r2 通知后，旧下载失效。单图授权无法在请求中换入另一张图。离线重放只验证随附材料，工程身份与当前修订需向在线服务核实。

## 复验

```sh
d=docs/evidence/hdl/design
node scripts/hdl-design.mjs --check "$d/hierarchy.design.json"
node scripts/hdl-design.mjs --check "$d/sequential.design.json"
node scripts/hdl-design.mjs --check "$d/composition.design.json"
SCHEMATIC_TEST_PROOF=1 SCHEMATIC_EDITOR_BROWSER=/path/to/chrome \
  vp exec node --test --test-concurrency=1 tests/hdl/design.test.js
```

[测试](../../../../tests/hdl/design.test.js)还覆盖过期摘要、篡改参数、器件错接、两侧同时遗漏共享摘要和停用 Lean。另经服务接口核验[大图样例](../scaled/README.md)的部分证明与单输出重放。重放程序只执行仓库内固定的 Lean 文件。下载包包含源码和接线，交接前请确认接收方有权查看。
