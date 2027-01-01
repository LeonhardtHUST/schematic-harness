# Windows DSH 正式插件验收

本次安装的是下游 `dsh-electronic-schematic` 0.1.0 的本地包，运行时代码对应下游提交 `39b9eb2`。[此前的测试插件](../dsh-desktop/README.md)仅用于核对同一份输入。宿主 CLI 来自已安装的 DSH 0.2.2-rc.5，界面由独立 Electron 44.7.0 以开发模式加载同一份 `resources/app.asar`。使用临时配置和空白工作区，未登录、配置模型或修改日常桌面配置。没有验证发行版 GUI 启动器、自动更新或系统协议注册。

## 实测路径

1. [脚本](../../../../scripts/dsh-desktop.mjs)在 WSL 回环端口 47831 启动临时服务。用 [tower.sv](../nested/tower.sv) 分别建立 `W=2`、`W=1` 的两个 r1 工程。每张图只发放一个单图邀请码。
2. 启动空白桌面初始化临时配置，退出后通过宿主的 `plugin --profile desktop add` 安装本地包并禁用安装脚本。重启后从原生工作台选择两个会话，各配对一张图。脚本只在临时面板处理读取图稿的覆盖提示。实际使用时应先保存草稿。
3. 用 `W=2` 核对第二张图，面板拒绝错误参数。回到第一张图，先取消一次，[服务记录](cancellation.json)确认请求中断。Host 会丢弃迟来的结果。正在执行的 Lean 子进程可继续到该组结束。
4. 再次提交，本机服务用 187.68 秒返回第三版证明。检查[面板](panel.png)的六条实例路径、证明范围和目标数。点击下载，Electron 将文件写入临时目录。修改参数再改回，面板不会恢复旧证明。服务把相同图稿另存为 r2 后，面板用 r1 提交收到 HTTP 409。切回另一会话时旧面板清空。

[桌面记录](desktop.json)保留安装包（785,550 字节，132 个成员）和已装客户端的 SHA-256。配对凭据、工作区路径及会话 ID 均不归档。[下载文件](tower.design.json)含测试用 HDL、图稿和工程修订。复验按 JSON 内容进行，归档只整理外层 JSON 空白。五份输入的摘要与[第二版记录](../dsh-desktop/tower.design.json)逐项一致。

| 第三版证明                                            | 目标数 | 核验范围                               |
| ----------------------------------------------------- | -----: | -------------------------------------- |
| [nested](../nested/README.md)                         |     20 | 参数、嵌套实例、八位状态和事件轨迹     |
| [sequential-diagram](../sequential-diagram/README.md) |     13 | 四片寄存器、两片异或芯片的引脚与轨迹   |
| [temporal-json](../temporal-json/README.md)           |     14 | 时序 IR 和参数原文                     |
| [artifact-json](../artifact-json/README.md)           |     16 | 实例表、图稿原文和同一状态机的联合证明 |

四组均无公理依赖，63 项按各组计数，包含共享定理。面板核对当前输入和关键目标。[归档回归](../../../../tests/hdl/dsh-desktop.test.js)重建候选并比较全部目标与模块摘要。用 Lean 4.8.0 在新目录独立重放这份下载件，返回 `PROVED`、`hdl-design/3` 和 `source-ir-pins`。重放的绑定信息与原件相同，离线结论不代表图稿仍为当前修订。

## 复验

```sh
vp exec node --test tests/hdl/dsh-desktop.test.js
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/dsh-plugin/tower.design.json
```

完整运行需要 WSL 和 Windows 侧的 Node、已安装 DSH 资源、[匹配的独立 Electron](../dsh-desktop/README.md)及复核过的下游包。下游先运行 `vp run verify:client` 和 `vp pm pack`。安装器需要能获取包依赖。请用尚未创建的输出目录和空闲端口，实际路径按本机调整。脚本只把临时配置交给安装器，测试完成后清除临时目录。

下列旧开发入口可能在启动时短暂显示欢迎窗口，须显式传入 `--allow-visible-development`。后台联调使用[原生私有桌面](../dsh-native/README.md#复验)。未指定模式时脚本会直接退出。

```sh
SCHEMATIC_WINDOWS_NODE=/mnt/c/tools/node/node.exe \
SCHEMATIC_WINDOWS_ELECTRON=/mnt/c/tools/electron/electron.exe \
SCHEMATIC_DSH_RESOURCES="/mnt/c/path/to/DeepSeek Harness/resources" \
  vp exec node scripts/dsh-desktop.mjs ./desktop-check ../dsh-electronic-schematic/dsh-electronic-schematic-0.1.0.tgz --allow-visible-development
```
