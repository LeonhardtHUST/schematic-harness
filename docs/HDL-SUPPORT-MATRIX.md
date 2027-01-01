# HDL 子集与工具预研

[路线图](HDL-ROADMAP.md)中的 HDL-003 和 HDL-011。工作台支持[标量源码导入](HDL-FRONTEND.md)和[两种 Verilog 导出](HDL-EXPORT.md)。命令行另接收 [Yosys 0.72 标量 JSON](HDL-READBACK.md)。两种来源都可[映射到抽象门或混合封装](HDL-MAPPING.md)。

| 结构                          | 首期约束                                                                                                                                    | 当前证据                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 顶层、端口                    | 单模块，显式方向，单比特，无符号，二值                                                                                                      | 核对 adder 的 A、B、CIN、SUM、COUT                                                                                          |
| 连续赋值                      | 单驱动组合逻辑，显式声明 wire                                                                                                               | [五个样例](evidence/hdl/examples/README.md)覆盖扇出、条件选择及级联                                                         |
| 门原语、常量                  | 二值门及 0/1，保留节点映射                                                                                                                  | Icarus 已验证 8 种操作的两种写法                                                                                            |
| 隐式网络、悬空、多驱动、环路  | 拒绝并定位网络                                                                                                                              | 探针启用 `-noautowire` 和 `check -assert`，已有负例测试                                                                     |
| 隐式截断、X/Z、三态、未知器件 | 拒绝，需在信息丢失前检查源码                                                                                                                | [源码前端](HDL-FRONTEND.md)拒绝，单看综合网表不足以判定                                                                     |
| 位选、切片、固定宽度总线      | CLI 显式开启，无符号且等宽                                                                                                                  | [位序与实测](HDL-VECTOR.md)                                                                                                 |
| 层次、参数                    | 单文件、显式顶层、命名端口和参数、受限加减，导出为固定宽度扁平模块                                                                          | [层次、位序和实例路径](evidence/hdl/hierarchy/README.md)                                                                    |
| generate-for                  | 定界、命名、步长 ±1，允许嵌套。拒绝空展开、遮蔽和越界                                                                                       | [位号、实例端口和七张图](evidence/hdl/generate/README.md)                                                                   |
| generate-if                   | 命名块、常量条件、可选 else、可与定界循环嵌套                                                                                               | [原文、分支与实际 IR](evidence/hdl/elaboration/README.md)                                                                   |
| 时序 SystemVerilog            | 工作台与 CLI，单时钟、单复位，受限 always_comb 和 always_ff                                                                                 | [标量时序 IR](evidence/hdl/sequential/README.md)                                                                            |
| 向量时序                      | 显式 `--vector`，无符号等宽，逐位与常数切片、寄存器保持                                                                                     | [两位和八位流水线](evidence/hdl/state-vector/README.md)                                                                     |
| 参数化寄存器                  | `--vector --param W=3`。封装限上升沿及低有效异步复位                                                                                        | [管脚与轨迹](evidence/hdl/registers/README.md)                                                                              |
| 多实例时序                    | [多层结构模块](evidence/hdl/nested/README.md)和有状态叶实例，显式顶层与参数，共用时钟和复位                                                 | [组合证明](evidence/hdl/composition/README.md)、[可编辑图稿](evidence/hdl/sequential-diagram/README.md)                     |
| 用户文件证明                  | 标量预览自动请求。层次和时序可核验[展开见证](evidence/hdl/elaboration-json/README.md)与[时序 IR 原文](evidence/hdl/temporal-json/README.md) | [端子表](evidence/hdl/physical/README.md)、[逐输出](evidence/hdl/scaled/README.md)、[工作台](evidence/hdl/design/README.md) |
| 时序实例表与图稿              | 通过 `hdl-design/3` 或独立 CLI 核对原文、实例路径、绑定和引脚。对象字段可换序，IR 仍有固定字段顺序                                          | [实例和图稿的联合证明](evidence/hdl/artifact-json/README.md)                                                                |
| 逻辑交换                      | 原生数字图稿、六种 PDIP-14 组合器件、直接命名的标量端口。三片全加器另附双重证明                                                             | [交换包与信任边界](../examples/design-exchange/README.md)                                                                   |
| 四值、多驱动、三态            | 二值入口继续拒绝                                                                                                                            | [独立提案](HDL-FOUR-STATE.md)，尚未实现                                                                                     |

