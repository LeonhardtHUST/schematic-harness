import { mkdirSync, readFileSync, copyFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const { version } = JSON.parse(readFileSync('package.json'));
mkdirSync('dist', { recursive: true });
const release = 'schematic-harness-' + version + '.tar.gz';
const files = [
  'apps',
  'packages',
  'spec',
  'docs/standards-audit',
  'examples/design-exchange',
  'docs/editor.md',
  'docs/evidence/0.2.0',
  'docs/evidence/siyuan-3.9.0',
  'docs/evidence/siyuan-windows-3.9.0',
  'docs/evidence/automatic',
  'docs/evidence/multistage',
  'docs/evidence/hdl',
  'docs/evidence/symbols',
  'docs/HDL-SUPPORT-MATRIX.md',
  'docs/HDL-DEVICES.md',
  'docs/HDL-FRONTEND.md',
  'docs/HDL-WEB.md',
  'docs/HDL-VECTOR.md',
  'docs/HDL-FOUR-STATE.md',
  'docs/DELIVERY-HANDOFF.md',
  '.github/workflows/ci.yml',
  'docs/HDL-MAPPING.md',
  'docs/HDL-READBACK.md',
  'docs/HDL-NAND-MAPPING.md',
  'docs/HDL-EXPORT.md',
  'docs/HDL-ROADMAP.md',
  'docs/FEATURE-MATRIX.md',
  'docs/ACCEPTANCE.md',
  'PLAN.md',
  'docs/HDL-EQUIVALENCE.md',
  'formal/lean',
  'docs/evidence/editor-0.2.0.png',
  'README.md',
  'LICENSE',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'vite.config.ts',
  'scripts',
  'plugins/siyuan',
  'plugins/dsh-design',
  'tests',
  'commitlint.config.cjs',
];
execFileSync('tar', [
  '--exclude=dist',
  '--exclude=node_modules',
  '--exclude=__pycache__',
  '--exclude=*.py[cod]',
  '--exclude=*.log',
  '--exclude=.dsh-install',
  '--exclude=.vite-cache',
  '--exclude=.DS_Store',
  '--exclude=Thumbs.db',
  '--exclude=标准化图元参考包*',
  '-czf',
  'dist/' + release,
  ...files,
]);
copyFileSync('plugins/siyuan/dist/package.zip', 'dist/package.zip');
writeFileSync(
  'dist/SHA256SUMS',
  [release, 'package.zip']
    .map(
      (file) =>
        createHash('sha256')
          .update(readFileSync('dist/' + file))
          .digest('hex') +
        '  ' +
        file +
        '\n',
    )
    .join(''),
);
