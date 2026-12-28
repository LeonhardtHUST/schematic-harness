# DSH Windows 发行版与本地插件

在 Linux 的临时 Wine 11.0 前缀中运行 Windows 发行包的 `DeepSeek Harness.exe`。程序使用随包的 Electron 44.7.0 和 Desktop Host 0.2.2-rc.5。[回执](desktop.json)记录主程序、`app.asar`、下游插件包及已加载客户端的 SHA-256。此前的[开发模式记录](../dsh-plugin/README.md)使用独立 Electron。

测试进程只有回环网络。窗口只进入 Xvfb，登录提示在临时环境中跳过，测试不配置模型。使用发行包副本、全新注册表和工作区。测试范围包括发行版程序、Host、插件和证明下载。没有覆盖 Windows 原生图形环境、系统安装器、升级和协议注册。

## 实测路径

1. 在临时 profile 中放入 [dsh-electronic-schematic 0.1.0](../dsh-plugin/README.md) 的发布文件和离线生产依赖。Wine 下 pnpm 的 NTFS 目录链接失败，本轮使用物理目录，未验收在线安装。启动桌面，确认能够加载工作台后终止进程，在同一临时配置下重启。
2. 建立两个工作区和会话，分别配对 [tower.sv](../nested/tower.sv) 的 `W=2` 和 `W=1` 图稿。仅在测试页面处理读取图稿的覆盖提示。给第二张图提交 `W=2`，面板拒绝。回到第一张图，取消一次核验，服务观察到[一次实际断开](cancellation.json)。请求断开后，当前组的 Lean 子进程可能继续运行。
3. 再次提交第一张图的 r1，服务在 245.336 秒后返回[第三版证明](tower.design.json)。四组各 20、13、14 和 16 项，公理列表均为空。按组计数包含共享定理。五份输入的摘要、实例路径、全部目标和模块摘要与[思源下载件](../siyuan-release/tower.design.json)相同。DSH 绑定工程 ID 和修订，思源绑定笔记附件。在全新目录中[独立重放](replay.json)通过，工程修订、绑定摘要、证明目标与下载件一致。离线重放无法确定服务当前保存的是哪一版。
4. 修改参数再改回，旧证明仍然隐藏。服务把工程保存为 r2，面板继续提交 r1 收到 HTTP 409。切换会话后原图稿面板清空。

首次运行时 Wine 同时生成了 `Zone.Identifier` 来源标记。检查脚本现只统计 `.design.json` 文件。完整复测使用全新前缀，复制已解包的插件及生产依赖。随后把解包步骤移入脚本，仅从外部复制 `node_modules`，再对启动、重启、配对和参数分歧做了一次冒烟检查。归档不包含配对凭据、用户工作区或会话 ID。

## 复验

离线回归会重建候选、核对下载件、比较两种宿主，并拒绝错误修订、参数、连接和缺失的证明。独立重放另需 Lean 4.8.0。

```sh
vp exec node --test tests/hdl/dsh-desktop.test.js tests/hdl/siyuan-desktop.test.js
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/dsh-release/tower.design.json
```

完整流程需要 Linux、Wine 11、Xvfb、xauth、procps、iproute2、tar 及建立进程和网络命名空间的权限。将已核对的 Windows 安装目录复制到 `/tmp` 下，确保其中有完整的 `resources` 目录。准备下游本地包及对应锁文件，预先缓存依赖。测试结束后可移除临时副本。

```sh
export SCHEMATIC_DSH_DIR=/tmp/path/to/dsh-copy
export PLUGIN_ARCHIVE="$PWD/dist/dsh-electronic-schematic-0.1.0.tgz"
stage="$(mktemp -d /tmp/dsh-modules-XXXXXXXX)"
tar xzf "$PLUGIN_ARCHIVE" --strip-components=1 -C "$stage"
cp ../dsh-electronic-schematic/pnpm-lock.yaml "$stage/"
(cd "$stage" && vp install --prod --frozen-lockfile --offline --ignore-scripts)
export SCHEMATIC_DSH_MODULES="$stage/node_modules"
export NODE_BIN="$(vp exec node -p process.execPath)"
unshare --net --pid --fork --kill-child=KILL --mount-proc sh -ec '
  ip link set lo up
  unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS XDG_RUNTIME_DIR WSL_INTEROP PULSE_SERVER
  xvfb-run -a --server-args="-screen 0 1720x1080x24 -nolisten tcp" "$NODE_BIN" scripts/dsh-desktop.mjs ./dist/dsh-release "$PLUGIN_ARCHIVE" --wine
  echo "DSH exited"
'
```

请使用新的输出目录。设置 `SCHEMATIC_LEAN=''` 可仅测加载、重启、配对和参数分歧，不生成证明。
