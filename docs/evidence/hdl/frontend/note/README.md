# 思源笔记中的按图证明

在 Linux 版思源 3.9.0 真实内核和桌面网页中，将 [mixed.v](../../examples/mixed.v) 的模块名改为 `note_mixed` 后导入六个裸门。改名保留逻辑并改变实际导出字节，两次结构级预览都未命中归档。每次按“生成预览”后，工作台自动请求本机 Lean 服务。[实测脚本](../../../../../scripts/siyuan-hdl.mjs)逐项核对服务返回的证书和从面板下载的 JSON。

| 核验时机                                  | 参考比较                                                              | Lean 证明范围                                        | 下载记录                               |
| ----------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------- |
| [插入前的草稿](note.png)                  | 八组输入全部通过                                                      | `diagram-export-reference`，覆盖初次导入的参考       | [三方证书](note.proof.json)            |
| [重开、旋转并保存第二版后](note-only.png) | 参考改用 `and (Y,r,C)` 后，A=B=0、C=1 时参考 Y=1，图稿 Y=0，定位 G5.Y | `diagram-export`，证书中参考为 `null`，面板保留 FAIL | [图稿与导出证书](note-only.proof.json) |

[会话记录](result.json)中的 `proofs[].reference` 是这次面板选择的参考文件摘要。错误参考只参与[比较记录](verification.json)中的反例检查，图稿与导出证书绑定空的 `reference.v`。两次结构级导出逐字节相同。测试还检查笔记附件历史和取消过期保存。未运行思源 Electron 客户端。

## 复验

在仓库根目录运行首行可重建两次核验的输入。后两行需要 Lean 4.8.0，会重新检查证明和公理依赖。

```sh
node --test tests/hdl/note-proof.test.js
node scripts/hdl-prove.mjs --check docs/evidence/hdl/frontend/note/note.proof.json
node scripts/hdl-prove.mjs --check docs/evidence/hdl/frontend/note/note-only.proof.json
```

此次两个文件独立重放均返回 `PROVED`，各检查 16 个目标，公理依赖均为空。CLI 将首份证明标为 `recorded-diagram-source-reference`，第二份为 `recorded-diagram-source`。两者都核验了相同的导出字节，第二份只绑定空参考文件。

复测真实宿主时，先设置 `export SCHEMATIC_TEST_PROOF=1`，再按[思源隔离运行步骤](../../siyuan/README.md)使用新输出目录执行。另一次实测取消该变量并设置 `SCHEMATIC_LEAN=''`，原始模块名的四份导出摘要和首个反例均与[旧归档](../../verification/note/verification.json)一致。
