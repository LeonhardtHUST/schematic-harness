# 思源桌面网页实测

在独立的 Docker 工作空间运行 ghcr.io/leonhardthust/siyuan:v3.9.0-p10，内核报告 3.9.0。Chromium 通过 SSH 转发访问思源，工作台在浏览器所在机器运行。[回读报告](result.json)记录了浏览器版本、插件入口 SHA-256、块 ID 和三个版本的资源路径。

1. 在 Target 段末输入 `/schematic`，选择插入，配对后保存 RC 示例。重载后 Target 不含命令，下一块是 [SVG 图片](insert.png)，显示约 912 × 426 像素。
2. 右键图片，经 Plugin → 编辑原理图[重开工作台](edit.png)。旋转电阻 90°，改存 PNG。原图片块保留额外属性，源文件回读的电气 IR 相同，PNG 文件头正确。
3. 打开上一版本再保存，布局恢复，历史指针指向旋转后的版本。停用插件并关闭工作台，重新加载笔记后[图片仍可读](offline.png)。此时思源内核仍在运行。未测试断开思源服务器、Electron 或移动端。

## 复测

只使用全新、可丢弃的思源实例。脚本会启用集市信任、创建测试笔记并切换插件状态。不要给日常工作空间添加测试标记。

1. 在仓库根目录执行 `vp run build`。将 `dist/package.zip` 解压至临时工作空间的 `data/plugins/siyuan-schematic-harness/`。在 `data/schematic-host-fixture.json` 写入 `{"purpose":"schematic-harness-disposable-test"}`。
2. 使用上述镜像和一次性访问码启动思源，挂载该工作空间到 `/siyuan/workspace`，传入 `serve --workspace=/siyuan/workspace --lang=en`。只将容器 6806 映射至回环地址 38175。远端部署时用 SSH 将该端口转发至本机同一端口。工作空间应为空或仅含 HarnessFixture 笔记本。
3. 保持本机 47831 空闲。设置 `SIYUAN_FIXTURE_LOGIN` 指向仅测试用户可读的一次性访问码文件，`SCHEMATIC_EDITOR_BROWSER` 指向 Chromium 可执行文件。执行 `vp exec node scripts/siyuan-host.mjs`。脚本检查工作空间标记和插件入口摘要后才写入笔记。输出位于 `dist/siyuan-host/`。
4. 结束后销毁专用实例、临时数据与一次性访问码文件。
