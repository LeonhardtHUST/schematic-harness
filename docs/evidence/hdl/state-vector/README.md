# 向量流水线的导出、回读与逐位定位

[命令行](../../../../scripts/hdl-sequential.mjs)用 `--vector` 开启[向量时序 IR](../../../../spec/sequential-vector/README.md)。同一开关适用于 `.sv` 和 `.json`。保留未指定该开关时的[标量行为](../sequential/README.md)。本入口只生成源码与验证数据，不执行用户 HDL。

## 运行与复验

在仓库根目录执行，输出目录须尚未创建。

```sh
v=docs/evidence/hdl/state-vector
node scripts/hdl-sequential.mjs "$v/lanes.sv" ./pipe2 --vector --lower-xor --trace "$v/events.json"
node scripts/hdl-sequential.mjs ./pipe2/sequential.json ./roundtrip --vector --against ./pipe2/emitted.sv
node scripts/hdl-sequential.mjs "$v/wide.sv" ./pipe8 --vector --lower-xor
SCHEMATIC_TEST_HDL=1 node --test tests/hdl/sequential-vector.test.js
node formal/lean/vector/replay.mjs
```

[前端及导出器](../../../../packages/hdl/sequential.js)沿用单时钟、显式复位和全寄存器非阻塞赋值。支持无符号定宽总线、非零起始下标、位选、同方向切片、逐位逻辑、精确宽度二进制常量以及首位为单个一位信号的条件选择。连续赋值可以逐位驱动，过程赋值要求目标为整个信号。拒绝隐式截断或扩展、动态索引、向量控制、多重驱动和不完整赋值。时序入口目前只接受单个模块。

输出包含 `sequential.json`、`emitted.sv`、`readback.json` 和 `comparison.json`。源文件输入另有 `origins.json`。启用 `--lower-xor` 时增加 `lowering.json`，传入 `--trace` 时增加按原始位序整理的 `samples.json`。`--against` 将另一份时序模块或 IR 与输入比较。全部检查通过后才创建目录。FAIL 退出码为 1，UNKNOWN 和 UNSUPPORTED 为 2。

## 独立行为检查

| 电路             | 控制和数据                                                                                                                 | 覆盖                                                                                                                        |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| [两位](lanes.sv) | 上升沿，低有效异步复位到 `a=01`、`b=10`。使能时 `a[2:1]` 读取 `d[4:5]`，`b[6:7]` 读取旧 `a`，`mix[9:8]` 为新状态的逐位异或 | 原始、普通导出及 NAND 替换后回读各穷举 128 行。每图对照独立规约检查 256 个时钟转移及 128 个异步复位事件                     |
| [八位](wide.sv)  | 下降沿，高有效同步复位。输出寄存器 `q[15:8]` 接收旧 `stage[4:11]`，后者接收 `data[0:7]`。穿插禁用保持周期                  | 25 位数据及状态输入。回读与 NAND 替换分别覆盖 16 个 D 和 16 个外部输出，32 个逻辑锥共 176 行。全部 256 个字节逐拍送入流水线 |

[Icarus 12.0 回归](../../../../tests/hdl/sequential-vector.test.js)分别编译两例原件、普通导出及 NAND 替换导出。两位流水线用两次有效写入到达每个旧状态，核对改变输入前、改变后、上升沿后和下降沿后四个观察点，每份 1,024 个。八位流水线包含首尾同步复位、256 次保持和 256 次有效写入，每个事件观察两个电平，每份 1,028 个。六份文件共 6,156 个观察点与独立模型一致。

## Lean 目标与反例

[Lean 4.8.0 重放](../../../../formal/lean/vector/replay.mjs)在临时目录从两位流水线生成实际 SystemVerilog、两项 XOR 见证和回读图。[证明](../../../../formal/lean/vector/Lanes.lean)重读实际端口及 Q/D 位号，固定控制极性和事件语义。[审计](../../../../formal/lean/vector/AuditLanes.lean)核对完整命题类型、公理和当前文件绑定。[十项目标](report.json)均无公理依赖，其中一项重用了 `Check.matchesRule`。

- `Lanes.lane` 在任意字类型、任意初态和任意有限事件轨迹上证明，逐步执行带使能的两级流水线后投影状态位，与先投影再按位运行的结果相同。`Lanes.emittedLane` 将该结论应用到两位实际回读图。
- `Lanes.steps` 和 `Lanes.traces` 将两位输入和导出回读分别对照独立的旧值、复位和异或规约。`Lanes.linked` 和 `Lanes.lowered` 将实际 XOR 见证接到时序轨迹证明。
- 将导出文件中 `en & a[2]` 换成 `en & d[4]`。完整回读和 Lean 对导出布局的证明均拒绝。Icarus 的 1,024 个观察点中有 320 个偏差，含加载旧状态时已发生的误写，全部符合错线模型。旧证明复用、调换位号和把轨迹命题换成 True 也被拒绝。

可直接重现导出错线。以下两条命令在上面的 `pipe2` 已创建后执行。第二条预期退出 1，不创建 `rejected`。

```sh
sed 's/en & a\[2\]/en \& d[4]/' ./pipe2/emitted.sv > ./pipe2/fault.sv
node scripts/hdl-sequential.mjs "$v/lanes.sv" ./rejected --vector --trace "$v/events.json" --against ./pipe2/fault.sv
```

[事件序列](events.json)的第 3 个事件首次出错，回执的 `trace.index` 为 2。`b[6]` 与 `last[6]` 的预期值为 0、实测为 1，`mix[9]` 的预期值为 1、实测为 0。

通用投影定理只针对给定的流水线更新规则。本目录中的 Lean 回执绑定两位样例。另有[八位逻辑锥证明](../cones/README.md)，直接比较八位源图与替换导出回读的各个 D 和外部输出，证明两图轨迹等价。解析、展开、位号分配和 JS 比较器实现仍在形式化证明边界之外。

参数化模块可使用[寄存器封装](../registers/README.md)核对控制线和编号引脚。另用[单时钟前端](../sv-frontend/README.md)从原文字节核对实际时序 IR，并证明事件轨迹。
