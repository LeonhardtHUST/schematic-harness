# DSH 原生 Windows 私有桌面联调

Windows 10.0.26300 上的 DSH 0.2.2-rc.5 使用 Electron 44.7.0。工作台运行于真实 Windows 进程，Lean 4.8.0 和本地服务运行在 WSL。[测试用例](../../../../scripts/desktop-design.mjs)列出了每份图稿的顶层、参数和源码拼接顺序。

## 启动与隔离

[只读预检](preflight.json)核对了安装目录中的 `DeepSeek Harness.exe` 和 `resources/app.asar`。两份文件的 SHA-256 均与先前的发行版记录相同。安装目录的 `app-update.yml` 声明了 `generic` 更新提供方和 `nightly` 渠道。预检只记录设置和文件摘要，不访问更新服务器。临时副本排除了更新配置、`elevate.exe` 和卸载器。此处没有验证系统默认启动、原地升级或回滚。

[Win32 启动器](../../../../scripts/native-desktop.c)先创建私有桌面，核对它与当前输入桌面不同。它用 `STARTUPINFO.lpDesktop` 指定窗口归属，挂起创建进程，放入独立 Job 后才恢复执行。枚举到该进程的 Chromium 窗口、且再次确认桌面隔离后，[测试驱动](../../../../scripts/dsh-native.mjs)才连接该副本在本机随机端口上的调试接口。脚本从不激活测试桌面。测试结束时只终止自己的 Job，核对活动进程归零，再关闭桌面并删除临时副本。

测试期间，启动器每隔约 100 毫秒检查一次输入桌面，无法确认隔离就终止测试进程组。夹具拦截系统通知、全局快捷键、最近打开的文件、开机启动和外部程序调用。重启测试覆盖强制退出后的数据恢复，未测试菜单退出。

回执中的 `node` 是 Windows 测试驱动使用的 Node 版本。两位图稿使用 26.15.1，其余正式复测使用 26.13.1。DSH 发行版、Electron 版本、插件归档和客户端摘要均相同。正式证明均从原插件提交。回执中的 `client` 只覆盖插件内置的 `dist/client.js`，不覆盖 WSL 端从本库运行的服务。下文的排版和位号定位对照另用临时副本，均关闭 Lean。

[回执](desktop.json)中的发行版主程序、`app.asar`、下游插件归档和客户端均与 [Wine 记录](../dsh-release/desktop.json)的 SHA-256 一致。安装目录仅供读取。临时副本使用[启动夹具](../../../../scripts/dsh-native-entry.mjs)，将应用路径指向复制的原始归档，再加载其中的主入口。夹具拦截 `dsh:` 注册，重定向用户目录和下载目录，限制 Electron 网络请求。临时环境还关闭遥测，使用本机代理限制外部访问。它没有独立的系统注册表或网络命名空间。

[桌面脚本](../../../../scripts/dsh-desktop.mjs)没有默认启动模式。缺少模式、缺少 `SCHEMATIC_NATIVE_MODULES` 或 Windows 控制器收不到私有桌面启动器时，后台测试会直接停止。Wine 路径另行检查独立 Xvfb 和回环网络。旧的独立 Electron 开发入口只能显式启用，因启动后才隐藏窗口，不能用于后台联调。

## 离线安装

两位图稿的早期验收把插件包和生产依赖直接解包到临时 profile。本轮让发行版自己的桌面宿主执行 `plugin --profile desktop add`。启动前的 profile 只声明两个内置组件，插件目录为空。启动夹具在同一个私有桌面和 Job 内运行安装器，禁用安装脚本并让 pnpm 离线运行。依赖 `ajv` 和 `yaml` 链接到临时目录中按锁文件准备的副本。安装后检查 profile 的插件清单和已装客户端摘要，并核对 pnpm 新生成的锁文件中的归档 SHA-512 和两个本地依赖路径。重启沿用同一份 profile，不重复安装。

[十六位多层图稿的复测](tower16/smoke.json)用时 77.79 秒。宿主通过离线 CLI 安装插件，重启后分别打开两张图稿，拒绝把 `W=16` 用于 `W=1` 的工程。该次关闭 Lean，仅检查安装和工作台。登录提示在测试桌面内跳过，未配置模型。测试未覆盖无夹具的默认启动、CLI 在线安装、系统安装器、协议注册和自动更新。

