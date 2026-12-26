# 条件生成与从原文到 Logic IR 的证明

[层次入口](../../../../scripts/hdl-hierarchy.mjs)支持命名的 `if (…) begin : 名称 … end` 和可选的 `else begin : 名称 … end`。两臂可以使用相同的块名。生成块能嵌套在命名循环或另一条件中，也可直接出现在模块中。[参数求值](../../../../packages/hdl/parameters.js)与时序前端共享十进制常量、已声明参数及受限加减。条件可为整数（非零为真），或用 `==`、`!=`、`<`、`<=`、`>`、`>=` 比较两个整数表达式。生成中的循环下标仅在相应作用域内有效。

两个分支都接受语法及局部名称检查。仅选中分支会求值、分配私有线、查找模块、绑定端口并检查位选及位宽。未选臂的未知模块及越界位选不会影响当前参数，选中它们时会报错。每个被选中的块与循环迭代共用 256 个块、32 层嵌套和 512 字符路径的预算。没有 else 且条件为假时不展开任何块。`generate.json` 记录已选块的路径、源区间、求值后的条件及 `selected`。生成域内子模块在 `instances.json` 中保留有名端口及位号。

## 任意受支持输入的证明

从项目根目录使用 Node 与 Lean 4.8.0 运行。前端只生成数据。另行执行重放命令时，使用仓库内固定的 Lean 模块，用户数据不会作为 Lean 或 HDL 程序执行。两个输出目录须尚未创建。

```sh
src=docs/evidence/hdl/elaboration/choose.v
node scripts/hdl-hierarchy.mjs "$src" ./chosen choose packages --param MODE=1 --witness
node formal/lean/elaboration/replay.mjs --check "$src" ./chosen choose --param MODE=1

vec=docs/evidence/hdl/vector/lanes.v
node scripts/hdl-import.mjs "$vec" ./lanes packages --vector
node formal/lean/elaboration/replay.mjs --vector "$vec" ./lanes
```

层次重放要求显式给出原文件、顶层与相同的参数覆盖。检查器重读 `elaboration.json`、`logic.json`，对原文重新求值，再从实际扁平词元重建标量流和 IR。向量重放可以省略最后的目录，此时重新生成候选。指定目录时检查普通向量导入的 `logic.json`，不适用于另做过 XOR 替换的 IR。

## 证明内容

[重放脚本](../../../../formal/lean/elaboration/replay.mjs)将实际字节、参数、原词元、扁平词元、标量词元和电路绑定在一起。Lean 内核核对所有等式。未使用 native_decide。每份回执的 22 项审计包括通用定理、当前文件的具体判定、组合定理和绑定检查。

1. [词法](../../../../formal/lean/frontend/Lexer.lean)直接在原始字节上推导完整词元序列，忽略空白和注释。
2. [层次语法](../../../../formal/lean/elaboration/HierarchySyntax.lean)独立读取模块声明、参数、命名绑定及成对的 begin/end。[参数证明](../../../../formal/lean/elaboration/Parameters.lean)检查加减表达式与逐步求值规则的一致性，并证明任意长度的递增和递减展开序列的长度及各项下标。
3. [展开器](../../../../formal/lean/elaboration/Elaborate.lean)使用词法作用域、私有线编号和有序的待处理项。子模块按形参顺序、端口方向生成边界赋值，实际位选先在调用者环境内求值。[操作语义](../../../../formal/lean/elaboration/Soundness.lean)定义各项独立规则，证明解释器与展开推导双向对应。完整性表示存在推导时足够的计算步数会成功。相同原文、顶层、参数只允许唯一扁平词元序列。
4. [向量展开](../../../../formal/lean/elaboration/Packed.lean)证明由左到右的声明位序和逐行赋值。任意序号的目标、操作数、常量及运算符按同一列位置投影。越界或反向选择不能生成有效切片。
5. [组合证明](../../../../formal/lean/elaboration/CheckDesign.lean)将这些结果交给[标量语法及行为核验](../../../../formal/lean/frontend/Validation.lean)，核对模块名、端口顺序及声明方向，证明对所有输入，标量方程与实际解码 IR 的输出一致。[独立审计](../../../../formal/lean/elaboration/AuditDesign.lean)检查每项精确命题、公理和重读的文件。

该方法对本项目的受限二值语义给出通用检查器定理，对实际提交的候选逐件证明。JS 工具自身的全部行为、错误分类、任意 Verilog/SystemVerilog 语义、JSON 解码、物理布局和后续导出均未由此证明。Lean 只处理层次语义所需的语法，叶级表达式在标量阶段核验。未选臂的诊断、作用域命名是否合法等仍由 JS 前置检查。重放脚本限制各输入为不超过 8 MiB 的普通文件，单进程最长 180 秒，受 Lean 计算预算限制。工具超时或超出预算时不能宣称已证明。

## 复验与故障

```sh
SCHEMATIC_TEST_HDL=1 node --test tests/hdl/generate-if.test.js
node formal/lean/elaboration/replay.mjs
```

[样例](choose.v)将相反方向的 A、B 总线按有效位配对。MODE=0 为逐位或非，另一臂为逐位与非。[测试](../../../../tests/hdl/generate-if.test.js)对 W=1、2、3 及两种 MODE 分别运行两种图稿映射、重新提取和两种实际导出。[Icarus 测试台](tb.v)每组编译原件及四份导出，合计 840 行均符合独立整数规约。

[回执](report.json)涵盖默认两位宽度的两个分支和[独立向量输入](../vector/lanes.v)。篡改原文词元的条件、扁平表达式、标量表达式及实际 IR 门操作，各自触发对应的四项失败。修改原文注释后旧证明失效。将最终命题改成 True 后即使编译成功仍被类型审计拒绝。
