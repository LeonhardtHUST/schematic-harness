# 时序原理图的编辑、回读与 Lean 复核

[双级流水线](../composition/pipeline.sv)取 `W=2` 时，两片 SN74HC74N 分别保存两级的四个状态位，一片 SN74HC86N 计算四路异或。下载[编辑器项目](rebuilt.schematic.json)即可移动器件、旋转封装、断线和重接。[引脚表](register-map.json)列出每一位的原名、器件单元和 D、Q 网名。例如 `second__q[1]` 接 U2.A，D 取 U3.8。把 U2.2 改接 U1.2 后，回读器能定位错脚。测试在复位后的第一次上升沿观察到这一位与原设计不同。

![四个状态位与异或反馈网络](diagram.svg)

## 复现

在仓库根目录执行。输出目录必须尚未创建。将 `packages` 换成 `gates` 可把组合部分画成独立逻辑门。复核自己编辑的项目时，保留原始 [sequential.json](sequential.json)，把 `--from` 的参数替换成保存后的文件。

```sh
d=$(mktemp -d)
node scripts/hdl-sequential-hierarchy.mjs docs/evidence/hdl/composition/pipeline.sv "$d/top" pipeline --param W=2
node scripts/hdl-sequential-diagram.mjs "$d/top/sequential.json" "$d/draw" packages
node scripts/hdl-sequential-diagram.mjs "$d/top/sequential.json" "$d/check" --from "$d/draw/rebuilt.schematic.json"
node formal/lean/sequential-diagram/replay.mjs --check "$d/top/sequential.json" "$d/check/rebuilt.schematic.json"
node formal/lean/sequential-diagram/replay.mjs
```

最后两步需要 Lean 4.8.0，可用 `SCHEMATIC_LEAN` 指定可执行文件。每个输入文件限 8 MiB，每个 Lean 子进程限 180 秒，参数为 `-M 1536`。`--check` 接收保存项目或其裸 IR，回执记录输入原文和网名提示的 SHA-256。无参数命令用紧凑 JSON 编码参考 IR 和裸原理图，另测 11 项负例，见 [report.json](report.json)。保存项目还带布局，摘要会不同。

```sh
node scripts/hdl-sequential.mjs docs/evidence/hdl/registers/capture.sv "$d/c8" --vector --param W=8 --registers
node scripts/hdl-sequential-diagram.mjs "$d/c8/sequential.json" "$d/d8" packages
node formal/lean/sequential-diagram/replay.mjs --check "$d/c8/sequential.json" "$d/d8/rebuilt.schematic.json"
```

[capture8.json](capture8.json)记录了 17 个状态位、24 个封装的保存项目。网名提示超过 40 项时，[WideProof.lean](../../../../formal/lean/sequential-diagram/WideProof.lean)用已证明等价的集合检查和调度算法，分段提交引脚表、驱动和操作数的相等性证明。小图和大图检查相同的 13 条定理，均无公理依赖。

## 复核范围

- [映射及回读](../../../../packages/hdl/sequential-diagram.js)支持 `sequential-ir/1.0` 和 `sequential-vector/1.0` 的单时钟上升沿、低有效异步复位，复位位值可为 0 或 1。画布最多 100 个器件。参考 IR 提供状态划分、物理网名和端口顺序。回读器从实际器件编号和引脚取数，允许在已有信号中改接 D 或组合门输入。严格检查还要求连接与参考映射一致。
- [Lean 提取器](../../../../formal/lean/sequential-diagram/Extract.lean)核对 CLK、PRE、CLR、D、Q、反相输出、电源、闲置脚、组合器件和对外端口，再按网线还原表达式。8 个错接或伪造引脚用例绕过 JS 预检，直接改动 Lean 读取的原理图。另 3 项检查过期文件、重名提示及削弱定理。
- [轨迹证明](../../../../formal/lean/sequential-diagram/Diagram.lean)覆盖任意初始状态和有限事件序列。所有触发器同时采样旧状态，复位优先，再观察更新后的输出。证明依赖 Lean 对 JSON 电气字段的解码和器件语义。它不涵盖引脚表与实物的一致性、传播延迟、图形布局、图像识别或 HDL 解析本身。移动器件后可重新生成与新文件绑定的回执。
- 向量时序设计可另做[原文联合证明](../artifact-json/README.md)，在同一条定理中核对源码、时序 IR、参数、可选实例表与图稿电气对象。八位样例另有[分段核验记录](../artifact-json/capture8.json)。
