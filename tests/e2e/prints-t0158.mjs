#!/usr/bin/env node
/**
 * T-0158: e2e e prints das telas do pedido com o ajuste do cabeçalho, com as TELAS REAIS e a API REAL (`tests/e2e/api-prints-t0158.ts`,
 * banco efêmero), dados fictícios, 1366×768 e 390×844 com deviceScaleFactor 2:
 *  (a) lista: TabelaFixa com o pedido de exemplo (Vlr. tabela 980,00, Financ. R$ +19,60, Desc. R$ 49,98, Total 949,62), sem rolagem
 *      da página; o menu "Ações ▾" da linha abre por clique de MOUSE (sem navegar para o detalhe) → final-lista-<largura>.png;
 *  (b) Novo pedido: cliente, condição "30 dias" (+2%) e tabela; os itens sem preço digitado mostram o preço base 48,96 e 127,50;
 *      desconto 5% → Total 949,62 no Resumo → final-novo-<largura>.png (página inteira, do topo);
 *  (c) detalhe do pedido de exemplo e (d) formulário da condição com "Financ. (%)" (fumaça: abre sem defeito visível).
 * Uso: `bash tests/e2e/rodar-prints.sh t0158 <pasta>`. Sai 0 se todos os passos passaram; 1 se algum falhou (lista no fim).
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { abrirNavegador, argumento, criarRoteiro, entrar, exigir, novoContexto, semDefeitoVisivel } from './apoio-e2e.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = argumento('base', 'http://localhost:3103');
const SAIDA = argumento('saida', null);
const DADOS = argumento('dados', null);
if (!SAIDA || !DADOS) {
  console.error('uso: node tests/e2e/prints-t0158.mjs --base <url do web> --dados <json do api-prints-t0158.ts> --saida <pasta>');
  process.exit(2);
}
mkdirSync(SAIDA, { recursive: true });
const dados = JSON.parse(readFileSync(DADOS, 'utf8'));
const ADM = { ...dados.usuarios[0], senha: dados.senha };
const M = dados.t0158;
const [EXEMPLO] = M.pedidos;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const LARGURAS = [
  { nome: '1366', viewport: { width: 1366, height: 768 } },
  { nome: '390', viewport: { width: 390, height: 844 } },
];
const pronta = (p) => p.waitForLoadState('networkidle').catch(() => undefined);
/**
 * Abre `caminho` e confere que ficou nele. Logo depois do login, a primeira navegação às vezes é abortada (ERR_ABORTED) ou volta à
 * home pelo /sessao/renovar enquanto o cookie da sessão nova assenta (next dev); tenta de novo até 4 vezes.
 */
async function abrir(p, caminho) {
  for (let i = 0; ; i++) {
    try {
      await p.goto(`${BASE}${caminho}`);
      await pronta(p);
      if (new URL(p.url()).pathname === caminho) return;
    } catch (e) {
      if (!String(e).includes('ERR_ABORTED') || i >= 3) throw e;
    }
    exigir(i < 3, `não ficou em ${caminho}: ${p.url()}`);
    // voltou à home: a sessão nova ainda não assentou; na segunda volta, entra de novo
    if (i === 1) await logar(p);
    await p.waitForTimeout(1_500);
  }
}

/** Login do administrador (e a filial, se a tela pedir); espera a home assentar antes de navegar. */
async function logar(p) {
  await entrar(p, BASE, ADM);
  await p.waitForURL((u) => !new URL(u).pathname.startsWith('/login'));
  if (new URL(p.url()).pathname.startsWith('/filial')) {
    await p.getByRole('radio').first().waitFor();
    await pronta(p);
    await p.getByLabel(/Matriz Manaus/).check();
    await p.getByRole('button', { name: /Continuar|Entrar|Selecionar/ }).click();
    await p.waitForURL((u) => !new URL(u).pathname.startsWith('/filial'));
  }
  await pronta(p);
  await p.waitForTimeout(1_500);
}

