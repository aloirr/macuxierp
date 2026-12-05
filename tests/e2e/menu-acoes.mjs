#!/usr/bin/env node
/**
 * T-0099 (A-1 a A-4 do plano da v0.3.13): o botão "Ações" das linhas, no Chromium, pela regra de docs/marca/botao-acoes.md.
 * O designer-ux não tem jsdom: Esc, clique fora, rolagem, setas e o alvo de 44 px só se provam aqui.
 *
 * Dois modos:
 *   --bancada [--ui <raiz do repositório com packages/ui>] --saida <pasta>
 *       monta `tests/e2e/menu-acoes-bancada.tsx` com o esbuild (o `MenuAcoes` de packages/ui, tokens.css e botoes.css),
 *       abre em arquivo local e confere o componente em 1280 e 390, com o gatilho na 1ª e na última linha visível de um
 *       quadro com `overflow`.
 *   --base <url do web> --dados <json do api-render-telas.ts> --saida <pasta>      (`MENU_ACOES=1 bash tests/e2e/rodar-render-telas.sh`)
 *       abre as telas do X-6 (mesma lista, `urlsDasTelas`), confere o 1º "Ações" de cada tela em 1280 e 390, tira o print
 *       com o menu aberto (A-4, validação do design-de-marca) e falha em "⋯", fileira de botões numa linha ou botão/link
 *       solto em célula de tabela fora do "Ações" (T-0159 A2; na bancada, uma tabela de controle prova a regra).
 *
 * Critérios (falha = linha no relatório): abre com Enter e com Espaço; setas, Home e End levam o foco aos itens habilitados;
 * Esc fecha e devolve o foco ao "Ações"; clique fora fecha; rolagem dentro da guarda de abertura (2 rAF depois de abrir,
 * T-0158) não fecha e depois dela fecha; o menu fica inteiro dentro da janela; rótulo sem
 * corte nem reticências; perigo por último, depois do traço, em #A8261B; gatilho, principal e itens com 44 px no 390.
 * Sai 0 sem falha; 1 com falha (lista no fim). Playwright global, sem trace. Só dados fictícios.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { abasDaEmpresa, abrirNavegador, argumento, entrar, LARGURAS_PRINT, novoContexto, urlsDasTelas, PORTAL } from './apoio-e2e.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const BANCADA = process.argv.includes('--bancada');
const SAIDA = argumento('saida', null);
const BASE = argumento('base', null);
const DADOS = argumento('dados', null);
if (!SAIDA || (!BANCADA && (!BASE || !DADOS))) {
  console.error('uso: node tests/e2e/menu-acoes.mjs --bancada [--ui <raiz>] --saida <pasta>\n     node tests/e2e/menu-acoes.mjs --base <url do web> --dados <json> --saida <pasta>');
  process.exit(2);
}
mkdirSync(SAIDA, { recursive: true });

/** Regra 3 de docs/marca/botao-acoes.md: texto do item de perigo em `erroTexto` #A8261B. */
const COR_PERIGO = 'rgb(168, 38, 27)';
/** Verbos de perigo da regra (Zerar, Desativar, Inativar, Excluir, Cancelar "e afins"): item com esse começo tem de vir marcado. */
const VERBO_PERIGO = /^(Zerar|Desativar|Inativar|Excluir|Cancelar|Inutilizar|Apagar|Remover|Revogar|Bloquear)\b/;

/**
 * Caminho de um pacote do pnpm sem NODE_PATH: o hoist de `node_modules/.pnpm/node_modules`, senão a pasta
 * `node_modules/.pnpm/<nome>@<versão>/node_modules/<nome>` mais nova.
 */
function resolverPnpm(nome) {
  try {
    return require.resolve(nome, { paths: [join(RAIZ, 'node_modules/.pnpm/node_modules'), RAIZ] });
  } catch {
    const pnpm = join(RAIZ, 'node_modules/.pnpm');
    const pasta = readdirSync(pnpm).filter((d) => d.startsWith(`${nome}@`)).sort().at(-1);
    if (!pasta) throw new Error(`${nome} não encontrado em node_modules/.pnpm (rode pnpm install)`);
    return require.resolve(join(pnpm, pasta, 'node_modules', nome));
  }
}

const falhas = [];
const prints = [];
const conferidas = [];
const falhar = (onde, msg) => {
  falhas.push(`${onde}: ${msg}`);
  console.error(`[acoes] FALHA ${onde}: ${msg}`);
};

