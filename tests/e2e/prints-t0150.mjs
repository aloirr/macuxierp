#!/usr/bin/env node
/**
 * T-0150: prints 1366×768 e 390×844 (deviceScaleFactor 1, para conferência) da grade "Itens de preço" da tabela PA1 com a base de
 * mais de 250 produtos (`tests/e2e/api-prints-t0150.ts`, a massa do `api-real.ts`), com as TELAS REAIS e a API REAL, dados fictícios:
 * (a) a página aberta, coluna Produto com "código · descrição"; (b) as sugestões abertas depois de digitar "P0" no Produto da linha 1.
 * Cada print é conferido: nenhum UUID, nenhum texto técnico, e a geometria da lista de sugestões (dentro da janela, sem corte pela
 * rolagem da grade) vai no resultado (`medidas`) para a revisão.
 *
 * Uso: `bash tests/e2e/rodar-prints.sh t0150 <pasta>`, ou à mão:
 *   node tests/e2e/prints-t0150.mjs --base http://localhost:3103 --dados <json da API> --saida <pasta>
 * Sai 0 se todos os passos passaram; 1 se algum falhou (lista no fim).
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { abrirNavegador, argumento, criarRoteiro, entrar, exigir, novoContexto, semDefeitoVisivel } from './apoio-e2e.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = argumento('base', 'http://localhost:3103');
const SAIDA = argumento('saida', null);
const DADOS = argumento('dados', null);
if (!SAIDA || !DADOS) {
  console.error('uso: node tests/e2e/prints-t0150.mjs --base <url do web> --dados <json do api-prints-t0150.ts> --saida <pasta>');
  process.exit(2);
}
mkdirSync(SAIDA, { recursive: true });
const dados = JSON.parse(readFileSync(DADOS, 'utf8'));
const ADM_A = { ...dados.usuarios.find((u) => u.empresa === 'loja-a' && u.perfil === 'administrador'), senha: dados.senha };
const PRECOS = dados.precos;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const rotuloProduto = (x) => `${x.codigo} · ${x.descricao}`;
const LARGURAS = [
  { nome: '1366', viewport: { width: 1366, height: 768 } },
  { nome: '390', viewport: { width: 390, height: 844 } },
];

const navegador = await abrirNavegador(chromium);
const r = criarRoteiro(SAIDA);
const medidas = {};

try {
  for (const larg of LARGURAS) {
    const p = await (await novoContexto(navegador, { viewport: larg.viewport, deviceScaleFactor: 1 })).newPage();
    p.setDefaultTimeout(90_000);
    const combo = p.getByRole('combobox', { name: 'Produto, linha 1', exact: true });

    await r.passo(`${larg.nome}: login do administrador de A na Matriz Manaus`, async () => {
      await entrar(p, BASE, ADM_A);
      await p.waitForURL(/\/filial/);
      await p.getByRole('radio').first().waitFor();
      await p.waitForLoadState('networkidle').catch(() => undefined);
      await p.getByLabel(/Matriz Manaus/).check();
      await p.getByRole('button', { name: /Continuar|Entrar|Selecionar/ }).click();
      await p.waitForURL((u) => new URL(u).pathname === '/');
    });

    await r.passo(`${larg.nome}: (a) Itens de preço da PA1 com a coluna Produto pelo nome, sem UUID`, async () => {
      await p.goto(`${BASE}/cadastros/tabelas-preco/${PRECOS.tabela.id}/itens`);
      await combo.waitFor();
      await p.waitForLoadState('networkidle').catch(() => undefined);
      const produtos = await p.locator('main input[role="combobox"]').evaluateAll((es) => es.map((e) => e.value));
      const esperados = PRECOS.itens.map(rotuloProduto);
      exigir(JSON.stringify([...produtos].sort()) === JSON.stringify([...esperados].sort()), `coluna Produto: ${JSON.stringify(produtos)}`);
      exigir(!UUID.test(await p.locator('main').innerText()) && !produtos.some((v) => UUID.test(v)), 'UUID na tela');
      await semDefeitoVisivel(p, `itens de preço ${larg.nome}`);
      const campo = await combo.boundingBox();
      const celula = await combo.evaluate((e) => { const td = e.closest('td'); const b = td?.getBoundingClientRect(); return b ? { x: b.x, w: b.width } : null; });
      medidas[`${larg.nome}-campo`] = { campo, celula };
      await r.print(p, `t0150-a-itens-preco-${larg.nome}.png`);
    });

    await r.passo(`${larg.nome}: (b) sugestões abertas depois de digitar "P0" no Produto da linha 1 (20 opções, dentro da janela)`, async () => {
      await combo.scrollIntoViewIfNeeded();
      await combo.click();
      await combo.fill('P0');
      const lista = p.getByRole('listbox', { name: 'Sugestões: Produto, linha 1' });
      await lista.getByRole('option').first().waitFor();
      const n = await lista.getByRole('option').count();
      exigir(n === 20, `sugestões: ${n}`);
      await p.waitForTimeout(300);
      const caixa = await lista.boundingBox();
      const campo = await combo.boundingBox();
      const tela = p.viewportSize();
      // a lista é fixa (não rola com a grade): o que passa da janela fica fora de alcance
      const visivel = await lista.evaluate((ul) => {
        const b = ul.getBoundingClientRect();
        const topo = document.elementFromPoint(Math.min(b.left + 8, innerWidth - 1), Math.min(b.top + 12, innerHeight - 1));
        return { porCima: Boolean(topo && ul.contains(topo)), rolaDentro: ul.scrollHeight > ul.clientHeight };
      });
      medidas[`${larg.nome}-lista`] = { lista: caixa, campo, janela: tela, ...visivel };
      await r.print(p, `t0150-b-sugestoes-${larg.nome}.png`);
      exigir(caixa && caixa.x >= 0 && caixa.x + caixa.width <= tela.width + 1, `lista de sugestões passa da janela na horizontal: x=${caixa?.x} largura=${caixa?.width} janela=${tela.width}`);
      exigir(caixa && caixa.y + Math.min(caixa.height, 60) <= tela.height, `lista de sugestões começa abaixo da janela: y=${caixa?.y}`);
      exigir(visivel.porCima, 'a lista de sugestões está por baixo de outro elemento');
      await combo.press('Escape');
    });
    await p.context().close();
  }
} finally {
  await navegador.close();
}

const falhas = r.resultados.filter((x) => !x.ok);
console.log(JSON.stringify({ base: BASE, passos: r.resultados.length, ok: r.resultados.length - falhas.length, falhas, prints: r.prints, medidas }, null, 2));
process.exit(falhas.length ? 1 : 0);
