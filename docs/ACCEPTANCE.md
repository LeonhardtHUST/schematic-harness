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

[全加器](evidence/hdl/README.md)的两份实际导出文件均完成 Icarus 仿真、Yosys 回读、JS 求值和 Lean 审计。每种写法各通过 12 项无公理依赖的 Lean 目标，包括引脚映射、独立规约、回读和重建。对调有序输入、接错进位、改变闲置端、错用旧证明及改写目标均有定向负例。仅内部 AND/NOT 指令转换有通用解析定理。其余证据针对表中样例。

[浏览器测试](../tests/hdl-ui.test.js)覆盖接口文件、两种预览和下载、引脚来源、窄屏和旧预览失效。[命令行回归](../tests/hdl/export-cli.test.js)拒绝伪造的复核记录、重复 JSON 键和覆盖旧目录。[逆向回归](../tests/hdl/roundtrip.test.js)核对归档网表、布线、渲染、重新导出、精确比较和首个反例。