/** Estado do menu do gatilho `g` (aria-controls): visível, caixa, itens, separador e foco. */
async function estado(g) {
  return g.evaluate((el) => {
    const id = el.getAttribute('aria-controls');
    const menu = id ? document.getElementById(id) : null;
    const caixa = (e) => {
      const r = e.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
    };
    const filhos = menu ? [...menu.children] : [];
    return {
      aberto: !!menu && el.getAttribute('aria-expanded') === 'true',
      caixa: menu ? caixa(menu) : null,
      janela: { w: window.innerWidth, h: window.innerHeight },
      focoNoGatilho: document.activeElement === el,
      focoItem: menu && document.activeElement?.getAttribute('role') === 'menuitem' ? filhos.indexOf(document.activeElement) : -1,
      filhos: filhos.map((f) => ({
        papel: f.getAttribute('role'),
        texto: (f.textContent ?? '').trim(),
        perigo: f.classList.contains('mx-acoes-perigo'),
        desabilitado: f.getAttribute('aria-disabled') === 'true' || f.hasAttribute('disabled'),
        // Desligado com motivo (#689): o motivo vem por aria-describedby e o item continua focável.
        motivo: f.hasAttribute('aria-describedby') ? (document.getElementById(f.getAttribute('aria-describedby'))?.textContent ?? '').trim() : '',
        cor: getComputedStyle(f).color,
        cortado: f.scrollWidth > f.clientWidth + 1,
        caixa: caixa(f),
      })),
      gatilho: { caixa: caixa(el), texto: (el.textContent ?? '').trim() },
    };
  });
}

/**
 * Põe o gatilho à vista antes do clique: a rolagem que o Playwright faz no clique chega depois dele e fecharia o menu
 * recém-aberto (regra 6), o que não é o uso real.
 */
async function trazerParaVista(pagina, g) {
  await g.scrollIntoViewIfNeeded();
  await pagina.waitForTimeout(150);
}

/**
 * Rola o quadro do gatilho, se tiver rolagem, senão a página; sem nada rolável, dispara o evento de rolagem. Vai inteira
 * para o `evaluate` do gatilho (sem fecho) e devolve o que rolou, para o relatório.
 */
function rolarDoGatilho(el) {
  let p = el.parentElement;
  while (p && !(p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY))) p = p.parentElement;
  if (p) {
    p.scrollTop += p.scrollTop > 0 ? -20 : 20;
    return 'quadro';
  }
  if (document.scrollingElement && document.scrollingElement.scrollHeight > window.innerHeight) {
    window.scrollBy(0, window.scrollY > 0 ? -20 : 20);
    return 'página';
  }
  document.dispatchEvent(new Event('scroll'));
  return 'evento';
}

/** Espera a guarda de abertura do `MenuAcoes` (2 `requestAnimationFrame`) acabar, com um quadro de folga. */
async function esperarGuarda(pagina) {
  await pagina.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => ok())))));
}

const fechado = async (g) => (await g.getAttribute('aria-expanded')) !== 'true';

