# 组合优化跨越寄存器边界的条件

[门级重排与组合优化](../schedule/README.md)只保证保留选定的输出。寄存器的下一状态驱动 D 也须列入被保护的根节点。即使外部引脚在当前输入下全部一致，漏掉一个 D 也可能让下一拍的状态和输出一起改变。

## 复验

在仓库根目录使用 Lean 4.8.0 和 Node。

```sh
node formal/lean/schedule-trace/replay.mjs
```

[重放器](../../../../formal/lean/schedule-trace/replay.mjs)在新建的临时目录中对 [shuffle.v](../schedule/shuffle.v) 运行相同的优化 CLI，复核输入、三份见证、比较记录、结构级 Verilog 和共享证明源码的摘要。它使用[调度检查器](../../../../formal/lean/schedule/VerifySchedule.lean)重新解码两个门图，编译证明，并用[独立审计](../../../../formal/lean/schedule-trace/AuditTrace.lean)逐条核对目标类型、公理及文件绑定。[回执](report.json)包含八个无公理依赖的目标、实测转移和遗漏 D 的反例。

## 通用结论

[ScheduleTrace](../../../../formal/lean/schedule-trace/ScheduleTrace.lean)复用 [Sequential.sample 和 trace](../../../../formal/lean/sequential/Sequential.lean)。前提是两侧使用同一机器、初态和事件序列，且所有 D 和可观察输出都被保护。

1. `sampleRoots` 只要求被保护的地址在任意输入状态下相等。先用旧状态计算全部 D，同时写入 Q，复位有效时优先装入复位值。再用新 Q 和同一次采样的数据读取输出。内部临时线允许不同。
2. `composeTrace` 将 [Schedule.compose](../../../../formal/lean/schedule/Schedule.lean) 的三段合法调度、融合、替换及尾部删除条件直接应用到这两次读取。对任意初态、复位判定、复位值、临时槽初值和有限事件序列，两个机器每次采样后的状态与输出一致。

## 具体实例与负例

[ShuffleTrace](../../../../formal/lean/schedule-trace/ShuffleTrace.lean)将两份实际组合网表分别接到相同的两位状态机上。A 和 B 是旧状态，C 是外部输入。上升沿同时写入 `A' = Z = !(B && (A || C))`、`B' = Y = A xor B`。沿后输出 `W = A' && C`。低有效异步复位装入 (0,1)。Lean 对照该独立规约证明任意有限轨迹。[JS 时序求值器](../../../../packages/logic/sequential.js)另对每张图检查四种旧状态、两种输入及三种事件，共 48 次转移。

把 A 的 D 接到已被融合删除的内部线 aa，同时漏报这个观察点，组合检查仍覆盖 W。具体模型中，被删地址保留初值 0。异步复位后两个机器均处于 (0,1)，输出为 0。释放复位，在 C=1 时采样，原图进入 (1,1)，输出为 1。优化图进入 (0,1)，输出为 0。Lean 证明该反例，并在注入这项改动时拒绝覆盖条件。另测了只改导出注释后复用旧证明，以及把轨迹目标改成 True，两者均被拒绝。

此处的寄存器连接和复位是验证时显式提供的模型。原文件仍是组合 Verilog。证明从解码后的指令开始，未证明 HDL 解析器、控制信号提取或物理时序。
