// Simulação T-0166: janela "Zerar" limpa. Parte do HTML de nova.html (mesma tela escurecida) e troca só a janela.
// Uso: node gerar-zerar.mjs (precisa de playwright; NODE_PATH ajuda fora do pnpm).
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const D = new URL('./', import.meta.url).pathname;
const base = readFileSync(D + 'nova.html', 'utf8');
const corte = base.indexOf('<div class="mx-janela-veu');

const janela = (digitado) => `<div class="mx-janela-veu"><div class="mx-janela mx-janela-media" role="alertdialog" aria-modal="true" aria-label="Zerar Filiais"><div class="mx-janela-cab"><h2 class="mx-janela-titulo">Zerar Filiais</h2><button class="mx-janela-x" aria-label="Fechar">✕</button></div><div class="mx-janela-corpo "><p style="margin:0;font-size:var(--mx-tamanho-base);color:var(--mx-cor-grafite)">Apaga as filiais no ERP e inativa no Macuxi FDV. Também zera Vendedores, Tabelas de preço, Estoque e Clientes.</p><p style="margin:0;font-size:var(--mx-tamanho-texto);color:var(--mx-cor-texto-secundario)">1 filial com nota fiscal fica.</p><div><label class="rot" for="z">Digite ZERAR para confirmar</label><input id="z" class="cmp" value="${digitado ? 'ZERAR' : ''}" autocomplete="off" style="max-width:240px"></div></div><div class="mx-janela-rodape" style="justify-content:space-between"><button class="mx-botao-secundario">Cancelar</button><button class="mx-botao-destrutivo"${digitado ? '' : ' disabled aria-disabled="true"'}>Zerar</button></div></div></div></div></body></html>`;

const nav = await chromium.launch();
for (const [nome, dig] of [['zerar', false], ['zerar-digitado', true]]) {
  writeFileSync(D + nome + '.html', base.slice(0, corte) + janela(dig));
  for (const [w, h] of [[1366, 768], [390, 844]]) {
    const pg = await nav.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
    await pg.goto('file://' + D + nome + '.html');
    await pg.screenshot({ path: `${D}${nome}-${w}.png` });
    await pg.close();
  }
}
await nav.close();
