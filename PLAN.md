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
- M5 已完成[通用 XOR 替换](docs/evidence/hdl/examples/README.md)和[带扇出约束的 NAND 合并](docs/evidence/hdl/fusion/README.md)。下一项证明覆盖拓扑重排及两种优化的组合。
- M6 命令行支持[命名实例与参数传递](docs/evidence/hdl/hierarchy/README.md)及独立的[单时钟 SystemVerilog](docs/evidence/hdl/sequential/README.md)入口。后者用[时序 IR](spec/sequential-ir/README.md)检查同步和异步复位、多寄存器同时更新、任意有限轨迹。接下来统一总线和状态位，再推进 [generate 与位序验证](docs/HDL-ROADMAP.md)。[四值与多驱动](docs/HDL-FOUR-STATE.md)尚在提案阶段。
- M7 在 Linux 上完成 [DSH Web 与思源真实宿主联调](docs/evidence/hdl/hosts.md)。下一步升级下游快照、按修订绑定验证状态，补齐反例高亮和 Windows 客户端实测。

进度见 [功能矩阵](docs/FEATURE-MATRIX.md)、[验收记录](docs/ACCEPTANCE.md) 和 [交接](docs/DELIVERY-HANDOFF.md)。
