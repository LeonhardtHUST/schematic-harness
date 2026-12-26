# 参数化单时钟模块和双触发器封装

[样例](capture.sv)将升序的 `data[2:HI]` 送入降序的 `stage[W+3:4]`，再送入 `q[W-1:0]`。复位时 `stage` 全为 1，`q` 和 `tag` 清零。使能时 `q` 读取上升沿前的 `stage`，`stage` 接收当前输入。使能无效则二者保持。`tag` 每个有效时钟沿采样使能。

## 重放

在仓库根目录运行，两个输出目录须尚不存在。把 `lean` 4.8.0、`iverilog` 和 `vvp` 加入 PATH。自备 Icarus 安装若需要 `-B`，将其指向的目录设为环境变量 `IVERILOG_BASE`。

```sh
node scripts/hdl-sequential.mjs docs/evidence/hdl/registers/capture.sv /tmp/capture8 --vector --param W=8 --registers
node scripts/hdl-sequential.mjs /tmp/capture8/sequential.json /tmp/recheck8 --vector --registers-from /tmp/capture8/registers.json
SCHEMATIC_TEST_HDL=1 node --test tests/hdl/sequential-param.test.js
node formal/lean/registers/replay.mjs
```

`parameters.json` 包含求值后的 `W` 和 `HI`。[参数化前端](../../../../spec/sequential-vector/README.md)在拆位前计算范围，保留原文位置。`emitted.sv` 与 `readback.json` 用于检查特化后的行为级往返。独立的 `registers.json` 记录封装、位号与编号管脚。`register-map.json` 列出每个寄存器的原始位号、所属单元、D 驱动、Q、时钟和复位值，以及闲置单元。`registers.sv` 根据已检查的实际管脚顺序实例化触发器，组合逻辑仍用连续赋值。传入 `--lower-xor` 时对应降级后的图。

## 管脚与模型

沿用 [Texas Instruments SN74HC74 数据手册 SCLS094F](https://www.ti.com/lit/ds/symlink/sn74hc74.pdf) 第 3 页 N 封装图和第 11 页表 8-1。`SN74HC74N` 每个 PDIP-14 封装有两个上升沿触发单元，低有效异步置位和清零。按状态表顺序分配 `U1.A`、`U1.B`、`U2.A` 等，7 接 GND，14 接 VCC。

| 单元 | 低有效 CLR | D   | CLK | 低有效 PRE | Q   | 反相 Q |
| ---- | ---------- | --- | --- | ---------- | --- | ------ |
| A    | 1          | 2   | 3   | 4          | 5   | 6      |
| B    | 13         | 12  | 11  | 10         | 9   | 8      |

[映射器与回读检查器](../../../../packages/logic-devices/registers.js)要求上升沿时钟和低有效异步复位。复位值为 0 时 CLR 接复位，PRE 接 VCC，值为 1 时两者交换。两个控制不能同时有效。闲置单元的 D 和 CLK 接 GND，两控制接 VCC。每个闲置输出及反相输出都保留独立的未连接标识。供电名 `VCC`、`GND` 和前缀 `$nc_` 保留。`--registers-from` 检查全部 14 个端子和封装次序，拒绝错线、错件和多余字段。

这条路径只映射寄存器，未做整板布局、实际器件测试、时序收敛或电气设计审查。[仿真模型](SN74HC74N.sv)仅覆盖二值电平、理想电源和上述接法。无复位的上电状态、亚稳态、四值逻辑、传播和建立保持时间均不在本次验证内。

## 验收结果

| W   | 寄存器位数 | 封装数 | 行为级往返           | 每份 SV 的 Icarus 采样数 |
| --- | ---------- | ------ | -------------------- | ------------------------ |
| 1   | 3          | 2      | 32 行                | 21                       |
| 3   | 7          | 4      | 2048 行              | 57                       |
| 8   | 17         | 9      | 26 个输出锥共 148 行 | 1545                     |

[测试](../../../../tests/hdl/sequential-param.test.js)将参数化源文件、行为导出和管脚实例化导出分别与独立的期望值比较。遍历每个宽度的全部输入字，在使能、保持和异步复位周期于上升沿前、上升沿后和下降沿后采样，三份实现共 4869 次。反转时钟边沿后均出现差异。另逐一破坏 210 个端子连接，每次都要求精确定位到封装号和管脚号。

[Lean 回放](../../../../formal/lean/registers/replay.mjs)重新调用 CLI 和读取文件，输出的 JSON 与[冻结回执](report.json)按值比较。回执还记录源码、证明和产物摘要。Icarus 由上述独立测试运行。

- [Bank](../../../../formal/lean/registers/Bank.lean) 对任意寄存器列表证明控制互斥、采样值相同、一步更新及任意有限事件轨迹一致。前提是实际单元按 Q、D 和复位映射符合逻辑位表。推导中所有 D 同时读取旧值，更新后再次求值取得观察输出。
- [Capture](../../../../formal/lean/registers/Capture.lean) 独立解码三组具体产物。检查端口和状态位序、控制、组合图、编号端子、闲置单元与复位。对三组实例证明上述前提，并对任意数据与状态证明所有 D 和观察输出满足独立的使能流水线规约。此处证明对象是解码结果，源文件与结构化 SV 文本参与绑定。词法解析、JSON 解码、结构化 SV 语义及工具实现仍在该证明边界之外。
- [审计](../../../../formal/lean/registers/AuditBank.lean) 复读绑定并检查命题及公理。12 项均无公理依赖。过期源码、U1.2 错接 `en`、错误采样沿和用 `True` 替换轨迹命题都被拒绝。
- 将 `q` 的加载端改为当前 `data` 后，重新生成的行为往返及封装检查仍然通过。独立规约拒绝该设计。W=3 时，先异步复位再使能装载零，事件下标 1 的 `q[2:0]` 应为 `111`，实际为 `000`。回执的 `wrongDesign.first` 保存了逐位差异。
