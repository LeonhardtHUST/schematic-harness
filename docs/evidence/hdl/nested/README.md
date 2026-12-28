# 多层时序子模块的展开与组合证明

[tower.sv](tower.sv) 的 `lo` 和 `hi` 各实例化一次 `pair`，每个 `pair` 又有同名的 `a`、`b` 两级寄存器。参数按 `W → HI=W-1 → N=HI+1` 传入，端口交替使用升序和降序位段。四组寄存器在时钟上升沿同时更新，低电平异步复位。每一级都将输入与自己的旧值异或。

## 验收

- [Lean 4.8.0 回执](report.json) 对应 `W=2`。共 6 条实例路径、8 位状态、8 个异或门。源码到时序 IR 有 20 项审计目标，另 6 项覆盖实际导出的扁平 SV。26 项均无公理依赖。
- [独立仿真](tb.sv) 在 `W=1,2,3` 下枚举相邻两拍输入，每组先在时钟沿之间复位，再保持复位一拍，最后输入两拍数据、四拍零。Icarus 对原始 SV、扁平 SV 各采样 672 次。[测试](../../../../tests/hdl/nested.test.js) 逐次核对四组内部状态和输出，同时核对 IR 和回读扁平 SV 的求值结果。
- 10 个负例分别更改源码、参数、路径、状态、内外层绑定、时钟、导出边沿或定理。审计均拒绝。另有[跨层短接反例](../../../../formal/lean/nested/Bypass.lean)，将 `hi.a` 最高位的 D 直接接到 `data_1`。Lean 从全零状态和 `data=10` 推出 D 不同，证明错误候选无法满足原命题。测试接着输入 `00`，正确输出为 `00,00`，错线输出为 `00,10`。只检查第一拍会漏掉这个错误。

## 证明范围

[解析器](../../../../formal/lean/nested/Nested.lean) 逐层解析源码中的具名实参。每个子作用域按声明顺序连接整条总线，保留专用化的叶模块和所在路径。[组合定理](../../../../formal/lean/nested/LeafTrace.lean) 用树归纳将叶模块局部信号方程与展开后的网络对应，并证明不同叶路径的 Q 位互斥。具体候选须核对递归连接和寄存器序列与逐层展开一致。[最终定理](../../../../formal/lean/nested/VerifyNested.lean) 对任意初态和有限事件序列比较每一步的状态及输出。源码词法、完整解析和导出 SV 绑定到本次文件。JSON 解码和实例元数据比较在 [Lean 读取器](../../../../formal/lean/nested/ReadNested.lean) 中执行，嵌套定理本身从解码后的候选开始。[联合证明](../artifact-json/README.md)进一步检查同一份实例表和电气图稿的原文，将源码轨迹与按引脚提取的状态机逐步对应。

仅支持一个时钟、一个复位及一致的边沿、极性和复位类型。结构模块只声明端口、局部线和具名实例，时序行为写在叶模块中。前端最多接受 128 个模块定义（含顶层）、16 层结构模块和 128 个实例。累计展开的源码不超过 4,194,304 个字符。仍受已有位宽、名称和图规模限制。拒绝递归引用、未用模块、组合环、多驱动、缺失端口和控制信号混作数据。

## 复验

在仓库根目录运行，需 Lean 4.8.0、Node、Icarus 和 `vvp`。默认验证归档样例并执行负例。指定文件时使用同一个顶层和参数，保留 IR 同目录的 `instances.json` 和 `parameters.json`。

```sh
node formal/lean/nested/replay.mjs
SCHEMATIC_TEST_HDL=1 vp exec node --test tests/hdl/composition.test.js tests/hdl/nested.test.js
src=docs/evidence/hdl/nested/tower.sv
out=$(mktemp -d)/tower
node scripts/hdl-sequential-hierarchy.mjs "$src" "$out" tower --param W=2
node formal/lean/nested/replay.mjs --check "$src" tower --param W=2 \
  --ir "$out/sequential.json" --emitted "$out/emitted.sv"
```
