# 从原理图导出 Verilog

在工作台打开[裸 IR](evidence/multistage/adder/input.ir.json)，点击画布下方的 Verilog，读取[接口 JSON](evidence/hdl/adder/interface.json)或手填同样的字段。生成后可以从端口或器件引脚定位源码行，切换写法或修改接口会清空旧预览。共享协议为 `operate({ action: 'verilog', ir, options: { contract, style } })`。有人工交点确认的图稿须在签发记录的会话中导出。命令行每次新建会话。

[导出脚本](../scripts/hdl-export.mjs)接收裸 IR 或 `schematic-project/1` 工程、[端口与封装约定](HDL-DEVICES.md)及一个尚不存在的输出目录。用仓库中的全加器复现时，在根目录运行以下命令。导出只写数据文件，不会调用编译器或仿真器。

```sh
out="$(mktemp -d)/adder"
node scripts/hdl-export.mjs docs/evidence/multistage/adder/input.ir.json \
  docs/evidence/hdl/adder/interface.json "$out"
```

| 文件                                     | 用途                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| `logic.json`、`origins.json`             | 保留全部逻辑节点及其来源，可查到每个门的型号、位号、信号名和引脚号。     |
| `assign.v`、`structural.v`               | 分别用连续赋值和门原语表达单比特组合逻辑。常量和输出连接均使用连续赋值。 |
| `assign.map.json`、`structural.map.json` | 将原始端口名、逻辑节点 ID 映射到相应文件的 Verilog 名称和行号。          |

可选的 [`--vector-source`](HDL-VECTOR.md) 按参考文件的总线声明恢复位序。只有端口、模块名及组合行为与指定源文件一致时才会写入两份总线输出。

## 对照器件和源码

[emitVerilog](../packages/hdl/index.js) 接收 [Logic IR](../spec/logic-ir/README.md) 和可选的 `{style: 'assign'}` 或 `{style: 'structural'}`，默认连续赋值。返回 `source` 和下列映射字段。

- `moduleName` 是生成的模块名。`ports[name]` 记录端口名和从 1 开始的声明行，输出另有 `driverLine`。端口按输入、输出分组，组内按名称排序。实例化时按名称连接，避免依赖位置。
- `nodes[id]` 记录生成的信号名、逻辑驱动行 `line` 和有序操作数 `args`。例如 `COUT` 由 `U3.A` 驱动，映射中的第二个操作数为 `U2_A`。根据 `origins.json` 可追溯到 U3 的 2 脚和网络 NXC。
- `omittedNodeIds` 列出不会影响任何输出的节点。先校验全图，再省略闲置逻辑。全加器导出九个 NAND，未输出 GND 和 U3.B–D。闲置接线仍由封装检查单独核对。

生成目标是 Verilog-2005。名称保留合法简单标识符，将其他字符换成下划线，为关键字、数字或美元符号开头的名称增加前导下划线，重名时附加数字后缀。端口与内部信号共用名称空间。重新命名后请通过映射查询，不能通过替换下划线恢复原始名称。

## 独立仿真

下列命令在开发环境中显式调用 Icarus Verilog 的 `iverilog` 和 `vvp`，仅用于可信的全加器导出文件。可通过环境变量 `IVERILOG_BASE` 指定解压后的 ivl 目录。Linux x86_64 实测 Ubuntu 版 12.0-2build2。

```sh
node scripts/hdl-sim.mjs "$out/assign.v"
node scripts/hdl-sim.mjs "$out/structural.v"
SCHEMATIC_TEST_ICARUS=1 node --test tests/hdl/verilog.test.js
```

[仿真脚本](../scripts/hdl-sim.mjs)按端口名连接独立测试台，用自然数加法分别核对 SUM 和 COUT，输出源文件 SHA-256、输入组数和失败向量。退出码 0 表示八组全部通过，1 表示存在不一致，2 表示工具或运行异常。

[定向测试](../tests/hdl/verilog.test.js)在启用 Icarus 时实测了两种输出。真实封装全加器和覆盖所有八种操作的混合门全加器均通过八组输入。将 U3.A 的第二个操作数换成第一个后，两种格式均只有 011、101 失败。普通测试不调用外部仿真器。另见[回读与证明记录](evidence/hdl/README.md)。