一次 24 位排版对照在配对前就耗尽了[连接码的两分钟有效期](../../../../apps/server/index.js)。等待第二个工作区显示工程名时触发超时，测试进程和临时副本均已清理。现在 Windows 驱动等两个会话都已就绪，才向临时服务申请两份测试图稿各自的一次性连接码。服务时限保持不变，连接码不写入回执。

## 十六位单模块图稿与运行中取消

[工作台回执](capture16/desktop.json)对应 `capture W=16`，包含 33 个状态位、128 个组合逻辑门和 47 片器件。宿主、插件和客户端与两位图稿相同。在验证双会话隔离和错误图稿拒绝后，工作台两次启动证明，第一次点击取消，第二次编辑参数。

[观察脚本](../../../../scripts/desktop-proof-audit.mjs)只跟踪本次服务自己的子进程，等 Lean 已开始编译才触发操作。[取消记录](capture16/cancellation.json)中两次 HTTP 请求均已断开。服务写入取消标记时，Lean 正编译 `Lowering.lean`，两个并发名额中仍有一个被占用。当前模块结束后，Lean 和运行器均已退出，两个临时目录都已删除。再次尝试并发提交时，两个名额均可用。取消按模块生效，不能中断正在编译的单个模块。

工作台第三次提交 r1，面板显示 `PROVED`。下载的[证书](capture16/capture.design.json)绑定四份输入和工程 r1。四组共用同一份模块清单，各有 16、13、14、16 个目标，公理列表均为空。输入摘要和四组证明均与[浏览器工作台下载件](../design/capture16-indexed.design.json)相同。修改参数后旧证明消失。把工程保存为 r2 后再次提交 r1，收到 HTTP 409。两个私有桌面进程组均已退出，临时副本已清理。下载件经 Lean 4.8.0 [独立重放](capture16/replay.json)返回 `PROVED`。

[预览记录](capture16/preview.json)中的 SVG 含 1,212 个文字元素，下载件与思源重绘的首版 SVG 逐字节相同。用滚轮把 U1 位号从 1 像素放大到 22 像素，再点击选中。封装、位号和型号距画布边缘至少 10 像素。

## 多层图稿的复验

从 Windows 工作台重新提交 [tower W=8](tower8/desktop.json)。与已包含 `ParseStep.lean` 的上一轮相比，五份输入、原理图和证明目标完全相同，模块清单中只更新了 `ArtifactLayout.lean` 和 `NestedSyntax.lean`。新版[证书](tower8/tower.design.json)绑定新工程 r1，模块清单与[思源](../siyuan-native/tower8/tower.design.json)及[浏览器](../design/tower8-indexed.design.json)一致。四组共 63 个目标，公理列表均为空。

首次在受限环境中冷重放时，运行器启动 Lean 子进程失败，6.93 秒后返回 `UNKNOWN`。在本机 WSL 工作区使用同一下载件，从空目录[重放](tower8/replay.json)通过。表中只列成功的复验。

## 十六位多层图稿

第一次开启 Lean 复测时，插件离线安装、重启、双会话检查、取消和编辑均通过。16 个逻辑处理器上的一分钟平均负载曾高于 30。第三次提交到 601.295 秒时，最后观察到的编译产物为 `ArtifactScan.olean`，面板返回 `UNKNOWN`。这次没有可下载的证书，测试进程组和临时副本已清理。

[本轮复测](tower16/desktop.json)沿用 600 秒的核验时限。取消和编辑都发生在编译 `Lowering.lean` 时，[服务记录](tower16/cancellation.json)确认两次都清理了工作目录和运行进程。第三次提交返回 `PROVED`。实际[下载件](tower16/tower.design.json)对应 64 个状态位、48 片器件和 6 条实例路径，四组目标数为 20、13、14、16，公理列表均为空。五份输入和四组证明与[思源客户端](../siyuan-native/tower16/tower.design.json)及[浏览器工作台](../design/tower16-indexed.design.json)相同。下载后将 r1 更新至 r2，旧请求返回 HTTP 409。

## 扩展图稿

各次测试都用独立临时目录离线安装插件。工作台重启后，先核对两份工程和错误参数，再分别用取消和编辑中止运行中的 Lean。第三次提交绑定工程 r1，下载后保存为 r2，重交 r1 收到 HTTP 409。表内的核验时间只计第三次请求。全流程还包括两次启动、取消、下载和清理。冷重放从空目录重新编译下载件。

