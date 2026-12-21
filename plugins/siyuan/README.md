# Schematic Harness · 思源原理图工作台

安装本仓发布包中的思源插件，并在同一台计算机启动本地 Schematic Harness 服务（http://127.0.0.1:47831）。仅在信任该服务时打开编辑器，插件会将当前图稿发送给该地址。

1. 在正文输入 `/原理图` 或 `/schematic`，打开编辑器标签。输入服务终端显示的本地配对码。
2. 在顶部选择 SVG 或 PNG，然后使用工作台的笔记保存按钮，在原块后插入独立图片块。两种格式都保留白底，便于在深色主题下阅读标注。
3. 右键图片，在「插件」（Plugin）子菜单中选择「编辑原理图」。保存将更新整个图片块，请勿在该块内混排其他内容。
4. 「打开上一版本」可回看旧图，保存后形成新的版本。关闭标签前请先保存。

图稿和图片以独立版本保存在 `assets/schematic-harness/`。请连同源文件备份笔记。思源清理未引用资源时可能清除历史版本。多人同步时请避免同时修改同一图片块，冲突检测与写入之间没有跨设备锁。

未启动服务、关闭插件或在移动端阅读时，仍能查看笔记中的普通图片。桌面浏览器可能限制 HTTP 本地框架嵌入。

## English

Start Schematic Harness on the same computer. Use `/schematic` to insert a diagram. Save before closing the editor. Each diagram occupies a dedicated image block. Edit it from the image or block menu. Back up all versioned assets before cleaning unused files. Viewing saved images needs no plugin or service.
