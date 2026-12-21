import { execFileSync } from 'node:child_process';
import { mkdirSync, copyFileSync, writeFileSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

// Build a dependency-free circuit glyph for the marketplace package.
function png(width, height) {
  const row = width * 3 + 1,
    pixels = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const u = (x - width / 2) / height,
        v = (y - height / 2) / height;
      const pad = Math.hypot(Math.abs(u) - 0.32, v) < 0.055;
      const wire = Math.abs(v) < 0.018 && Math.abs(u) < 0.32 && Math.abs(u) > 0.18;
      const body = Math.abs(u) < 0.2 && Math.abs(v) < 0.105;
      const offset = y * row + x * 3 + 1;
      pixels.set(pad ? [247, 188, 82] : body || wire ? [215, 254, 238] : [11, 64, 74], offset);
    }
  function int(n) {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  }
  function chunk(tag, data) {
    const b = Buffer.concat([Buffer.from(tag), data]);
    return Buffer.concat([int(data.length), b, int(crc32(b))]);
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([int(width), int(height), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const root = fileURLToPath(new URL('.', import.meta.url));
const out = join(root, 'dist');
mkdirSync(out, { recursive: true });
const stage = mkdtempSync(join(out, 'build-'));
const bundle = join(stage, 'package.zip');
try {
  for (const file of ['README.md', 'plugin.json'])
    copyFileSync(join(root, file), join(stage, file));
  copyFileSync(join(root, 'plugin.cjs'), join(stage, 'index.js'));
  copyFileSync(join(root, '../../LICENSE'), join(stage, 'LICENSE'));
  copyFileSync(join(root, '../../packages/editor/fonts/OFL.txt'), join(stage, 'OFL.txt'));
  writeFileSync(join(stage, 'icon.png'), png(160, 160));
  writeFileSync(join(stage, 'preview.png'), png(1024, 768));
  if (process.platform === 'win32')
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command', 'Compress-Archive -Path * -DestinationPath package.zip'],
      { cwd: stage, stdio: 'inherit' },
    );
  else
    execFileSync(
      'zip',
      [
        '-q',
        'package.zip',
        'plugin.json',
        'README.md',
        'LICENSE',
        'OFL.txt',
        'index.js',
        'icon.png',
        'preview.png',
      ],
      { cwd: stage, stdio: 'inherit' },
    );
  renameSync(bundle, join(out, 'package.zip'));
} finally {
  rmSync(stage, { recursive: true, force: true });
}