/** A-1 a A-3 no gatilho `g` da página na largura `larg`; `onde` identifica a tela no relatório. */
async function conferirMenu(pagina, g, onde, larg, arquivoPrint) {
  const w = `${onde} [${larg}]`;
  await trazerParaVista(pagina, g);
  // Regra 1: o rótulo é "Ações", nunca "⋯"; o "▾" (aria-hidden) vem depois, como em docs/design/menu-acoes.md ("Ações ▾").
  const tg = ((await g.textContent()) ?? '').trim();
  if (!/^Ações\s*▾?$/.test(tg)) falhar(w, `gatilho com rótulo "${tg}" (esperado "Ações ▾")`);

  // Enter abre; o foco vai a um item (de cara ou com ↓).
  await g.focus();
  await pagina.keyboard.press('Enter');
  let e = await estado(g);
  if (!e.aberto) falhar(w, 'Enter no "Ações" não abriu o menu');
  else {
    if (e.focoItem < 0) await pagina.keyboard.press('ArrowDown');
    e = await estado(g);
    const itens = e.filhos.map((f, i) => ({ ...f, i })).filter((f) => f.papel === 'menuitem');
    // Focáveis: os ligados e os desligados com motivo; o desligado sem motivo é pulado nas setas.
    const habilitados = itens.filter((f) => !f.desabilitado || f.motivo);
    if (e.focoItem < 0) falhar(w, 'aberto pelo Enter, ↓ não levou o foco a um item do menu');
    else if (habilitados.length) {
      if (e.focoItem !== habilitados[0].i) falhar(w, `foco no item ${e.focoItem}, esperado o 1º habilitado (${habilitados[0].i})`);
      await pagina.keyboard.press('End');
      e = await estado(g);
      if (e.focoItem !== habilitados.at(-1).i) falhar(w, `End levou o foco a ${e.focoItem}, esperado ${habilitados.at(-1).i}`);
      await pagina.keyboard.press('ArrowDown');
      e = await estado(g);
      if (e.focoItem !== habilitados[0].i) falhar(w, `↓ no último não voltou ao 1º (foco ${e.focoItem})`);
      await pagina.keyboard.press('ArrowUp');
      e = await estado(g);
      if (e.focoItem !== habilitados.at(-1).i) falhar(w, `↑ no 1º não foi ao último (foco ${e.focoItem})`);
      await pagina.keyboard.press('Home');
      e = await estado(g);
      if (e.focoItem !== habilitados[0].i) falhar(w, `Home levou o foco a ${e.focoItem}`);
      if (itens.some((f) => f.desabilitado && !f.motivo && f.i === e.focoItem)) falhar(w, 'foco parou em item desabilitado sem motivo');
    }
  }
  // Esc fecha e devolve o foco ao gatilho (com o foco onde estiver: item ou gatilho).
  await pagina.keyboard.press('Escape');
  if (!(await fechado(g))) falhar(w, 'Esc não fechou o menu');
  else if (!(await g.evaluate((el) => document.activeElement === el))) falhar(w, 'Esc fechou, mas o foco não voltou ao "Ações"');
  if (!(await fechado(g))) await g.click();

  // Tab e Shift+Tab com o foco num item fecham o menu e devolvem o foco ao "Ações" (sem pular para fora da linha).
  for (const tecla of ['Tab', 'Shift+Tab']) {
    await g.focus();
    await pagina.keyboard.press('ArrowDown');
    if (await fechado(g)) {
      falhar(w, `↓ no "Ações" não abriu o menu (antes do ${tecla})`);
      continue;
    }
    await pagina.keyboard.press(tecla);
    if (!(await fechado(g))) {
      falhar(w, `${tecla} no item não fechou o menu`);
      await pagina.keyboard.press('Escape');
    } else if (!(await g.evaluate((el) => document.activeElement === el))) falhar(w, `${tecla} fechou, mas o foco não voltou ao "Ações"`);
  }

  // Espaço abre.
  await g.focus();
  await pagina.keyboard.press(' ');
  if (await fechado(g)) falhar(w, 'Espaço no "Ações" não abriu o menu');
  await pagina.keyboard.press('Escape');
  if (!(await fechado(g))) {
    falhar(w, 'Esc (aberto pelo Espaço, foco no gatilho) não fechou o menu');
    await g.click();
  }

  // Clique: forma do menu (A-2, A-3), print (A-4) e clique fora.
  await g.click();
  e = await estado(g);
  if (!e.aberto) falhar(w, 'o clique no "Ações" não abriu o menu');
  else {
    const c = e.caixa;
    if (c.top < 0 || c.left < 0 || c.bottom > e.janela.h + 0.5 || c.right > e.janela.w + 0.5)
      falhar(w, `menu fora da janela: ${JSON.stringify({ top: Math.round(c.top), left: Math.round(c.left), bottom: Math.round(c.bottom), right: Math.round(c.right) })} em ${e.janela.w}×${e.janela.h}`);
    // Inteiro à vista: o ponto central de cada item é o próprio item (nada do quadro por cima).
    const cobertos = await pagina.evaluate((id) => {
      const m = document.getElementById(id);
      return [...(m?.querySelectorAll('[role="menuitem"]') ?? [])]
        .filter((it) => {
          const r = it.getBoundingClientRect();
          const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return !topo || !(topo === it || it.contains(topo));
        })
        .map((it) => it.textContent?.trim());
    }, await g.getAttribute('aria-controls'));
    if (cobertos.length) falhar(w, `itens cobertos ou cortados pelo quadro: ${cobertos.join(', ')}`);
    const itens = e.filhos.filter((f) => f.papel === 'menuitem');
    for (const f of itens) {
      if (f.cortado || /…$|\.\.\.$/.test(f.texto)) falhar(w, `rótulo cortado: "${f.texto}"`);
      if (VERBO_PERIGO.test(f.texto) && !f.perigo) falhar(w, `"${f.texto}" é perigo e não está marcado como perigo`);
      if (f.perigo && f.cor !== COR_PERIGO) falhar(w, `perigo "${f.texto}" na cor ${f.cor} (esperado ${COR_PERIGO})`);
      if (larg === '390' && f.caixa.height < 44) falhar(w, `item "${f.texto}" com ${Math.round(f.caixa.height)} px de altura (< 44)`);
    }
    const primeiroPerigo = e.filhos.findIndex((f) => f.perigo);
    if (primeiroPerigo >= 0) {
      if (e.filhos.slice(primeiroPerigo).some((f) => f.papel === 'menuitem' && !f.perigo)) falhar(w, 'item comum depois de um perigo');
      if (itens.some((f) => !f.perigo) && e.filhos[primeiroPerigo - 1]?.papel !== 'separator') falhar(w, 'perigo sem o traço separador antes');
    }
    if (larg === '390') {
      const gc = e.gatilho.caixa;
      if (gc.height < 44 || gc.width < 44) falhar(w, `"Ações" com ${Math.round(gc.width)}×${Math.round(gc.height)} px (< 44)`);
      const principal = await g.evaluate((el) => {
        const irmao = el.parentElement?.querySelector('button:not(.mx-acoes-gatilho):not([role="menuitem"])');
        if (!irmao) return null;
        const r = irmao.getBoundingClientRect();
        return { texto: irmao.textContent?.trim(), w: r.width, h: r.height };
      });
      if (principal && (principal.h < 44 || principal.w < 44)) falhar(w, `ação principal "${principal.texto}" com ${Math.round(principal.w)}×${Math.round(principal.h)} px (< 44)`);
    }
    if (arquivoPrint) {
      await pagina.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
      await pagina.screenshot({ path: join(SAIDA, arquivoPrint), fullPage: false });
      prints.push(arquivoPrint);
    }
  }
  // Clique fora num ponto neutro: o título da página (o canto da janela pode ser um link do menu lateral e navegar).
  const neutro = await pagina.evaluate(() => {
    const h = document.querySelector('main h1, h1');
    const r = h?.getBoundingClientRect();
    return r && r.width ? { x: r.left + 2, y: r.top + r.height / 2 } : { x: 2, y: window.innerHeight - 2 };
  });
  await pagina.mouse.click(Math.round(neutro.x), Math.round(neutro.y));
  if (!(await fechado(g))) {
    falhar(w, 'clique fora não fechou o menu');
    await pagina.keyboard.press('Escape');
  }

  // T-0158: guarda de abertura do `MenuAcoes` (`guardaDeAbertura`, packages/ui). Por 2 `requestAnimationFrame` depois de
  // abrir, a rolagem é a do próprio clique (o navegador traz o gatilho à vista) e só reposiciona o menu; depois, rolagem real
  // fecha (regra 6). (b) Rolar DENTRO da guarda (no mesmo quadro do clique) deixa o menu aberto: prova da correção de raiz.
  // Clique e rolagem na mesma tarefa do navegador (`rolarDoGatilho` vai como texto, sem fecho): a rolagem cai, com certeza,
  // antes dos 2 quadros da guarda (no clique, evento discreto, o React aplica a abertura e os efeitos sem esperar quadro).
  await trazerParaVista(pagina, g);
  await pagina.evaluate(`window.__mxRolarDoGatilho = ${rolarDoGatilho.toString()}`);
  const como = await g.evaluate(async (el) => {
    el.click();
    // O React 18 aplica a atualização do clique numa microtarefa; algumas voltas bastam, sem passar de quadro.
    for (let i = 0; i < 10 && el.getAttribute('aria-expanded') !== 'true'; i++) await Promise.resolve();
    if (el.getAttribute('aria-expanded') !== 'true') return null;
    return window.__mxRolarDoGatilho(el);
  });
  if (como === null) falhar(w, 'o clique no "Ações" não abriu o menu (antes da rolagem dentro da guarda)');
  else {
    await esperarGuarda(pagina);
    if (await fechado(g)) falhar(w, `a rolagem dentro da guarda de abertura (${como}) fechou o menu (esperado: só reposicionar)`);
    else {
      const e2 = await estado(g);
      const c = e2.caixa;
      if (c && (c.top < 0 || c.bottom > e2.janela.h + 0.5)) falhar(w, `rolagem dentro da guarda (${como}): o menu saiu da janela (não acompanhou o gatilho)`);
    }
  }
  // (a) Rolagem real, depois da guarda, fecha. Reabre se a etapa anterior não deixou o menu aberto.
  if (await fechado(g)) {
    await trazerParaVista(pagina, g);
    await g.click();
    await esperarGuarda(pagina);
  }
  if (await fechado(g)) falhar(w, 'o clique no "Ações" não abriu o menu (antes da rolagem)');
  else {
    await g.evaluate(rolarDoGatilho);
    await pagina.waitForTimeout(100);
    if (!(await fechado(g))) {
      falhar(w, 'a rolagem depois da guarda de abertura não fechou o menu');
      await pagina.keyboard.press('Escape');
    }
  }
  conferidas.push(w);
}

