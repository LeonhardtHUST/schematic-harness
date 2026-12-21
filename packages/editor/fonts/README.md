# 代码与图注字体

使用 [JetBrains Maple Mono](https://github.com/SpaceTimee/Fusion-JetBrainsMapleMono) Regular 1.2304.79。字体及子集按 [SIL OFL 1.1](OFL.txt) 分发。两个子集的字体名称表均保留了版权声明和完整许可。字体文件内的子集名为 Schematic Mono code 和 Schematic Mono han，界面使用原字体的 CSS 名称。

浏览器优先使用本机字体。缺少字体时，Web 服务提供含 135 个字符的核心模块，覆盖 ASCII、常用希腊字母和电路单位。浏览器遇到中文时才会请求 85,976 字节的 `han.woff2`。该文件包含 [340 个汉字和标点](characters.txt)。未收录的字符由系统字体显示，安装完整字体可扩大覆盖范围。拉丁字符宽 0.6 em，汉字宽 1.2 em。

DSH 的 `index.js` 与 `core.js` 一起打包，无需字体服务器。Web 服务将同名入口映射到 `web.js`。导出时应等待 `prepareFonts(svg)` 返回，含中文的 SVG 会额外嵌入中文子集。思源只接受这两种内置字体样式，校验后再生成图片。

## 重建子集

使用 Python、fontTools 4.46.0 和 Brotli 1.1.0。在本目录运行 `python3 subset.py /path/to/JetBrainsMapleMono-Regular.ttf`。脚本校验源文件 SHA-256，生成 WOFF2 文件及两个模块中的字体数据。更换版本或调整字符后，复核输出并同步 `plugins/siyuan/plugin.cjs` 中的两项样式摘要。回到项目根目录执行 `vp exec node --test packages/editor/fonts/fonts.test.js plugins/siyuan/plugin.test.mjs`。
