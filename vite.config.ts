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
      'docs/evidence/automatic/*/input.ir.json',
      'docs/evidence/multistage/*/input.ir.json',
      'docs/evidence/hdl/adder/*.yosys.json',
      'pnpm-lock.yaml',
    ],
  },
  lint: { ignorePatterns: ['spec/**', '**/dist/**'] },
});
