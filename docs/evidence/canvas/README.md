# 三种输出共用一份布局

![从上到下依次是 RC 低通、反相放大器和四路 NAND 芯片](comparison.png)

| 可导入的工程                               | 工作台               | CircuiTikZ                                           | Schemdraw                                             |
| ------------------------------------------ | -------------------- | ---------------------------------------------------- | ----------------------------------------------------- |
| [RC 低通](rc/project.schematic.json)       | [SVG](rc/web.svg)    | [PDF](rc/diagram.pdf) / [源码](rc/diagram.tex)       | [SVG](rc/schemdraw.svg) / [源码](rc/diagram.py)       |
| [反相放大器](opamp/project.schematic.json) | [SVG](opamp/web.svg) | [PDF](opamp/diagram.pdf) / [源码](opamp/diagram.tex) | [SVG](opamp/schemdraw.svg) / [源码](opamp/diagram.py) |
| [SN74HC00N](chip/project.schematic.json)   | [SVG](chip/web.svg)  | [PDF](chip/diagram.pdf) / [源码](chip/diagram.tex)   | [SVG](chip/schemdraw.svg) / [源码](chip/diagram.py)   |

RC 使用画布的单回路排版。反相放大器工程保存了手动调整的 U1 位号、旋转 180° 的反馈电阻、折点和 FB 分支结点。芯片工程用 14 个物理引脚，7 脚接 GND，14 脚接 VCC。右下方 Y2 与 Y3 交叉处没有结点，两条线互不连接。

## 复验方法

1. 在 Web 工作台导入表中任一工程，下载 SVG，再分别选中两个绘图后端，点“生成输出”。本轮用 Chromium 逐份比较九个下载文件与留存的 SVG 和绘图源码。工程 JSON 经过缩进整理。
2. 在安装 JetBrains Maple Mono 的独立目录，用 XeLaTeX 编译对应 TeX 文件，关闭 shell escape。实测 CircuiTikZ 1.6.6，三个 PDF 均嵌入该字体。对照图中间列是 PDF 按 192 dpi 渲染的预览。
3. 检查生成的 Python 文件后，在空目录中用 Python 3.12 和 Schemdraw 0.23 的 SVG 后端运行。输出 diagram.svg，在这里保存为 schemdraw.svg。该 SVG 引用系统字体。
4. 运行 `vp exec node --test tests/canvas.test.js` 比对工作台 SVG 和后端源码，并检查手动布局、引脚旁的文字间距和严格预设。测试不执行绘图源码。归档 PDF、Schemdraw SVG 与浏览器对照图来自本轮单独的实际渲染。

两个后端以 CircuiTikZ 环境中的路径、节点和 Schemdraw 的 Figure 图元绘制画布。各列保留相同的图框比例。PDF 和 SVG 的文字栅格化可能略有差异。本次核对限于三个工程的图形、标注与连线，不含符号标准认证、电气仿真或从成图逆向恢复网表。

## 坐标回读

用 Poppler 的 pdftocairo 和 pdftotext 回读 PDF，和两份 SVG 对照。运行 `python3 docs/evidence/canvas/readback.py` 可复查本次归档。脚本检查图框、外部导线顶点和文本中心，不执行绘图代码。PDF 使用每画布单位 0.75 bp 的比例换算，按等宽字体的字距拆分多词标注。表中的偏差取横纵坐标绝对误差的最大值，单位为画布单位。不同 Poppler 版本的 SVG 结构可能不同。

| 工程       | 导线路径 | 文本元素（含引脚与草稿说明） | PDF 最大坐标偏差 |
| ---------- | -------: | ---------------------------: | ---------------: |
| RC         |        3 |                           10 |           0.0087 |
| 反相放大器 |        4 |                           14 |           0.0055 |
| SN74HC00N  |        3 |                           28 |           0.0053 |

三份 Schemdraw SVG 的文本中心与 Web 坐标一致，导线顶点坐标差均小于 0.001。
