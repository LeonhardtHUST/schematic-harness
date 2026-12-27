# Windows Electron 桌面联调

[测试记录](windows.json)来自 Windows 10.0.26300、Node 26.15.1 和 Electron 40.0.0。Windows 进程创建独立的 `BrowserWindow`，直接打开 WSL 回环地址上的工作台。窗口使用临时用户目录和离屏绘制，截图来自 Electron 的 `capturePage`。工作台、内存工程库和 Lean 4.8.0 服务运行在 WSL。此次使用专用的 Electron 测试程序，没有启动思源或 DSH 的桌面发行版。

| 输入                                                 | 工作台实测                                                                                              | 下载与重放                                                                                                        |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| [组合逻辑 sample_enable](../frontend/user.v)         | 工程 r1 未命中归档。[预览](scalar.png)核验实际引脚表、连续赋值导出与参考                                | [标量证明](scalar.proof.json)含 `Pins.bound`，共 23 项                                                            |
| [层次组合 choose](../elaboration/choose.v)，MODE=1   | [两片芯片](choose.png)映射四个门，草稿及[保存的 r1](hierarchy.png)都通过。图稿由映射器核对              | [层次证明](hierarchy.design.json)覆盖源码和 IR，共 22 项                                                          |
| [时序层次 pipeline](../composition/pipeline.sv)，W=2 | [两片 SN74HC74N 和一片 SN74HC86N](pipeline.png)组成两级流水线。草稿及[保存的 r1](composition.png)都通过 | [组合证明](composition.design.json)含 18 项源码到时序 IR 的目标及 13 项 IR 到图稿引脚的目标，两组共享一份 IR 摘要 |

本次复测使用[加强电源检查的提取器](../../../../formal/lean/physical/PinLogic.lean)。带独立供电的芯片须在网络表中声明 GND 和 VCC，并分别连接到 7 脚、14 脚。

两个层次样例分别在导入时自动核验，保存后重新打开面板核验当前工程。修改参数后，旧证明的下载按钮均已隐藏。三份下载记录在 Linux 上经联调脚本和独立命令行分别重放。另在下载记录中改动 `MODE` 或 `W` 的参数值，工作台绑定检查均拒绝。[归档回归](../../../../tests/hdl/composition-desktop.test.js)另行复算端子表、源码、参数及候选文件摘要。

## 独立复验

在仓库根目录运行。重放已下载的文件只需要 Node 和 Lean 4.8.0。

```sh
d=docs/evidence/hdl/windows-design
node scripts/hdl-prove.mjs --check "$d/scalar.proof.json"
node scripts/hdl-design.mjs --check "$d/hierarchy.design.json"
node scripts/hdl-design.mjs --check "$d/composition.design.json"
```

## 重跑桌面流程

[联调脚本](../../../../scripts/windows-design.mjs)从 WSL 调用 Windows Node 和独立的 Electron 可执行文件。需要安装仓库锁定的 Playwright Core 依赖。先将两个环境变量改为本机的挂载路径，输出目录必须尚未创建。

```sh
SCHEMATIC_WINDOWS_NODE=/mnt/c/tools/node/node.exe \
SCHEMATIC_WINDOWS_ELECTRON=/mnt/c/tools/electron/electron.exe \
  node scripts/windows-design.mjs ./desktop-check scalar hierarchy composition
```

本轮使用 [Electron 40.0.0 Windows x64](https://github.com/electron/electron/releases/tag/v40.0.0) 独立压缩包，按同一发行版的 `SHASUMS256.txt` 核对 SHA-256 为 `6665772ce7a3cec17925f6a8fbdb5f678d758fcbe7b86dca818d12832e084771`。脚本只允许测试窗口访问本次本地服务，配对码经标准输入传递，退出时清理临时配置。
