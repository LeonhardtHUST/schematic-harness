# 有状态子模块的组合与轨迹证明

[流水线](pipeline.sv)把同一个参数化模块实例化两次。每级在上升沿把数据与旧 Q 异或，低有效复位可以在两次时钟边沿之间清零。[交换电路](exchange.sv)的两个实例来自不同模块，共用下降沿和高有效同步复位。两个寄存器初值相反，一级可以保持，另一级总是读取前一级的旧值。两例都跨越了方向相反的总线。

## 复验用户文件

在仓库根目录运行，需要 Node 和 Lean 4.8.0。输出目录必须尚未创建。

```sh
src=docs/evidence/hdl/composition/pipeline.sv
node scripts/hdl-sequential-hierarchy.mjs "$src" ./stages pipeline --param W=2
node formal/lean/composition/replay.mjs --check "$src" pipeline --param W=2 \
  --ir ./stages/sequential.json --emitted ./stages/emitted.sv
```

- [层次入口](../../../../packages/hdl/sequential-hierarchy.js)接受一个结构顶层和直接实例化的有状态模块。顶层允许参数、逻辑线和按名称绑定的整条标量或总线。按声明顺序连接等宽端口。各子模块沿用[单时钟 SV 子集](../sv-frontend/README.md)，可以有局部状态、组合门、阻塞赋值和一个 `always_ff`。时钟和复位必须分别绑定到同一对标量输入，边沿、有效电平和复位类型一致。支持经过寄存器的反馈，拒绝组合环、重复路径、多驱动、混用控制与数据、未使用的模块定义和递归层次。
- 每个实例按源码顺序分配独立状态。回执中的 `pipeline.first` 和 `pipeline.second` 分别对应 `first__q` 和 `second__q`。若扁平名与其他位或信号冲突，转换报错。顶层最多 128 个实例，逐实例读取的源码片段合计至多 4,194,304 个 UTF-16 码元。每条总线至多 256 位，顶层端口位与状态位合计至多 4,096，组合图至多 64,000 个门。
- [重放脚本](../../../../formal/lean/composition/replay.mjs)在新目录编译固定的 Lean 文件。提供 `--ir` 时，核验指定文件及同目录的 `parameters.json` 和 `instances.json`。省略时由 CLI 临时生成。仅显式传入 `--emitted` 时，才把扁平 SV 文件加入用户证明。每个文件最多 8 MiB，每个 Lean 进程最长 180 秒。超限表示核验未完成。

## 证明覆盖

[层次语法](../../../../formal/lean/composition/Hierarchy.lean)从原始字节核对完整词元流。Lean 独立读取顶层、参数覆盖、端口与实例绑定，并按每组参数重读子模块。实例路径、实参、状态位、控制和端口顺序必须与实际文件一致。

[组合定理](../../../../formal/lean/composition/Composition.lean)在每个实例的局部名称下检查原始方程。它证明展开方程组的解恰好对应所有子模块共享同一网络赋值时的解。各实例的状态位互不重叠。每次事件先从同一组旧 Q 计算全部 D，再同时更新寄存器，最后重新计算观察输出。事件可以是上升沿、下降沿或沿间采样。

[逐文件证明](../../../../formal/lean/composition/VerifyComposition.lean)将上述关系与实际解码的时序 IR 对照。对任意同一初态和任意有限事件序列，满足层次语义的状态与输出轨迹唯一，恰好是这份 IR 的轨迹。[扁平导出证明](../../../../formal/lean/composition/Emission.lean)另外核对导出文件字节，允许内部 D 和临时门改名，逐位比较复位值、下一状态表达式与观测端，证明扁平 SV 具有相同轨迹。

结论限于所选参数和二值事件语义。子模块不能再实例化下一级结构模块。参数和图数据装载仍依赖 [JSON 解码](../../../../formal/lean/composition/ReadComposition.lean)。证明不涉及多时钟、传播延迟或寄存器建立保持时间。寄存器封装和图稿引脚由独立检查器核验。需要核对实例表和图稿原文时，可用[联合证明](../artifact-json/README.md)重放同一份流水线。多层实例另见[递归展开](../nested/README.md)。

## 验收与反例

```sh
SCHEMATIC_TEST_HDL=1 node --test tests/hdl/composition.test.js
node formal/lean/composition/replay.mjs
```

[回执](report.json)包含两份 W=2 的源文件、时序 IR、实例表、参数和实际扁平 SV 的摘要。18 个源文件与时序 IR 目标、6 个导出目标均无公理依赖。另有 12 项故障检查，覆盖时钟边沿、复位类型与极性、单个复位位、端口交换、总线反向、D 错接、旧源码、实例状态别名、错误参数、导出边沿和弱化命题。

[错接证明](../../../../formal/lean/composition/CrossedD.lean)把第二级的一个 D 直接接到外部数据位。两级初态均为 00，输入为 10 时，第一个上升沿后正确输出为 00，错误输出为 10。Lean 对这份候选证明了目标不成立。

[测试](../../../../tests/hdl/composition.test.js)还用 [Icarus 测试台](tb.sv)分别运行原件和扁平导出。W=1、2、3 的流水线覆盖每一对连续数据和复位，共 672 个采样。交换电路覆盖四次采样的全部使能组合，并检查另一边沿保持，共 864 个采样。1,536 个采样均与独立整数规约一致。

另用[三个实例](triple.sv)单独运行 `--check`，顶层输出声明在输入之前，三个实例按 c、a、b 声明，数据按 a、b、c 传递。该例用下降沿和高有效异步复位。实际重放通过 [24 项审计](triple.json)。默认测试复算该例的文件摘要和采样，完整证明可用以下命令单独重放。

```sh
src=docs/evidence/hdl/composition/triple.sv
node scripts/hdl-sequential-hierarchy.mjs "$src" ./chain top
node formal/lean/composition/replay.mjs --check "$src" top \
  --ir ./chain/sequential.json --emitted ./chain/emitted.sv
```
