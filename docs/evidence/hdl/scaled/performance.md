# 逐输出证明的性能复测

比较 `784c5aa`（A）和本轮版本（B）。每次先编译公共模块，再核对词法、语法、调度和各输出的行为。以下三项依次执行四轮，版本顺序为 A、B、B、A。

| 工作负载 | 输入及判定                                                                                                                                      |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 整图     | [cascade.v](cascade.v)，128 个一位输入、254 个逻辑门。P、Q、R 全部通过，取得 `ConeCircuit.complete`                                             |
| 拆批     | [mixed.v](mixed.v) 对照把 MIDDLE 的异或换成与的参考文件。先整批失败，再按 FIRST、FIRST + MIDDLE、FIRST + THIRD 的顺序检查。最后仅 MIDDLE 未通过 |
| 单输出   | 从 [neighbors.v](neighbors.v) 和 [reverse.v](reverse.v) 的[部分证明](partial.proof.json)单独重放 Y11。局部检查通过，整图仍为 `complete: false`  |

三项均使用默认命令行入口，不附物理端子表。[工作台端子表](workbench.json)和[真实超时](timeout.json)单独验证，后者用未改动的 `mixed.v`，与计时用的错误参考文件分开。

## 本机记录

Linux x86_64（WSL2），AMD Ryzen 7 7840H，16 个逻辑 CPU，Node 26.15.1，Lean 4.8.0。用 `taskset` 限制 Node 和所有子进程只能在逻辑 CPU 14、15 上运行。每个 Lean 子进程使用一个工作线程，内存上限 1536 MiB，默认超时 120 秒。宿主同时还有其他任务，无法独占机器或这两个 CPU。表中负载为每次启动前 `/proc/loadavg` 的一分钟均值。

GNU time 记录命令总墙钟时间、用户态和内核态 CPU 秒数之和以及最大常驻内存。最后一列是 `ConeInputs` 从创建子进程到退出的墙钟时间，已计入总时间。

| 工作负载 | 版本和轮次 |  负载 | 墙钟秒 | CPU 秒 |  峰值 KiB | 公共输入秒 |
| -------- | ---------- | ----: | -----: | -----: | --------: | ---------: |
| 整图     | A1         | 28.16 |  64.41 |  60.16 | 1,095,240 |     34.024 |
| 整图     | B1         | 19.23 |  53.71 |  53.58 |   973,324 |     26.988 |
| 整图     | B2         | 14.48 |  45.62 |  45.26 |   973,376 |     22.498 |
| 整图     | A2         | 16.85 | 106.97 |  97.33 | 1,095,476 |     66.485 |
| 拆批     | A1         | 22.93 |  26.70 |  26.05 |   689,576 |      2.689 |
| 拆批     | B1         | 16.22 |  23.44 |  23.36 |   689,576 |      2.284 |
| 拆批     | B2         | 15.25 |  23.92 |  23.64 |   689,588 |      2.616 |
| 拆批     | A2         | 24.58 | 105.80 |  74.89 |   689,508 |     10.597 |
| 单输出   | A1         | 20.49 |  29.70 |  29.53 |   689,576 |     13.537 |
| 单输出   | B1         | 15.67 |  25.19 |  25.15 |   689,660 |      8.946 |
| 单输出   | B2         | 15.64 |  41.44 |  40.65 |   689,580 |     15.899 |
| 单输出   | A2         | 32.88 |  86.12 |  60.28 |   672,476 |     38.820 |

两次整图核验的内存峰值都下降了 11.1%。首次比较时，整图 CPU 用时从 60.16 秒降到 53.58 秒。交换顺序后从 97.33 秒降到 45.26 秒。两次测得的降幅相差较大，拆批和单输出重放的时间也有波动。固定 CPU 亲和性仍无法排除宿主争用，不能把这几次的时间差直接当成稳定加速比。

### Lean 检查量

另用 Lean 的心跳计数观察证明过程的工作量。两版使用相同的四份整图输入文件，摘要见[首个用例](report.json)。在 `ConeInputs.lean` 的临时副本中，紧挨 `theorem sourceScan` 前插入 `run_cmd do IO.eprintln ("START " ++ toString (← IO.getNumHeartbeats))`。在 `def readSelection` 前插入同一句，将 `"START "` 换成 `"END "`。用 `-j 1 -s 65536 -M 1536` 重新编译各自的分锥模块，继续检查输出、文件绑定和完整性。两版的 16 项公理审计结果完全相同。

| 版本 | 第一处读数 |  第二处读数 | 两处之间的增量 |
| ---- | ---------: | ----------: | -------------: |
| A    |  5,000,901 | 122,996,254 |    117,995,353 |
| B    |  5,647,867 |  92,035,498 |     86,387,631 |

