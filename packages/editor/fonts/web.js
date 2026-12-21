// The service maps /editor/fonts/index.js here so the large DSH face
// never enters the web module graph.
import { install, embed, hanText } from './core.js';
const path = '/editor/fonts/han.woff2';
export function installFonts(doc) {
  install(doc, path);
}
export function embedFonts(svg) {
  return embed(svg);
}
let cached;
export async function prepareFonts(svg) {
  const source = svg.replace(
    /<style>@font-face\{font-family:"JetBrains Maple Mono"[^<]*<\/style>(?=<\/svg>\s*$)/,
    '',
  );
  if (!hanText.test(source)) return embed(source);
  if (!cached) {
    const response = await fetch(path);
    if (!response.ok) throw Error('无法加载中文字体，请重新导出');
    const bytes = new Uint8Array(await response.arrayBuffer());
    cached =
      'data:font/woff2;base64,' + btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
  }
  return embed(source, cached);
}