/**
 * T-0159 A2 (v0.3.40), na página: "Todas as tabelas que tem ações a serem feitas precisam ter o botão ações." (Alexandre,
 * 30/11/2026 ~20h10, literal). Em cada célula (`td` ou `[role="cell"]`) de linha de tabela, todo `button` ou `a[href]` visível
 * tem de ser do `MenuAcoes` (gatilho `.mx-acoes-gatilho`, principal e itens `.mx-acoes-alvo`, ou dentro de `[role="menu"]`).
 * Única exceção: o link do registro na 1ª coluna de dados (a 1ª célula que não é só a caixa de seleção), sem cara de botão
 * (`mx-botao*`), como em docs/design/menu-acoes.md. Um botão solto por linha já falha (a regra antiga só pegava 2 ou mais).
 * Função sem fecho: vai inteira para o `evaluate` do Playwright. Devolve as mensagens (vazio = conforme).
 */
function acoesSoltasNasCelulas() {
  const r = [];
  const visivel = (el) => el.getClientRects().length > 0;
  const soSelecao = (c) => !(c.textContent ?? '').trim() && !!c.querySelector('input[type="checkbox"], input[type="radio"]') && !c.querySelector('button, a[href]');
  for (const linha of document.querySelectorAll('tr, [role="row"]')) {
    const cels = [...linha.querySelectorAll(':scope > td, :scope > [role="cell"]')];
    const primeira = cels.find((c) => !soSelecao(c));
    for (const cel of cels) {
      for (const el of cel.querySelectorAll('button, a[href]')) {
        if (!visivel(el) || el.closest('[role="menu"]')) continue;
        if (el.classList.contains('mx-acoes-gatilho') || el.classList.contains('mx-acoes-alvo')) continue;
        const comCaraDeBotao = [...el.classList].some((c) => c.startsWith('mx-botao'));
        if (el.tagName === 'A' && cel === primeira && !comCaraDeBotao) continue; // link do registro
        const rotulo = ((el.textContent ?? '').trim() || el.getAttribute('aria-label') || el.tagName.toLowerCase()).slice(0, 40);
        r.push(`${el.tagName === 'A' ? 'link' : 'botão'} "${rotulo}" solto na célula da linha "${(linha.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}" (use o "Ações ▾")`);
      }
    }
  }
  return [...new Set(r)];
}

