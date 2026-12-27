# DSH Web 实机联调

在 Linux 上以 DSH Web 0.2.2-rc.5 启动空白配置，离线链接相邻仓库 `dsh-electronic-schematic`（HEAD `0458f1b`）。Chromium 151.0.7922.34 加载安装版宿主和插件。插件客户端 `dist/client.js` 的 SHA-256、HDL 源码和回读 IR 的 SHA-256 见[验收记录](result.json)。

## 复验

运行[脚本](../../../../scripts/dsh-hdl.mjs)前，先复核相邻插件的源码和本地构建产物。准备本仓库依赖、Linux 的 `unshare` 和 `ip`、已安装的 DSH CLI、Chromium、Node 与离线可用的 pnpm。实测使用 Node 26.15.1、pnpm 12.30.1。在有权创建私有网络命名空间的环境中执行以下命令，替换工具路径，选择尚不存在的输出目录。

```sh
export SCHEMATIC_DSH_CLI=/absolute/path/to/@deepseek-ai/dsh/lib/bin.js
export SCHEMATIC_EDITOR_BROWSER=/absolute/path/to/chrome
export SCHEMATIC_DSH_REPO="$(cd ../dsh-electronic-schematic && pwd)"
export PATH=/absolute/path/to/pnpm-bin:/usr/sbin:/usr/bin:/bin
unshare --net bash -ec '
  ip link set lo up
  ip link add fixture0 type dummy
  ip address add 192.0.2.1/32 dev fixture0
  ip link set fixture0 up
  /absolute/path/to/node scripts/dsh-hdl.mjs /tmp/dsh-half
  /absolute/path/to/node scripts/dsh-hdl.mjs /tmp/dsh-nand --nand
'
```

只有回环接口时，Chromium 报告浏览器离线，DSH 暂停会话连接。临时命名空间内的 dummy 接口没有对端和外网路由。内存图稿服务绑定插件约定的 `127.0.0.1:47831`，DSH Web 在回环地址上使用动态端口。脚本为每次运行创建独立的 `HOME`、`DSH_HOME` 和工作目录，通过 `plugin add --offline --ignore-scripts` 链接本地插件。脚本退出时关闭浏览器、服务和宿主，清理临时配置。

## 验收过程

1. 本仓库服务导入半加器并保存图稿 r1，测试保留数字接口。通过 DSH 的 `workspace/create` 和 `session/create` 创建空会话，在插件面板选择该会话，使用单图连接码配对，确认输入框已清空，拉取图稿并逐字段核对电气 IR。
2. 在插件画布拖动首个器件的位号，应用并保存到 r2。由服务独立回读，检查位号位置发生变化且电气 IR 完整保留。
3. 另一个客户端按 r2 保存同一工程产生 r3。插件以旧版号保存，收到 `REVISION_CONFLICT`。检查服务仍处于 r3，再从插件拉取 r3 并核对电气 IR。
4. 本仓库服务用插件回读的 IR 和保留的接口导出连续赋值和结构级 Verilog。重新读取磁盘上的每份文件，与[参考半加器](../examples/half.v)逐一比较四组输入下的 SUM 和 COUT。

## 结果与范围

默认运行从参考半加器导入两个抽象门。[画布截图](layout.png)可见，该插件快照将 XOR 显示为标有 `logic_basic.xor` 的通用框，AND 具有门符号。[连续赋值](assign.v)与[结构级导出](structural.v)均通过全部四组输入。

`--nand` 运行导入[用五个 NAND 门搭建的等价半加器](half-nand.v)，先与参考半加器核对真值表，再用两片 SN74HC00N 完成同一流程。见[画布截图](nand/layout.png)、[插件生成的预览](nand/preview.png)、[连续赋值](nand/assign.v)、[结构级导出](nand/structural.v)及[验收记录](nand/result.json)。两份导出均与参考半加器的四组输入一致。插件画布和预览按芯片显示位号、型号、引脚与电源网络，避开抽象 XOR 符号缺失的问题。预览仍带有待验证的草稿标记，测试没有认证图形符号。

以上覆盖安装版 DSH Web 的单图授权、画布编辑、保存和冲突处理。HDL 导入、导出和回读比较由本仓库执行。测试未调用模型，未覆盖桌面外壳、下游原生 HDL 命令或跨会话持久授权。

[后续复验](../verification/README.md)在上述步骤后继续由插件保存故障版本 r4，并在本仓库工作台核验版本失效、参考差异和引脚定位。当前脚本同时生成该组记录。

当前插件另有[原生核验面板](../frontend/README.md)。运行本页两条命令前设置 `SCHEMATIC_DSH_NATIVE=1` 和 `SCHEMATIC_LEAN=/absolute/path/to/lean`，可在 DSH 内核对参考、下载本次证书和点击引脚。历史版本没有原生面板，仍按原命令复验。