| 图稿                                | 状态位 | 器件 | 实例路径 |                             核验（秒） | 全流程（秒） | 全流程峰值（KiB） |                    冷重放（秒） | 重放峰值（KiB） |
| ----------------------------------- | -----: | ---: | -------: | -------------------------------------: | -----------: | ----------------: | ------------------------------: | --------------: |
| [capture16](capture16/desktop.json) |     33 |   47 |        — | [175.532](capture16/cancellation.json) |       238.97 |         1,074,780 | [118.03](capture16/replay.json) |       1,074,896 |
| [tower8](tower8/desktop.json)       |     32 |   24 |        6 |    [161.190](tower8/cancellation.json) |       222.52 |         1,017,984 |    [140.65](tower8/replay.json) |       1,018,700 |
| [tower16](tower16/desktop.json)     |     64 |   48 |        6 |   [153.482](tower16/cancellation.json) |       217.99 |         1,151,260 |   [243.38](tower16/replay.json) |       1,145,248 |
| [panel3](panel3/desktop.json)       |     57 |   44 |       31 |    [161.741](panel3/cancellation.json) |       227.83 |         1,127,980 |    [321.54](panel3/replay.json) |       1,126,976 |
| [capture24](capture24/desktop.json) |     49 |   69 |        — | [153.140](capture24/cancellation.json) |       216.09 |         1,120,124 | [124.96](capture24/replay.json) |       1,119,724 |
| [capture32](capture32/desktop.json) |     65 |   92 |        — | [300.252](capture32/cancellation.json) |       414.73 |         1,347,156 | [487.85](capture32/replay.json) |       1,343,192 |
| [capture34](capture34/desktop.json) |     69 |   98 |        — | [225.132](capture34/cancellation.json) |       316.00 |         1,396,584 | [341.30](capture34/replay.json) |       1,329,164 |
| [edge34](edge34/desktop.json)       |     71 |  100 |        — |    [448.193](edge34/cancellation.json) |       565.61 |         1,352,392 |    [196.41](edge34/replay.json) |       1,328,300 |

峰值取自 WSL 的 `/usr/bin/time -f '%e %M'`。常驻内存按单个进程的最大值计，不累加并行进程，也不含 Windows 客户端。耗时受同机其他任务影响。

五层图稿 [panel W=3](panel3/panel.design.json) 的顶层、参数、原理图、输入摘要和四组证明都与[浏览器工作台](../design/panel3-indexed.design.json)一致。四组各有 20、13、14、16 个目标，公理列表均为空。

[capture W=24](capture24/capture.design.json)使用 192 个组合逻辑门。四份输入、图稿和四组证明与[浏览器工作台](../design/capture24-indexed.design.json)及[思源](../siyuan-native/capture24/capture.design.json)一致。各组有 16、13、14、16 个目标，均无公理依赖。

[capture W=32](capture32/capture.design.json) 有 65 个状态位，刚好超过直接检查 64 位寄存器的上限。新版用 `ArtifactBanks.lean` 分组检查。两个 Windows 客户端重新打开各自的工作台完成证明和下载。与切换前相比，四份输入和原理图相同，工程绑定和模块清单均已更新。新下载件的四组证明与[浏览器](../design/capture32-indexed.design.json)和[思源](../siyuan-native/capture32/capture.design.json)一致，两份桌面下载件分别在空目录重放通过。

同为 34 位，[capture](capture34/capture.design.json) 对应 69 个状态位和 98 片封装。[edge_capture](edge34/edge_capture.design.json) 增加了 `changed` 和 `previous` 两个寄存器，正好用满 100 片封装。[原文](../design/edge.sv)的输入范围为 `[2:HI]`，此时 `HI=35`，内部寄存器范围为 `[37:4]`。两个图稿都从工程面板完成核验。各自打开和关闭 Lean 时，下载的 SVG 字节一致。

[100 片图稿的下载件](edge34/edge_capture.design.json)绑定工程 r1。图稿、输入摘要和四组共 59 项证明与[思源](../siyuan-native/edge34/edge_capture.design.json)和[浏览器](../design/edge34-indexed.design.json)一致。本轮[冷重放](edge34/replay.json)的耗时与峰值见表。

