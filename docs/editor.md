# 图注和画布

拖动位号或数值可以单独移动它。移动器件时，手动摆放的文字跟着移动。旋转器件后，文字仍保持正向。选中器件，点“自动标注”可清除其手动位置。撤销和重做对这两种操作都有效。

![Web 工作台上的 RC 回路](evidence/editor-0.2.0.png)

工作台优先使用系统安装的 HarmonyOS Sans SC，缺少时依次尝试苹方、微软雅黑和系统字体。网络名、芯片型号、模型名、快捷键和配对码优先用 JetBrains Mono，缺字时回退到界面字体。源码、IR、结构化输出和图注保留 JetBrains Maple Mono。

## 两个字段怎样避让

参考 [Arduino UNO Rev3 原理图](https://docs.arduino.cc/resources/schematics/A000066-schematics.pdf) 第一页中 C1、C3 和 U2 附近的标注。下面的顺序是编辑器的排版选择。横向的左右指文字与器件主体哪一端对齐，竖向的左右指文字在哪一侧。

| 器件方向 | 默认位号、数值 | 第一对位置有遮挡 |
| -------- | -------------- | ---------------- |
| 横向     | 左上、左下     | 右上、右下       |
| 竖向     | 右上、右下     | 左上、左下       |

两对都放不下时，先把文字分两行放在器件上方，再试下方，两种情况都让位号在数值上面。接着尝试另一方向的成对位置、跨侧和交换位置。器件、引脚、导线、其他标注和手动放置的文字都会占用空间。初始净距为 6 个画布单位，每轮向外增加 24，最多到 126。仍有遮挡时取相交次数最少的候选，必要时手动拖开。长文字可能跨过器件中心。

电阻主体长 56，位号字号 22，数值 20，网络名 14。被动器件的普通十进制数值可按工程单位显示，如 `1000 Ω` 显示为 `1 kΩ`。工程保留原始数值和 SPICE 字段。新图稿中，只有一个直流电压源和无源器件组成的单回路可按端子顺序自动展开，适用范围为 3 到 8 个器件。已有布局优先。

## 保存和导出

工程把相对器件中心的坐标保存在 `layout.parts[].labels.ref` 和 `layout.parts[].labels.value`。图注位置不进入电气 IR。工作台顶部的 SVG 和思源图片保留画布排版。检查器预览和外部源码使用各自的布局。

[JetBrains Maple Mono 子集和许可](../packages/editor/fonts/README.md)随工程分发。外部 Schemdraw 和支持 fontspec 的 TeX 引擎需要在运行环境安装字体。pdfTeX 使用默认等宽字体。源码测试只检查生成内容，不执行排版引擎。

## 工作台操作

按 Ctrl+S 或 ⌘S 保存。用顶部两端的按钮开关工作空间和检查器。窄窗口中的面板可以按 Esc 收起。IR 校验失败后，编辑框会保留原文以便修正。工具栏分组、窗口缩小时收起侧栏和保存快捷键分别参考 Apple 的[工具栏](https://developer.apple.com/design/human-interface-guidelines/toolbars)、[侧栏](https://developer.apple.com/design/human-interface-guidelines/sidebars)和[键盘](https://developer.apple.com/design/human-interface-guidelines/keyboards)指南。