/**
 * Prova da regra da T-0159 A2 na bancada: a tabela do `MenuAcoes` passa; uma tabela de controle com os 5 padrões da v0.3.39
 * (Editar com cara de botão ao lado do "Ações", "Log" solto, link "Corrigir" fora da 1ª coluna, "Remover" em grade
 * `role="cell"` e "Ver erros") falha um a um, e o link do registro na 1ª coluna de dados (depois da caixa de seleção) passa.
 */
async function conferirCelulasNaBancada(p, nome) {
  const onde = `bancada [${nome}] células`;
  const antes = await p.evaluate(acoesSoltasNasCelulas);
  if (antes.length) falhar(onde, `a tabela do MenuAcoes acusou ação solta: ${antes.join(' / ')}`);
  await p.evaluate(() => {
    const d = document.createElement('div');
    d.id = 'controle-celulas';
    d.innerHTML = `<table><tbody>
      <tr><td><input type="checkbox" aria-label="Selecionar"></td><td><a href="#r1">Registro 1</a></td><td><a class="mx-botao-secundario" href="#e">Editar</a><button class="mx-acoes-gatilho">Ações</button></td></tr>
      <tr><td><a href="#r2">Registro 2</a></td><td><button>Log</button></td></tr>
      <tr><td>Registro 3</td><td><a href="#c">Corrigir</a></td></tr>
      <tr><td><a href="#r4">Registro 4</a></td><td><button class="link-linha">Ver erros</button></td></tr>
      </tbody></table>
      <div role="table"><div role="row"><span role="cell">Item 1</span><span role="cell"><button class="link-linha">Remover</button></span></div></div>`;
    document.body.append(d);
  });
  const achados = await p.evaluate(acoesSoltasNasCelulas);
  await p.evaluate(() => document.getElementById('controle-celulas')?.remove());
  const esperados = ['Editar', 'Log', 'Corrigir', 'Ver erros', 'Remover'];
  const faltou = esperados.filter((e) => !achados.some((a) => a.includes(`"${e}"`)));
  if (faltou.length) falhar(onde, `a regra não pegou: ${faltou.join(', ')}`);
  if (achados.length !== esperados.length) falhar(onde, `esperava ${esperados.length} achados no controle, veio ${achados.length}: ${achados.join(' / ')}`);
}