早期使用新版 `ArtifactTemporal.lean` 的一次试验在单个逻辑处理器上冷重放，触及 600 秒时限，全流程 600.46 秒，返回 `UNKNOWN`。改用两个逻辑处理器单独重放该次下载件，196.41 秒后返回 `PROVED`。两次核验的时限相同。

## 原包预览与排版对照

在 Windows 工作台中配对并读取工程后，测试驱动从可见文本框取出 IR，点击渲染，通过下载按钮获取 SVG，再核对已解码的预览图片。测试要求下载件和屏幕预览的 SVG 字节一致，逐项核对器件标识和位号，并比对 IR 摘要。Lean 证书绑定电路和工程修订，标注位置需要单独检查。

原包 `0.1.0` 自带较早的排版代码。[capture24 原包预览](capture24/preview.json)含 69 片器件、1,776 个文字元素，缩略图为 405 × 27 像素。`data_10` 标注中心位于 (23340, 344)，字号 14，文字包围盒与接点相交。本库渲染时将它移到 (23294, 326)，字号 10。除这三个属性外，两份 SVG 逐字节相同。

为复验差异，另开私有桌面并关闭 Lean。安装流程仍然核对原始归档和客户端摘要。第一次退出后，脚本确认插件路径在本次临时目录内，替换服务端渲染器用到的 `branches.js`、`draw.js`、`labels.js` 和 `model.js`。其中 `draw.js` 依赖 `model.js` 中的可见引脚判断。运行结束后删除副本。此操作不更新已安装的 DSH 或下游仓库，原客户端中打包的编辑器也未更换。

[capture24 对照](capture24/layout/smoke.json)用时 54.76 秒。[文件清单](capture24/layout/renderer.json)记录了临时替换的源码摘要。[下载回执](capture24/layout/preview.json)中的 SVG 摘要与本库用同一 IR 生成的结果相同。用滚轮把 U1 从 2 像素放大到 23 像素后，点选第一片器件。封装、位号和型号距画布边缘至少 20 像素，两个标注至少高 22 像素。关闭画布后，文本框里的 IR 未变。

[capture32 原包预览](capture32/preview.json)含 92 片器件和 2,362 个文字元素。缩略图为 405 × 25 像素，需打开画布放大才能看清。[实际点选 U1 的画面](capture32/zoomed.png)中，位号已从 2 像素放大到 23 像素。原包中 `$nc_U89_10` 和 `$nc_U89_12` 的标注框碰到封装和接点。与本库相比，只有这两处标注的中心和字号不同。

[capture32 对照](capture32/layout/smoke.json)用时 66.97 秒。按[同一份文件清单](capture32/layout/renderer.json)替换临时副本后，[重新下载的 SVG 摘要](capture32/layout/preview.json)与本库一致。点选 U1 后，封装、位号和型号距画布边缘至少 21 像素，两个标注至少高 22 像素。回归测试逐项核对两组原包下载件和对照结果中的三处差异，要求其余内容逐字节相同。原包的标注冲突仍需下游更新排版模块和客户端。

将可见引脚判断移到 `model.js` 后，两个临时副本都重新做了对照。下表列出文件的 SHA-256 前缀。两张图的 SVG 分别与改动前的对照下载件逐字节一致。这两张图只含数字封装，比较器供电脚的显示需单独检查。

| 图稿        | 前次 `draw.js` | 本次 `draw.js` | 前次 `model.js` | 本次 `model.js` | 两次下载的 SVG     |
| ----------- | -------------- | -------------- | --------------- | --------------- | ------------------ |
| `capture24` | `e5d72d2c`     | `29897214`     | `edf90ac5`      | `508bf396`      | `b4c898575700717a` |
| `capture32` | `9931cb51`     | `29897214`     | `edf90ac5`      | `508bf396`      | `b8126e13e7287ad1` |

