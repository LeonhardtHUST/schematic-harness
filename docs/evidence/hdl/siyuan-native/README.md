# 思源 3.9.1 原生 Windows 客户端联调

[工作台回执](result.json)记录了 Windows 10.0.26300、Electron 45.8.1 和 Microsoft Store 安装包 3.9.1.0 的客户端。窗口和渲染进程运行在 Windows，主进程报告 `app.isPackaged = true`，渲染进程报告 `win32`。桌面使用发行包自带的外置开发内核模式。内核是 [3.9.1 官方 Linux 发行包](https://github.com/siyuan-note/siyuan/releases/tag/v3.9.1)中的程序，在 WSL 临时网络和进程命名空间运行。Lean 4.8.0 和原理图服务也在 WSL 运行。

## 覆盖范围

1. [只读预检](preflight.json)按 `AppxBlockMap.xml` 核对桌面程序、Windows 内核、Electron 应用清单、主进程、Markdown 预加载脚本和工作区首页。本轮另核对了 `AppxManifest.xml`。Store 应用入口是 `app\SiYuan.exe`，命令别名 `siyuan.exe` 却指向 `app\resources\kernel\SiYuan-Kernel.exe`。测试从应用目录复制客户端，未调用这个别名或 `siyuan:` 协议。运行前核验 Linux 发行包和内核的 SHA-256，并比较两端 `stage/build/app` 中 21 个文件的名称和内容。预检依赖本地块表，未验证商店签名。此前用测试副本改动首块、末块、文件长度或删掉末块记录，预检均拒绝通过。插件清单要求思源 3.8.10 或更高版本。
2. [Windows 驱动](../../../../scripts/siyuan-native.mjs)在临时目录复制客户端，将副本的清单入口指向[启动夹具](../../../../scripts/siyuan-native-entry.cjs)，再加载原始 `electron-dist/main.js`。它设置临时用户目录、工作区和下载目录，拦截协议注册、开机启动、全局快捷键、托盘、系统通知及外部程序调用。测试只允许客户端通过回环访问服务和内核。
3. [启动器](../../../../scripts/native-desktop.c)创建并核对非输入桌面，先将挂起的客户端放入独立 Job，再恢复进程。确认私有桌面窗口和工作区加载后，测试驱动才连接调试接口。测试结束时终止这个 Job，核对活动进程归零，删除临时副本。重启测试覆盖强制退出后的回读，未测试从客户端菜单正常退出。
4. [WSL 驱动](../../../../scripts/siyuan-win32.mjs)只在内核命名空间启用回环，用临时目录内的 Unix 套接字转接工作区请求。Windows 控制器先独占绑定回环端口 6806，端口占用即失败。客户端重启期间保留同一临时内核及笔记库。

回执中的 `workspaceBuild` 对应思源工作区的 21 个文件。`plugin` 对应[构建脚本](../../../../plugins/siyuan/build.mjs)复制到安装包 `index.js` 的[插件入口](../../../../plugins/siyuan/plugin.cjs)。该入口通过回环地址加载本库的工作台。上述两个摘要均不覆盖运行时加载的编辑器或 HDL 前端。对这些代码的检查包括实际操作、下载内容、图稿重建和证书重放。

本次没有激活 Store 默认入口，没有运行原生 Windows 内核、系统安装器、自动更新或独立 Markdown 编辑器。客户端侧的夹具隔离常用系统接口和网络请求，未建立独立 Windows 注册表或系统级网络隔离。

Windows 内核文件已通过本机块表校验。[临时客户端](../../../../scripts/siyuan-native.mjs)只在对应位置写入不可执行的占位文件。私有桌面能隔离窗口，Electron 的请求过滤器仅约束客户端。要运行同版 Windows 内核，还需隔离它的用户配置和注册表，在系统层限制它只访问测试回环服务，将进程纳入私有桌面和独立 Job，并核对端口归属、版本与临时工作区。当前由同版 WSL 内核提供服务，工作区经临时 Unix 套接字转接。

一次复测遇到 Windows 回环端口 6806 已被占用，驱动在复制和启动客户端前停止。原来的报错把控制器提前退出也归为清理失败。更新后另用测试进程独占该端口，控制器先报告 `port busy`，清理临时目录后报告 `cleaned`，占用端口的进程保持监听。没有连接该端口上的服务。

另用合成的 Store 清单逐项换错应用程序、内核命令目标、命令别名和协议，即使文件内容与测试块表一致，预检也分别拒绝了这四种错误。

## 两位图稿

[工作台截图](verified.png)中，`W=2` 的证明绑定到附件 `ea288c8b…`。从启动夹具、安装插件到重启、下载和清理，共用时 597.96 秒。下载件中的五份输入摘要和四套证明都与 [DSH Windows 下载件](../dsh-native/tower.design.json)相同。两端分别绑定笔记附件与已保存工程，所以绑定摘要不同。

- 使用本仓库生成的插件包，在临时笔记中输入 `/schematic`，以封装模式导入 [tower.sv](../nested/tower.sv)，下载时序 IR。关闭草稿核验后，服务记录请求断开。保存笔记，重启 Windows 客户端，回读原始工程和 SVG 附件。
- 工程的 HTTP 响应和磁盘内容逐字节相同。思源在显示 SVG 时会展开自闭合元素，显示路径返回的文本与磁盘文件不同。测试改为通过 `/api/file/getFile` 读取原件，和磁盘逐字节比较，再解析两份 SVG，要求 XML 元素、属性、文字和结构全部相同。`storedSvg` 记录原件摘要，`svg` 记录显示路径的响应摘要。
- 在笔记图片菜单打开工程，旋转第一片器件 90° 后另存。第二版记录前一版的路径，两版电路 IR 一致，SVG 和布局工程摘要均有变化。[未启用 Lean 的复测](preview.json)使用另一份新笔记库。
- 将第二版的[下载证书](tower.design.json)与服务响应逐项比较。绑定包含五份输入及第二版附件 ID。实际下载的 IR 文件摘要也必须匹配证书中的 `sequential.json`。四组各有 20、13、14、16 个目标，公理列表均为空。部分目标为共享定理。修改参数后下载入口消失。打开上一版，再交付先前的成功响应，旧证书一直隐藏。当前笔记仍指向第二版附件。
- [独立重放](replay.json)在新目录中重建候选、核对证明，500.26 秒后返回 `PROVED`。重放检查证书内部绑定，无法判断笔记后来是否被修改。

首次通过 Electron 的 `DownloadItem` 保存证书时，状态为 `interrupted`，该次未通过验收。此后测试通过 Chromium 的下载配置指定临时目录，要求浏览器报告下载完成，再从该目录读取两个真实文件。

## 十六位单模块图稿

[工作台回执](capture16/result.json)记录了 [capture.sv](../registers/capture.sv) 在 `W=16` 时的两次保存。图稿有 33 个状态位、128 个组合逻辑门和 47 片器件。重开后，测试用滚轮把 U1 的位号从 2 像素放大到 24 像素，选中并[旋转第一片器件](capture16/reopened.png)。保存前后各有 709 条连线。驱动核对每条路径都存在于原始 SVG，端点属于同一网络，导线无重叠或错误接触。两次保存的 IR 一致，工程、SVG 和走线摘要分别发生变化。回归测试从下载件重建两份工程，逐项比对工程和走线摘要。

草稿在 Lean 编译 `Lowering.lean` 时关闭。[取消检查](../../../../scripts/desktop-proof-audit.mjs)确认服务写入取消标记，编译期间仍占用一个名额。当前模块结束后，运行器与 Lean 子进程已退出，两处临时目录已删除，两个并发名额均可使用。

高负载下的一次单核试跑在 600 秒时限内未完成核验，工作台显示 `LIMIT`，未生成下载件。该次桌面流程共用时 692.62 秒，客户端临时副本和工作目录均已清理。

[复测](capture16/verified.png)使用新笔记库。工作台显示 `PROVED`，[下载件](capture16/capture.design.json)绑定第二版附件和四份输入。四组目标数分别为 16、13、14、16，公理列表均为空。输入摘要和四组证明与 [DSH 下载件](../dsh-native/capture16/capture.design.json)一致。修改参数或查看上一版后，当前证明均不可下载。笔记继续指向第二版。下载件在空目录中用 Lean 4.8.0 [独立重放](capture16/replay.json)通过。

## 多层图稿

更新 `ArtifactLayout.lean` 和 `NestedSyntax.lean` 后，重新用 [tower W=8](tower8/result.json) 验证重启后回读、草稿取消和版本切换。两版图稿各有 388 条连线。按位号定位 U24 和旋转后的 U1，恢复全图后附件内容未变。[新下载件](tower8/tower.design.json)对应另一个临时笔记库的第二版附件。与旧版相比，原理图和五份输入相同，模块清单更新。四组共 63 个目标，公理列表均为空，与 [DSH 下载件](../dsh-native/tower8/tower.design.json)一致。两端绑定的保存对象不同，思源使用附件 ID，DSH 使用工程 ID 和修订号。工作台计时和冷重放结果见下表。

### 十六位图稿的显示与下载

[关闭 Lean 时的记录](tower16/preview.json)来自独立临时笔记库。把 `tower` 设为 `W=16` 后，图稿有 64 个状态位、48 片器件和 6 条实例路径。实际下载的 IR 与重建结果一致。保存、关闭、重启后，原始附件和显示结果保持一致。

第一次重开时，画布将全部器件缩放到一屏内，首片器件的位号不足一个像素，无法点击。复测通过真实滚轮操作放大，点选 U1，再旋转 90° 保存。两版原始 SVG 不同，电气图稿摘要相同。这项测试用时 86.59 秒，未运行证明。

[启用 Lean 的复测](tower16/result.json)使用另一份临时笔记库。首次保存的 SVG 和下载的 IR 与预览记录相同。重启后，将 U1 从 2 像素放大到 23 像素，点选、旋转、保存。两版各有 788 条连线。早期预览的旋转版 SVG 摘要与本轮不同，回归测试按本轮走线逐条核对。点击一次“缩小”后，旋转版的 U1、型号和封装距画布边缘至少 13 像素。直接按位号定位 U48 和 U1 时，不用缩小即可看到完整封装，最小边距分别为 52 和 41 像素。草稿在编译 `Lowering.lean` 时取消，临时目录和子进程均已清理。

第二版附件的[下载件](tower16/tower.design.json)中，四组目标数为 20、13、14、16，公理列表均为空。五份输入摘要和四组证明与 [DSH 下载件](../dsh-native/tower16/tower.design.json)一致。

## 回读工程与 SVG

下面各组先从临时笔记库回读工程，重新生成 SVG，再将它与磁盘附件和笔记显示的两份 SVG 对照。插件会添加白色底纸和缩略尺寸，去掉编辑器属性。测试单独核对底纸和尺寸，逐项比较其余元素及属性，涵盖器件、走线、文字和内嵌字体。表中连线数和 `text` 元素数均按单版计，保存与旋转后各检查一次。

| 图稿                                       | 状态位 | 器件 | 实例路径 |  连线 | 文字元素 | U1 放大前后（px） |                       核验（秒） | 全流程（秒） | 全流程峰值（KiB） |                    冷重放（秒） | 重放峰值（KiB） |
| ------------------------------------------ | -----: | ---: | -------: | ----: | -------: | ----------------: | -------------------------------: | -----------: | ----------------: | ------------------------------: | --------------: |
| [capture16](capture16/capture.design.json) |     33 |   47 |        — |   709 |    1,212 |            2 → 24 | [155.395](capture16/result.json) |       200.38 |         1,073,028 |  [99.87](capture16/replay.json) |       1,074,900 |
| [tower8](tower8/tower.design.json)         |     32 |   24 |        6 |   388 |      717 |            1 → 23 |    [145.506](tower8/result.json) |       178.78 |         1,018,632 |    [143.96](tower8/replay.json) |       1,018,696 |
| [tower16](tower16/tower.design.json)       |     64 |   48 |        6 |   788 |    1,429 |            2 → 23 |   [257.565](tower16/result.json) |       306.01 |         1,145,572 |   [350.77](tower16/replay.json) |       1,145,520 |
| [panel3](panel3/panel.design.json)         |     57 |   44 |       31 |   738 |    1,299 |            2 → 22 |    [170.945](panel3/result.json) |       209.25 |         1,126,812 |    [256.41](panel3/replay.json) |       1,126,776 |
| [capture24](capture24/capture.design.json) |     49 |   69 |        — | 1,045 |    1,776 |            2 → 22 | [131.792](capture24/result.json) |       174.87 |         1,120,248 | [129.46](capture24/replay.json) |       1,119,904 |
| [capture32](capture32/capture.design.json) |     65 |   92 |        — | 1,397 |    2,362 |            2 → 22 | [401.592](capture32/result.json) |       471.87 |         1,343,108 | [335.96](capture32/replay.json) |       1,255,232 |
| [capture34](capture34/capture.design.json) |     69 |   98 |        — | 1,489 |    2,514 |            2 → 23 | [207.141](capture34/result.json) |       260.35 |         1,396,592 | [320.99](capture34/replay.json) |       1,323,080 |
| [edge34](edge34/edge_capture.design.json)  |     71 |  100 |        — | 1,526 |    2,568 |            2 → 23 |    [170.750](edge34/result.json) |       212.79 |         1,353,144 |    [224.48](edge34/replay.json) |       1,347,016 |

核验计时从点击验证到工作台显示 `PROVED`。全流程还包括临时目录准备、安装、重启、草稿取消、保存、下载、切换历史和清理。冷重放在空目录执行。峰值取自 WSL 的 `/usr/bin/time -f '%e %M'`，记录单个进程最大的常驻内存，不累加并行进程，也不含 Windows 客户端。

五层图稿 `panel W=3` 保存两版后，附件 ID 和画面都变了，电气图稿保持不变。下载件中的五份输入摘要、完整图稿和四组证明与 [DSH 下载件](../dsh-native/panel3/panel.design.json)一致。两端分别绑定笔记的第二版附件和工程 r1。

`capture W=24` 有 192 个组合逻辑门，四组目标数为 16、13、14、16，公理列表均为空。同一份图稿的[两端证书](../dsh-native/capture24/capture.design.json)使用相同的四份输入和证明。为检查回读能否识别画错的位号，测试将内存中两份旋转版 SVG 的 U1 一起改为 U0，未触碰笔记附件。两份内容仍然相同，测试与工程重新生成的 SVG 比较后拒绝了错误结果。

早期的 24 位下载件首次冷重放时收到 `SIGTERM`，没有生成回执。该次中断未计入通过记录。

[32 位工作台截图](capture32/verified.png)显示了第二版附件的验证结果。工作台使用 65 个状态位，四组证明共 59 项，公理列表均为空。切换到分组检查寄存器后，两端都重新生成了证书。图稿、四份输入及证明与 [DSH 下载件](../dsh-native/capture32/capture.design.json)和[浏览器下载件](../design/capture32-indexed.design.json)相同，保存对象各自绑定。

在 [32 位读回复测](capture32/preview.json)中，测试先关闭 Lean，再从新笔记库重开图稿。位号在旋转后曾落到画布下沿。用编辑器的“缩小”按钮调整一次后，U1、型号和封装距边缘至少 39 像素，两个标注至少高 17 像素。完整流程用时 50.84 秒。两版重绘的 SVG 摘要分别与正式核验时的对应版本一致。

[34 位图稿](capture34/capture.design.json)使用 98 片封装。证明开启与关闭时分别建立临时笔记库。每次都将 U1 旋转后另存，首版与旋转版的 SVG 重建结果分别通过比对。实际核验的图稿、输入摘要和四组证明均与 [DSH 下载件](../dsh-native/capture34/capture.design.json)一致。

100 片图稿 `edge_capture` 的首次启动遇到 WSL 进程通信超时。换用新临时目录后，工作台完成了重启、回读和旋转保存。首次正式核验期间，主机一分钟平均负载一度超过 100，面板返回 `LIMIT`，没有生成证书。该次桌面流程用时 426.71 秒。退出后已核对 Windows 临时副本和 WSL 工作目录均已清理。这两次尝试未计入通过记录。

[新模板复测](edge34/verified.png)从另一份临时笔记库重新导入，工作台显示 `PROVED`。实际[下载件](edge34/edge_capture.design.json)绑定第二版附件。图稿、四份输入摘要和四组共 59 项证明与 [DSH](../dsh-native/edge34/edge_capture.design.json)及[浏览器](../design/edge34-indexed.design.json)一致，公理列表均为空。本轮[冷重放](edge34/replay.json)的耗时与峰值见表。

早期一份下载件在高负载下三次冷重放超时，分别用时 601.86、599.99 和 603.10 秒，均返回 `UNKNOWN`。此后在两个逻辑处理器上单独重放这份下载件，224.48 秒后返回 `PROVED`。每次均从空目录开始，核验时限均为 600 秒。全流程计时还包括进程启动和清理。

### 关闭 Lean 的 34 位读回

这些测试使用双方原始插件和不同的临时工程。DSH 从配对工程回读 IR，渲染并下载 SVG。思源保存、重启并回读首版，再旋转 U1 保存第二版。两端的 IR 摘要一致，DSH 可见预览和下载件与思源首版重绘的 SVG 逐字节相同。两端都能用滚轮放大并点选 U1。思源还对旋转版做了位号改错测试。

| 图稿           | 状态位 | 器件 |  连线 | 文字元素 |                思源全流程（秒） |                                    DSH 全流程（秒） |                         U1 放大后高度（思源 / DSH，px） |
| -------------- | -----: | ---: | ----: | -------: | ------------------------------: | --------------------------------------------------: | ------------------------------------------------------: |
| `capture`      |     69 |   98 | 1,489 |    2,514 | [50.21](capture34/preview.json) | [85.50](../dsh-native/capture34/no-lean/smoke.json) | 23 / [22](../dsh-native/capture34/no-lean/preview.json) |
| `edge_capture` |     71 |  100 | 1,526 |    2,568 |    [49.56](edge34/preview.json) |    [73.89](../dsh-native/edge34/no-lean/smoke.json) |    23 / [25](../dsh-native/edge34/no-lean/preview.json) |

表中位号高度取自点选前。放大到这个尺寸后，首片器件的型号或旋转后的位号有时会移出画布。在 100 片图稿上，两端各点一次编辑器的“缩小”按钮，检查封装、位号、型号的边框都在画布内。[思源旋转后的画面](edge34/preview.png)中，两个标注至少高 16 像素，距画布边缘至少 6 像素。[DSH 点选后的画面](../dsh-native/edge34/no-lean/zoomed.png)中，对应值为 18 和 41 像素。两次 DSH 测试都先下载 SVG，再打开画布。两份下载件逐字节相同。

### 在 100 片图稿中按位号定位

另开临时笔记库，关闭 Lean，保存并重启，再把 U1 旋转 90°。最初在 Windows 上复验时，窄工具栏裁掉了“定位”按钮的一部分。编辑器将视图控件放在同一组，空间不足时整组换行。复测逐个检查输入框和四个按钮，确认无需横向滚动即可完整显示。

输入 `U100` 并按回车，[定位到最后一片](edge34/locate/located.png)。位号和型号至少高 44 像素，含标注的封装距画布边缘至少 52 像素。输入 `U1`，点击“定位”返回旋转后的首片，对应数值为 34 和 38 像素。两次均无需再缩小。点击“适应”后，视图范围和 SVG 内容恢复到定位前的状态。重新读取附件，工程与图稿未变。[关闭 Lean 的复测](edge34/locate/preview.json)用时 44.20 秒。[DSH 的临时客户端对照](../dsh-native/README.md#按位号定位的客户端对照)使用同一电路。

### 关闭 Lean 的大图读回

两端的发行版客户端各自在临时工作区重启并回读同一份图稿。思源首版重绘的 SVG 与 DSH 下载件逐字节一致。表中最后两列按思源、DSH 的顺序记录像素值。高度取位号和型号中较小者，边距取这两处标注和封装距画布四边的最小值。

| 图稿      | 状态位 | 器件 |  连线 | 文字元素 |                思源全流程（秒） |                                    DSH 全流程（秒） |                                                标注高度 | 最小边距 |
| --------- | -----: | ---: | ----: | -------: | ------------------------------: | --------------------------------------------------: | ------------------------------------------------------: | -------: |
| capture16 |     33 |   47 |   709 |    1,212 | [30.86](capture16/preview.json) | [57.69](../dsh-native/capture16/no-lean/smoke.json) | 18 / [21](../dsh-native/capture16/no-lean/preview.json) |   5 / 10 |
| tower8    |     32 |   24 |   388 |      717 |    [34.38](tower8/preview.json) |    [57.20](../dsh-native/tower8/no-lean/smoke.json) |    18 / [21](../dsh-native/tower8/no-lean/preview.json) |  42 / 36 |
| panel12   |    129 |   98 | 1,656 |    2,892 |  [111.65](panel12/preview.json) |   [75.22](../dsh-native/panel12/no-lean/smoke.json) |   14 / [17](../dsh-native/panel12/no-lean/preview.json) |  53 / 47 |
| tower33   |    132 |   99 | 1,638 |    2,942 |   [48.94](tower33/preview.json) |   [74.57](../dsh-native/tower33/no-lean/smoke.json) |   22 / [18](../dsh-native/tower33/no-lean/preview.json) |  30 / 39 |
| rack16    |    128 |   96 | 1,620 |    2,837 |    [43.01](rack16/preview.json) |    [69.47](../dsh-native/rack16/no-lean/smoke.json) |    18 / [21](../dsh-native/rack16/no-lean/preview.json) |   3 / 16 |
| toggle128 |    128 |   96 | 1,396 |    2,949 | [42.08](toggle128/preview.json) | [79.86](../dsh-native/toggle128/no-lean/smoke.json) | 14 / [17](../dsh-native/toggle128/no-lean/preview.json) |  58 / 51 |
| duo64     |    128 |   96 | 1,524 |    2,885 |     [40.51](duo64/preview.json) |     [62.50](../dsh-native/duo64/no-lean/smoke.json) |     14 / [17](../dsh-native/duo64/no-lean/preview.json) |  53 / 38 |

五层 `panel W=12` 图稿有 31 条实例路径。用滚轮放大并点选 U1 后，[思源旋转版](panel12/preview.png)需缩小两次才能同时看清封装、位号和型号。[DSH 原图](../dsh-native/panel12/no-lean/zoomed.png)缩小一次即可。思源保存前后各检查 1,656 条连线，未发现重叠或异网接触。将两份旋转版 SVG 中的 U1 同时改为 U0，重新渲染工程后仍能发现这个错误。

[思源的 rack W=16 旋转版](rack16/preview.png)在缩小一次后，U1 和 SN74HC74N 仍完整可见，边距只有 3 像素。表中数值只覆盖测试窗口尺寸下的第一片器件。

单模块 `toggle W=128` 和两级串联的 `duo W=64` 均需 96 片封装，后者多 128 条连线。两份图稿在思源中还做了位号定位。直接输入 U96 时，位号和型号至少高 44 像素，最小边距 52 像素。回到旋转后的 U1 时，对应值为 35 和 41 像素。都无需额外缩小。

## 离线旋转检查

[布线回归](../../../../tests/render/rotated-routes.test.js)对 19 张图稿分别测了四种整体朝向、四种交替朝向和仅旋转 U1 的情况。逐一统计这 171 组画面，共核对 77,769 个标注框和 190,710 条走线。另取两位 `tower` 的六片器件逐片独立旋转，穷举全部 4,096 种组合。扩展套件 28 项全部通过，测试用时 396.26 秒，含启动共 402.58 秒。

| 图稿           | 位宽                 |
| -------------- | -------------------- |
| `capture`      | 16、24、32、34       |
| `edge_capture` | 34                   |
| `toggle`       | 128                  |
| `duo`          | 64                   |
| `tower`        | 2、8、16、24、32、33 |
| `rack`         | 4、8、12、16         |
| `panel`        | 3、12                |

测试逐线检查引脚出线方向、手工折点顺序、异网重叠、端点接触和穿入封装，允许两条直线在中段无节点交叉。还检查标注包围盒是否碰到导线、引脚、封装或其他标注。上述穷举在本地渲染器上执行。Windows 笔记交互只旋转 U1。

另对没有寄存器的三张图稿做了复测。三片 SN74HC00N 组成的全加器在全部 64 种朝向组合下都保留接点和折点，导线及标注检查通过。ADS8681W 和单片 SN74HC00N 上的无折点回接线随器件旋转，每条线始终只有两次转弯。横向长度为 122 个画布单位，纵向为 166 个。此前若把回接线也引回器件旋转前的行，ADS8681W 上的同一条线会绕行到 969 个单位。

## 复验

从仓库根目录执行。离线验收需要 Vite+ 和 Lean 4.8.0。

```sh
vp exec node --test tests/hdl/siyuan-desktop.test.js tests/hdl/dsh-desktop.test.js
SCHEMATIC_TEST_ROTATIONS=1 vp exec node --test tests/render/rotated-routes.test.js
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/siyuan-native/tower.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/siyuan-native/capture16/capture.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/siyuan-native/tower8/tower.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/siyuan-native/tower16/tower.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/siyuan-native/panel3/panel.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/siyuan-native/capture24/capture.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/siyuan-native/capture32/capture.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/siyuan-native/capture34/capture.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/siyuan-native/edge34/edge_capture.design.json
```

原生桌面复验还需 WSL 与 Windows 双向回环、Windows Node、robocopy、x86_64 MinGW-w64、Python 3、tar、unzip、socat、iproute2 及创建临时命名空间的权限。使用本机已安装且与预检一致的 Store 包和同版本 Linux 发行包，确保回环端口 6806、38175 和 47831 可用。每次使用新的输出目录。

```sh
vp exec node plugins/siyuan/build.mjs
export SIYUAN_STORE_DIR='/mnt/c/path/to/SiYuan_3.9.1.0'
export SCHEMATIC_WINDOWS_NODE='/mnt/c/path/to/node.exe'
export SIYUAN_ARCHIVE='/path/to/siyuan-3.9.1-linux.tar.gz'
python3 scripts/siyuan-native.py "$SIYUAN_STORE_DIR"
SCHEMATIC_LEAN='' vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-native-preview --native
vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-native --native
vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-native-capture16 --native capture16
vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-native-tower8 --native W=8
vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-native-tower16 --native W=16
vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-native-panel3 --native panel3
vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-native-capture24 --native capture24
vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-native-capture32 --native capture32
vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-native-capture34 --native capture34
vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-native-edge34 --native edge34
SCHEMATIC_LEAN='' vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-native-preview16 --native W=16
SCHEMATIC_LEAN='' vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-preview-capture32 --native capture32
SCHEMATIC_LEAN='' vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-preview-capture34 --native capture34
SCHEMATIC_LEAN='' vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-preview-edge34 --native edge34
SCHEMATIC_LEAN='' vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-preview-capture16 --native capture16
SCHEMATIC_LEAN='' vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-preview-tower8 --native W=8
SCHEMATIC_LEAN='' vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-preview-panel12 --native panel12
SCHEMATIC_LEAN='' vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-preview-tower33 --native W=33
SCHEMATIC_LEAN='' vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-preview-rack16 --native rack16
SCHEMATIC_LEAN='' vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-preview-toggle128 --native toggle128
SCHEMATIC_LEAN='' vp exec node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-preview-duo64 --native duo64
```
