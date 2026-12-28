# 从裸 IR 到三种输出

五个目录里的 input.ir.json 直接取自 RC 规范示例和 tests/fixtures。未提供器件坐标、引脚顺序、折点或图注偏移。用 Chromium 分别导入五份 IR 后，工作台下载的 SVG、TeX 和 Python 文件与 `renderSchematic(ir, { backend })` 的结果逐字节相同。

![RC、反相放大器和四路与非门](comparison.png)

![同相放大器和双路比较器](additional.png)

| 输入                                     | 画布                        | CircuiTikZ                                                      | Schemdraw                                                           |
| ---------------------------------------- | --------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------- |
| [RC](rc/input.ir.json)                   | [SVG](rc/web.svg)           | [TeX](rc/diagram.tex) [PDF](rc/diagram.pdf)                     | [Python](rc/diagram.py) [SVG](rc/schemdraw.svg)                     |
| [反相放大器](opamp/input.ir.json)        | [SVG](opamp/web.svg)        | [TeX](opamp/diagram.tex) [PDF](opamp/diagram.pdf)               | [Python](opamp/diagram.py) [SVG](opamp/schemdraw.svg)               |
| [SN74HC00N](chip/input.ir.json)          | [SVG](chip/web.svg)         | [TeX](chip/diagram.tex) [PDF](chip/diagram.pdf)                 | [Python](chip/diagram.py) [SVG](chip/schemdraw.svg)                 |
| [同相放大器](noninverting/input.ir.json) | [SVG](noninverting/web.svg) | [TeX](noninverting/diagram.tex) [PDF](noninverting/diagram.pdf) | [Python](noninverting/diagram.py) [SVG](noninverting/schemdraw.svg) |
| [LM393P](pullups/input.ir.json)          | [SVG](pullups/web.svg)      | [TeX](pullups/diagram.tex) [PDF](pullups/diagram.pdf)           | [Python](pullups/diagram.py) [SVG](pullups/schemdraw.svg)           |

运放使用[矩形功能框](../../standards-audit/README.md)，电源脚连到上下边。反馈支路从输入端分出，回到输出端。LM393P 的两只上拉电阻共用一条水平电源线。SN74HC00N 的三对同网引脚各自相邻，脚号不变。与上一次画布实测相比，芯片外部导线总长从 1250 降到 366 个画布单位，交叉从 1 处降到 0 处。长度按 SVG 导线折线计算，不计器件内部引线。

## 复验

在仓库根目录执行 `vp exec node --test tests/auto-layout.test.js tests/canvas.test.js`，检查布局、连接和三个后端的输出文件。实图使用 JetBrains Maple Mono、XeLaTeX 和 Schemdraw 0.23。在各示例目录中可用 `xelatex -no-shell-escape diagram.tex` 和 `python3 diagram.py` 复现。

安装 Poppler 后，在仓库根目录执行 `python3 docs/evidence/automatic/readback.py`。脚本检查 17 条导线路径和 92 个文本元素。Schemdraw SVG 与画布的文字坐标相同，PDF 回读的最大偏差为 0.0087 个画布单位。该检查只验证绘图几何，不涵盖电气仿真或符号合规性。