两处间的心跳增量下降 26.8%。这段包括词法、语法、调度及接口检查，也包含位于两处之间的辅助声明。部分声明在新版中移到了第一处之前。直接比较第二处的累计读数，下降 25.2%。这些是 Lean 内部计数，不能按相同比例换算成实际用时。正式归档和上表计时均使用未加计数语句的源码。

## 如何复测

在仓库根目录执行。先准备 Node、Lean 4.8.0 和 GNU time，保证 CPU 14、15 可用。A、B 各使用自己的部分证明，因为归档会绑定当时的 Lean 模块摘要。源码和各输出支持集保持一致。每次由 CLI 在新的空目录中编译全部模块，不跨进程复用编译产物。操作系统文件缓存未清空。

```bash
set -eu
tmp=$(mktemp -d)
base="$tmp/old"
root="$PWD"
mkdir "$base"
git archive 784c5aa package.json packages scripts formal/lean docs/evidence/hdl/scaled | tar -xC "$base"
ln -s "$root/node_modules" "$base/node_modules"
runtime=$(vp exec node -p process.execPath)
d=docs/evidence/hdl/scaled
sed 's/A \^ B/A \& B/' "$d/mixed.v" > "$tmp/broken.v"
cat > "$tmp/watch.mjs" <<'JS'
import { channel } from 'node:diagnostics_channel';
import { appendFileSync } from 'node:fs';
channel('child_process').subscribe(({ process: child }) => {
  const start = performance.now();
  child.once('exit', (status, signal) => {
    const row = [child.spawnargs.at(-1), status, signal, Math.round(performance.now() - start)];
    appendFileSync(process.env.SAMPLE_STAGES, row.join(' ') + '\n');
  });
});
JS
measure_cones() {
  local prefix="$tmp/$1" expected=$2 code=0
  shift 2
  cat /proc/loadavg
  SAMPLE_STAGES="$prefix.stages" taskset -c 14-15 /usr/bin/time -q -f '%e %M %U %S' \
    "$runtime" --import "$tmp/watch.mjs" scripts/hdl-prove-cones.mjs "$@" > "$prefix.json" || code=$?
  test "$code" -eq "$expected"
  grep -E '^Cone(Inputs|Circuit)' "$prefix.stages"
}
for run in A1 B1 B2 A2; do
  case "$run" in A*) cd "$base" ;; B*) cd "$root" ;; esac
  measure_cones "$run-full" 0 "$d/cascade.v" "$tmp/$run-full.proof.json"
  measure_cones "$run-mixed" 2 "$d/mixed.v" "$tmp/$run-mixed.proof.json" --reference "$tmp/broken.v"
  measure_cones "$run-single" 0 --check "$d/partial.proof.json" --output Y11
done
cd "$root"
```

复验时还要比较每次输出的 JSON。整图应有 16 项审计，部分证明应有 15 项，各自的 `axioms` 为空。对同一工作负载，剔除随代码版本变化的 `.lean` 文件摘要后，状态、输出顺序、支持集、未通过原因、其余文件摘要和全部审计目标必须相同。单靠退出码 2 无法区分预期的部分证明和执行失败。

## 上轮记录

下面保留从 `6c2d7b7` 到 `784c5aa` 的整图测试。较早版本审计 15 项，`784c5aa` 增加了调度定理 `Scaled.readyEq`。这些数字记录在另一次运行中，不与上表直接比较。

| 顺序 | 版本      | 墙钟秒 | CPU 秒 |  峰值 KiB | 输出 |
| ---- | --------- | -----: | -----: | --------: | ---- |
| 1    | `6c2d7b7` |  97.06 |  86.56 | 1,068,956 | 3/3  |
| 2    | `784c5aa` |  80.13 |  74.33 | 1,093,164 | 3/3  |
| 3    | `784c5aa` | 146.58 |  98.86 |   795,052 | 3/3  |
| 4    | `6c2d7b7` | 133.55 | 103.44 | 1,145,248 | 3/3  |

两组的 CPU 用时分别减少 14.1% 和 4.4%。第一组实际等待时间缩短 16.93 秒，调换运行顺序后反而增加 13.03 秒。

两组中，输出证明 `ConeCircuit` 的峰值都下降，分别从 1,068,956 KiB 降至 804,124 KiB、从 1,046,416 KiB 降至 795,052 KiB。公共输入检查 `ConeInputs` 仍是最耗时的阶段，第一组从 61.84 秒降到 42.99 秒，第二组从 79.43 秒增至 93.95 秒。第一组的整次内存峰值也出现在公共输入检查，比旧版高 24,208 KiB。
