// Simulação T-0166: regera PNGs da janela Entidades. Uso: node gerar-entidades.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const D = new URL('./', import.meta.url).pathname;
const nav = await chromium.launch();
for (const [arq, nome] of [['entidades', 'entidades'], ['entidades-enviando', 'entidades-enviando']]) {
  for (const [w, h] of [[1366, 768], [390, 1300]]) {
    const pg = await nav.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
    await pg.goto('file://' + D + arq + '.html');
    await pg.screenshot({ path: `${D}${nome}-${w === 1366 ? 1366 : 390}.png` });
    await pg.close();
  }
}
await nav.close();
