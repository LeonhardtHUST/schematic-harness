# 功能矩阵

| 范围  | 实现和限制                                                                                                                                                                                                                                                       |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0–M1 | 0.2.0 源码快照，IR、渲染、拓扑、Runner、操作层和 SDK。运行时保留原有协议兼容，DSH 会话适配在原仓维护。                                                                                                                                                           |
| M2–M3 | Node 服务、SQLite 修订、Web、22 种器件模板、[独立标注与字体](editor.md)、撤销重做、显式连线、交点证据、[SVG 与两个绘图后端共用画布布局](evidence/automatic/README.md)。[多级运放与跨芯片布线](evidence/multistage/README.md)覆盖差分输入、级联反馈、供电与扇出。 |
| M4    | DSH 面板本地画布和单图授权。插件与服务分别启动，配对后按修订读写。                                                                                                                                                                                               |
| M5    | 思源桌面标签、源文件、图片和历史，离线阅读。[思源 3.9.0 Docker 桌面网页实测通过](evidence/0.2.0/README.md)，[Windows 原生端实测通过](evidence/siyuan-windows-3.9.0/README.md)。                                                                                  |
| M6    | 外部 OIDC 与视觉模型网关，模拟服务测试。待接入真实部署。                                                                                                                                                                                                         |
| M7    | 本机测试、双平台 CI 定义、源码与思源包。其他宿主、远程 CI、升级安装和运行器验证仍开放。                                                                                                                                                                          |

## HDL 独立路线

[工作台](HDL-WEB.md)可导入单模块标量二值组合 Verilog，生成[裸门或混合芯片工程](HDL-MAPPING.md)，重新提取后[导出两种 Verilog](HDL-EXPORT.md)。命令行另支持[等宽总线的位选和切片](HDL-VECTOR.md)、[Yosys 0.72 标量网表](HDL-READBACK.md)、[纯 NAND 模式](HDL-NAND-MAPPING.md)和[可选 SAT 比较](HDL-EQUIVALENCE.md)。工作台不执行外部编译器和求解器。

[全加器逐件证明](evidence/hdl/README.md)验证解码后的加法规约和真实往返。[五个组合样例](evidence/hdl/examples/README.md)检查两种映射、实际仿真回读与 XOR 替换规则。[两个同步复位样例](evidence/hdl/clocked/README.md)只用于时序预研。工作台尚不接收时序 SystemVerilog。
