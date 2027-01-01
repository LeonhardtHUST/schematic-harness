# Schematic Harness

本地电路原理图工作台。无需 DeepSeek Harness 即可编辑、复核和分析图稿，导出 SVG、CircuiTikZ、Schemdraw 以及满足条件的 SPICE 网表。

## 启动

使用 Node.js 22.18+ 和 Vite+。在仓库根目录运行以下命令。

```sh
vp install --frozen-lockfile
vp run start
```

打开 http://127.0.0.1:47831/ 并输入本次启动时终端显示的配对码。只在本机可信环境使用，勿将终端输出发给他人。服务仅绑定 IPv4 回环地址，数据写在当前用户的 `~/.schematic-harness/projects.sqlite`。关闭服务后可备份该文件。服务重启需重新配对和复核。

- 画布支持选择、拖放、旋转、复制、撤销、缩放。点击两个引脚布线，点击空白处添加折点，点已有线段建立显式分支。几何相交不会自动并网。
- 位号和数值按[标注规则](docs/editor.md)自动避让。拖动位号或数值即可移动文字，选中器件后点“自动标注”可恢复默认位置。
- 工程文件 `*.schematic.json` 保存 IR 与布局。左侧可以导入裸 IR、工程或明确的无源电路声明。手工排版的 SVG 带待核验标记。SVG、CircuiTikZ 和 Schemdraw 共用器件位置、折点和图注。见[五份裸 IR 与实图](docs/evidence/automatic/README.md)及[多级运放与跨芯片布线](docs/evidence/multistage/README.md)。
- 生成源码不会运行源码。外部执行默认禁用。需另行配置兼容的隔离 Runner、显式启用 SCHEMATIC_ALLOW_EXECUTION=1 并在界面逐次授权。当前仿真执行仅支持满足条件的直流工作点。
- [模型网关](packages/model-gateway/README.md) 使用外部 OIDC 和注册视觉模型。默认不联网识图。图片及其元数据仅在明确确认后发送，识别结果需要人工复核。
- [思源插件](plugins/siyuan/README.md) 在独立标签中编辑，笔记保存图片和可编辑工程。桌面版请使用本机 HTTP 工作空间。已存图片可离线打开。
- [DSH 插件](https://github.com/LeonhardtHUST/dsh-electronic-schematic) 保留原生会话与模型能力。保存图稿后点击「连接 DSH」，在插件面板输入单图邀请码。邀请码两分钟内有效，仅可使用一次，不能替代本机配对码。

## 数字逻辑与 Verilog

导入[三芯片全加器](docs/evidence/multistage/adder/input.ir.json)，点击画布下方的 **Verilog**，读取[接口文件](docs/evidence/hdl/adder/interface.json)，选择连续赋值或结构级逻辑门并生成预览。通过“来源”定位到实际引脚，下载的 .v 文件与预览相同。预览会比较图稿与导出回读，另列 Lean 归档匹配状态。选择参考 .v 后，可以从[首个反例定位到引脚](docs/evidence/hdl/verification/README.md)。工作台不执行 HDL。

在左侧点 **导入 Verilog**，读取[半加器](docs/evidence/hdl/examples/half.v)或[混合门](docs/evidence/hdl/examples/mixed.v)，选择裸门或 SN74HC 芯片。核对通过后可以编辑、下载接口和重新导出。可用语法及限制见[工作台说明](docs/HDL-WEB.md)和[标量前端](docs/HDL-FRONTEND.md)。

[全加器逻辑交换包](examples/design-exchange/README.md)列出 42 个端子的连接和网络身份。可离线重新导出，并用 Lean、Icarus 和 Yosys 核实两份回执。

开发者可用[命令行导出](docs/HDL-EXPORT.md)、[从网表重建](docs/HDL-MAPPING.md)和[逻辑比较](docs/HDL-EQUIVALENCE.md)。证明及指令见[全加器实际往返](docs/evidence/hdl/README.md)、[五个样例与通用 XOR 替换](docs/evidence/hdl/examples/README.md)、[有扇出限制的 NAND 合并](docs/evidence/hdl/fusion/README.md)及[拓扑重排和组合优化](docs/evidence/hdl/schedule/README.md)。

本机有 Lean 4.8.0 时，生成预览会自动核验当前图稿、导出及可选参考。可以下载证书，用 `node scripts/hdl-prove.mjs --check FILE.proof.json` 重新证明。详见[用户电路与证明范围](docs/evidence/hdl/frontend/README.md)及[真实宿主联调](docs/evidence/hdl/hosts.md)。

工作台的**层次与时序 HDL**可按顶层和参数生成可编辑图稿。用[两级流水线](docs/evidence/hdl/composition/pipeline.sv)选择多实例时序 SV，填入顶层 `pipeline` 和 `W=2`，即可检查[四个状态位及图稿引脚](docs/evidence/hdl/design/README.md)。也可载入[多层样例](docs/evidence/hdl/nested/tower.sv)，将顶层改为 `tower`，对照[桌面联调](docs/evidence/hdl/hosts.md)和[时序 IR、实例表与图稿的联合证明](docs/evidence/hdl/artifact-json/README.md)。普通标量预览按规模使用[端子表证明](docs/evidence/hdl/physical/README.md)或[逐输出证明](docs/evidence/hdl/scaled/README.md)。

[符号图册](docs/evidence/symbols/README.md)列出 23 个器件和 53 种绘制样例，附四向回读、半加器接缝对照及复验命令。[半加器](docs/evidence/symbols/half-adder.png)展示异或门输入的修正。按[图元读写与审核](docs/standards-audit/README.md)查看每个可见器件的参考条目、版次和复核范围。严格出图仍未放行。

[工作台](docs/evidence/hdl/design/README.md)可验证 [128 位异或累加器](docs/evidence/hdl/nested/toggle.sv)、[两级 64 位流水线](docs/evidence/hdl/nested/duo.sv)和 100 片芯片的边界图。[多层时序](docs/evidence/hdl/nested/README.md)可从实际下载件证明逐拍更新和端口行为。[组合规约](docs/evidence/hdl/scaled/README.md)覆盖 96 门图稿、32 路仲裁和 256 输入标量树，包含[异或重排](docs/evidence/hdl/scaled/performance-parity.md)。Windows 联调记录分别列出 [DSH 原包与布局对照](docs/evidence/hdl/dsh-native/README.md)和[思源商店版前端与 WSL 内核](docs/evidence/hdl/siyuan-native/README.md)。

## 开发和分发

```sh
vp check
vp run test
vp run build
```

设置 SCHEMATIC_EDITOR_BROWSER 为 Chromium 可执行文件路径可启用浏览器测试。Linux 构建需 tar 和 zip，输出到 dist，包括工作台源码包、思源 package.zip 与 SHA256SUMS。运行源码包需先安装锁定的依赖。SDK 协议为 schematic-harness/1，DSH 通过版本化源码快照分发共享模块。服务与模型网关均不依赖 DSH 进程。

## 来源与边界

基于 [dsh-electronic-schematic 8cfdff3](https://github.com/LeonhardtHUST/dsh-electronic-schematic/tree/8cfdff3) 的筛选快照，保留原作者及贡献者归属和 [GPL-3.0 许可](LICENSE)。原始需求与验收文件保留在 spec 下。思源图片与可编辑源文件的交互参考 [Analog Canvas](https://github.com/BUGdefender404/siyuan-analog-canvas)。未引入其编辑器或文件格式。当前支持范围和待验证项见 [计划](PLAN.md)。
