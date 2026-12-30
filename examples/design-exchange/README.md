# 逻辑交换包

[三片 SN74HC00N 全加器](adder/logical.json)保留 12 个门单元、42 个物理端子和 17 个网络。原件是仓库已有的[数字图稿](../../docs/evidence/multistage/adder/input.ir.json)，由九个 NAND 函数分配到三片器件。引脚分配和未用输入接地是该样例的设计选择。这里没有对原参考图执行图像识别。

## 导出和核对

在仓库根目录运行。导出只写入尚不存在的目录。核对会重新执行工作台的图稿、拓扑、器件引脚表和数字接口检查，再比较完整逻辑投影。

```sh
node scripts/hdl-exchange.mjs docs/evidence/multistage/adder/input.ir.json \
  docs/evidence/hdl/adder/interface.json examples/design-exchange/adder/identity.json adder-copy
node scripts/hdl-exchange.mjs --check adder-copy
node scripts/hdl-exchange.mjs --check examples/design-exchange/adder
```

`BOUND` 只说明本地输入与 `logical.json` 一致。此文件冻结在版本字符串 `"1"`，原始长度 13,068 字节，SHA-256 为 `013f4c45ebaad3d9b0147ce0a7271a1080bc6ed2fa44cd0dc518c25827a92951`，`proofs` 为空。核对失败返回 `UNKNOWN` 和非零退出码。调用方仍须按自己的可信版本核对摘要，防止整包被替换。

## 身份和接线

- [格式定义](logical.schema.json)使用 `design-logical/1.0`。原始 `schematic-ir/1.0` 保持不变。[身份表](adder/identity.json)绑定原件和接口的 SHA-256。逻辑文件再用 `file`、`sha256`、`bytes` 绑定三份原始文件。引用均为包根下的普通文件名，摘要按实际字节计算。
- 项目、设计和修订共同确定输入。设计 ID 必须等于图稿的 `document_id`。作者分配器件、页面实例和网络的稳定 ID。位号或网名改变时，作者保留原 ID 并更新绑定和修订。程序拒绝缺项、重复、额外绑定和过期输入。单份图稿内位号全局唯一，页面归属取自身份表，不从同名标签推断跨页连接。
- `pkg-3.A` 是门单元，`pkg-3.1` 是物理脚。端子只能属于一个网络，电源脚的 `unitId` 为 `null`。DNP 标记保留全部端子。隐藏只允许显式标记的 7、14 脚，未指定显示方式的端子记为 `unspecified`。
- U3.B、C、D 的 4、5、9、10、12、13 脚接地。6、8、11 脚各占独立网络，意图为 `unusedOutput`。仅凭 `NC` 前缀不能判别空接。U3.A 的 1、2、3 脚仍参与进位计算。

## 适用范围

当前接收原生数字图稿、直接命名的标量端口和[六种组合逻辑器件](../../docs/HDL-DEVICES.md)。需要复核的图像、存在修订状态的草稿、概念门、寄存器和输出别名都不进入此版本。跨页、DNP 和隐藏电源属于测试变体，原件三片均装配在同一页。

Connect 管理 `design-exchange/1.0` 外层清单，核实项目、设计、修订及逻辑文件原始摘要，再处理器件库、封装、一脚多焊盘、核网、写入和回读。仅接收逻辑包时保持 `logical_only`。候选布线、装配后的可用性和实板测量均需独立证据。
