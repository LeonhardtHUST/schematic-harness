# 从用户文件生成和重放 Lean 证明

工作台在生成预览时先显示回读、参考比较和归档匹配，随后为当前图稿启动独立证明。[未收录的例子](user.v)包含前向引用、命名门、三目选择和两个输出。导入后选择裸门，保存工程，导出结构级 Verilog。即使归档显示 UNMATCHED，仍可看到[三方证明](saved.png)并[下载证书](saved.proof.json)。

## 复核收到的证明

需要 Node 和 Lean 4.8.0。在仓库根目录运行。生成命令只写入新文件。

```sh
d=docs/evidence/hdl/frontend
node scripts/hdl-prove.mjs --check "$d/saved.proof.json"
node scripts/hdl-prove.mjs "$d/user.v" ./user.proof.json
node scripts/hdl-prove.mjs --check ./user.proof.json
node formal/lean/frontend/replay.mjs
```

- [命令行](../../../../scripts/hdl-prove.mjs)不带 `--diagram` 时，只检查源码与 JS 实际回读图。增加 `--diagram FILE.logic.json` 可另外指定按导出端口名表示的 `logic-ir/1.0`。`--reference REF.v` 增加与参考文件的等价目标。显式空路径、无效图和错误参考均不能取得该目标的证明。可用 `SCHEMATIC_LEAN` 指定受信的本机可执行文件。
- `--check` 从数据重建两份候选及证明，核对目标、文件摘要和证书的每一项。它不从证书加载脚本或编译产物。成功返回 PROVED 和范围，失败退出码为 2。`recorded-diagram` 表示证书内冻结的图。接收者还须将 `candidate.diagram` 与手头图稿按同一接口提取的图比对，并确认源码、参考和版本。证书不含签名或原工程，不能单独鉴定来源。
- 证书包含完整导出、纳入证明的参考原文和两端图数据。按源文件的保密级别保存。工作台另存的 `.verification.json` 记录电气 IR、接口、写法、实际文件和修订身份。下载文件应配套交接。

## 从字节到所有输入的结论

1. [词法](../../../../formal/lean/frontend/Lexer.lean)在原始字节上检查完整词元流。`accepted`、`complete` 与 `unique` 说明扫描成功可推出推导、有推导时足够步数可以扫描、同一字节串只有一种结果。仅标量入口允许开头的 UTF-8 BOM，原字节参与绑定。注释可以包含中文。
2. [语法组合子](../../../../formal/lean/frontend/Grammar.lean)同时给出可执行解析和对输入、语法值、剩余词元的推导关系，并证明两者双向对应。[标量文法](../../../../formal/lean/frontend/Scalar.lean)要求读到文件末尾，独立恢复声明、表达式优先级和所有驱动方程。JS 解析结果作为候选传入。
3. [方程](../../../../formal/lean/frontend/Equations.lean)允许先使用后定义。检查器核对声明、依赖和调度排列。对每组输入证明解存在，所有解的观察结果唯一。[等价检查](../../../../formal/lean/frontend/Equivalence.lean)先按每个输出比较展开表达式，结构不同时可对至多 16 个输入分类证明。不同输出可以共享驱动。
4. [通用定理](../../../../formal/lean/frontend/Validation.lean)把通过检查的候选提升为 `Verified`。原始导出及选中的参考各自满足文法并与其实际回读图等价。原理图提取的门图与导出语义等价。有参考时还证明两份源文件的全部命名输出对任意输入相同。
5. [数据加载](../../../../formal/lean/frontend/ReadArtifact.lean)将 UTF-8 字节、JSON 和调度见证构造成 Lean 数据，不插入用户代码。[证明](../../../../formal/lean/frontend/Prove.lean)使用内核归约。[审计](../../../../formal/lean/frontend/Audit.lean)重读绑定，核对两个实例命题的精确类型和 [16 项具名目标](report.json)的公理依赖，结果均为空。改动原始字节、仅替换 JS 回读门、换错参考、复用旧证明或将目标改成 True 均不能通过[回放](../../../../formal/lean/frontend/replay.mjs)。

这里证明的是项目规定的二值语义下每个已核验的转换。仍需信任数据装载、JSON 解码、图稿与[端口适配](../../../../packages/hdl/interface.js)、文件系统和工具链。JS 的错误诊断、全部 IEEE 语言语义、电路板实物以及参考是否符合设计意图均不由此定理保证。层次及总线用[展开证明](../elaboration/README.md)，单时钟 SV 用[轨迹证明](../sv-frontend/README.md)。

## 服务与预算

