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
- M5 [拓扑重排与组合优化](docs/evidence/hdl/schedule/README.md)支持三段交换、带扇出检查的合并、XOR 替换及无用尾段删除。Lean 验证拓扑、输出和[跨寄存器边界的轨迹](docs/evidence/hdl/schedule-trace/README.md)。下一步为公共子表达式合并生成见证并核对别名。
- M6 [层次与参数](docs/evidence/hdl/hierarchy/README.md)支持[定界 generate-for](docs/evidence/hdl/generate/README.md)。独立的[单时钟入口](docs/evidence/hdl/sequential/README.md)已支持[向量状态、位号与差异事件](docs/evidence/hdl/state-vector/README.md)。[逻辑锥证明](docs/evidence/hdl/cones/README.md)覆盖八位流水线的 16 个 D 和 16 个外部输出。下一步推进 generate-if、参数化时序模块与寄存器封装。[四值与多驱动](docs/HDL-FOUR-STATE.md)尚在提案阶段。
- M7 在 Linux 的 [DSH Web 与思源真实宿主](docs/evidence/hdl/hosts.md)复验[证明状态与反例定位](docs/evidence/hdl/verification/README.md)。DSH 使用独立工作台核验，思源使用嵌入工作台。下一步升级下游快照并实测原生面板和 Windows 客户端。

进度见 [功能矩阵](docs/FEATURE-MATRIX.md)、[验收记录](docs/ACCEPTANCE.md) 和 [交接](docs/DELIVERY-HANDOFF.md)。
