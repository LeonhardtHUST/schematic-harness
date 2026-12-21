import { defineConfig } from 'vite-plus';
export default defineConfig({
  fmt: {
    singleQuote: true,
    ignorePatterns: [
      'spec/**',
      '**/dist/**',
      'docs/standards-audit/**',
      'tests/fixtures/**',
      'pnpm-lock.yaml',
    ],
  },
  lint: { ignorePatterns: ['spec/**', '**/dist/**'] },
});
