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

[全加器逐件证明](evidence/hdl/README.md)验证解码后的加法规约和真实往返。[五个组合样例](evidence/hdl/examples/README.md)检查两种映射、实际仿真回读与 XOR 替换规则。[两个同步复位样例](evidence/hdl/clocked/README.md)只用于时序预研。另有[带扇出检查的门融合](evidence/hdl/fusion/README.md)验证五个可观察输出。

| 新增能力                                              | 已验收                                                                                                                                                                                                           | 保留边界                                                                                  |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [拓扑重排与组合优化](evidence/hdl/schedule/README.md) | 三段相邻交换、AND/NOT 合并、XOR 替换、移除无用门及实际结构级回读。[保留全部 D 和输出时轨迹不变](evidence/hdl/schedule-trace/README.md)                                                                           | CLI 生成见证，Lean 由开发者单独重放。解析器不在证明范围内                                 |
| [层次与参数](evidence/hdl/hierarchy/README.md)        | 命名实例、参数、切片及[定界 generate-for](evidence/hdl/generate/README.md)。逐实例记录端口连接和原文位置                                                                                                         | 单文件，导出扁平化。拒绝条件生成与零次循环                                                |
| [时序](evidence/hdl/sequential/README.md)             | 受限 always_comb 和 always_ff，同步或异步复位。[向量时序 IR](../spec/sequential-vector/README.md)核对全部 D 和外部输出，按原位号定位差异事件。[八位流水线](evidence/hdl/cones/README.md)按输出逻辑锥证明轨迹等价 | 单模块单时钟。暂无时序制图、多时钟或四值                                                  |
| [真实宿主](evidence/hdl/hosts.md)                     | Linux DSH Web、思源内核、Chromium 和插件实测。[核验面板](evidence/hdl/verification/README.md)分列导出回读、参考比较和 Lean 归档匹配。可定位源码行和引脚                                                          | DSH 通过单图授权与独立工作台联动，旧版画布有符号差异。未覆盖本轮 Windows 原生端或真实模型 |
