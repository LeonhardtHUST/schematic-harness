# DSH 原生 Windows 私有桌面联调

Windows 10.0.26300 上的 DSH 0.2.2-rc.5 使用 Electron 44.7.0。工作台运行于真实 Windows 进程，Lean 4.8.0 和本地服务运行在 WSL。样例是 [tower.sv](../nested/tower.sv) 的 `W=2`，十六位时序图另行验收。

## 启动与隔离

[Win32 启动器](../../../../scripts/native-desktop.c)先创建私有桌面，核对它与当前输入桌面不同。它用 `STARTUPINFO.lpDesktop` 指定窗口归属，挂起创建进程，放入独立 Job 后才恢复执行。枚举到该进程的 Chromium 窗口、且再次确认桌面隔离后，[测试驱动](../../../../scripts/dsh-native.mjs)才连接该副本在本机随机端口上的调试接口。脚本从不激活测试桌面。测试结束时只终止自己的 Job，核对活动进程归零，再关闭桌面并删除临时副本。

[回执](desktop.json)中的发行版主程序、`app.asar`、下游插件归档和客户端均与 [Wine 记录](../dsh-release/desktop.json)的 SHA-256 一致。安装目录仅供读取。临时副本使用[启动夹具](../../../../scripts/dsh-native-entry.mjs)，将应用路径指向复制的原始归档，再加载其中的主入口。夹具拦截 `dsh:` 注册，重定向用户目录和下载目录，限制 Electron 网络请求。临时环境还关闭遥测，使用本机代理限制外部访问。它没有独立的系统注册表或网络命名空间。

插件包和锁定的生产依赖离线解包到临时 profile。进入工作台时跳过登录，未配置模型。测试未覆盖无夹具的默认启动、CLI 在线安装、系统安装器、协议注册和自动更新。

## 工作台结果

1. 确认宿主加载下游插件，终止试验进程组，在同一临时 profile 中重启。两个工作区各建立一个会话，分别配对 `W=2` 与 `W=1` 图稿。在后一张图提交 `W=2` 时，工作台拒绝证明。
2. 回到第一张图，取消核验。服务记录到[一次连接断开](cancellation.json)，当时正在执行的 Lean 分组仍可能继续运行。重新提交 r1，服务用时 246.087 秒，面板显示 `PROVED`。点击下载得到[第三版证书](tower.design.json)，四组各有 20、13、14、16 个目标，公理列表均为空。各组包含共享定理。
3. 修改参数再改回，旧证明保持隐藏。服务将图稿保存为 r2，面板再次提交 r1 收到 HTTP 409。切换会话后清空原图稿视图。
4. 与 [Wine 下载件](../dsh-release/tower.design.json)比较，只有绑定的测试工程 ID 不同。五份输入和四套证明也与[思源 Linux 下载件](../siyuan-release/tower.design.json)一致。在新目录中用 Lean 4.8.0 [独立重放](replay.json)，用时 227.332 秒，结果为 `PROVED`。绑定和四组目标与证书相同。离线重放无法判断服务上的图稿是否已更新。

首次试跑时，工作区名称已显示，但宿主尚未创建会话。完整流程给每个工作区留出启动时间，随后把固定等待改为核实临时 profile 中相应的会话目录。又用新副本[复测](smoke.json)了重启、双会话、参数分歧和清理。此轮关闭 Lean，不计入证明次数。归档只保存测试结果，排除凭据、调试端口、个人路径和 Windows 下载来源标记。

## 复验

在仓库根目录运行。首条检查归档记录，第二条调用 Lean 独立重放完整证明。

```sh
vp exec node --test tests/hdl/dsh-desktop.test.js tests/hdl/siyuan-desktop.test.js
vp exec node scripts/hdl-design.mjs --check docs/evidence/hdl/dsh-native/tower.design.json
```

原生复验需要 WSL 与 Windows 互操作、x86_64 MinGW-w64、Windows Node 及系统自带的 robocopy 和 tar。下游包与 DSH 版本须匹配上文记录。预先缓存锁文件中的依赖，在 WSL 提供 Windows 侧 `node.exe` 和 DSH 安装目录中 `resources` 的挂载路径。测试占用本机回环端口 47831，输出目录须为新目录。

```sh
export SCHEMATIC_WINDOWS_NODE='/mnt/c/path/to/node.exe'
export SCHEMATIC_DSH_RESOURCES='/mnt/c/path/to/DeepSeek Harness/resources'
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
```

只测启动和配对时，为最后一条命令设置 `SCHEMATIC_LEAN=''`。使用 `--native` 才会启用私有桌面启动器。测试结束后可删除自行准备的 `$stage`。
