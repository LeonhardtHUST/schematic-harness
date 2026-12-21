# 0.2.0 实测

![RC 低通电路的三种输出](comparison.png)

输入为 [RC 示例](../../../spec/dsh-schematic-spec/examples/rc-verified.ir.json)，两个绘图后端都用 default 预设。Web 画布显示完整回路。外部后端把 V1、R1、C1 分三行画出，用相同的网络名表示连接。逐项核对可见 V1 接 VIN 和 GND，R1 接 VIN 和 VOUT，C1 接 VOUT 和 GND。电源在画布上标 5 V，在外部图中标 DC 5。此次只检查这一张图的排版和标注，未运行仿真，也未认证符号。

- [工作台 SVG](editor.svg) 包含字体子集和草稿提示。
- [CircuiTikZ 源码](circuitikz/diagram.tex) 由 XeLaTeX 配合 CircuiTikZ 1.6.6 编译，关闭 shell escape。[单页 PDF](circuitikz/diagram.pdf) 嵌入了 JetBrains Maple Mono。[180 dpi 预览](circuitikz/preview.png) 裁去右下空白。
- 在本机 Python 3.12 与 Schemdraw 0.23 下执行[导出的绘图脚本](schemdraw/diagram.py)，使用 SVG 后端。[原图](schemdraw/original.svg) 的接地说明超出右边界。画布留白从 1 改到 1.6 后重新生成[成图](schemdraw/diagram.svg)。在装有 JetBrains Maple Mono 的 Chromium 中逐个比较文本边界与 viewBox，没有越界。外部 SVG 引用本机字体，换字体后字宽可能变化。

## 思源 3.9.0 Docker

使用新容器和空工作空间，在 Chromium 中加载思源桌面网页。插件压缩包的 SHA-256 为 `744e4e035493dc15dc08a089ad81d50fcf73d724e741f464cba9ea12a4a70d88`。测试前核对了容器里的插件入口摘要。[宿主记录](siyuan/result.json) 保留三次保存的图片路径及旋转角度。

1. 在 Target 后用斜杠菜单[插入原理图](siyuan/insert.png)，重开笔记，回读[白底 SVG](siyuan/saved.svg)，检查内嵌字体以及分开的位号和数值。
2. 从图片右键菜单[重开工作台](siyuan/edit.png)，将 R1 旋转 90°，改存 PNG。原图块的自定义属性仍在，电路 IR 未变。
3. 打开上一版本再保存，确认布局恢复且三个版本依次关联。禁用插件并关闭工作台服务，重新加载笔记，[图片仍可见](siyuan/offline.png)。[取回的 PNG](siyuan/saved.png) 来自思源附件。

## 字体

[工作台截图](workbench.png) 与 [Chromium 字形统计](fonts.json) 来自已安装三款字体的环境。通过 CSS.getPlatformFontsForNode 读取按钮、状态、网络名、器件型号和位号实际使用的字体。HarmonyOS Sans SC 和 JetBrains Mono 由系统提供。