/** Linhas com fileira de botões ou "⋯" (A-6 na tela): fora o menu, cada linha tem no máximo o "Ações" e uma principal. */
async function conferirLinhas(pagina, onde) {
  for (const a of await pagina.evaluate(acoesSoltasNasCelulas)) falhar(onde, a);
  const achados = await pagina.evaluate(() => {
    const r = [];
    for (const tr of document.querySelectorAll('tbody tr, [role="row"], li')) {
      const botoes = [...tr.querySelectorAll('button, a.mx-botao, a.mx-botao-secundario')].filter((b) => !b.closest('[role="menu"]') && b.getClientRects().length);
      const rotulos = botoes.map((b) => (b.textContent ?? '').trim());
      if (rotulos.some((t) => /^(⋯|…|\.\.\.)$/.test(t))) r.push(`botão "⋯" na linha "${tr.textContent?.trim().slice(0, 40)}"`);
      const soltos = botoes.filter((b) => !b.classList.contains('mx-acoes-gatilho'));
      if (soltos.length > 1) r.push(`fileira de ${soltos.length} botões na linha "${tr.textContent?.trim().slice(0, 40)}": ${rotulos.join(' | ')}`);
    }
    return [...new Set(r)];
  });
  for (const a of achados) falhar(onde, a);
}

