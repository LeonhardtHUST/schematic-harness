# 组合电路等价证书

`--certificate` 为已有的比较结果增加可独立复核的输入覆盖树。比较器先按原预算运行真值表，只有显式 `--sat` 才允许对超预算图调用 Yosys。只有原比较为 PASS、成功生成覆盖树且 JS 重放通过时，才写入 `certificate.json`。证明失败或超预算时，本次请求返回 UNKNOWN。原 FAIL 保留反例，原 UNKNOWN 和 UNSUPPORTED 保持原状态。省略 `--certificate` 沿用原比较流程。退出码为 PASS 0、FAIL 1、其他 2。

## 重放

仓库样例只需 Node 和 Lean 4.8.0。运行下列命令可将结果与 [report.json](report.json) 做 JSON 深比较。

```sh
node formal/lean/certificate/replay.mjs
```

复现真实 SAT 运行时需使用项目指定的 Yosys 0.72，可通过 `YOSYS` 环境变量指定路径。两个命令使用的新目录必须尚未存在。

```sh
node docs/evidence/hdl/certificate/examples.mjs inputs
node scripts/hdl-compare.mjs --sat --certificate inputs/balanced-left.json inputs/balanced-right.json proof
node formal/lean/certificate/replay.mjs --check proof
SCHEMATIC_YOSYS_TEST=1 node --test tests/equivalence/certificate.test.js tests/equivalence/sat.test.js
```

`--check` 只取归档中的 `left.logic.json`、`right.logic.json`、`certificate.json` 和 `result.json` 四个常规文件，核对前三个文件的 CLI 序列化、SHA-256 及结果摘要。它在临时目录编译仓库里的 Lean 源码，无需 SAT 工具或日志。CLI 成功写入证书时只做了 JS 复核，Lean 独立重放通过后才能称为已证明。摘要可检测漂移，无法证明归档作者身份或求解器实际执行过。

| 真实样例                  | 左图与右图                                                           | 复核结果                                                  |
| ------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------- |
| [permuted](permuted.json) | 17 输入、16 个 AND，右图逆序声明门和端口，互换全部操作数             | 18 个叶，深度 17，覆盖 131,072 种输入                     |
| [balanced](balanced.json) | 左图 16 个 AND，右图为平衡的 16 对 NAND 和 NOT，两个输出共享同一驱动 | 18 个叶，深度 17，三个输出均相等                          |
| changed                   | 右图末级 AND 改为 OR                                                 | 仅 `x13=1`、其余为 0 时左侧 Y 为 0，右侧为 1，copy 同为 0 |

[examples.mjs](examples.mjs) 重建上述图。默认重放按 CLI 序列化生成两个正例及证书，逐一比对已归档的真实 SAT 结果摘要。负测要求 Lean 拒绝末级门突变、未分支的未知输出、旧编译产物与数据不匹配、审计目标被替换。真实 Yosys 回归还用两侧求值器复核实际反例。

## 证书及证明范围

`logic-cover/1.0` 的 `inputs` 和 `outputs` 按端口名排序，`left` 和 `right` 是左右门节点数组的完整拓扑排列，索引从 0 开始。`tree` 采用前序编码。0 表示叶，正数 k 表示对第 k 个输入分别递归检查 0 和 1 两个分支。JS 生成器优先切分首个未确定输出所依赖的输入。JS 复核拒绝缺失、冗余尾项、同一路径重复切分和越界索引。

[Cover.lean](../../../../formal/lean/certificate/Cover.lean) 对每个门枚举未确定操作数的布尔补全，所有补全一致时才产生确定值。两个未知输出无法作为相等证据。逐门保持引理连接部分求值和 `Lowering.run`，再以树归纳证明，对任意两组输入相同、内部初值可独立变化的状态，全部输出列表相等。[VerifyCover.lean](../../../../formal/lean/certificate/VerifyCover.lean) 从两个原始图和证书解码，核对接口、排列、引用及门元数，再用内核规约复核完整树。[AuditCover.lean](../../../../formal/lean/certificate/AuditCover.lean) 独立检查定理类型、原始字节和程序绑定，审计 7 项公理依赖。

证明覆盖解码后的二值组合程序。JSON 解码与端口寻址仍在信任边界内。该证据独立证明两图等价，不复现 Yosys 内部 SAT 推导，也不验证 HDL 解析、综合过程或时序轨迹。服务端无需安装或运行求解器。

生成器与 JS 重放上限为每图 2,048 个门、64 输入、256 输出，覆盖树至多 4,095 个节点。节点数乘以输入数、两图总门数和两倍输出数之和不得超过 2,000,000。奇偶校验等函数可能需要指数规模的覆盖树。Lean 另设规约预算及单次编译 180 秒的超时，超出时不会返回证明回执。
