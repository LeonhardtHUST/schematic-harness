# 思源 Linux 桌面版的多层时序核验

使用 [SiYuan 3.9.0 Linux 发行包](https://github.com/siyuan-note/siyuan/releases/tag/v3.9.0)内的桌面程序、Electron 44.11.5 和内核。使用独立网络命名空间、虚拟显示和临时笔记库，只有回环网络。测试插件由本仓库打包。程序和内核摘要见[回执](result.json)。其中 `pluginZip` 记录桌面测试时的安装包。重新构建时，ZIP 会记录新的文件时间，包摘要可能变化。解压后的入口 `index.js` 可按 `plugin` 字段核对。

1. 在新笔记输入 `/schematic`，选插入原理图。打开**层次与时序 HDL**，以多实例 SV 读取 [tower.sv](../nested/tower.sv)，顶层 `tower`，参数 `W=2`。生成八个状态位的图，关闭草稿核验并[保存到笔记](insert.png)。
2. 重新加载笔记，从图片右键菜单打开插件。将第一片器件旋转 90°，[另存一版](reopened.png)。回读两份工程和 SVG，第二版的前一版本指向第一版。两图接线摘要相同，SVG 摘要不同。
3. 在第二版核验当前图稿。[核验窗口](verified.png)中三组目标分别是 20、13、14 项，均无公理依赖。[下载的证明](tower.design.json)绑定源码、参数、实例、时序 IR 和图稿摘要，`binding.document.asset` 对应第二版附件。离线重放不能证明笔记现在仍引用它。
4. 改成 `W=1` 后下载入口消失。再用 `W=2` 发起核验，暂扣请求并切回历史版本。测试脚本仅对本次切换的指定确认文案自动答复。将此前真实成功的响应延迟返回后，旧证明没有重新显示。回读笔记确认当前附件仍是第二版。此步模拟响应迟到，未重跑第三次证明。

## 复验

在仓库根目录运行。核对归档和重放下载件只需 Node 与 Lean 4.8.0。重做桌面流程还需要 Linux、桌面运行库、Xvfb、xauth、iproute2、tar、unzip 和创建临时网络及进程命名空间的权限。请使用全新的输出目录。

```sh
vp exec node --test tests/hdl/siyuan-desktop.test.js
node scripts/hdl-design.mjs --check docs/evidence/hdl/siyuan-desktop/tower.design.json

vp exec node plugins/siyuan/build.mjs
export SIYUAN_ARCHIVE=/absolute/path/to/siyuan-3.9.0-linux.tar.gz
unshare --net --pid --fork --kill-child=KILL --mount-proc sh -ec '
  ip link set lo up
  xvfb-run -a --server-args="-screen 0 1720x1080x24" node scripts/siyuan-hdl.mjs "$SIYUAN_ARCHIVE" ./dist/siyuan-desktop --desktop
'
```
