# 多级运放与跨芯片布线

三份输入都只记录电气关系。调用 `renderSchematic(ir, { backend })` 时不提供位置、引脚排列、折点或图注偏移。每组依次展示工作台 SVG、XeLaTeX 编译的 PDF 和 Schemdraw 0.23 运行生成的 SVG。工作台导入同一份 IR 后，下载的九份 SVG、TeX 和 Python 文件与直接调用接口的结果逐字节相同。

## 三运放仪表放大器

依据 [TI SBOA282A 第 1 页](https://www.ti.com/lit/an/sboa282a/sboa282a.pdf#page=1) 录入三只 TLV171 和七只电阻。保留差分输入、基准端和两条供电网络。测试源和电源去耦在本次信号通路范围之外。

![仪表放大器](ina/comparison.png)

[输入](ina/input.ir.json) | [画布](ina/web.svg) | [TeX](ina/diagram.tex) | [PDF](ina/diagram.pdf) | [Python](ina/diagram.py) | [Schemdraw](ina/schemdraw.svg)

## 四阶多重反馈低通滤波器

依据 [TI TIDA-060021](https://www.ti.com/tool/TIDA-060021) 的[电路图压缩包](https://www.ti.com/lit/zip/TIDRZ55)，取 TIDA-060021E1(001) 第 1 张图 J4 至 J3 的已装配信号通路。U1A 和 U1B 是同一颗 OPA2810 的双通道。合并已装配的零欧姆跳线，省略未装配元件、连接器和供电调理部分。

![四阶滤波器](lpf/comparison.png)

[输入](lpf/input.ir.json) | [画布](lpf/web.svg) | [TeX](lpf/diagram.tex) | [PDF](lpf/diagram.pdf) | [Python](lpf/diagram.py) | [Schemdraw](lpf/schemdraw.svg)

## 三芯片全加器

按 [Trex4321 的九与非门全加器](https://commons.wikimedia.org/wiki/File:Full_Adder_using_NAND_gates.svg) 录入逻辑关系。依据 [TI SN74HC00 数据手册](https://www.ti.com/lit/ds/symlink/sn74hc00.pdf) 第 5 和 8.4 节选择三颗 SN74HC00N，分配门与引脚。U3 六个闲置输入接地，三个闲置输出各自独立。封装分配是本次实现选择。测试按实际引脚计算全部八组输入的和与进位。

![全加器](adder/comparison.png)

[输入](adder/input.ir.json) | [画布](adder/web.svg) | [TeX](adder/diagram.tex) | [PDF](adder/diagram.pdf) | [Python](adder/diagram.py) | [Schemdraw](adder/schemdraw.svg)

## 同一批输入的前后对照

基线取独立仓提交 `8c7c1a4`。长度为外部导线各段曼哈顿距离之和，单位为画布坐标，不含符号引线。交叉只统计不同网络正交线段内部相交的唯一坐标。端点接触、共线重叠与穿过器件矩形包围盒分别统计。分支点按显式连接处理。

| 电路       | 总长         | 去除同网重复段后的长度 | 折点    | 交叉    | 异网重叠 | 异网端点接触 |
| ---------- | ------------ | ---------------------- | ------- | ------- | -------- | ------------ |
| 仪表放大器 | 13424 → 5524 | 12298 → 5524           | 46 → 23 | 32 → 4  | 2 → 0    | 3 → 0        |
| 四阶滤波器 | 20672 → 5854 | 19296 → 5854           | 66 → 15 | 50 → 4  | 15 → 0   | 18 → 0       |
| 全加器     | 17076 → 4864 | 15984 → 4864           | 84 → 32 | 110 → 0 | 32 → 0   | 29 → 0       |

三个电路均未出现穿过器件的线段。剩余八处交叉都涉及 VCC 或 VEE。跨越处没有连接点。结果只反映给定电路的布线和出图质量，不代表全局最优、符号认证或模拟电路性能。

## 复验

在独立仓根目录运行以下命令。第一条命令中的点也可换成基线源码目录。

```sh
vp exec node scripts/measure-routing.mjs . docs/evidence/multistage/*/input.ir.json
vp exec node --test tests/measure.test.mjs tests/multistage.test.js
python3 docs/evidence/multistage/readback.py
```

回读脚本依赖 Poppler。实测对齐 94 条导线路径和 152 个文本元素，PDF 换算回画布后最大偏差 0.0187。复现后端时需要 JetBrains Maple Mono、XeLaTeX 和 Schemdraw 0.23。在各组目录中运行 `xelatex -no-shell-escape diagram.tex` 和 `python3 diagram.py`，后者输出 diagram.svg，归档时改名为 schemdraw.svg。