const navegador = await abrirNavegador(chromium);
const r = criarRoteiro(SAIDA);

try {
  for (const larg of LARGURAS) {
    const p = await (await novoContexto(navegador, { viewport: larg.viewport, deviceScaleFactor: 2 })).newPage();
    p.setDefaultTimeout(90_000);

    await r.passo(`${larg.nome}: login do administrador`, () => logar(p));

    await r.passo(`${larg.nome}: (a) lista de pedidos na TabelaFixa com o exemplo (980,00 + 19,60 − 49,98 = 949,62) e o menu Ações ▾ por clique de mouse`, async () => {
      await abrir(p, '/pedido/pedidos');
      const linha = p.locator('tr', { hasText: EXEMPLO.total });
      await linha.first().waitFor();
      await pronta(p);
      const texto = (await linha.first().innerText()).replace(/\s+/g, ' ');
      for (const v of [EXEMPLO.tabela, `+${EXEMPLO.financeiro}`, EXEMPLO.desconto, EXEMPLO.total, 'Mercado Sol Ltda', 'C000123', 'Vendedor Rio Negro', '30 dias']) exigir(texto.includes(v), `linha do exemplo sem "${v}": ${texto}`);
      for (const ped of M.pedidos) exigir((await p.locator('tr', { hasText: ped.total }).count()) > 0, `pedido ${ped.total} fora da lista`);
      exigir(!UUID.test(await p.locator('main').innerText()), 'UUID na lista');
      await semDefeitoVisivel(p, `lista ${larg.nome}`);
      await r.print(p, `final-lista-${larg.nome}.png`);

      const gatilho = linha.first().locator('button[aria-haspopup="menu"]');
      await gatilho.scrollIntoViewIfNeeded();
      const caixa = await gatilho.boundingBox();
      exigir(caixa, 'botão Ações ▾ sem caixa');
      const antes = p.url();
      await p.mouse.move(caixa.x + caixa.width / 2, caixa.y + caixa.height / 2);
      await p.mouse.down();
      await p.mouse.up();
      const menu = p.getByRole('menu');
      await menu.waitFor({ timeout: 5_000 });
      exigir(p.url() === antes, `o clique no Ações ▾ navegou: ${p.url()}`);
      exigir((await gatilho.getAttribute('aria-expanded')) === 'true', 'Ações ▾ sem aria-expanded=true');
      const itens = await menu.getByRole('menuitem').allInnerTexts();
      exigir(itens.some((t) => /Duplicar/.test(t)), `itens do menu: ${JSON.stringify(itens)}`); // pedido em análise: Editar à vista, Duplicar no menu
      await r.print(p, `final-lista-acoes-${larg.nome}.png`);
      await p.keyboard.press('Escape');
    });

    await r.passo(`${larg.nome}: (b) Novo pedido com o preço base (48,96 e 127,50) e desconto 5% → Total 949,62`, async () => {
      await abrir(p, '/pedido/pedidos/novo');
      await p.getByRole('combobox', { name: 'Cliente', exact: true }).waitFor();
      await pronta(p);
      const cliente = p.getByRole('combobox', { name: 'Cliente', exact: true });
      await cliente.click();
      await cliente.fill('Mercado');
      await p.getByRole('listbox', { name: 'Sugestões: Cliente' }).getByRole('option', { name: /Mercado Sol/ }).click();
      await p.getByLabel(/^Filial/).selectOption({ label: 'Matriz Manaus Ltda' });
      await p.getByLabel(/^Condição/).selectOption({ label: '30 dias' });
      await p.getByLabel(/^Tabela de preço/).selectOption({ label: 'Tabela Varejo' });
      const escolherProduto = async (n, codigo) => {
        const c = p.getByRole('combobox', { name: `Produto do item ${n}`, exact: true });
        await c.click();
        await c.fill(codigo);
        await p.getByRole('listbox', { name: `Sugestões: Produto do item ${n}` }).getByRole('option', { name: new RegExp(codigo) }).first().click();
      };
      await escolherProduto(1, 'P001');
      await p.getByLabel('Quantidade do item 1', { exact: true }).fill('10');
      await p.getByRole('button', { name: '+ Adicionar item' }).click();
      await escolherProduto(2, 'P002');
      await p.getByLabel('Quantidade do item 2', { exact: true }).fill('4');
      await p.waitForFunction(() => document.querySelector('[aria-label="Preço unitário do item 2"]')?.value === '127,50', null, { timeout: 15_000 }).catch(() => undefined);
      const precos = [await p.getByLabel('Preço unitário do item 1', { exact: true }).inputValue(), await p.getByLabel('Preço unitário do item 2', { exact: true }).inputValue()];
      exigir(JSON.stringify(precos) === JSON.stringify(['48,96', '127,50']), `preço base na tela: ${JSON.stringify(precos)}`);
      await p.getByLabel('Desconto %', { exact: true }).fill('5');
      await p.getByLabel('Desconto %', { exact: true }).blur();
      const resumo = (await p.locator('section', { hasText: 'Resumo' }).last().innerText()).replace(/\s+/g, ' ');
      for (const v of ['999,60', '49,98', '+2,00%', '949,62']) exigir(resumo.includes(v), `Resumo sem "${v}": ${resumo}`);
      await semDefeitoVisivel(p, `novo pedido ${larg.nome}`);
      // Página inteira, do topo (sem rolagem prévia), até a barra de botões do rodapé (Cancelar | Lançar pedido).
      await p.evaluate(() => window.scrollTo(0, 0));
      await p.getByRole('button', { name: 'Lançar pedido' }).waitFor();
      await p.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
      await p.screenshot({ path: join(SAIDA, `final-novo-${larg.nome}.png`), fullPage: true });
      r.prints.push(`final-novo-${larg.nome}.png`);
    });

    await r.passo(`${larg.nome}: (c) detalhe do pedido de exemplo (Itens, Desconto 5%, Financeiro +2,00% e Total)`, async () => {
      await abrir(p, `/pedido/pedidos/${EXEMPLO.id}`);
      await p.getByText(EXEMPLO.total, { exact: false }).first().waitFor();
      await pronta(p);
      const texto = (await p.locator('main').innerText()).replace(/\s+/g, ' ');
      for (const v of [EXEMPLO.total, EXEMPLO.desconto, '+2,00%', '999,60', '48,96', '127,50', 'Tabela Varejo']) exigir(texto.includes(v), `detalhe sem "${v}"`);
      exigir(!UUID.test(texto), 'UUID no detalhe');
      await semDefeitoVisivel(p, `detalhe ${larg.nome}`);
      await r.print(p, `final-detalhe-${larg.nome}.png`);
    });

    await r.passo(`${larg.nome}: (d) formulário da condição "30 dias" com Financ. (%) = 2`, async () => {
      await abrir(p, `/cadastros/condicoes-pagamento/${M.cond30}`);
      const campo = p.getByLabel(/Financ\. \(%\)/);
      await campo.waitFor();
      await pronta(p);
      const v = await campo.inputValue();
      exigir(/^\+?2(,00?)?$/.test(v), `Financ. (%) = "${v}"`);
      await semDefeitoVisivel(p, `condição ${larg.nome}`);
      await r.print(p, `final-condicao-${larg.nome}.png`);
    });
    await p.context().close();
  }
} finally {
  await navegador.close();
}

const falhas = r.resultados.filter((x) => !x.ok);
console.log(JSON.stringify({ base: BASE, passos: r.resultados.length, ok: r.resultados.length - falhas.length, falhas, prints: r.prints }, null, 2));
process.exit(falhas.length ? 1 : 0);
