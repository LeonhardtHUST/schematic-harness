# M0 · Lean HDL 库兼容性试验

当前全加器验收继续使用 [Lean 4.8.0](../../../formal/lean/lean-toolchain) 的独立求值器。**三套候选的固定版本都不能直接放入本项目的 Lean 4.8.0 构建。** 本次仅在 Linux x86_64 上编译选取的源码模块。未运行第三方 Lake 构建脚本、FFI、REPL 或综合命令，未在各库的目标 Lean 版本上测试。这些结果只描述接入现有工具链的成本。

## 版本与实测

从各仓库浅克隆，按表内提交取文件。用本项目的 Lean 二进制、`LEAN_PATH=.` 在各自仓库根编译，保留上游源码。表中许可证指仓库根声明，依赖需另行核查。

| 固定提交                                                                                                               | 上游工具链与接入成本                                                                                                                                                                                                                                                      | 本地编译结果                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| [Sparkle 0.2.2 · 62010c4](https://github.com/Verilean/sparkle/tree/62010c412d0d3ac6664513f23d6e72e98b3d297f)           | [Lean 4.36.0](https://github.com/Verilean/sparkle/blob/62010c412d0d3ac6664513f23d6e72e98b3d297f/lean-toolchain)，[Apache-2.0](https://github.com/Verilean/sparkle/blob/62010c412d0d3ac6664513f23d6e72e98b3d297f/LICENSE)，Lake 声明 LSpec 与 C 代码                       | `Sparkle/Data/BitPack.lean:44` 位向量字面量语法错误，`Sparkle/IR/SynthAttr.lean:234` 缺少 `List.flatMap`。 |
| [CktLean · 5f068aa](https://github.com/menik1126/NL2Chip/tree/5f068aa54182642d5b2d7d89226ae2b37a795708)                | [Lean 4.28.0-rc1](https://github.com/menik1126/NL2Chip/blob/5f068aa54182642d5b2d7d89226ae2b37a795708/lean-toolchain)，[Apache-2.0](https://github.com/menik1126/NL2Chip/blob/5f068aa54182642d5b2d7d89226ae2b37a795708/LICENSE)，Lake 声明 REPL、LSpec、doc-gen4 与 C 代码 | `cktlean/Data/BitPack.lean:44` 同样无法解析位向量字面量。该文件与本次 Sparkle 样本只差命名空间。           |
| [lambda-hdl 0.18.0 · f262f06](https://github.com/lambdaclass/lambda-hdl/tree/f262f06b1e4b72da9b754c8a0638c773076da16f) | [Lean 4.32.1](https://github.com/lambdaclass/lambda-hdl/blob/f262f06b1e4b72da9b754c8a0638c773076da16f/lean-toolchain)，[MIT 或 Apache-2.0](https://github.com/lambdaclass/lambda-hdl/blob/f262f06b1e4b72da9b754c8a0638c773076da16f/README.md#license)，Lake 声明 optisat  | `LambdaHDL/Core/Type.lean` 通过。其上的 `Expr.lean:62` 语法错误，第 203 行找不到 `List.finRange`。         |

叶模块复测命令如下。每组从对应的干净源码目录启动，明确使用 Lean 4.8.0 可执行文件，避免 elan 按上游工具链自动切换。

```sh
# Sparkle
LEAN_PATH=. lean -o Sparkle/Data/BitPack.olean Sparkle/Data/BitPack.lean
LEAN_PATH=. lean -o Sparkle/IR/SynthAttr.olean Sparkle/IR/SynthAttr.lean
# CktLean
LEAN_PATH=. lean -o cktlean/Data/BitPack.olean cktlean/Data/BitPack.lean
# lambda-hdl
LEAN_PATH=. lean -o LambdaHDL/Core/Type.olean LambdaHDL/Core/Type.lean
LEAN_PATH=. lean -o LambdaHDL/Core/Expr.olean LambdaHDL/Core/Expr.lean
```

## 全加器与复位接入

- **Sparkle** 的 [IR](https://github.com/Verilean/sparkle/blob/62010c412d0d3ac6664513f23d6e72e98b3d297f/Sparkle/IR/AST.lean) 有命名线、门运算、赋值和寄存器。[验证入口](https://github.com/Verilean/sparkle/blob/62010c412d0d3ac6664513f23d6e72e98b3d297f/README.md#verified-synthesis-a-proof-for-the-circuits-it-supports)覆盖部分 Lean 声明到 IR 的转换。导出的文本仍需单独回读。基本时序定理固定复位为低。[复位示例](https://github.com/Verilean/sparkle/blob/62010c412d0d3ac6664513f23d6e72e98b3d297f/docs/research/examples/tutorial/Ex10_Reset.lean)增加从任意上电状态到复位释放后的保证，适合借鉴其采样时刻和初态约束。
- **CktLean** 的源码通过 [CktFormalizer 论文 v4](https://arxiv.org/abs/2605.07782v4) 所列[项目主页](https://ckt-formalizer.github.io/)定位到 NL2Chip。仓库有[全加器样例](https://github.com/menik1126/NL2Chip/blob/5f068aa54182642d5b2d7d89226ae2b37a795708/Benchmark/Prob027_fadd.lean)。[D 触发器样例](https://github.com/menik1126/NL2Chip/blob/5f068aa54182642d5b2d7d89226ae2b37a795708/Benchmark/Prob031_dff.lean)把未知初值取为 0。[信号层](https://github.com/menik1126/NL2Chip/blob/5f068aa54182642d5b2d7d89226ae2b37a795708/cktlean/Core/Signal.lean#L122-L124)的隐式 reset 在 t=0 为真。要测运行期间再次复位，需另建显式复位输入并对齐生成代码。建议优先在隔离的开发环境试用交互诊断。
- **lambda-hdl** 的 [HExpr](https://github.com/lambdaclass/lambda-hdl/blob/f262f06b1e4b72da9b754c8a0638c773076da16f/LambdaHDL/Core/Expr.lean) 和[输出依赖分析](https://github.com/lambdaclass/lambda-hdl/blob/f262f06b1e4b72da9b754c8a0638c773076da16f/LambdaHDL/Proofs/Support.lean)适合比较组合图求值和闲置逻辑。若试接，先校验所有引用，避免空环境的缺省值掩盖漏接。[上游语义说明](https://github.com/lambdaclass/lambda-hdl/blob/f262f06b1e4b72da9b754c8a0638c773076da16f/README.md#trust-model)明确 `stepModule` 从复位值开始，但运行中再次断言 reset 无效。

三个候选都需要额外映射来保留封装信息。后续试验应将实际 Logic IR 的 `U3.A` 变为命名线，保留其与 `U3.1/2/3`、`NAB/NXC/COUT` 的关联。拆为 AND 与 NOT 时，同一原始节点映射到两个目标节点。必须复现 U3.2 两个反例，并单验 U3.4 闲置接线。手工重新描述一份正确的全加器无法检验这些转换。

## 使用各库工具链的交叉检查

Connect 团队另在隔离工作副本中对照了本仓 `c0b6e84` 的[结构级全加器](adder/structural.v)、接口和原图。按对方回传，Sparkle、CktLean 和直接编译的 lambda-hdl 子集各对照了 16 项命题。lambda-hdl 这组使用 `propext` 和 `Quot.sound`。独立比较器能拒绝被替换的目标。这里保留对方报告的范围，三组结果不计入本仓 Lean 4.8.0 的无公理目标数。

对照所用的版本锁、检查器和报告由 Connect 维护，路径分别是 `integrations/design-exchange/lean-libraries.lock.json`、`scripts/verify-hdl-lean.py` 和 `docs/reports/design-exchange-lean.md`。本仓复算入口见[原件证明](exchange/README.md)。

## 已通过的类型层小试验

以 lambda-hdl 的原版 `Type.olean` 为依赖，用[原图求值器](../../../formal/lean/Adder.lean)验证一位参数接口，另用本地定义测试同步高有效复位的单步规约。以下内容保存为临时 `Bridge.lean`。

```lean
import Adder
import LambdaHDL.Core.Type
open LambdaHDL

abbrev Wire := HType.bit.denote

theorem typedAdder (a b c : Wire) :
    simulate candidate a b c = some (spec a b c) :=
  fullAdder a b c

def dff (rst d : Wire) : Wire :=
  if rst then HType.bit.zero else d

theorem resetPriority (d : Wire) : dff true d = false := by rfl
theorem capture (d : Wire) : dff false d = d := by rfl
#print axioms typedAdder
#print axioms resetPriority
#print axioms capture
```

在该目录放入本仓库的 `formal/lean/Adder.lean` 与 `docs/evidence/multistage/adder/input.ir.json`，设置 `LAMBDA_HDL` 指向上面编译过 Type 的源码绝对路径。在 Linux 下执行以下两条命令。

```sh
LEAN_PATH=. lean -o Adder.olean Adder.lean
LEAN_PATH=".:${LAMBDA_HDL}" lean Bridge.lean
```

三条定理均报告无公理依赖。把 `dff` 函数体改为只返回 `d` 后，`resetPriority` 失败，`capture` 仍成立。这里的 `typedAdder` 复用了本项目原定理，只确认类型可衔接。尚未验证任何第三方求值器或时序轨迹。下一轮应在独立工具链里测试复位、释放、重新复位的序列，并保持主证明工程可离线重放。
