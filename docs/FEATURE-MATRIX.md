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

[工作台](HDL-WEB.md)可导入单模块标量二值组合 Verilog，生成[裸门或混合芯片工程](HDL-MAPPING.md)，重新提取后[导出两种 Verilog](HDL-EXPORT.md)。命令行另支持[等宽总线的位选和切片](HDL-VECTOR.md)、[Yosys 0.72 标量网表](HDL-READBACK.md)、[纯 NAND 模式](HDL-NAND-MAPPING.md)和[可选 SAT 比较](HDL-EQUIVALENCE.md)。工作台可调用本机 Lean 检查固定证明程序，HDL 仿真与 SAT 仅在开发环境运行。

[全加器逐件证明](evidence/hdl/README.md)验证解码后的加法规约和真实往返。[五个组合样例](evidence/hdl/examples/README.md)检查两种映射、实际仿真回读与 XOR 替换规则。[两个同步复位样例](evidence/hdl/clocked/README.md)只用于时序预研。另有[带扇出检查的门融合](evidence/hdl/fusion/README.md)验证五个可观察输出。

| 新增能力                                         | 已验收                                                                                              | 保留边界                                                                                                                                       |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| [组合优化](evidence/hdl/schedule/README.md)      | 交换、融合、XOR 替换、删除和[公共子表达式合并](evidence/hdl/cse/README.md)，保持 D 和输出的有限轨迹 | CLI 生成见证，单独审计每一步                                                                                                                   |
| [层次与参数](evidence/hdl/elaboration/README.md) | 命名实例、参数、切片、generate-for 与 generate-if。从原文核验展开和逻辑图                           | 单文件，指定顶层后导出扁平模块。未选臂的诊断仍由 JS 执行                                                                                       |
| [时序](evidence/hdl/sv-frontend/README.md)       | 参数化单时钟、向量、同步或异步复位、轨迹与[寄存器封装](evidence/hdl/registers/README.md)            | 映射限上升沿、低有效异步复位，支持[有状态实例](evidence/hdl/composition/README.md)与[可编辑图稿](evidence/hdl/sequential-diagram/README.md)    |
| [逐件证明](evidence/hdl/frontend/README.md)      | 字节、词元、语法、方程、回读和可选参考。大图可另用[覆盖树](evidence/hdl/certificate/README.md)      | [标量端子表](evidence/hdl/physical/README.md)有原文核验，[按输出证明](evidence/hdl/scaled/README.md)只覆盖门图。时序仍依赖 JSON 解码           |
| [真实宿主](evidence/hdl/hosts.md)                | DSH Web 原生核验、思源网页嵌入、Windows Edge 与 WSL 服务。下载证明、定位引脚、撤销过期回执          | 本轮[层次和时序](evidence/hdl/design/README.md)另测 [Windows Electron](evidence/hdl/windows-design/README.md) 专用窗口。未使用生产 Reader 网关 |
| [符号库](evidence/symbols/README.md)             | 23 个器件，196 个姿态，三后端检查。另测[截图复核](evidence/hdl/reader/README.md)                    | 仅核对几何和指定样例，标准合规与模型准确率另验                                                                                                 |
