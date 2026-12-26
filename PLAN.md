# Schematic Harness 路线

0.2.0 已接入独立图注和字体子集，见[画布操作](docs/editor.md)。[思源 Docker 和两个绘图后端](docs/evidence/0.2.0/README.md)已复测 RC 示例。[共用布局实测](docs/evidence/automatic/README.md)覆盖裸 IR 导入、两种运放反馈、同网引脚分组和上拉支路。[多级运放与跨芯片布线](docs/evidence/multistage/README.md)已覆盖三份裸 IR。后续复核混合器件和更大规模的网络。

目标为在 Web、DSH 和思源中提供可复核、可移植的原理图。两份 spec 原件保持不可变。跨宿主需求由本次迁移补充。原 DSH 的 P0、P1、P2 仍在推进。

- P0 迁移核心、共享操作层、全器件编辑、后端与图稿修订，完成真实双宿主联调和可信识图样本闭环。
- P1 继续图元标准核验、自动排版、双机械后端布局保真、受信 Runner 与 Windows 发行验证。
- P2 继续复杂芯片、多页、高负载与真实长会话证据。保留 DSH 特有的低上下文与子代理要求。

## HDL 双向转换与 Lean 验证

[分阶段路线与验收清单](docs/HDL-ROADMAP.md)与现有 P0–P2 并行推进，版本安排待定。保留 schematic-ir/1.0，新增独立的数字逻辑 IR。

- M0–M2 已打通[实际引脚到两种 Verilog 输出](docs/HDL-EXPORT.md)，工作台可定位源码和下载。全加器完成[独立仿真、Lean 证明和反例检查](docs/evidence/hdl/README.md)。
- M3–M4 已支持[源码导入](docs/HDL-FRONTEND.md)、[混合封装与抽象门](docs/HDL-MAPPING.md)和[等价检查](docs/HDL-EQUIVALENCE.md)。五个扩展样例通过两种映射及实际导出回读。大电路可在开发环境显式启用 Yosys SAT，反例由独立标量求值器复核。
- M5 已完成[通用 XOR 替换及五份实际见证](docs/evidence/hdl/examples/README.md)的证明、目标检查和证据包复核。下一条规则是有明确扇出条件的 AND/NOT 合并。
- M6–M7 已有[命令行总线与切片](docs/HDL-VECTOR.md)、[同步复位和轨迹证明](docs/evidence/hdl/clocked/README.md)以及[跨宿主模块测试](docs/evidence/hdl/hosts.md)。下一步定义时序 IR 和四值边界，补齐宿主反例展示和真实跨平台联调。

进度见 [功能矩阵](docs/FEATURE-MATRIX.md)、[验收记录](docs/ACCEPTANCE.md) 和 [交接](docs/DELIVERY-HANDOFF.md)。
