# Windows 原生思源 3.9.0 实测

Microsoft Store 版，Electron 44.11.5，Chromium 152.0.7977.169，深色主题。测试直接操作应用窗口，并通过思源内核回读图片块和源文件。[结果](result.json)包含插件入口 SHA-256、块 ID、三个版本的图片路径和旋转角度。

1. 输入 `/schematic` 打开插件并配对，保存 RC 样例。重载后命令消失，[白底 SVG](insert.png) 紧跟 Target 段，显示约 649 × 303 像素。
2. 右键图片，通过 Plugin → 编辑原理图[重新打开三个器件](edit.png)。将电阻旋转 90°，以 PNG 更新原块。核对 PNG 文件头、源文件版本指针、自定义属性和电气 IR。
3. 在 Windows 系统对话框确认切换上一版本，保存后布局恢复，历史仍指向旋转后的版本。停用插件并关闭工作台，重载笔记后[白底 PNG](offline.png) 仍可见。此时思源内核在运行。

## 复测边界

仅在空白测试工作空间运行。脚本会启用集市信任、新建笔记、切换插件状态。关闭其他思源实例，保留原有工作空间列表和窗口位置的备份。使用独立目录，按[桌面网页步骤](../siyuan-3.9.0/README.md)准备同样的插件包和测试标记。

- 用 Windows 应用激活接口启动商店版桌面入口，参数为 `--workspace=<测试工作空间绝对路径> --lang=en --port=16827 --user-data-dir=<独立缓存目录> --remote-debugging-address=127.0.0.1 --remote-debugging-port=16828`。本次另加 `--disable-gpu`。不要在日常实例上打开调试端口。
- 等待桌面窗口就绪。设置环境变量 `SIYUAN_NATIVE_WORKSPACE` 为与内核返回值完全一致的 Windows 路径，保持 47831 空闲，在仓库根目录执行 `vp exec node scripts/siyuan-host.mjs`。在 WSL 运行时需要 Windows 与 WSL 的回环网络互通。
- 出现「切换版本将放弃未保存的修改，继续？」时，在两分钟内确认。此次通过 Windows UI Automation 定位测试进程内文字与按钮 ID 匹配的对话框，并向该按钮发送点击。脚本默认等待操作员确认。
- 输出位于 `dist/siyuan-native/`。正常关闭测试窗口并确认内核退出。核对工作空间列表和窗口位置是否被应用改写，仅在没有其他改动时恢复备份，再清理临时目录。

本次已核验恢复后的工作空间列表和窗口配置与测试前逐字节一致。未测移动端或 Windows 以外的原生客户端。