[34 位读回](../siyuan-native/README.md#关闭-lean-的-34-位读回)和[大图读回](../siyuan-native/README.md#关闭-lean-的大图读回)单独使用未经替换的发行插件，关闭 Lean 后核对实际显示和下载，结果与正式证明分开记录。

## 按位号定位的客户端对照

发行插件 `0.1.0` 没有按位号定位的控件。为单独验证这项改动，先从原归档重建客户端，要求产物逐字节等于发行包中的 `dist/client.js`。然后只将临时源码中的 `editor/index.js` 换成本库版本，再构建一次。[构建清单](edge34/locate/client.json)记录了归档、原客户端、候选客户端和替换源码的摘要。服务端和打包的绘图代码均沿用原包。

[后台实测](edge34/locate/smoke.json)用时 62.34 秒。关闭 Lean，在私有桌面中安装并运行原包，退出后只在临时配置目录替换客户端，再次打开工程。输入框和四个按钮无需横向滚动即可操作。按回车[定位到 U100](edge34/locate/located.png)，再点击“定位”返回 U1。两次都能看到完整封装，位号和型号至少高 36 像素，距画布边缘至少 41 像素。点击“适应”恢复原视图，关闭画布后 IR 未变。[对照结果](edge34/locate/preview.json)中的 IR 和下载的 SVG 与[原包](edge34/no-lean/preview.json)一致。测试退出后已删除副本。

## 两位图稿

另一次在主机高负载下复测 `W=2` 时，四组分别编译，超过了下游插件客户端的 890 秒请求时限。该次复测失败，未归入通过记录。下列两位图稿结果来自此前完成的独立验收。

1. 确认宿主加载下游插件，终止试验进程组，在同一临时 profile 中重启。两个工作区各建立一个会话，分别配对 `W=2` 与 `W=1` 图稿。在后一张图提交 `W=2` 时，工作台拒绝证明。
2. 回到第一张图，取消核验。服务记录到[一次连接断开](cancellation.json)，当时正在执行的 Lean 分组仍可能继续运行。重新提交 r1，服务用时 246.087 秒，面板显示 `PROVED`。点击下载得到[第三版证书](tower.design.json)，四组各有 20、13、14、16 个目标，公理列表均为空。各组包含共享定理。
3. 修改参数再改回，旧证明保持隐藏。服务将图稿保存为 r2，面板再次提交 r1 收到 HTTP 409。切换会话后清空原图稿视图。
4. 与 [Wine 下载件](../dsh-release/tower.design.json)比较，只有绑定的测试工程 ID 不同。五份输入和四套证明也与[思源 Linux 下载件](../siyuan-release/tower.design.json)一致。在新目录中用 Lean 4.8.0 [独立重放](replay.json)，用时 227.332 秒，结果为 `PROVED`。绑定和四组目标与证书相同。离线重放无法判断服务上的图稿是否已更新。

首次试跑时，工作区名称已显示，但宿主尚未创建会话。完整流程给每个工作区留出启动时间，随后把固定等待改为核实临时 profile 中相应的会话目录。又用新副本[复测](smoke.json)了重启、双会话、参数分歧和清理。此轮关闭 Lean，不计入证明次数。归档只保存测试结果，排除凭据、调试端口、个人路径和 Windows 下载来源标记。

## 复验

在仓库根目录运行。首条检查归档记录和取消行为。第二条在 Linux 上直接跟踪 Lean 进程，其余命令独立重放下载证书。

```sh
vp exec node --test tests/hdl/dsh-desktop.test.js tests/hdl/siyuan-desktop.test.js tests/hdl/design-cancel.test.js
SCHEMATIC_TEST_PROOF=1 vp exec node --test tests/hdl/design-cancel.test.js
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/dsh-native/tower.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/dsh-native/capture16/capture.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/dsh-native/tower8/tower.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/dsh-native/tower16/tower.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/dsh-native/panel3/panel.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/dsh-native/capture24/capture.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/dsh-native/capture32/capture.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/dsh-native/capture34/capture.design.json
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/dsh-native/edge34/edge_capture.design.json
```

原生复验需要 WSL 与 Windows 互操作、x86_64 MinGW-w64、Windows Node 及系统自带的 robocopy 和 tar。下游包与 DSH 版本须匹配上文记录。预先缓存锁文件中的依赖，在 WSL 提供 Windows 侧 `node.exe` 和 DSH 安装目录中 `resources` 的挂载路径。测试占用本机回环端口 47831，输出目录须为新目录。

```sh
export SCHEMATIC_WINDOWS_NODE='/mnt/c/path/to/node.exe'
export SCHEMATIC_DSH_RESOURCES='/mnt/c/path/to/DeepSeek Harness/resources'
vp exec node scripts/dsh-native-preflight.mjs "$SCHEMATIC_DSH_RESOURCES"
archive="$PWD/dist/dsh-electronic-schematic-0.1.0.tgz"
stage="$(mktemp -d /tmp/dsh-native-XXXXXXXX)"
mkdir -p "$stage/deps" "$stage/mods/node_modules"
tar xzf "$archive" --strip-components=1 -C "$stage/deps"
cp ../dsh-electronic-schematic/pnpm-lock.yaml "$stage/deps/"
(cd "$stage/deps" && vp install --prod --frozen-lockfile --offline --ignore-scripts)
(cd "$stage/deps/node_modules" && cp -rL ajv yaml .pnpm/node_modules/* "$stage/mods/node_modules/")
export SCHEMATIC_NATIVE_MODULES="$stage/mods.tgz"
tar czf "$SCHEMATIC_NATIVE_MODULES" -C "$stage/mods" node_modules
vp exec node scripts/dsh-desktop.mjs ./dist/dsh-native "$archive" --native
vp exec node scripts/dsh-desktop.mjs ./dist/dsh-native-capture "$archive" --native capture16
vp exec node scripts/dsh-desktop.mjs ./dist/dsh-native-tower8 "$archive" --native W=8
vp exec node scripts/dsh-desktop.mjs ./dist/dsh-native-tower16 "$archive" --native W=16
vp exec node scripts/dsh-desktop.mjs ./dist/dsh-native-panel3 "$archive" --native panel3
vp exec node scripts/dsh-desktop.mjs ./dist/dsh-native-capture24 "$archive" --native capture24
vp exec node scripts/dsh-desktop.mjs ./dist/dsh-native-capture32 "$archive" --native capture32
vp exec node scripts/dsh-desktop.mjs ./dist/dsh-native-capture34 "$archive" --native capture34
vp exec node scripts/dsh-desktop.mjs ./dist/dsh-native-edge34 "$archive" --native edge34
SCHEMATIC_LEAN='' vp exec node scripts/dsh-desktop.mjs ./dist/dsh-native-smoke "$archive" --native W=16
SCHEMATIC_LEAN='' vp exec node scripts/dsh-desktop.mjs ./dist/dsh-preview-capture34 "$archive" --native capture34
SCHEMATIC_LEAN='' vp exec node scripts/dsh-desktop.mjs ./dist/dsh-preview-edge34 "$archive" --native edge34
SCHEMATIC_LEAN='' vp exec node scripts/dsh-desktop.mjs ./dist/dsh-preview-capture16 "$archive" --native capture16
SCHEMATIC_LEAN='' vp exec node scripts/dsh-desktop.mjs ./dist/dsh-preview-tower8 "$archive" --native W=8
SCHEMATIC_LEAN='' vp exec node scripts/dsh-desktop.mjs ./dist/dsh-preview-panel12 "$archive" --native panel12
SCHEMATIC_LEAN='' vp exec node scripts/dsh-desktop.mjs ./dist/dsh-preview-tower33 "$archive" --native W=33
SCHEMATIC_LEAN='' vp exec node scripts/dsh-desktop.mjs ./dist/dsh-preview-rack16 "$archive" --native rack16
SCHEMATIC_LEAN='' vp exec node scripts/dsh-desktop.mjs ./dist/dsh-preview-toggle128 "$archive" --native toggle128
SCHEMATIC_LEAN='' vp exec node scripts/dsh-desktop.mjs ./dist/dsh-preview-duo64 "$archive" --native duo64
```

将 `SCHEMATIC_LEAN` 设为空字符串会跳过证明。使用 `--native` 才会启用私有桌面启动器。排版和定位对照都要另用新目录，关闭 Lean。定位对照还需要用本库的 Vite+ 从受信任归档重建客户端。

```sh
SCHEMATIC_LEAN='' vp exec node scripts/dsh-desktop.mjs ./dist/dsh-layout-capture24 "$archive" --native capture24 --compare-layout
SCHEMATIC_LEAN='' vp exec node scripts/dsh-desktop.mjs ./dist/dsh-layout-capture32 "$archive" --native capture32 --compare-layout
SCHEMATIC_LEAN='' vp exec node scripts/dsh-desktop.mjs ./dist/dsh-locate-edge34 "$archive" --native edge34 --compare-editor
```

测试结束后可删除自行准备的 `$stage`。
