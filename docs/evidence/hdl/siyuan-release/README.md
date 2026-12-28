# 思源发行版的第三版证明与重启回读

在 [SiYuan 3.9.0 Linux 发行包](https://github.com/siyuan-note/siyuan/releases/tag/v3.9.0)中运行本仓库的插件。Electron 44.11.5 报告 `app.isPackaged = true`。测试用 Xvfb、临时笔记库和独立网络命名空间，只开启回环。[回执](result.json)记录了安装包、内核、插件入口、源码和两版附件的摘要。

1. 在新笔记中输入 `/schematic`，从 [tower.sv](../nested/tower.sv) 生成 `W=2` 的时序图。关闭草稿核验后，服务确认请求已断开。保存图稿，退出并重新启动桌面进程，核对进程号变化、笔记库路径和[首版附件](insert.png)。
2. 从笔记图片菜单重新打开工程，旋转第一片器件 90°，[另存第二版](reopened.png)。两版电路 IR 一致，图稿 SVG 和布局工程摘要变化。第二版指向首版。
3. [第二版核验](verified.png)返回 `PROVED`。从 Electron [下载证明](tower.design.json)，与服务响应逐项比较。四组目标各 20、13、14、16 项，均无公理依赖，计数包含共享定理。证明绑定源文件、时序 IR、参数、实例表、图稿及第二版附件标识。[Lean 4.8.0 独立重放](replay.json)返回 `PROVED`，范围为 `source-ir-pins`，绑定信息与原件相同。重放不检查笔记当前引用。
4. 改为 `W=1` 后下载按钮消失。恢复参数再提交，脚本暂扣这次请求，切换到历史版本后送回上一次的成功响应。旧证明没有重新显示。回读笔记仍指向第二版。此步模拟响应迟到。

完整核验使用 `ec854c4` 的嵌入预览代码。工作台改用服务返回的 SVG 后，另用全新笔记库重测插入、重启、旋转、另存及未启用 Lean 时的提示。[复测回执](preview.json)中的两份 SVG 和两份 IR 摘要与完整运行分别一致。

## 复验

在仓库根目录运行。重放需要 Lean 4.8.0。完整桌面流程另需 Linux、桌面运行库、Xvfb、xauth、procps、iproute2、tar、unzip 和创建临时网络及进程命名空间的权限。输出目录须为新路径。在下面的脚本前设置 `SCHEMATIC_LEAN=''` 可只复测预览。

```sh
vp exec node --test tests/hdl/siyuan-desktop.test.js
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/siyuan-release/tower.design.json
vp exec node plugins/siyuan/build.mjs
export SIYUAN_ARCHIVE=/absolute/path/to/siyuan-3.9.0-linux.tar.gz
export NODE_BIN="$(vp exec node -p process.execPath)"
unshare --net --pid --fork --kill-child=KILL --mount-proc sh -ec '
  ip link set lo up
  unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS XDG_RUNTIME_DIR WSL_INTEROP PULSE_SERVER
  xvfb-run -a --server-args="-screen 0 1720x1080x24 -nolisten tcp" "$NODE_BIN" scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-release --desktop
  echo "SiYuan exited"
'
```
