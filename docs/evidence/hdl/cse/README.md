# 公共子表达式合并

[实现](../../../../packages/logic/cse.js)按拓扑序为相同门查找已保留的驱动。先将操作数改到各自的代表线上，再比较门类型和操作数。AND、NAND、OR、NOR、XOR 允许交换两个输入。常量和 NOT 只接受相同类型及相同输入。判据保留输入重复次数。每个输入和寄存器 Q 都是独立的值，即使两位寄存器共用同一 D 或具有相同复位值，也保留两个 Q。

## 复验

在仓库根目录使用 Node 和 Lean 4.8.0，工具配置见[本机重放](../ci.md)。两个结果目录均须尚未创建。

```sh
node scripts/hdl-cse.mjs docs/evidence/hdl/cse/duplicate.v ./dup-result
node formal/lean/cse/replay.mjs --check docs/evidence/hdl/cse/duplicate.v ./dup-result
node scripts/hdl-cse.mjs docs/evidence/hdl/cse/shared.sv ./shared-result
node formal/lean/cse/replay.mjs --check docs/evidence/hdl/cse/shared.sv ./shared-result
SCHEMATIC_TEST_HDL=1 node --test tests/logic/cse.test.js
node formal/lean/cse/replay.mjs
```

[命令行](../../../../scripts/hdl-cse.mjs)接收标量组合 Verilog 或单时钟标量 SystemVerilog。输出 `cse.json`、`comparison.json` 和 `structural.v` 或 `optimized.sv`。见证包含原始图、合并图、删除节点到代表节点的对应表、实际文件读回图和重新命名表。逐一比较合并前后以及最终回读，时序入口还对齐每一个 Q 的下一状态和控制信号。任何外部输出和 D 都可保留自己的端口名，多个端口可引用同一驱动。

- [组合样例](duplicate.v)的两个 OR 合并为一个，z 与 y 共用驱动。四组输入全部一致，`--check` 审核九项无公理依赖的目标。
- [时序样例](shared.sv)的两对 XOR 分别合并，下游两个操作数顺序相反的 AND 随之合并。六个门变为三个，两个 D、五个输出保持顺序，p 与 p_copy 共享一个驱动，seen 与 a 的 D 共享另一个驱动。[测试](../../../../tests/logic/cse.test.js)验证四种旧状态、两种 c 输入、有效沿复位、正常采样和沿间异步复位，每张图 24 项。Icarus 另编译原件与实际输出，各核对 17 个观察点。

## Lean 证明与负例

[通用定理](../../../../formal/lean/cse/CSE.lean)检查每条源指令经别名替换后，目标图中是否存在对应门，且该门的输出和所需操作数不会被后续指令覆盖。输入和 Q 的地址必须保持原样。用拓扑序归纳，把已定义的源地址与目标最终状态中的代表地址关联，再证明每个根节点的值相同。此证明允许任意扇出和多个根映射到同一驱动。覆盖所有 D 和外部观察点时，用[时序采样定理](../schedule-trace/README.md)把根上的等价性提升到任意有限事件轨迹。

[读回检查](../../../../formal/lean/cse/VerifyCSE.lean)按寄存器名字恢复各 D 的地址，逐一核对全部根的有序列表、别名和控制信息。[具体时序规约](../../../../formal/lean/cse/Shared.lean)另证明低有效复位把 (a,b) 设为 (0,1)，正常有效沿两位各自与 c 异或，沿后观察全部五个输出。[重放](../../../../formal/lean/cse/replay.mjs)重新运行 CLI，校对原始文件与回读内容。[回执](report.json)记录 13 项目标、零公理依赖、摘要和反例。

- 将 bx_copy 的代表从 bx 换到 ax，被寄存器输入身份和门操作数检查拒绝。
- 只改实际导出，把 b 的 D 接到 a 的 D，其他输出在同一旧状态下全部相同。完整根检查会拒绝。异步复位后在 c=0 时采样，last 从预期的 1 变成 0。
- 把原始 bx 与 bx_copy 一起改成 OR 后重新运行转换。门级合并、回读与等价证明仍然通过。独立规约发现 b=1、c=1 时的错误。
- 另用文件注释变化和把命题替换成 True 测试[绑定与类型审计](../../../../formal/lean/cse/AuditCSE.lean)。

## 范围

源码与导出各至多 1 MiB，源标识符至多 128 字节，单图门数、端口数各至多 4,096，名称按引用累计至多 512 KiB，产物合计至多 8 MiB。超过比较预算时返回 UNKNOWN。普通转换不调用 Lean。证明针对解码后的程序，仍依赖受审的解析和信号地址分配。若组合 Verilog 导出还会删去无用门，`--check` 要求每个保留门有实际回读对应项，缺项将停止。该命令没有证明跨时钟或跨寄存器重定时。