const navegador = await abrirNavegador(chromium);
try {
  if (BANCADA) {
    const UI = resolve(argumento('ui', RAIZ));
    const pasta = join(SAIDA, 'bancada');
    mkdirSync(pasta, { recursive: true });
    const esbuild = require(resolverPnpm('esbuild'));
    const fonte = readFileSync(join(RAIZ, 'tests/e2e/menu-acoes-bancada.tsx'), 'utf8').replace('../../packages/ui/src/MenuAcoes', join(UI, 'packages/ui/src/MenuAcoes'));
    await esbuild.build({
      stdin: { contents: fonte, resolveDir: join(RAIZ, 'tests/e2e'), loader: 'tsx' },
      bundle: true,
      outfile: join(pasta, 'bancada.js'),
      jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"production"' },
      nodePaths: [join(RAIZ, 'node_modules/.pnpm/node_modules'), join(UI, 'packages/ui/node_modules'), join(RAIZ, 'apps/web/node_modules')],
      logLevel: 'error',
    });
    const css = ['tokens.css', 'botoes.css'].map((f) => `<link rel="stylesheet" href="${pathToFileURL(join(UI, 'packages/ui/src', f))}">`).join('');
    writeFileSync(join(pasta, 'index.html'), `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${css}</head><body style="margin:0"><div id="raiz"></div><script src="bancada.js"></script></body></html>`);
    for (const { nome, viewport } of LARGURAS_PRINT) {
      const p = await (await novoContexto(navegador, { viewport, deviceScaleFactor: 1 })).newPage();
      const erros = [];
      p.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
      await p.goto(pathToFileURL(join(pasta, 'index.html')).href);
      const gatilhoDa = (n) => p.getByRole('button', { name: `Ações de Cadastro fictício ${n}`, exact: true });
      await gatilhoDa(1).waitFor();
      await conferirCelulasNaBancada(p, nome);
      await conferirMenu(p, gatilhoDa(1), 'bancada 1ª linha', nome, `bancada-1a-linha-${nome}.png`);
      // Última linha visível do quadro com overflow: rola o quadro até o fim e confere a última linha.
      await p.locator('[data-quadro]').evaluate((q) => (q.scrollTop = q.scrollHeight));
      await conferirMenu(p, gatilhoDa(12), 'bancada última linha do quadro', nome, `bancada-ultima-linha-${nome}.png`);
      // Item escolhido aciona a ação certa e fecha o menu, com o foco de volta no gatilho.
      const g = gatilhoDa(12);
      await trazerParaVista(p, g);
      await g.click();
      await p.getByRole('menuitem', { name: 'Editar' }).click();
      const acionadas = await p.evaluate(() => window.acionadas);
      if (acionadas.at(-1) !== 'editar-12') falhar(`bancada [${nome}]`, `"Editar" acionou ${acionadas.at(-1)}`);
      if (!(await fechado(g))) falhar(`bancada [${nome}]`, 'o menu ficou aberto depois de escolher o item');
      // Item desabilitado não aciona.
      await g.click();
      await p.getByRole('menuitem', { name: 'Tentar de novo' }).click({ force: true });
      if ((await p.evaluate(() => window.acionadas)).includes('travado-12')) falhar(`bancada [${nome}]`, 'item desabilitado acionou');
      // Desligado com motivo (#689): mostra o motivo, recebe o foco pelas setas e não aciona nem fecha o menu.
      if (await fechado(g)) await g.click();
      const retomar = p.getByRole('menuitem', { name: /^Retomar/ });
      const motivo = (await estado(g)).filhos.find((f) => /^Retomar/.test(f.texto))?.motivo ?? '';
      if (motivo !== 'Cadastre a credencial primeiro') falhar(`bancada [${nome}]`, `item com motivo sem o texto do motivo ("${motivo}")`);
      if ((await retomar.getAttribute('aria-disabled')) !== 'true') falhar(`bancada [${nome}]`, 'item com motivo sem aria-disabled');
      await retomar.click({ force: true });
      if ((await p.evaluate(() => window.acionadas)).includes('retomar-12')) falhar(`bancada [${nome}]`, 'item desligado com motivo acionou');
      if (await fechado(g)) falhar(`bancada [${nome}]`, 'clique no item desligado com motivo fechou o menu');
      await p.keyboard.press('Escape');
      for (const e of erros) falhar(`bancada [${nome}]`, `erro na página: ${e}`);
      await p.context().close();
    }
  } else {
    const dados = JSON.parse(readFileSync(DADOS, 'utf8'));
    const urls = urlsDasTelas(dados).filter((u) => u.contexto !== 'sem-sessao');
    for (const { nome, viewport } of LARGURAS_PRINT) {
      const opcoes = { viewport, deviceScaleFactor: 1 };
      const sessao = async (u, chegou) => {
        const p = await (await novoContexto(navegador, opcoes)).newPage();
        p.setDefaultTimeout(30_000);
        await entrar(p, BASE, u);
        await p.waitForURL((x) => chegou(new URL(x).pathname));
        return p;
      };
      const paginas = { bko: await sessao(dados.administrador, (c) => !c.startsWith('/login')), portal: await sessao(dados.superadmin, (c) => c === PORTAL) };
      const visitar = async (p, url) => {
        await p.goto(`${BASE}${url}`, { waitUntil: 'load' });
        await p.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
        await conferirLinhas(p, `${url} [${nome}]`);
        const g = p.locator('.mx-acoes-gatilho').first();
        if (await g.count()) await conferirMenu(p, g, url, nome, `${url.replace(/^\//, '').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, 'id').replace(/[^a-z0-9]+/gi, '_') || 'inicio'}-${nome}.png`);
      };
      for (const item of urls) {
        const p = paginas[item.contexto];
        await visitar(p, item.url);
        if (item.abas) for (const aba of await abasDaEmpresa(p, BASE, item.url)) await visitar(p, aba);
      }
    }
  }
} catch (e) {
  falhar('roteiro', String(e?.message ?? e).split('\n').slice(0, 6).join(' / '));
} finally {
  await navegador.close();
}

console.log(JSON.stringify({ modo: BANCADA ? 'bancada' : BASE, conferidas, falhas, prints }, null, 2));
process.exit(falhas.length ? 1 : 0);
