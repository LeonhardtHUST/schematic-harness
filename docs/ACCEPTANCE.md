# 迁移验收记录

[多级运放与跨芯片布线](evidence/multistage/README.md)验证了三份裸 IR 的三种输出。复验时运行 tests/multistage.test.js 和实图回读脚本。

[原契约](../spec/delivery-v1.0/acceptance.yaml) 和 [原仓分层证据](https://github.com/LeonhardtHUST/dsh-electronic-schematic/blob/8cfdff3/docs/ACCEPTANCE.md) 继续有效。此处只说明新仓覆盖面，未将历史结论移植成新平台的 PASS。

| 场景    | 本地复验入口与缺口                                                                               |
| ------- | ------------------------------------------------------------------------------------------------ |
| T01–T02 | tests/core、tests/render 的 RLC 与运放夹具。实际渲染器回读待补。                                 |
| T03–T07 | IR 生命周期、证据、交点和服务会话绑定测试。真图、混用图和独立人工复核待补。                      |
| T08–T10 | 共享供电、上拉与 ADC 多域夹具。                                                                  |
| T11–T14 | packages/model-gateway、tests/service.test.js 的模型准入、输出校验和严格预设测试。真实服务待补。 |
| T15     | 仿真门禁、网表和 Runner 协议测试。未自动执行生成物。                                             |
| T16–T17 | DSH 宿主会话与配置仍在原仓验收。                                                                 |
| T18     | RC、反相放大器及 SN74HC00N 三种输出已实测。                                                      |

运行 vp run test。浏览器路径未配置时两类浏览器套件跳过。浏览器中的思源父页面为模拟宿主。

[独立真实宿主验收](evidence/siyuan-3.9.0/README.md)使用思源 3.9.0 Docker 和 Chromium，单独运行，不计入上述模拟测试。

[Windows 原生客户端](evidence/siyuan-windows-3.9.0/README.md)在思源 3.9.0 商店版通过插图、编辑、回退与独立图片阅读。此前 Docker 验收使用白底修改前的版本，两个入口摘要分别见对应报告。

0.2.0 的标注顺序、自动避让与工程回读见 `tests/labels.test.js` 和 `packages/editor/editor.test.js`。浏览器测试覆盖拖动、键盘保存、重新打开、恢复自动标注、窄屏侧栏和思源嵌入。思源插件另测内置字体样式校验。上述两份记录来自旧版插件。[0.2.0 实测](evidence/0.2.0/README.md)补充了思源 Docker 的完整操作、附件回读及 T18 的 RC 对照图。[共用画布的实际输出](evidence/automatic/README.md)检查了五组裸 IR 的 17 条导线路径和 90 个文本元素。RLC 和运放的完整电气回读仍待复验。

## HDL 组合逻辑

[全量测试和绘图基线](evidence/hdl/baseline.md)、[语言与工具矩阵](HDL-SUPPORT-MATRIX.md)及[Lean 全加器重放](evidence/hdl/README.md)独立于原迁移里程碑验收。

[全加器](evidence/hdl/README.md)的两份实际导出文件均完成 Icarus 仿真、Yosys 回读、JS 求值和 Lean 审计。每种写法各通过 12 项无公理依赖的 Lean 目标，包括引脚映射、独立规约、回读和重建。对调有序输入、接错进位、改变闲置端、错用旧证明及改写目标均有定向负例。内部 AND/NOT 指令转换另有通用解析定理。

[浏览器测试](../tests/hdl-ui.test.js)覆盖接口文件、两种预览和下载、引脚来源、窄屏和旧预览失效。[命令行回归](../tests/hdl/export-cli.test.js)拒绝伪造的复核记录、重复 JSON 键和覆盖旧目录。[逆向回归](../tests/hdl/roundtrip.test.js)核对归档网表、布线、渲染、重新导出、精确比较和首个反例。

- [五个组合样例](evidence/hdl/examples/README.md)分别在裸门和物理芯片图上重新提取。Icarus 核对原始及导出文件共 2,700 行，Yosys 回读 20 份导出。两种映射的网络更名、断线、重连和再次导出均有回归。绘图验收见[混合映射](HDL-MAPPING.md)。
- [等价检查](HDL-EQUIVALENCE.md)覆盖预算内穷举及显式启用的 17 输入 SAT 正反例。SAT 返回的反例须用 JS 重新验证。超时和伪结果不能算通过。
- [XOR 替换](evidence/hdl/examples/README.md)通过任意长门列表的通用证明和五个实际见证核对。六条具名目标无公理依赖。负例包括中间线接错、两图同时交换输出、临时线冲突、过期证明和改题。
- [总线样例](HDL-VECTOR.md)按原始输入位序核对 256 种输入，覆盖升降序、位选、同向切片及非零起点。两种映射各导出两份标量及两份总线文件，Icarus 全部逐行通过。总线展开后的六个 XOR 通过独立 Lean 见证检查。
- [带扇出检查的合并](evidence/hdl/fusion/README.md)将五输出电路从十个门缩为八个。共享和直接输出的中间线保持可见。Lean 检查变换前提和实际结果，Icarus 复核原件及导出共 16 行。
- [层次与参数](evidence/hdl/hierarchy/README.md)用两种位宽、两种映射生成四张图。Icarus 核对原文和八份导出共 1,600 行。Lean 核对展开、引脚与文件回读。
- [早期时序模板](evidence/hdl/clocked/README.md)保留六条目标和 372 个上升沿的回归。[独立的 SystemVerilog 入口](evidence/hdl/sequential/README.md)现支持单时钟、多寄存器和同步或异步复位。Lean 验证有限轨迹和 XOR 替换，Icarus 检查流水线、计数器原文与导出共 768 个观察点。
- [跨宿主测试](evidence/hdl/hosts.md)包括模块回归和隔离环境中的真实 [DSH Web](evidence/hdl/dsh/README.md) 与[思源](evidence/hdl/siyuan/README.md)。两种半加器和一份混合门图稿经过保存和冲突检查。[独立规约](evidence/hdl/host-proof/README.md)复核三份输入和六份归档导出。

### 本轮 Linux 联合复测

在 Linux x86_64、Node 26.15.1 中运行。先按[工具环境](evidence/hdl/ci.md)设置 Lean、Icarus、Yosys 路径，DSH 测试仅指定已复核的本地源码目录。浏览器为 Playwright 缓存的 Chromium 构建 1234。

```sh
SCHEMATIC_DSH_REPO="$(cd ../dsh-electronic-schematic && pwd)" \
  SCHEMATIC_TEST_ICARUS=1 SCHEMATIC_TEST_HDL=1 SCHEMATIC_YOSYS_TEST=1 \
  vp exec node --test --test-concurrency=3 tests packages plugins
SCHEMATIC_EDITOR_BROWSER="$HOME/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome" \
  vp exec node --test --test-concurrency=1 tests/browser.test.js packages/editor/browser.test.js tests/hdl-ui.test.js
vp check
vp run build
```

首组 846 项，837 项通过，9 项浏览器用例跳过。串行复测 12 项全部通过，包含这 9 项和 3 项已在首组运行的用例。两次运行均无失败。

[七组 Lean 脚本](evidence/hdl/ci.md)另行重放。格式、lint、源码包与思源插件构建通过。用 `dist/SHA256SUMS` 复核两份归档，在解包目录复用本机依赖运行 NAND 合并、W=3 的四位层次化模块和带 XOR 替换的流水线示例。尚无远程 CI 回执。