[时序工作台](evidence/hdl/design/README.md)已实测 `capture W=34`（69 位状态、272 门、98 片芯片）和 100 片芯片的边界图。单模块四组审计共 59 项，[多层实例](evidence/hdl/nested/README.md)共 63 项。18 份下载件另有逐拍、端口响应和通道隔离规约。`toggle`、`duo`、`tower`、`rack` 和 `panel` 另验 12 项，`capture` 和 `edge_capture` 另验 11 项。把 `previous` 接成当前变化量时，转换证明通过，独立规约返回 `REFUTED`。组合逻辑实测[72 门、96 门端子图与 32 路仲裁](evidence/hdl/scaled/README.md)。[奇偶校验](evidence/hdl/scaled/performance-parity.md)覆盖 96 输入端子图与 256 输入标量树。单输出读取 256 个输入的例子只核验标量表达式和回读图。规模取决于电路结构和目标。

[等价比较](HDL-EQUIVALENCE.md)采用下列状态。超出子集记 UNSUPPORTED。工具异常和超时记 UNKNOWN。有效反例记 FAIL，全部目标完成才记 PASS。

## M0 手写对照

[手写 Verilog](evidence/hdl/yosys/adder.v) 对应[原始引脚](evidence/multistage/adder/input.ir.json)中驱动 SUM、COUT 的九个门，省略供电和三个闲置单元。[探针](evidence/hdl/yosys/probe.mjs) 分别构建正常版和 U3.2 错接版，生成 JSON 并核对端口、方向、位宽和单元类型。每次启动新进程重新读取 JSON，通过 Yosys eval 穷举并与自然数加法的余数和商比较。

Linux x86_64、Node 26.15.1、Python 3.12.3、YoWASP-Yosys 0.72.0.0.post1310（Yosys 0.72，fef57373c）实测两份网表都通过结构检查，都包含 9 个 `$and` 和 9 个 `$not`。正常版 8/8 符合规约。将 COUT 的 NXC 改为 NAB 后，恰有 011、101 两个反例，输入顺序为 A、B、CIN。网表 SHA-256 如下。

| 样例 | SHA-256                                                            |
| ---- | ------------------------------------------------------------------ |
| 正常 | `6ca2fb2cb9e74344c841d26c416903041c993361afb9de4dc98c84b92188a35a` |
| U3.2 | `8d156502aff2aee9f11c6e5ced57ab91f77acbb0078080a33f96793f80247009` |

在仓库根目录使用临时工具目录复现。脚本保留两份临时产物并打印路径和摘要。在命令末尾追加已有空目录的路径，可另存 reference.json 和 mutant.json，不覆盖同名文件。初次启动需编译 WASM。

```sh
tools=$(mktemp -d)
python3 -m pip install --index-url https://pypi.org/simple --target "$tools" yowasp-yosys==0.72.0.0.post1310 yowasp-runtime==1.96 wasmtime==47.0.1 click==8.5.1 platformdirs==4.16.0
XDG_CACHE_HOME="$tools/cache" PYTHONPATH="$tools" YOSYS="$tools/bin/yowasp-yosys" node docs/evidence/hdl/yosys/probe.mjs
```

本次依赖 Yosys 解析和求值。网表单元数只用于固定版本和固定样例回归。[最新重放](evidence/hdl/README.md)使用实际导出文件，另用 Icarus、JS 和 Lean 检查。封装约束继续从源图检查。

## 工具选择与分发边界

| 角色          | 上游与许可线索                                                                                                 | 决策                                |
| ------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Verilog 解析  | [Yosys](https://github.com/YosysHQ/yosys) 与 [YoWASP 包](https://pypi.org/project/yowasp-yosys/) 均标注 ISC    | 先固定 WASM 版本，避免依赖系统安装  |
| 仿真          | [Icarus](https://github.com/steveicarus/iverilog) 标注 GPL-2.0                                                 | 已验证独立命令行仿真                |
| 等价检查      | [EQY 主脚本](https://github.com/YosysHQ/eqy/blob/main/src/eqy.py) 含 ISC 风格许可声明                          | M4 单独核对引擎、求解器及各文件许可 |
| SystemVerilog | [slang](https://github.com/MikePopoloski/slang) 标注 MIT，[sv-elab](https://github.com/povik/sv-elab) 标注 ISC | M6 核对与目标 Yosys 的版本兼容性    |
| 证明          | [Lean 4](https://github.com/leanprover/lean4) 标注 Apache-2.0                                                  | 固定工具链，单独重放证明            |

M0 不随应用分发上述工具。上游许可标签不能覆盖整个依赖树，打包前需按固定版本复核第三方组件和通知文件。Windows 原生与 WSL 尚未验证，可对照 [OSS CAD Suite 的平台说明](https://github.com/YosysHQ/oss-cad-suite-build) 分开验收。探针仅供开发环境执行受控样例，未来工作台仍经隔离 Runner 显式授权。
