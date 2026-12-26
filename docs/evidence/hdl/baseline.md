# M0 · HDL-001 回归基线

测试对象为 `c052f5d` 的程序与样例，路线文档提交 `486eb39` 未改变这些文件。本记录用于对照后续 HDL 与 Lean 改动。

## 全量测试

在仓库根目录用 Node.js 26.15.1 运行 `package.json` 的测试命令。

```sh
node --test --test-concurrency=4 tests packages plugins
```

首次在受限沙箱内运行时，Runner 和本地服务的四个测试文件失败，复查发现本地套接字监听被拒绝（`listen EPERM`）。经授权在允许本地监听的环境重跑，700 项中 696 项通过，0 失败，4 项浏览器测试因未设置 `SCHEMATIC_EDITOR_BROWSER` 跳过。

用 Playwright 缓存的 Chromium（构建号 1234）补跑四项浏览器测试。首次并行执行时三项通过，独立图注用例等候配对框可见超过 9 秒。该项单测通过，随后串行重跑四项全部通过。超时原因未确定。

```sh
SCHEMATIC_EDITOR_BROWSER="$HOME/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome" \
  node --test --test-concurrency=1 tests/browser.test.js packages/editor/browser.test.js
```

## 三种绘图输出

```sh
node --test tests/multistage.test.js
python3 docs/evidence/multistage/readback.py
```

[多级电路测试](../../../tests/multistage.test.js)通过。三份裸 IR 生成的工作台 SVG、CircuiTikZ 源码和 Schemdraw 源码均与[归档](../multistage/README.md)逐字节一致。全加器按实际封装引脚计算，八组输入均满足加法关系。

[图稿回读](../multistage/readback.py)使用 Python 3.12.3 与 Poppler 24.02.0 对照归档中的工作台 SVG、PDF 和 Schemdraw SVG，共核对 94 条导线路径和 147 个标签。

| 样例           | 导线 | 标签 | PDF 最大偏差（画布单位） |
| -------------- | ---: | ---: | -----------------------: |
| 仪表放大器     |   25 |   39 |                   0.0115 |
| 四阶低通滤波器 |   31 |   42 |                   0.0187 |
| 三芯片全加器   |   38 |   66 |                   0.0161 |

本轮没有重新执行导出的 TeX 或 Python。当前 PATH 未找到 XeLaTeX，导入 Schemdraw 0.23 时 Matplotlib 报告与 NumPy 2.5.2 的二进制兼容问题。归档回读只核验既有图稿，无法确认当前环境可重新出图。
