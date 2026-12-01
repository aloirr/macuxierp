// Simulação T-0166: PNGs das entidades da plataforma. Uso: node gerar-entidades-plataforma.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const D = new URL('./', import.meta.url).pathname;
const alt = { 'plat-entidades': [900, 0], 'plat-entidades-acoes': [900, 0], 'nova-entidade': [900, 844], 'ver-entidade-publicada': [900, 844], 'nova-versao-rascunho': [900, 844], nova: [900, 1300], 'editar-integracao': [900, 900], 'entidades-sem-tabela': [900, 830], integracao: [900, 0], 'teste-ok': [900, 0], 'teste-falhou': [900, 0] };
const nav = await chromium.launch();
for (const [arq, [h1, h2]] of Object.entries(alt)) {
  for (const w of [1366, 390]) {
    const pg = await nav.newPage({ viewport: { width: w, height: w === 1366 ? h1 : (h2 || 844) }, deviceScaleFactor: 2 });
    await pg.goto('file://' + D + arq + '.html');
    await pg.screenshot({ path: `${D}${arq}-${w}.png`, fullPage: !h2 && w === 390 || (!h2 && w === 1366) });
    await pg.close();
  }
}
await nav.close();
