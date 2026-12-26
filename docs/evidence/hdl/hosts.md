# HDL 跨宿主文档验收

这组测试使用 Linux、内存 SQLite、随机回环端口和测试输入。工程中保存电气 IR 和布局，数字接口单独保存。原始 HDL 位置只在初次导入会话展示，编辑或重开后重新提取当前引脚。

## DSH 文档桥

[文档桥测试](../../../tests/hdl/dsh.test.js)按需导入相邻 DSH 仓库的 Host operations 和文档客户端。设置变量前应复核该仓库源码。实测相邻仓库 HEAD 为 `0458f1b`。测试不需要启动 DSH 桌面、不改动其快照，也不使用安装环境或用户档案。

```sh
SCHEMATIC_DSH_REPO="$(cd ../dsh-electronic-schematic && pwd)" vp exec node --test tests/hdl/dsh.test.js
```

1. 工作台服务将 [half.v](examples/half.v) 分别映射为抽象门和物理芯片。两份工程各保存为第一版。
2. DSH Host 通过一次性连接码读取指定图稿，非人工发起的配对被拒绝。移动第一个元件 24 个单位后保存第二版，重用第一版修订号得到 REVISION_CONFLICT。
3. 工作台重新读取第二版，核对引脚与新布局，按保留的接口分别导出连续赋值和结构级 HDL。四份结果分别回读，全部通过四组输入。

DSH 端目前使用单图授权。HDL 导入和导出由本仓库服务执行。DSH 原生操作、已安装客户端和桌面交互均未验收。下次更新 DSH 锁定快照前，需在下游清单中把旧的 `render/quad-nand.js` 更新为 `render/logic-package.js`，纳入数字逻辑及器件、HDL 和进程内等价模块，核对编辑器相对导入路径以及共享操作的权限。外部求解器和证明工具保持开发环境显式调用。

## 思源嵌入

[浏览器测试](../../../tests/hdl-ui.test.js)用 Chromium 实际运行嵌入工作台和 [plugin.cjs](../../../plugins/siyuan/plugin.cjs) 的标签页、消息校验、工程封装、SVG 清理和附件保存逻辑。测试将固定的服务地址替换为随机回环端口，使用内存实现模拟笔记块和文件 API。没有写入真实笔记。

```sh
SCHEMATIC_EDITOR_BROWSER=/path/to/chrome vp exec node --test --test-name-pattern='SiYuan plugin' tests/hdl-ui.test.js
```

将 [mixed.v](examples/mixed.v) 导入为六个抽象门。预览 Verilog 后保存到嵌入宿主。测试检查 Markdown 引用的工程和 SVG 成对存在，SVG 包含白底和第六个门，工程有六个元件及六个位置。新建标签页经附件路径重开，重新载入原接口，生成的 Verilog 与首份预览完全相同。真实思源桌面、插件升级和 Windows 仍须单独验证。
