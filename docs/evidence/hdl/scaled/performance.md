# 逐输出证明的性能复测

[固定输入](cascade.v)有 128 个一位输入、254 个逻辑门和三个输出 P、Q、R。两版均从同一份原文开始，使用默认逻辑图，不附端子表或额外参考。每次都在新的空目录编译 Lean 模块。输入原文的 SHA-256 为 `f00562486f3f406639f9bf7075097dd330f85d27e0f028f12d4163d026fd74ce`。

两版均须检查词法、语法、调度、输出等价和完整性，证书必须含 `ConeCircuit.complete`，且每个受检定理都无公理依赖。旧版审计 15 项，本轮增加调度优化的正确性定理 `Scaled.readyEq`。[回执](report.json)保存本轮 Lean 文件摘要和实际结论。

## 本机记录

Linux x86_64，Node 26.15.1，Lean 4.8.0。每个 Lean 子进程使用一个工作线程，内存上限 1536 MiB，超时 120 秒。GNU time 记录整个命令的墙钟秒数、用户态和内核态 CPU 秒数之和，以及各进程常驻内存的最高值。同期有其他任务在运行。

| 顺序 | 版本      | 墙钟秒 | CPU 秒 |  峰值 KiB | 输出 |
| ---- | --------- | -----: | -----: | --------: | ---- |
| 1    | `6c2d7b7` |  97.06 |  86.56 | 1,068,956 | 3/3  |
| 2    | 本轮      |  80.13 |  74.33 | 1,093,164 | 3/3  |
| 3    | 本轮      | 146.58 |  98.86 |   795,052 | 3/3  |
| 4    | `6c2d7b7` | 133.55 | 103.44 | 1,145,248 | 3/3  |

两组的 CPU 用时分别减少 14.1% 和 4.4%。第一组实际等待时间缩短 16.93 秒，调换运行顺序后反而增加 13.03 秒。在这台并发运行其他任务的机器上，还不能断言总耗时稳定下降。

两组中，输出证明 `ConeCircuit` 的峰值都下降，分别从 1,068,956 KiB 降至 804,124 KiB、从 1,046,416 KiB 降至 795,052 KiB。公共输入检查 `ConeInputs` 仍是最耗时的阶段，第一组从 61.84 秒降到 42.99 秒，第二组从 79.43 秒增至 93.95 秒。第一组的整次内存峰值也出现在公共输入检查，比旧版高 24,208 KiB。

## 复测命令

从安装好依赖的仓库根目录运行。先导出旧提交的代码，避免切换当前工作树。每次运行前确认 `lean --version` 为 4.8.0。设置了 `SCHEMATIC_LEAN` 时，脚本使用该路径。

```sh
set -e
output=$(mktemp -d)
base="$output/original"
mkdir "$base"
git archive 6c2d7b7 package.json packages scripts formal/lean | tar -xC "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
fixture="$PWD/docs/evidence/hdl/scaled/cascade.v"
sha256sum "$fixture"
run_proof_sample() {
  /usr/bin/time -f 'elapsed=%e user=%U system=%S max_rss_kib=%M' \
    node "$1/scripts/hdl-prove-cones.mjs" "$fixture" "$output/$2.json" \
    > "$output/$2.result.json"
}
run_proof_sample "$base" old-first
run_proof_sample "$PWD" new-second
run_proof_sample "$PWD" new-first
run_proof_sample "$base" old-second
```

计时包含启动、数据读写以及全部模块的编译和审计。分阶段观测时，将 `SCHEMATIC_LEAN` 指向下面的可执行脚本。它把计时写到独立文件，保留 Lean 的标准输出和错误输出供证明服务检查。每次观测用新的日志路径，运行后检查各阶段是否都成功。

```bash
#!/bin/bash
exec /usr/bin/time -a -o /tmp/scaled-lean-stages.log \
  -f "${!#} %e %M %U %S" lean "$@"
```
