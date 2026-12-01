// Simulação T-0166: regera PNGs da janela Entidades. Uso: node gerar-entidades.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const D = new URL('./', import.meta.url).pathname;
const alt390 = { entidades: 1980, 'entidades-enviando': 1980, nova: 920, 'chave-gerada': 560, 'trocar-versao': 1980, 'trocar-versao-testar': 2040 };
const nav = await chromium.launch();
for (const [arq, nome] of [['entidades', 'entidades'], ['entidades-enviando', 'entidades-enviando'], ['nova', 'nova'], ['chave-gerada', 'chave-gerada'], ['trocar-versao', 'trocar-versao'], ['trocar-versao-testar', 'trocar-versao-testar']]) {
  for (const [w, h] of [[1366, 900], [390, alt390[arq]]]) {
    const pg = await nav.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
    await pg.goto('file://' + D + arq + '.html');
    await pg.screenshot({ path: `${D}${nome}-${w === 1366 ? 1366 : 390}.png` });
    await pg.close();
  }
}
await nav.close();
