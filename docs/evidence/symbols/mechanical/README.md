# Schemdraw 与 CircuiTikZ 实图回读

[53 个样例](report.json)覆盖编辑器的 23 种器件、开关状态、门形和别名、封装电源脚及参考脚的显示选项。每个样例都按四个方向绘制。图册第 48、49 格是 SN74HC74N，分别显示全部引脚和信号脚。第 7、8 格是断开和闭合的开关。第 4、5、6、10、11 格是本轮修正的五个候选。第 50 至 53 格保留两种直流源和两种运放的兼容画法。

| 角度 | Schemdraw              | CircuiTikZ             | PDF 最大坐标偏差（画布单位） |
| ---- | ---------------------- | ---------------------- | ---------------------------: |
| 0°   | [SVG](0/diagram.svg)   | [PDF](0/diagram.pdf)   |                      0.03743 |
| 90°  | [SVG](90/diagram.svg)  | [PDF](90/diagram.pdf)  |                      0.03874 |
| 180° | [SVG](180/diagram.svg) | [PDF](180/diagram.pdf) |                      0.03743 |
| 270° | [SVG](270/diagram.svg) | [PDF](270/diagram.pdf) |                      0.03874 |

每页有 45 条闭合轮廓、368 条开放折线、354 个圆和 756 个文本元素。Schemdraw 对轮廓使用 `polygon`，对开放线条使用 `polyline`。CircuiTikZ 仅对指定轮廓使用 `-- cycle`。两个后端都去掉了闭合轮廓末尾重复的起点。

[回读脚本](readback.py)从实际 SVG 读取元素类型、顶点、圆心、半径、文字和样式。PDF 检查包括路径指令中的显式闭合、线段端点、圆的边界、描边、填充及逐字坐标和方向。允许的坐标误差分别小于 0.001 和 0.1 个画布单位。图册直接调用画布后端，因此也能覆盖仅在编辑器中预览的端子。检查不改变工程导出限制，也不判定电气正确性或标准合规性。

每页 `cells` 按图册格号列出元素数、`maxSvgDelta` 和 `maxPdfDelta`。212 格的 SVG 坐标与画布一致，PDF 的最大偏差为 0.03874。程序还核对 SVG 的线帽和折角、文字基线，以及 PDF 中对应的线帽、折角与文字方向。第 52、53 格的三角运放现在也保持正负号正立。

| 其他实图                                                                                                 | 开放线、闭合轮廓、圆、文字 | PDF 最大偏差 |
| -------------------------------------------------------------------------------------------------------- | -------------------------- | -----------: |
| 多路分叉 [SVG](fanout/diagram.svg)、[PDF](fanout/diagram.pdf)、[回读](fanout/report.json)                | 22、5、20、18              |      0.00802 |
| 接点、跨线、跳线与供电显示 [SVG](marks/diagram.svg)、[PDF](marks/diagram.pdf)、[回读](marks/report.json) | 50、16、38、79             |      0.01725 |

跨线组的路径使用透明填充，文字另设颜色。每处都核对交点编号和判定、两路导线编号以及图例名称。原先 SVG 有三项文字但文字同样透明，两种机械后端也只保留了第一项。现在三个后端显示相同内容。图例仅用于说明交叉的连接方式，方向不表示读图结果中的原线段朝向。

## 复验

准备 XeLaTeX、CircuiTikZ 和 JetBrains Maple Mono。本次使用 TeX Live 2023、CircuiTikZ 1.6.6。机器已有 XeTeX，测试在临时目录生成 XeLaTeX 格式文件，并将仓库的 [JetBrains Maple Mono 子集](../../../../packages/editor/fonts/README.md)转为临时 TTF 供字体查找。这些临时文件没有入库。

```sh
d=$(mktemp -d)
python3 -m venv "$d/env"
"$d/env/bin/python" -m pip install schemdraw==0.23 pymupdf==2.3
SCHEMATIC_PYTHON="$d/env/bin/python" vp exec node scripts/check-mechanical-symbols.mjs "$d/atlas"
SCHEMATIC_PYTHON="$d/env/bin/python" vp exec node scripts/check-mechanical-symbols.mjs --check
vp exec node --test tests/render/mechanical-symbols.test.js tests/render/branches.test.js
```

[六门混合图](../README.md#混合门形和分叉)另在 `mixed/` 目录核对 [SVG](mixed/diagram.svg)、[PDF](mixed/diagram.pdf) 和[回执](mixed/report.json)。PDF 中 T 形分叉的接点只填充，不描边。回读时单独核对填充操作及圆心、直径、颜色。

[生成脚本](../../../../scripts/check-mechanical-symbols.mjs)只编译内置样例。各角度目录保留生成的源文件、画布数据和编译结果。回执包含源文件和产物的 SHA-256。PDF 含构建元数据，复验时以实际回读结果为准。`--check` 用 PyMuPDF 和 XML 解析器直接回读已有 PDF 和 SVG，同时从当前画布重算源文件和几何摘要。这个步骤无需 TeX、Schemdraw 或网络。
