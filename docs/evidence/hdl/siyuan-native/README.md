# 思源 Windows 商店版 3.9.1 离线检查

[检查结果](preflight.json)只覆盖安装文件和插件清单。没有启动思源，也没有打开现有笔记库。

在已安装的 Microsoft Store 包 3.9.1.0 中，检查脚本核对了桌面和内核的入口，并按 `AppxBlockMap.xml` 对六个文件逐块计算 SHA-256。桌面程序、内核、应用清单、主进程入口、预加载脚本和工作区首页全部匹配。用临时样本改动首块、末块、文件长度或删掉末块记录，检查均失败。此检查依赖本地块表，未验证包签名。

本地插件压缩包声明支持 Windows 内核和桌面，最低版本为 3.8.10。包内 `index.js` 与[思源 Linux 发行版记录](../siyuan-release/result.json)摘要相同。插件的加载、保存、重启和下载证明仍需 Windows 实测。

启动入口会请求注册 `siyuan:` 协议，桌面进程还可修改开机启动设置，内核进程有独立的工作区和网络行为。Win32 私有桌面只能隔离窗口。本轮没有在日常用户环境中启动这组进程。下一轮需要能隔离用户配置、注册表和外网的 Windows 测试环境。

从仓库根目录运行下列命令。参数指向包含 `AppxManifest.xml` 的已安装目录，插件包位于 `plugins/siyuan/dist/package.zip`。脚本只把校验结果写入标准输出。

```sh
python3 scripts/siyuan-native.py "$SIYUAN_STORE_DIR"
```
