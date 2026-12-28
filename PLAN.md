# Schematic Harness 路线

0.2.0 已接入独立图注和字体子集，见[画布操作](docs/editor.md)。[思源 Docker 和两个绘图后端](docs/evidence/0.2.0/README.md)已复测 RC 示例。[共用布局实测](docs/evidence/automatic/README.md)覆盖裸 IR 导入、两种运放反馈、同网引脚分组和上拉支路。[多级运放与跨芯片布线](docs/evidence/multistage/README.md)已覆盖三份裸 IR。后续复核混合器件和更大规模的网络。

目标为在 Web、DSH 和思源中提供可复核、可移植的原理图。两份 spec 原件保持不可变。跨宿主需求由本次迁移补充。原 DSH 的 P0、P1、P2 仍在推进。

- P0 迁移核心、共享操作层、全器件编辑、后端与图稿修订，完成真实双宿主联调和可信识图样本闭环。
- P1 继续图元标准核验、自动排版、双机械后端布局保真、受信 Runner 与 Windows 发行验证。
- P2 继续复杂芯片、多页、高负载与真实长会话证据。保留 DSH 特有的低上下文与子代理要求。

## HDL 双向转换与 Lean 验证

[分阶段路线与验收清单](docs/HDL-ROADMAP.md)与现有 P0–P2 并行推进，版本安排待定。保留 schematic-ir/1.0，新增独立的数字逻辑 IR。

- M0–M2 已打通[实际引脚到两种 Verilog 输出](docs/HDL-EXPORT.md)，工作台可定位源码和下载。全加器完成[独立仿真、Lean 证明和反例检查](docs/evidence/hdl/README.md)。
- M3–M4 [两种绘图模式](docs/HDL-MAPPING.md)保留共享同一门的输出别名。[等价检查](docs/HDL-EQUIVALENCE.md)可为大图生成独立于求解器日志的[覆盖树证书](docs/evidence/hdl/certificate/README.md)。
- M5 [标量前端证明](docs/evidence/hdl/frontend/README.md)从实际字节核对图稿、导出和可选参考。[公共子表达式合并](docs/evidence/hdl/cse/README.md)补充原有[组合优化](docs/evidence/hdl/schedule/README.md)，Lean 检查全部 D、输出和有限轨迹。
- M6 [层次展开](docs/evidence/hdl/elaboration/README.md)支持命名 generate-if、generate-for、参数和升降序投影。[单时钟 SV](docs/evidence/hdl/sv-frontend/README.md)可按原文证明轨迹，[触发器映射](docs/evidence/hdl/registers/README.md)覆盖 1、3、8 位样例。
- M7 [真实宿主](docs/evidence/hdl/hosts.md)已验证 DSH Web 原生面板、思源嵌入和 Windows Edge 访问 WSL 服务。工作台可为未收录的标量组合电路生成证明，分别显示反例与证明范围。下载后可用命令行独立重放。

- [时序 JSON](docs/evidence/hdl/temporal-json/README.md)和[组合展开见证](docs/evidence/hdl/elaboration-json/README.md)已进入工作台核验。`hdl-design/3` 进一步把[实例表、时序图稿原文](docs/evidence/hdl/artifact-json/README.md)和物理引脚轨迹连在一起。[多层时序](docs/evidence/hdl/nested/README.md)覆盖参数传递、状态隔离和任意有限轨迹。[逐输出证明](docs/evidence/hdl/scaled/README.md)可核对端子并保留部分结果。
- [16 位时序图稿](docs/evidence/hdl/artifact-json/README.md)完成独立 Lean 联合核验。另验证[64 门端子表](docs/evidence/hdl/scaled/performance-pins.md)的全部 64 个输出。两个样例分别验收，不能推断任意等规模图稿都可证明。
- [思源 3.9.0](docs/evidence/hdl/siyuan-release/README.md)和 [DSH 桌面发行版](docs/evidence/hdl/dsh-release/README.md)在离线虚拟桌面核验 `tower W=2`。两份第三版证明按各自附件或修订绑定。DSH 使用 Wine，未验收原生 Windows 安装。
- [符号标准审核](docs/standards-audit/README.md)覆盖 23 个器件、53 个样例和六类标记。读图与出图采用相同的六类单门判据，三种后端返回实际变体的对照编号。严格预设仍待独立批准。

下一步按[行动和验收](docs/HDL-ROADMAP.md#本轮行动和下一阶段验收)复测十六位工作台全流程、72 门输入检查、目标版 IEC 和原生 Windows 发行环境。

进度见 [功能矩阵](docs/FEATURE-MATRIX.md)、[验收记录](docs/ACCEPTANCE.md) 和 [交接](docs/DELIVERY-HANDOFF.md)。
