# 在思源 3.9.0 桌面网页中编辑 HDL 图稿

本次使用 Linux x86_64 发行包内的思源内核与前端、Chromium 151.0.7922.34 和本仓库构建的插件。工作台服务使用内存数据库。思源运行在全新工作空间，使用真实的笔记块、文件、图片和版本附件 API。未运行 Electron、Windows 客户端或模型。

## 实测

1. 在测试笔记 Target 段末输入 `/schematic`，点“插入原理图”并配对。在嵌入工作台导入 [mixed.v](../examples/mixed.v)，选择裸逻辑门，下载接口和两种写法的 Verilog，保存到笔记。
2. 重新加载笔记。[图片](insert.png)位于 Target 下一块。按块属性从思源读取白底 SVG 与工程，核对六个逻辑门、六个位置、接口及绑定摘要。
3. 右键图片，经 Plugin → 编辑原理图重新配对，旋转 G1 90°。[重开画面](reopen.png)中的接口与第一次下载的一致。此时没有旧源码，两个下载按钮均禁用。
4. 重新预览后下载[连续赋值](after-assign.v)与[结构级逻辑门](after-structural.v)。重开前后同种写法的文件逐字节相同。分别回读四份下载文件，与输入源码比较，每份均通过全部八组输入。这里使用仓库的标量前端与等价检查器。独立仿真见[组合样例](../examples/README.md)。
5. 在同一笔记块保存第二版。SVG 摘要改变，电气 IR、接口和额外块属性不变，历史指向第一版。随后用思源 API 将该块的工程路径切回第一版，模拟另一端改动。旧会话保存时出现“另存为副本”提示。取消后块内的路径未被覆盖，未插入额外图片块。

[回执](result.json)记录版本、插件入口、归档、两版资源和四份下载文件的 SHA-256。笔记块 ID 和资源路径来自临时工作空间。ZIP 时间戳会影响插件归档摘要，复测时另核对插件入口及下载文件内容。

## 工程内的接口

思源保存时，工作台用当前 IR 对非空接口重新调用 Verilog 生成器。错误接口须修正或清空后才能保存。插件在工程 JSON 内附加 `verilog.text` 与 `verilog.sha256`。前者是格式化的接口 JSON 字符串，后者是 `JSON.stringify([ir, text])` 的 UTF-8 摘要。纯布局修改保留接口，修改电气 IR 会清空接口。每次打开都重新生成预览，原文位置和旧验证结果不会随附件传递。

摘要用于检测接口与图稿错配。它不证明来源或电路行为。错配时插件跳过接口，图稿仍可打开。缺少该字段的旧图稿仍可手动载入接口。普通 Web 工程继续单独下载接口。另有[浏览器回归](../../../../tests/hdl-ui.test.js)使用模拟笔记 API 注入旧格式、错配和带有效摘要的伪造接口，后者即使自称 PASS 也无法导出或保存。

## 复验

在仓库根目录准备 [SiYuan 3.9.0 的 Linux x86_64 发行包](https://github.com/siyuan-note/siyuan/releases/tag/v3.9.0) `siyuan-3.9.0-linux.tar.gz`、Chromium、Node、Vite+、iproute2、tar、zip 与 unzip。在允许创建临时网络和进程命名空间的 Linux 环境中执行。输出目录必须尚未创建。

```sh
vp exec node plugins/siyuan/build.mjs
export SCHEMATIC_EDITOR_BROWSER=/absolute/path/to/chrome
export SIYUAN_ARCHIVE=/absolute/path/to/siyuan-3.9.0-linux.tar.gz
unshare --net --pid --fork --kill-child=KILL --mount-proc sh -ec '
  ip link set lo up
  exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-hdl
'
```

[脚本](../../../../scripts/siyuan-hdl.mjs)检查仅有回环接口，先核对固定归档及内核摘要，再在临时目录启动思源。内核与工作台端口分别为 38175、47831。测试只在新工作空间内开启集市信任并启用插件。结束时关闭测试进程并清理临时数据。保留输出目录中的截图、下载文件和回执。

[后续复验](../verification/README.md)保留上述操作，增加草稿与附件的回执绑定。当前脚本另用错误参考检查已审导出与当前需求不一致的情况。

用 `SCHEMATIC_TEST_PROOF=1` 启用[未归档电路的证明实测](../frontend/note/README.md)。需要本机 Lean 4.8.0，分别检查正确与错误参考时的下载证书。
