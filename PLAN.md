# Schematic Harness 路线

0.2.0 已接入独立图注和字体子集，见[画布操作](docs/editor.md)。[思源 Docker 和两个绘图后端](docs/evidence/0.2.0/README.md)已复测 RC 示例。[共用布局实测](docs/evidence/automatic/README.md)覆盖裸 IR 导入、两种运放反馈、同网引脚分组和上拉支路。[多级运放与跨芯片布线](docs/evidence/multistage/README.md)已覆盖三份裸 IR。后续复核混合器件和更大规模的网络。

目标为在 Web、DSH 和思源中提供可复核、可移植的原理图。两份 spec 原件保持不可变。跨宿主需求由本次迁移补充。原 DSH 的 P0、P1、P2 仍在推进。

- P0 迁移核心、共享操作层、全器件编辑、后端与图稿修订，完成真实双宿主联调和可信识图样本闭环。
- P1 继续图元标准核验、自动排版、双机械后端布局保真、受信 Runner 与 Windows 发行验证。
- P2 继续复杂芯片、多页、高负载与真实长会话证据。保留 DSH 特有的低上下文与子代理要求。

## HDL 双向转换与 Lean 验证

[分阶段路线与验收清单](docs/HDL-ROADMAP.md)与现有 P0–P2 并行推进，版本安排待定。保留 schematic-ir/1.0，新增独立的数字逻辑 IR。

- M0–M2 已打通[实际引脚到两种 Verilog 输出](docs/HDL-EXPORT.md)，工作台可定位源码和下载。全加器完成[独立仿真、Lean 证明和反例检查](docs/evidence/hdl/README.md)。
- [三仓协作](docs/HDL-ROADMAP.md#三仓协作与独立复验)已固定[全加器与跨页变体](examples/design-exchange/README.md)。Lean 从三片原件的接线证明加法定律。Connect 负责实体映射与回读，PCBRouteAgent 提交候选证据。本仓[独立比对](docs/evidence/hdl/exchange/README.md)了布线前后 42 个端子的同网关系。
- M3–M4 [两种绘图模式](docs/HDL-MAPPING.md)保留共享同一门的输出别名。[等价检查](docs/HDL-EQUIVALENCE.md)可为大图生成独立于求解器日志的[覆盖树证书](docs/evidence/hdl/certificate/README.md)。
- M5 [标量前端证明](docs/evidence/hdl/frontend/README.md)从实际字节核对图稿、导出和可选参考。[公共子表达式合并](docs/evidence/hdl/cse/README.md)补充原有[组合优化](docs/evidence/hdl/schedule/README.md)，Lean 检查全部 D、输出和有限轨迹。
- M6 [层次展开](docs/evidence/hdl/elaboration/README.md)支持命名 generate-if、generate-for、参数和升降序投影。[单时钟 SV](docs/evidence/hdl/sv-frontend/README.md)可按原文证明轨迹，[触发器映射](docs/evidence/hdl/registers/README.md)覆盖 1、3、8 位样例。
- M7 [真实宿主](docs/evidence/hdl/hosts.md)已验证 DSH Web 原生面板、思源嵌入和 Windows Edge 访问 WSL 服务。工作台可为未收录的标量组合电路生成证明，分别显示反例与证明范围。下载后可用命令行独立重放。

- [时序 JSON](docs/evidence/hdl/temporal-json/README.md)和[组合展开见证](docs/evidence/hdl/elaboration-json/README.md)已进入工作台核验。`hdl-design/3` 进一步把[实例表、时序图稿原文](docs/evidence/hdl/artifact-json/README.md)和物理引脚轨迹连在一起。[多层时序](docs/evidence/hdl/nested/README.md)覆盖参数传递、状态隔离和任意有限轨迹。[逐输出证明](docs/evidence/hdl/scaled/README.md)可核对端子并保留部分结果。
- [工作台](docs/evidence/hdl/design/README.md)覆盖 18 份宽位图稿，包括 128 位 `toggle`、64 位 `duo`、五层 `panel` 和 100 片封装的 `edge_capture`。[驱动检查](docs/evidence/hdl/artifact-json/README.md)固定 16 位输入复测，峰值下降 47.4%。[独立时序规约](docs/evidence/hdl/nested/README.md)把逐拍和端口性质绑定到实际下载件，用位段轮换、跨层选通、旁路、同宽总线互换、错误复位和提前一拍的历史输出检验规约。
- [独立组合规约](docs/evidence/hdl/scaled/README.md)验证 72 门和 96 门端子表、32 路仲裁、256 输入标量树及[异或重排和重复项抵消](docs/evidence/hdl/scaled/performance-parity.md)。工作台能定位出错引脚，保留其余输出已取得的证明。
- [DSH](docs/evidence/hdl/dsh-native/README.md)与[思源](docs/evidence/hdl/siyuan-native/README.md)在 Windows 私有桌面验证读回、重启、保存与核验。思源使用商店版前端和同版本 WSL 内核，DSH 将原包与临时布局对照分开记录。
- [符号标准审核](docs/standards-audit/README.md)核对 23 个器件、53 个样例、六类标记与三种后端。可离线逐项核对四向图形和引脚。读图答卷保留交叉处、门形和未观察引脚的疑问。严格预设仍待批准。

下一步按[验收条件](docs/HDL-ROADMAP.md#下一阶段的验收条件)继续压低单进程峰值，扩展跨层选通和总线置换的正向规约。复核大图可读性和目标版 IEC，在后台隔离下补测思源原生内核与 DSH 默认安装、升级。

进度见 [功能矩阵](docs/FEATURE-MATRIX.md)、[验收记录](docs/ACCEPTANCE.md) 和 [交接](docs/DELIVERY-HANDOFF.md)。
