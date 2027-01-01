# Windows DSH 桌面联调

本页保留第二版测试插件记录。现在运行脚本将生成第三版证明。另见[下游正式插件的安装与实测](../dsh-plugin/README.md)。

[原生面板截图](panel.png) 来自 DSH 桌面版 0.2.2-rc.5。独立 Electron 44.7.0 直接加载已安装的 `resources/app.asar`、配套 Host 和运行时。应用以开发模式启动，避免安装版在启动时注册系统协议。此次验收覆盖 DSH 自身的窗口、侧栏、工作区、会话和命令调用，未启动安装目录的 EXE，也未验证安装、更新或协议注册。截图归档后，面板只将标题、状态和统计行中的中点分隔符改为斜杠。

[测试插件](../../../../plugins/dsh-design/) 只在临时配置中加载，通过 `ctx.slots` 注册侧栏和主面板，经 `ctx.remote.commands` 调用 Host 的 `/hdlcheck`。这是本仓库的联调夹具，功能限于验证 `tower`。未修改或安装下游 `dsh-electronic-schematic` 插件。

## 实测

- WSL 服务只监听回环地址，工程保存在内存中。脚本将 [tower.sv](../nested/tower.sv) 按 `W=2` 映射为 4 片 SN74HC74N 和 2 片 SN74HC86N，另以 `W=1` 创建第二个工程。脚本为两个工程的 r1 分别创建一次性邀请，每份邀请只授权一个工程。
- Windows DSH 使用临时 `DSH_HOME`、用户数据目录和工作区，关闭遥测。脚本选择稍后配置，创建空白会话。Host 只用一次性邀请配对，未登录、配置模型或打开既有工作区。
- 面板读取的[证明记录](tower.design.json)绑定 r1。Lean 4.8.0 审计源码与状态轨迹 20 项、实际图稿引脚 13 项、时序 JSON 解码 14 项。三组共享同一份时序 IR 摘要，47 项均无公理依赖。CLI 对扁平 SV 的另外 6 项见[嵌套证明](../nested/README.md)。
- [桌面回执](desktop.json)记录了面板切换到第二个工程后立即撤下证明。用 `W=2` 核验第二个工程时，服务发现图稿不匹配。切回原工程，参数改为 `W=3` 再改回 `W=2`，旧证明始终未恢复。WSL 将相同图稿另存为 r2，面板再次提交 r1 时收到 `REVISION_CONFLICT`。
- [自动回归](../../../../tests/hdl/dsh-desktop.test.js) 重建候选文件、检查摘要和审计目标，并用独立的本地服务检查跨会话访问、错误参数以及过期版本。

并行编译时，原先一次等待 Lean 返回的桌面命令在约 5 分钟后断开。换用长连接后，第二次仍在 308 秒左右中断。现由 Host 持有一个核验任务，面板用短命令查询进度，只有发起会话能读取一次结果。切换输入后，即使旧请求迟到也会丢弃结果。Host 用共享客户端通过 Node HTTP 访问回环服务。套接字空闲上限为 890 秒，测试脚本最多等待 900 秒。改为分次查询后，服务先在 316 秒后返回证明。最终整流程复验用时 234.77 秒取得证明，随后复核实例表与图稿摘要，脚本正常退出。

## 复验

在仓库根目录执行。第一条命令检查归档与权限范围。第二条需要 Lean 4.8.0，独立重放三组证明。

```sh
vp exec node --test tests/hdl/dsh-desktop.test.js
node scripts/hdl-design.mjs --check docs/evidence/hdl/dsh-desktop/tower.design.json
```

完整桌面重跑需使用 WSL、Windows 版 Node、独立的 [Electron 44.7.0 x64](https://github.com/electron/electron/releases/tag/v44.7.0) 和仓库锁定的 Playwright Core。测试所用官方压缩包按同一发行版的 `SHASUMS256.txt` 核对，SHA-256 为 `eee30dc8fa1f5ea95490e59f44e46ea68dd24c6e93d22facf70fe5c2d4c2665c`。将以下路径替换为实际挂载位置，输出目录须尚未创建。[脚本](../../../../scripts/dsh-desktop.mjs) 退出时删除临时配置。

下列旧开发入口可能在启动时短暂显示欢迎窗口，须显式传入 `--allow-visible-development`。后台联调使用[原生私有桌面](../dsh-native/README.md#复验)。未指定模式时脚本会直接退出。

```sh
SCHEMATIC_WINDOWS_NODE=/mnt/c/tools/node/node.exe \
SCHEMATIC_WINDOWS_ELECTRON=/mnt/c/tools/electron/electron.exe \
SCHEMATIC_DSH_RESOURCES="/mnt/c/path/to/DeepSeek Harness/resources" \
  node scripts/dsh-desktop.mjs ./desktop-check --allow-visible-development
```
