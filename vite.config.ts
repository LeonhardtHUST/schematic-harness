import { defineConfig } from 'vite-plus';
export default defineConfig({
  fmt: {
    singleQuote: true,
    ignorePatterns: [
      'spec/**',
      '**/dist/**',
      'docs/standards-audit/**',
      'tests/fixtures/**',
      'examples/design-exchange/adder/**',
      'examples/design-exchange/adder-pages/**',
      // 许可证原文含两空格硬换行，保留原始排版字节
      'LICENSE-LyPL-NA-v1.md',
      'docs/evidence/automatic/*/input.ir.json',
      'docs/evidence/multistage/*/input.ir.json',
      'docs/evidence/hdl/adder/*.yosys.json',
      'pnpm-lock.yaml',
    ],
  },
  lint: { ignorePatterns: ['spec/**', '**/dist/**'] },
});
