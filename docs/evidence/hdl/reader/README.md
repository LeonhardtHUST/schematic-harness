# 一张半加器截图的读图与复核

[原图](source.png)和[问卷](instructions.txt)是独立 Codex 子代理收到的全部读图材料。它没有继承对话，也没有看到参考 HDL、接口或源 IR。[原始答卷](blind.txt)按收到的 JSON 字节保存。此次没有调用生产 OIDC 网关。这里只测了一张图，不能据此估算模型识别率。

## 识别与人工复核

原始答卷识别出 G1 为异或门、G2 为与门，六个信号引脚和四条网络均与复核结果一致。它保留了无圆点交叉处的疑问，并将两门的 VCC、GND 列为未观察到。用户核对了以下接线。

> A 和 B 在无圆点处不连接，分别同时接入 G1 异或门和 G2 与门，输出为 SUM 和 COUT。

用户回复“确认上述接线，可记录本次人工复核”。[测试](../../../../tests/hdl/reader-review.test.js)用这条已确认的接线说明重放两次操作。重新运行测试不会产生新的人工判断。

现在可在[工作台](../../../editor.md#读图复核与门形)直接使用原始答卷，无须先改 JSON。下面先说明原归档的生成方式。

1. `parseReaderResult` 直接读取原始答卷，移除模型填写的文件名，生成新的文档 ID 和时间。测试将来源标成 `isolated-blind`，记录原图、问卷和答卷的 SHA-256。仅针对这两个已复核的抽象门，把 `logic.xor`、`logic.and` 映射到 `logic_basic`，指定 `device_class: logic_gate`。概念门没有封装供电脚，因此从这份逻辑图中移除对应未观察项。没有补画电源或改接信号线。原始答卷仍保留所有未观察项。
2. 此时服务拒绝 Verilog 导出。`confirm_crossing` 将 x1 记为 `disconnected`，保留原问题，图稿仍为 `provisional`，再次导出仍被拒绝。
3. `confirm_reading` 检查当前修订号、哈希、复核说明、未决问题及引脚，得到[第 2 版图稿和历史](reviewed.json)。本次会话记录了交点确认与整图复核，授权绑定到完整 IR 及这两次操作。仅改变状态或复制修订历史无法复用授权。

换会话或编辑图稿后，在交点面板点击“重新复核”。工作台会在副本上移除旧快照，从第 0 版重新核对。原图有人工裁定的交点时，需要在当前会话确认这些交点。服务只沿用自己在本次会话中签发的完整修订记录。导入历史的哈希链即使自洽，也不能证明是谁做出了旧决定。

## 图形读写复验

[原始答卷](blind.txt)保留了 `logic.xor`、`logic.and` 和缺失的 VCC、GND 观察。现在可直接预览，仍会标出未决交叉并阻止机械导出。转为本例的抽象门并完成上述两次复核后，三种后端均能返回 G1 与 G2 的[实际图形依据](../../../standards-audit/README.md)。旧疑问及其答复保留在历史中，未经复核的会话不能使用旧记录导出。

新的[工作台回归](../../../../tests/hdl/reader-review.test.js)按原图裁定重放交点和整图复核。在 `readingConfirmation.abstractGates` 中逐个指定 G1、G2，服务检查类型、引脚及封装字段，再将对应门转成 `logic_gate`。原类型、原器件类别和未观察引脚保存在 `history[].abstractGates` 中。将文档 ID 和读取时间固定为原归档值后，电气 IR、导出文本与 23 项 Lean 证明和原归档完全相同，修订历史多了逐门记录。篡改此记录或切换会话都会失去复核授权。

原图和答卷保持原样。[新绘图](../../symbols/half-adder.png)单独修正了异或门的两个输入端点。这项复验重用原始答卷，没有重新调用生产视觉模型。

## 另外两次读图

[六门混合图和五门多路分叉图](../../symbols/README.md)也有独立答卷、复核后导出和 Lean 记录。两次都按已知接线模拟复核。上面的人工确认只适用于这张半加器原图。

## 导出与证明

本地服务按[接口](interface.json)导出[结构化 Verilog](export.v)，回读及与[独立参考式](reference.v)的四组输入比较均通过。将参考式的异或改为或，比较器报告 SUM 不同。无头 Chromium 分别从原始答卷和历史测试图稿进入工作台，核对交点、逐门选择、三种出图和 HDL 下载。另一项浏览器回归用无交点的测试副本换会话、编辑并重新复核，核对下载的 Verilog 文件。

[Lean 4.8.0 证书](proof.json)覆盖引脚表、导出源码与参考式，包含 `Pins.bound` 和 `UserCircuit.correct`，23 个审计目标均无公理依赖。图像识别、概念门映射、用户复核及从图稿抽取引脚表仍在证明范围外。证书没有证明实际封装或供电正确。

在仓库根目录运行，确保 `lean` 在 PATH 中并按本机安装位置指定 Chrome。

```sh
SCHEMATIC_TEST_PROOF=1 SCHEMATIC_EDITOR_BROWSER=/usr/bin/google-chrome node --test tests/hdl/reader-review.test.js
node scripts/hdl-prove.mjs --check docs/evidence/hdl/reader/proof.json
```

常规测试会校验已有归档，保留文件原样。显式增加 `SCHEMATIC_READER_EVIDENCE=1` 并打开证明开关，才会写入新的修订记录、导出及证书。