[服务端](../../../../apps/server/index.js)默认从 PATH 查找 `lean`，设置 `SCHEMATIC_LEAN=''` 可关闭。Web 草稿和思源嵌入使用 `client.prove(ir, { contract, style, reference })`。保存的图稿用 `client.verifyDocument(id, { revision, prove: true, contract, style, reference })`。单图会话只能证明服务端保存的当前修订，调用前后各核对一次。复核记录仍按当前会话验证。控制器会取消失效请求，并复核下载数据与证书的摘要、图稿和范围。

[证明服务](../../../../packages/hdl/proof.js)仅编译仓库固定模块，在临时目录内使用单线程。每个源码文件至多 1 MiB，单词元至多 256 个字符，候选 JSON 至多 8 MiB。一次允许两个并发任务，每个 Lean 进程限 120 秒、1536 MiB。超出计算预算、工具版本不符、检查未完成时，界面保留原有比较，证明显示 UNKNOWN 或 UNAVAILABLE。服务不执行用户 HDL。证明工具、模拟器和求解器均不随安装包分发。

## 实际宿主

| 环境                           | 证据与结果                                                                                                                                                                                                                        |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Linux Chromium                 | [保存版本](saved.png)与[证书](saved.proof.json)。另从带歧义交点的全加器 IR 构造测试，在复核前禁止导出，按“断开”确认后取得[草稿证明](review.png)和[带 BOM 参考的证书](review.proof.json)。此测试模拟人工操作，未调用图片识别模型。 |
| [Windows 客户端](windows.json) | 原生 Node 26.13.1 和 Edge 159 通过回环连接 WSL 服务，实际导出芯片图 assign 写法。[面板](edge.png)下载的[证书](edge.proof.json)在 Linux 重放。换错参考后[定位 U4.6](edge-pin.png)。                                                |
| DSH Web 双芯片                 | 原生面板核验 [r3](dsh-chips/r3.png) 并下载[三方证书](dsh-chips/r3.proof.json)。[r4](dsh-chips/r4.png) 的 COUT 反例[定位 U2.2](dsh-chips/native-pin.png)，[证书](dsh-chips/r4.proof.json)限图稿与导出。                            |
| DSH Web 裸门                   | [r3](dsh-gates/r3.png) 取得[三方证书](dsh-gates/r3.proof.json)。[r4](dsh-gates/r4.png) 的 SUM 反例[定位 G1.Y](dsh-gates/native-pin.png)，[证书](dsh-gates/r4.proof.json)中参考为空。                                              |
| [思源 3.9.0](note/README.md)   | 两次预览均未命中归档。重开保存后换错参考，保留 G5.Y 的 FAIL 和仅覆盖图稿与导出的证明。                                                                                                                                            |

在另一个客户端把半加器替换为[同一 NAND 驱动两个端口](pair.v)后，两个面板都发现 r4 过期，撤销旧的下载入口。重新读取 r5，把参考中的 NAND 改成 AND。当 A=B=0 时 Y、Z 均出错。每个输出分别提供定位按钮，点击 Z 圈出与 Y 共用的引脚。

| 映射      | 面板                     | 反例                             | 证明范围                              |
| --------- | ------------------------ | -------------------------------- | ------------------------------------- |
| SN74HC00N | [U1.3](dsh-chips/r5.png) | [两处差异](dsh-chips/alias.json) | [图稿与导出](dsh-chips/r5.proof.json) |
| 裸门      | [G1.Y](dsh-gates/r5.png) | [两处差异](dsh-gates/alias.json) | [图稿与导出](dsh-gates/r5.proof.json) |

[归档回归](../../../../tests/hdl/proof-archives.test.js)重建实际图稿、摘要和版本结果。DSH Web 0.2.2-rc.5 使用下游 `924525a` 的原生面板，另由 `48b92c6` 修复宿主对带 BOM 参考的分词并通过 SDK 复验，[芯片](dsh-chips/result.json)及[裸门](dsh-gates/result.json)均记录客户端摘要。[芯片修订记录](dsh-chips/verification.json)与[裸门修订记录](dsh-gates/verification.json)另含配对工作台取得的独立回执。复验时按 [DSH 命令](../dsh/README.md)附加 `SCHEMATIC_DSH_NATIVE=1` 和 `SCHEMATIC_LEAN` 的绝对路径。思源和 DSH 使用 Linux 安装版内核与网页，未操作用户资料或 Electron 外壳。

```sh
SCHEMATIC_EDITOR_BROWSER=/path/to/chrome SCHEMATIC_TEST_PROOF=1 \
  node --test --test-concurrency=1 tests/hdl/user-proof.test.js tests/hdl/sequential-frontend.test.js
SCHEMATIC_WINDOWS_NODE=/mnt/c/path/to/node.exe node scripts/windows-hdl.mjs ./edge-run
for proof in docs/evidence/hdl/frontend/*.proof.json docs/evidence/hdl/frontend/*/*.proof.json
do
  node scripts/hdl-prove.mjs --check "$proof" || exit 1
done
```
