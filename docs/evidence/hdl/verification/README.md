# 从宿主修订定位到 HDL 反例

[工作台](../../../HDL-WEB.md)在同一次预览中回答四个问题。回读、比较和归档匹配保存在 `hdl-verification/1`，随后生成的证明单独下载。

| 字段         | 问题                       | 判定依据                                                                                                                                                         |
| ------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `readback`   | 图稿与实际导出是否一致     | 把图稿端口映射到导出名，解析实际 Verilog，按标量二值逻辑穷举                                                                                                     |
| `comparison` | 当前导出是否满足选定参考   | 仅在回读通过且提供参考时比较。发现差异后用完整图再算一次输入和全部输出                                                                                           |
| `generated`  | 本次图稿与导出是否已证明   | [动态检查](../frontend/README.md)另请求本机 Lean。注明是否包含参考，支持下载独立重放                                                                             |
| `proof`      | 这份导出是否已有 Lean 证明 | 按写法和文件字节的 SHA-256 匹配[六份宿主归档](../host-proof/README.md)与[两份全加器归档](../README.md)。命中标注 `MATCHED`、文件及定理名，未命中标注 `UNMATCHED` |

比较超出预算或反例无法复算时标记 UNKNOWN。无法解析的参考或接口不兼容时标记 UNSUPPORTED。提供了参考但图稿回读未通过时，参考比较为 UNKNOWN。归档匹配只涵盖已审导出对应的解码电路。宿主不执行用户提供的 HDL 或 Lean，不接受工程自带的证明状态。下载记录没有数字签名，离线复验应重算各项结果。

## 从服务取回记录

已有[客户端](../../../../packages/client/index.js)会话、图稿 `ir`、接口 `contract` 和参考文本 `reference` 时，可调用以下接口。`reference` 可省略，提供时上限为 1 MiB。

```js
const style = 'structural';
const preview = await client.operate('verilog', ir, { style, contract, verify: { reference } });
const saved = await client.verifyDocument(id, {
  revision,
  style,
  contract,
  reference,
  prove: true,
});
```

第一种供工作台预览当前图稿。草稿另用 `client.prove(ir, { style, contract, reference })` 获取动态证明。第二种从服务读取已授权工程的指定修订，只接受当前版本。省略 `prove` 时只返回常规核验。单图配对的客户端只能使用第二种核验所配对的工程。过期版本返回 `REVISION_CONFLICT`。两种结果的 `verification.binding` 都记录 IR 与接口的 JSON 序列化摘要、写法、实际导出摘要和可选参考摘要。后者还带工程 ID 和修订号。思源嵌入工作台按实际查看的附件版本和未保存草稿标识区分结果。

工作台在改动图稿、接口、参考或写法后清空旧预览。保存、切换工程或修订通知断开也会使旧记录失效。重连时核对服务端当前修订。思源通过重开或保存冲突发现外部附件变更。定位高亮只在当前编辑器中显示，保存和 SVG 导出都不会附加标记。

## Linux 真实宿主复验

按 [DSH Web 命令](../dsh/README.md)分别运行默认和 `--nand` 模式，按[思源命令](../siyuan/README.md)运行嵌入工作台。使用无外网路由的临时环境和全新数据目录。DSH 插件负责读写，核验面板运行在单独打开的本仓库工作台。思源使用 3.9.0 真实内核与桌面网页。未覆盖 Windows、Electron 或下游插件内原生核验按钮。

| 场景                                                                                        | 首组反例                                                                                  | 复核材料                                                                                                              |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| DSH 0.2.2-rc.5 两片 SN74HC00N。在插件中将 U2 的输入改接 A，保存 r4，按 r3 结构级文件比较    | A=B=0 时 COUT 由 0 变 1。导出第 16 行驱动 U2.3，唯一不同输入 U2.2 应为 U1_A=1，实际 A=0   | [记录](chips/verification.json)、[错接文件](chips/fault.v)、[差异](chips/difference.png)、[引脚](chips/pin.png)       |
| 同一 DSH 宿主的裸门半加器。将 XOR 换成 AND                                                  | A=0、B=1 时 SUM 由 1 变 0，定位到 G1.Y                                                    | [记录](gates/verification.json)、[改门文件](gates/fault.v)、[差异](gates/difference.png)、[引脚](gates/pin.png)       |
| 思源插入、重开、旋转并保存后，保持实际导出不变，将参考中的 `and (Y,r,s)` 换成 `and (Y,r,C)` | A=B=0、C=1 时参考 Y=1，实际 Y=0。回读 PASS、参考 FAIL、Lean MATCHED 同时成立，定位到 G5.Y | [附件记录](note/result.json)、[比较记录](note/verification.json)、[差异](note/disagreement.png)、[引脚](note/pin.png) |

两次 DSH 测试均检查 r3 的证明状态随 r4 到来失效，旧请求无法覆盖新预览。r4 导出与当前图稿等价，和 r3 的比较失败。只有同名、同构的门图恰好改变了一个输入且反例下该输入值确实不同时，才额外标出具体输入脚。其他情形只显示差异输出的驱动位置。

## 不启动宿主的复测

```sh
node --test tests/hdl/verification.test.js
SCHEMATIC_EDITOR_BROWSER=/absolute/path/to/chrome node --test tests/hdl-ui.test.js
```

[服务测试](../../../../tests/hdl/verification.test.js)核对归档索引与定理，并重建三次会话中的输入、实际导出和核验记录。随机会话标识取自存档。[浏览器测试](../../../../tests/hdl-ui.test.js)另测迟到的响应、修订断线期间另一端保存和重连。完整的 Lean 重放见[工具与 CI](../ci.md)。
