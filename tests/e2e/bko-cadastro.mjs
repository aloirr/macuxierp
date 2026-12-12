#!/usr/bin/env node
/**
 * T-0008 (d), parte 2: e2e do BKO de cadastro com o Playwright, contra a API REAL (montarModulos de produção, adaptadores
 * SQL, Postgres local, RLS no papel macuxierp_app) com DOIS tenants (`tests/e2e/api-real.ts`).
 * Fora do vitest (não é *.test.ts) porque o @playwright/test não está no package.json: usa o Playwright instalado
 * globalmente (require('playwright'), Chromium já instalado; sem `playwright install`, sem trace).
 *
 * v0.3.28: o login fica na raiz ("/" sem sessão, #886); o menu de Cadastros tem só as telas prontas. v0.3.32 (T-0123, lote A):
 * Estoque e Tabelas oficiais (hoje Parâmetros > Códigos fiscais, T-0160: NCM, CEST, CFOP e Municípios do IBGE) entram no menu, só leitura, com a lista, a busca e os filtros
 * (UF no IBGE) provados contra a API real. Lote B: Condições de pagamento (lista, nova e edição com as parcelas "30/60/90") também
 * entra (a Equipe e carteira do lote B saiu na T-0151); nenhum item do cadastros fica oculto. A lista de Usuários mostra só os usuários do tenant, com o botão "Ações" em cada linha. Colunas, filtros, CSV e custo por perfil das listas
 * estão provados contra a API em tests/integracao/web/listas-bko.db.test.ts; aqui fica o que a tela mostra de cada tenant:
 * empresa, filiais, menu, usuários e licenças, e o "não encontrada" por licença e por perfil.
 *
 * T-0151 (ADR 0025, #1210 no main): a tela "Equipe e carteira" saiu do web e o item saiu do menu. O e2e afirma que o item não está
 * no menu nem abre em `/cadastros/equipe`; a transferência da carteira roda pelo "Ações ▾" da lista de usuários.
 *
 * Uso (pg-local.sh de pé): `bash tests/e2e/rodar-bko-cadastro.sh [pasta dos prints]` (sobe a API e o next dev), ou à mão:
 *   node tests/e2e/bko-cadastro.mjs --base http://localhost:3100 --dados <dados.json> --saida <pasta dos prints>
 * Prints em PNG do viewport, deviceScaleFactor 2. Sai 0 se todos os passos passaram; 1 se algum falhou (lista no fim).
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { abrirNavegador, argumento, criarRoteiro, ehNaoEncontrada, entrar as entrarNoLogin, exigir, novoContexto } from './apoio-e2e.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = argumento('base', 'http://localhost:3100');
const SAIDA = argumento('saida', null);
const DADOS = argumento('dados', null);
if (!SAIDA || !DADOS) {
  console.error('uso: node tests/e2e/bko-cadastro.mjs --base <url do shell> --dados <json do api-real.ts> --saida <pasta dos prints>');
  process.exit(2);
}
mkdirSync(SAIDA, { recursive: true });

// Massa fictícia do api-real.ts (sem pessoa real); a senha é de um banco efêmero e não é impressa.
const dados = JSON.parse(readFileSync(DADOS, 'utf8'));
const usuario = (empresa, perfil) => ({ ...dados.usuarios.find((u) => u.empresa === empresa && u.perfil === perfil), senha: dados.senha });
const ADM_A = usuario('loja-a', 'administrador');
const VEND_A = usuario('loja-a', 'vendedor');
const ADM_B = usuario('loja-b', 'administrador');
const EMPRESA_A = dados.empresas.A.nome;
const EMPRESA_B = dados.empresas.B.nome;
/**
 * T-0151 (#1210): o menu do cadastros, já sem "Equipe e carteira". T-0160 (TST-0013 e TST-0014): em ordem alfabética pt-BR e sem
 * "Tabelas oficiais", que virou "Códigos fiscais" dentro de Parâmetros (`CODIGOS_FISCAIS`).
 */
const MENU_CADASTROS = ['Clientes', 'Condições de pagamento', 'Estoque', 'Filiais', 'Produtos', 'Tabelas de preço'];
/** T-0160 (TST-0013): o collator do menu (Intl pt-BR, sem peso de acento e caixa), escrito aqui e não copiado de apps/web. */
const ALFABETICA = new Intl.Collator('pt-BR', { sensitivity: 'base' });
const emOrdem = (l) => l.every((x, i) => i === 0 || ALFABETICA.compare(l[i - 1], x) <= 0);
/** T-0160 (TST-0014): "Tabelas oficiais" virou "Códigos fiscais", em Parâmetros; a rota antiga redireciona (308). */
const CODIGOS_FISCAIS = { rotulo: 'Códigos fiscais', grupo: 'Parâmetros', rota: '/parametros/codigos-fiscais', antiga: '/cadastros/oficiais' };
/** T-0151: o item que saiu do menu e a rota dele, que não abre mais a equipe. */
const EQUIPE = 'Equipe e carteira';
const ROTA_EQUIPE = '/cadastros/equipe';
/** Itens cujo título da página é o próprio rótulo do menu (os Códigos fiscais, em Parâmetros, têm passo próprio). */
const LISTAS_DO_MENU = MENU_CADASTROS;
/** Decisão do PO (v0.3.28): sem tela pronta, fora do menu. Na T-0123 (lotes A e B) todos os itens do cadastros ganharam tela. */
const OCULTOS_CADASTROS = [];
/** Massa do api-real.ts: saldo de 1.250 UN do produto "Refrigerante 2L" na Matriz Manaus do tenant A. */
const PRODUTO_ESTOQUE = 'Refrigerante 2L';
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** A tela de login (na raiz desde a v0.3.27) está na tela: URL "/" e o botão Entrar. */
async function exigirLogin() {
  await p.waitForURL((u) => new URL(u).pathname === '/');
  await p.getByRole('button', { name: 'Entrar', exact: true }).waitFor();
}

const { resultados, prints, passo, print } = criarRoteiro(SAIDA);

const navegador = await abrirNavegador(chromium);
const contexto = await novoContexto(navegador, { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const p = await contexto.newPage();
// O next dev compila cada página no primeiro acesso: prazo maior que o padrão.
p.setDefaultTimeout(60_000);

const nav = () => p.getByRole('navigation', { name: 'Menu principal' });
/**
 * O "topo" que a pessoa vê: o cabeçalho mais a caixinha da empresa sob o logo. Desde o menu único (T-0159, S4 / v0.3.46) a empresa e a
 * filial ficam sob o logo, no topo do menu lateral (`.seletor-empresa-lateral`), e não mais no cabeçalho.
 */
const topo = async () => `${(await p.locator('header.topo').textContent()) ?? ''} ${(await nav().locator('.seletor-empresa-lateral').textContent()) ?? ''}`;
/** T-0149: a trilha ("Cadastros › Clientes"), nível por nível: rótulo, href (só os clicáveis) e aria-current. Desde o menu único (T-0159) mora no conteúdo, não no cabeçalho. */
const trilha = () => p.locator('main#conteudo').getByRole('navigation', { name: 'Você está em' });
const niveisDaTrilha = () =>
  trilha().locator('li').evaluateAll((lis) => lis.map((li) => {
    const a = li.querySelector('a');
    const alvo = a ?? li.querySelector('span:not(.separador)');
    return { rotulo: (alvo?.textContent ?? '').trim(), href: a?.getAttribute('href') ?? null, atual: alvo?.getAttribute('aria-current') ?? null };
  }));
const entrar = (u) => entrarNoLogin(p, BASE, u);
/**
 * RN-CORE-02: a tela sem licença ou sem permissão é "não encontrada". O 404 do HTTP é o esperado; com o streaming do Next
 * a resposta pode sair 200 com a página "não encontrada" no corpo: aceita, desde que nenhum conteúdo do módulo apareça.
 */
async function exigirNaoEncontrada(r) {
  // Com o streaming, a página "não encontrada" chega depois do "Carregando…".
  if (r?.status() === 200) await p.getByText('Página não encontrada', { exact: true }).first().waitFor({ timeout: 15_000 }).catch(() => {});
  const corpo = (await p.locator('main').textContent().catch(() => '')) ?? '';
  const naoEncontrada = ehNaoEncontrada(await p.content());
  exigir(r?.status() === 404 || (r?.status() === 200 && naoEncontrada), `status ${r?.status()}, página: ${corpo.slice(0, 120)}`);
}
/** Linhas da tabela da lista (texto visível de cada `tr` do corpo, uma célula separada da outra por espaço). */
const linhasDaLista = async () => (await p.locator('main tbody tr').allInnerTexts()).map((l) => l.replace(/\s+/g, ' ').trim());
const textoMain = async () => (await p.locator('main').textContent()) ?? '';
const campoFiltro = (chave) => p.locator(`main form[role="search"] [name="${chave}"]`);
/**
 * Aplica um filtro da lista pela tela (texto: digita e Enter; seleção: escolhe) e espera a URL com o parâmetro e a tabela de
 * novo. `valor` vazio tira o parâmetro. A busca e os filtros são do servidor: a tabela que volta é a resposta da API real.
 */
async function filtrar(chave, valor) {
  const campo = campoFiltro(chave);
  if ((await campo.evaluate((el) => el.tagName)) === 'SELECT') await campo.selectOption(valor);
  else {
    await campo.fill(valor);
    await campo.press('Enter');
  }
  await p.waitForURL((u) => (new URL(u).searchParams.get(chave) ?? '') === valor);
  await p.waitForLoadState('networkidle').catch(() => undefined);
  await p.locator('main table').first().waitFor();
}
/** Valor da opção do seletor pelo rótulo (filial pelo nome, sem UUID escrito no teste). */
const valorDaOpcao = async (chave, rotulo) => (await campoFiltro(chave).locator('option', { hasText: rotulo }).getAttribute('value')) ?? '';
/**
 * Abre a seção dos Códigos fiscais pela aba (navegação "Seções": NCM, CEST, CFOP, Municípios (IBGE)) e espera a aba marcada, o título
 * da página ("Códigos fiscais" em todas as seções, T-0160) e as linhas.
 */
async function abrirSecao(titulo, caminho) {
  const aba = p.getByRole('navigation', { name: 'Seções' }).getByRole('link', { name: titulo, exact: true });
  await aba.click();
  await p.waitForURL((u) => new URL(u).pathname === caminho);
  await p.getByRole('heading', { level: 1, name: CODIGOS_FISCAIS.rotulo, exact: true }).waitFor();
  await p.waitForFunction(([t]) => [...document.querySelectorAll('nav[aria-label="Seções"] a[aria-current="page"]')].some((a) => a.textContent?.trim() === t), [titulo]);
  await p.locator('main tbody tr').first().waitFor();
}
/** Linha da lista que contém o texto (a lista volta da API real a cada navegação). */
const linhaCom = (texto) => p.locator('main tbody tr', { hasText: texto });
/** Texto visível da linha, com as células separadas por espaço. */
const textoDaLinha = async (texto) => (await linhaCom(texto).first().innerText()).replace(/\s+/g, ' ').trim();
/**
 * T-0150: a PA1 da massa (tabela de preço com itens de produtos fora dos 200 primeiros da lista) e o rótulo "código · descrição" das
 * opções da busca. T-0157: na grade e no pedido o código tem coluna própria e o campo escolhido mostra só a descrição.
 */
const PRECOS = dados.precos;
const rotuloProduto = (x) => `${x.codigo} · ${x.descricao}`;
/** Centavos no texto da grade ("12,50"); os preços da massa ficam abaixo de R$ 1.000, sem milhar. */
const reais = (c) => (c / 100).toFixed(2).replace('.', ',');
const comboProduto = (n) => p.getByRole('combobox', { name: `Produto, linha ${n}`, exact: true });
/** T-0155: o link de itens identifica a tabela, mesmo após a migração de página para janela. */
const ROTA_PA1 = () => `/cadastros/tabelas-preco/${PRECOS.tabela.id}`;
const rotaTabelaPa1 = (url) => url.pathname === ROTA_PA1()
  || (url.pathname === '/cadastros/tabelas-preco' && url.searchParams.get('editar') === PRECOS.tabela.id);
async function selecionarItens() {
  // Aguarde o destino renderizado. O link antigo pode passar pela página anterior antes do popup.
  await comboProduto(1).or(p.getByRole('tab', { name: 'Itens de preço', exact: true })).first().waitFor();
  const url = new URL(p.url());
  exigir(rotaTabelaPa1(url), 'a tabela aberta não corresponde à tabela PA1');
  if (url.searchParams.has('editar')) {
    const janela = p.getByRole('dialog');
    await janela.getByRole('tab', { name: 'Itens de preço', exact: true }).click();
    await janela.getByRole('tabpanel').getByRole('combobox', { name: 'Produto, linha 1', exact: true }).waitFor();
  }
}
async function abrirItensPa1() {
  await p.goto(BASE + ROTA_PA1() + '/itens');
  await p.waitForURL(rotaTabelaPa1);
  await selecionarItens();
  await comboProduto(1).waitFor();
  await p.waitForLoadState('networkidle').catch(() => undefined);
  exigir((await p.getByRole('link', { name: 'Itens de preço', exact: true }).count()) + (await p.getByRole('button', { name: 'Itens de preço', exact: true }).count()) === 0, 'o botão "Itens de preço" voltou (T-0155)');
}
/** Linhas da grade de preços (Modelo 1, Frente B): código, produto (combobox), unidade, qtd. na embalagem e preço unitário. */
const linhasDaGrade = () =>
  p.locator('main tbody tr:has(input[aria-label^="Preço unitário"])').evaluateAll((trs) =>
    trs.map((tr) => {
      const ths = [...(tr.closest('table')?.querySelectorAll('thead th') ?? [])].map((th) => th.textContent?.trim());
      const iCodigo = ths.indexOf('Código');
      const iUnidade = ths.indexOf('Unidade');
      const iQtd = ths.indexOf('Qtd. na Emb.');
      const celUnidade = iUnidade >= 0 ? tr.children[iUnidade] : null;
      const selUn = celUnidade?.querySelector('select');
      const inpUn = celUnidade?.querySelector('input');
      const unidade = selUn ? (selUn.selectedOptions[0]?.textContent ?? '').trim() : inpUn ? inpUn.value.trim() : (celUnidade?.textContent ?? '').trim();
      return {
        codigo: iCodigo >= 0 ? (tr.children[iCodigo]?.textContent ?? '').trim() : null,
        produto: tr.querySelector('input[role="combobox"]')?.value ?? '',
        unidade,
        qtdEmbalagem: iQtd >= 0 ? (tr.children[iQtd]?.textContent ?? '').trim() : '',
        preco: tr.querySelector('input[aria-label^="Preço unitário"]')?.value ?? '',
      };
    }),
  );
/** Nenhum UUID no texto da página nem no valor visível dos campos (o campo oculto do filtro leva o id por desenho, fica de fora). */
async function semUuidNaTela(onde) {
  const texto = await p.locator('main').innerText();
  exigir(!UUID.test(texto), `${onde}: UUID no texto da página`);
  const valores = await p.locator('main').evaluate((m) => [
    ...[...m.querySelectorAll('input:not([type="hidden"]), textarea')].map((e) => e.value),
    ...[...m.querySelectorAll('select')].map((s) => s.selectedOptions[0]?.textContent ?? ''),
  ]);
  const comUuid = valores.filter((v) => UUID.test(v));
  exigir(comUuid.length === 0, `${onde}: campo mostrando UUID: ${JSON.stringify(comUuid)}`);
}
/**
 * Busca no combobox e escolhe pelo teclado (seta + Enter) a opção com o rótulo esperado; o campo passa a mostrar o rótulo, ou
 * `mostradoEsperado` quando a tela mostra outro texto (T-0157: o código em coluna própria e só a descrição no campo).
 */
async function escolherNaBusca(campo, texto, rotulo, mostradoEsperado = rotulo) {
  await campo.click();
  await campo.fill(texto);
  const lista = p.locator(`[id="${await campo.getAttribute('aria-controls')}"]`);
  const alvo = lista.getByRole('option', typeof rotulo === 'string' ? { name: rotulo, exact: true } : { name: rotulo });
  await alvo.first().waitFor();
  const opcoes = (await lista.getByRole('option').allInnerTexts()).map((t) => t.trim());
  const i = opcoes.findIndex((o) => (typeof rotulo === 'string' ? o === rotulo : rotulo.test(o)));
  exigir(i >= 0 && opcoes.length <= 20, `busca "${texto}": ${JSON.stringify(opcoes)}`);
  // a 1ª opção já vem ativa; cada seta para baixo anda uma
  for (let k = 0; k < i; k++) await campo.press('ArrowDown');
  await campo.press('Enter');
  await lista.waitFor({ state: 'detached' });
  const mostrado = await campo.inputValue();
  exigir(typeof mostradoEsperado === 'string' ? mostrado === mostradoEsperado : mostradoEsperado.test(mostrado), `depois de escolher, o campo mostra "${mostrado}"`);
}
let tokenApi = null;
/** GET na API real com o administrador de A (confere o que a tela gravou, sem dublê). */
async function getApi(caminho) {
  if (!tokenApi) {
    const r = await fetch(`${dados.url}/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ADM_A.email, senha: ADM_A.senha }) });
    exigir(r.status === 200, `login do administrador de A na API: ${r.status}`);
    tokenApi = (await r.json()).token_acesso;
    exigir(tokenApi, 'login na API sem token_acesso');
  }
  const r = await fetch(`${dados.url}${caminho}`, { headers: { authorization: `Bearer ${tokenApi}` } });
  exigir(r.status === 200, `GET ${caminho}: ${r.status}`);
  return r.json();
}
/** UUID inteiro (o `?editar=<id>` e o `?transferir=<id>` da URL). */
const UUID_INTEIRO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * Janela do cadastro (T-0147): abre sobre a lista, na mesma rota, com o estado na URL; o título é o nome acessível do diálogo.
 * Devolve o diálogo, para os campos e os botões serem procurados dentro dele (a lista continua ao fundo).
 */
async function esperarJanela(titulo, alvoNaUrl) {
  const lista = new URL(p.url()).pathname;
  await p.waitForURL((u) => new URL(u).pathname === lista && alvoNaUrl(new URL(u)), { timeout: 30_000 }).catch(() => {
    throw new Error(`a janela "${titulo}" não abriu na URL da lista: ${p.url()}`);
  });
  const janela = p.getByRole('dialog', { name: titulo, exact: true });
  await janela.waitFor();
  exigir((await janela.getAttribute('aria-modal')) === 'true', `a janela "${titulo}" não é modal`);
  await p.locator('main table').first().waitFor(); // a lista fica ao fundo
  return janela;
}
/** Salvar da janela (rodapé dela): a janela fecha, a URL volta à lista sem o alvo e a lista avisa "<Cadastro> salvo.". */
async function salvarNaJanela(janela, botao, lista, aviso) {
  await janela.getByRole('button', { name: botao, exact: true }).click();
  await janela.waitFor({ state: 'detached', timeout: 30_000 }).catch(async () => {
    throw new Error(`a janela não fechou depois de "${botao}": ${((await janela.textContent()) ?? '').replace(/\s+/g, ' ').slice(0, 200)}`);
  });
  await p.waitForURL((u) => new URL(u).pathname === lista && !new URL(u).searchParams.has('novo') && !new URL(u).searchParams.has('editar'), { timeout: 30_000 }).catch(() => {
    throw new Error(`depois de "${botao}" a URL não voltou à lista: ${p.url()}`);
  });
  await p.locator('main').getByText(aviso).first().waitFor();
  await p.locator('main table').first().waitFor();
}
/** Menu lateral em acordeão (T-0138): abre o grupo (um por vez) se estiver fechado; o da tela atual já abre sozinho. */
async function abrirGrupo(nome) {
  const botao = nav().getByRole('button', { name: nome });
  if ((await botao.getAttribute('aria-expanded')) !== 'true') await botao.click();
  await nav().getByRole('region', { name: nome }).getByRole('link').first().waitFor();
}
/** "Sair" mora no menu do usuário do topo desde a T-0139. */
async function sair() {
  await p.locator('header.topo').getByRole('button', { name: /^Menu do usuário/ }).click();
  await p.getByRole('menuitem', { name: 'Sair', exact: true }).click();
  await exigirLogin();
}

try {
  await passo('sem sessão, a raiz é o login (sem redirect)', async () => {
    await p.goto(`${BASE}/`);
    await exigirLogin();
    await print(p, '01-login.png');
  });

  // Sem o código da empresa desde a ADR 0021 (T-0133): o e-mail diz a empresa; o isolamento entre A e B segue nos passos abaixo.
  await passo('login com a senha errada do tenant A: a mensagem única, o e-mail fica e a senha não volta', async () => {
    await entrar({ ...ADM_A, senha: 'senha-errada-e2e-9' });
    // O Next também tem um role=alert (anúncio de rota): o do formulário é o do ResultadoAcao, logo abaixo do Entrar.
    const alerta = p.locator('form [data-resultado-acao="erro"] [role="alert"]');
    await alerta.waitFor();
    const texto = await alerta.textContent();
    // MENSAGEM_LOGIN_INVALIDO do SDK (o .mjs roda no node sem o TypeScript do SDK)
    exigir(texto?.includes('E-mail ou senha inválidos.'), `mensagem de erro diferente: ${texto}`);
    exigir((await p.getByLabel('E-mail').inputValue()) === ADM_A.email, 'o e-mail se perdeu');
    exigir((await p.getByLabel('Senha', { exact: true }).inputValue()) === '', 'a senha voltou para a tela');
    await print(p, '02-login-erro-outro-tenant.png');
  });

  await passo('tenant A, administrador com duas filiais: a escolha mostra só as filiais de A', async () => {
    await entrar(ADM_A);
    await p.waitForURL(/\/filial/);
    // a escolha da filial termina de carregar (o next dev ainda navega logo depois da URL)
    await p.getByRole('radio').first().waitFor();
    await p.waitForLoadState('networkidle').catch(() => undefined);
    const opcoes = (await p.locator('label').allTextContents()).join(' | ');
    exigir((await p.getByRole('radio').count()) === 2, `esperava 2 filiais: ${opcoes}`);
    exigir(opcoes.includes('Matriz Manaus') && opcoes.includes('Filial Parintins'), `filiais: ${opcoes}`);
    exigir(!opcoes.includes('Boa Vista'), 'vazou a filial do tenant B');
    await print(p, '03-selecionar-filial-tenant-a.png');
  });

  await passo('tenant A: topo com a empresa e a filial de A; menu com Cadastros, Pedidos e Faturamento; nada de B', async () => {
    await p.getByLabel(/Matriz Manaus/).check();
    await p.getByRole('button', { name: /Continuar|Entrar|Selecionar/ }).click();
    await p.waitForURL((u) => new URL(u).pathname === '/');
    const t = await topo();
    exigir(t.includes(EMPRESA_A) && t.includes('Matriz Manaus'), `topo sem empresa/filial: ${t}`);
    exigir(!t.includes(EMPRESA_B) && !t.includes('Boa Vista'), 'vazou o tenant B no topo');
    // T-0149: data e hora no topo (instante válido), trilha "Início" como tela atual e o perfil sem cargo nem e-mail no menu do usuário.
    const quando = await p.locator('header.topo time.relogio-topo').getAttribute('datetime');
    exigir(quando !== null && !Number.isNaN(Date.parse(quando)), `relógio do topo sem data: ${quando}`);
    exigir(/\d{2}:\d{2}/.test((await p.locator('header.topo time.relogio-topo').textContent()) ?? ''), 'relógio do topo sem a hora');
    const inicio = await niveisDaTrilha();
    exigir(JSON.stringify(inicio) === JSON.stringify([{ rotulo: 'Início', href: null, atual: 'page' }]), `trilha do início: ${JSON.stringify(inicio)}`);
    const usuario = await p.locator('header.topo').getByRole('button', { name: /^Menu do usuário/ }).getAttribute('aria-label');
    // T-0159 (menu único, S4): a empresa e a filial saíram do avatar para a linha sob o logo; o menu do usuário traz só o nome e o perfil.
    exigir(usuario === 'Menu do usuário: Administração A, Administrador', `menu do usuário: ${usuario}`);
    exigir(!t.includes('@') && !/cargo/i.test(t), `topo com e-mail ou cargo: ${t}`);
    await abrirGrupo('Cadastros');
    const itens = (await nav().getByRole('region', { name: 'Cadastros' }).getByRole('link').allTextContents()).map((s) => s.trim());
    exigir(JSON.stringify(itens) === JSON.stringify(MENU_CADASTROS), `itens: ${JSON.stringify(itens)}`);
    exigir(emOrdem(itens), `itens de Cadastros fora da ordem alfabética: ${JSON.stringify(itens)}`);
    // T-0160 (TST-0013): os grupos também em ordem alfabética, com o "Início" fixo acima deles; Códigos fiscais em Parâmetros.
    const grupos = (await nav().locator('h2').allTextContents()).map((s) => s.replace(/[›⌄]/g, '').trim());
    exigir(grupos.length >= 4 && emOrdem(grupos), `grupos do menu fora da ordem alfabética: ${JSON.stringify(grupos)}`);
    exigir(['Cadastros', 'Faturamento', 'Vendas', CODIGOS_FISCAIS.grupo].every((g) => grupos.includes(g)), `grupos do menu de A: ${JSON.stringify(grupos)}`);
    exigir(!itens.includes('Tabelas oficiais') && !itens.includes(CODIGOS_FISCAIS.rotulo), `Códigos fiscais (ex-Tabelas oficiais) ainda em Cadastros: ${JSON.stringify(itens)}`);
    exigir((await nav().locator(`a[href="${CODIGOS_FISCAIS.rota}"]`).allTextContents()).map((s) => s.trim()).join('|') === CODIGOS_FISCAIS.rotulo, 'o menu sem o item "Códigos fiscais"');
    exigir(!itens.includes(EQUIPE), `"${EQUIPE}" ainda no menu (T-0151)`);
    for (const oculto of OCULTOS_CADASTROS) exigir(!itens.includes(oculto), `item sem tela no menu: ${oculto}`);
    const menu = (await nav().textContent()) ?? '';
    exigir(menu.includes('Pedidos') && menu.includes('Notas fiscais'), 'faltou módulo licenciado de A');
    // Pelo href do módulo, não pelo rótulo (a T-0142 troca o item da Integração FDV para "Macuxi FDV"). Grupo fechado segue no DOM.
    const semLicenca = await nav().locator('a[href^="/fiscal/"], a[href^="/integracao-fdv/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    exigir(semLicenca.length === 0, `menu mostra módulo sem licença: ${semLicenca.join(', ')}`);
    await print(p, '04-inicio-tenant-a.png');
  });

  for (const rotulo of LISTAS_DO_MENU) {
    await passo(`tenant A: Cadastros > ${rotulo} abre a lista com o título e marca o item atual, sem aviso de falha nem "Disponível em breve"`, async () => {
      await abrirGrupo('Cadastros');
      await nav().getByRole('link', { name: rotulo, exact: true }).click();
      await p.getByRole('heading', { level: 1, name: rotulo }).waitFor();
      const atual = await p.getByRole('link', { name: rotulo, exact: true }).getAttribute('aria-current');
      exigir(atual === 'page', `aria-current=${atual}`);
      // T-0149: trilha "Cadastros › <lista>"; o grupo leva ao 1º item (não é link na própria 1ª lista) e a lista é a tela atual.
      const niveis = await niveisDaTrilha();
      const grupo = rotulo === MENU_CADASTROS[0] ? null : (await nav().getByRole('link', { name: MENU_CADASTROS[0], exact: true }).getAttribute('href'));
      const esperado = [{ rotulo: 'Cadastros', href: grupo, atual: null }, { rotulo, href: null, atual: 'page' }];
      exigir(JSON.stringify(niveis) === JSON.stringify(esperado), `trilha: ${JSON.stringify(niveis)}`);
      const main = (await p.locator('main').textContent()) ?? '';
      exigir(!/Não foi possível carregar/.test(main), `aviso de falha: ${main.slice(0, 120)}`);
      exigir(!main.includes('Disponível em breve'), `a página ainda é "Disponível em breve": ${main.slice(0, 120)}`);
      await p.locator('main table').first().waitFor();
      if (rotulo === LISTAS_DO_MENU.at(-1)) {
        // T-0149: a trilha é clicável; "Cadastros" volta ao 1º item do grupo.
        await trilha().getByRole('link', { name: 'Cadastros', exact: true }).click();
        await p.getByRole('heading', { level: 1, name: MENU_CADASTROS[0] }).waitFor();
      }
    });
  }

  await passo('tenant A: Estoque (T-0123) lista o saldo com filial e produto pelo nome, saldo 1.250 (milhar com ponto); busca e filtro de filial vão à API', async () => {
    await abrirGrupo('Cadastros');
    await nav().getByRole('link', { name: 'Estoque', exact: true }).click();
    await p.waitForURL((u) => new URL(u).pathname === '/cadastros/estoque');
    await p.getByRole('heading', { level: 1, name: 'Estoque' }).waitFor();
    await p.locator('main tbody tr').first().waitFor();
    let linhas = await linhasDaLista();
    // T-0150: dois saldos em A (o do Refrigerante e o de um produto fora dos 200 primeiros da lista de produtos).
    exigir(linhas.length === 2, `esperava 2 saldos: ${JSON.stringify(linhas)}`);
    const refri = linhas.find((l) => l.includes(PRODUTO_ESTOQUE)) ?? '';
    exigir(refri.includes('Matriz Manaus') && refri.includes('1.250'), `linha do saldo: ${refri}`);
    const doAlvo = linhas.find((l) => l.includes(PRECOS.estoque.descricao)) ?? '';
    exigir(doAlvo.includes('Matriz Manaus') && / 40( |$)/.test(doAlvo), `linha do saldo do produto ${PRECOS.estoque.codigo}: ${doAlvo}`);
    for (const l of linhas) exigir(!UUID.test(l), `UUID na linha (filial ou produto sem nome): ${l}`);
    exigir(!/Novo|Exportar CSV/.test(await textoMain()), 'lista só de leitura com botão de escrita ou CSV');
    await print(p, '04c-estoque-tenant-a.png');
    await filtrar('busca', 'sem-saldo-e2e');
    exigir((await textoMain()).includes('Nenhum saldo com estes filtros.'), `busca sem resultado: ${JSON.stringify(await linhasDaLista())}`);
    await filtrar('busca', '');
    await filtrar('filial_id', await valorDaOpcao('filial_id', 'Filial Parintins'));
    exigir((await textoMain()).includes('Nenhum saldo com estes filtros.'), `filtro da filial Parintins: ${JSON.stringify(await linhasDaLista())}`);
    await filtrar('filial_id', await valorDaOpcao('filial_id', 'Matriz Manaus'));
    linhas = await linhasDaLista();
    exigir(linhas.length === 2 && linhas.some((l) => l.includes(PRODUTO_ESTOQUE)) && linhas.some((l) => l.includes(PRECOS.estoque.descricao)), `filtro da Matriz: ${JSON.stringify(linhas)}`);
  });

  await passo('tenant A: Estoque enxuto (T-0155): sem campo Produto na tela, a busca "Buscar produto ou filial" acha o produto pelo código na API; o produto_id da URL segue filtrando e a coluna Produto mostra o nome', async () => {
    await p.goto(`${BASE}/cadastros/estoque`);
    await p.locator('main tbody tr').nth(1).waitFor();
    const busca = p.locator('main form[role="search"]');
    exigir((await busca.getByRole('combobox', { name: 'Produto', exact: true }).count()) === 0 && (await busca.locator('select[name="produto_id"]').count()) === 0, 'o filtro Produto voltou à linha de filtros do Estoque (T-0155: a busca o cobre)');
    exigir((await busca.getByPlaceholder('Buscar produto ou filial', { exact: true }).count()) === 1, 'sem o campo "Buscar produto ou filial"');
    await filtrar('busca', PRECOS.estoque.codigo);
    let linhas = await linhasDaLista();
    exigir(linhas.length === 1 && linhas[0].includes(PRECOS.estoque.descricao) && !linhas[0].includes(PRODUTO_ESTOQUE), `busca pelo código ${PRECOS.estoque.codigo}: ${JSON.stringify(linhas)}`);
    await filtrar('busca', '');
    // o link por produto (?produto_id=) continua valendo, sem campo na tela; a coluna mostra o nome, nunca o UUID
    await p.goto(`${BASE}/cadastros/estoque?produto_id=${PRECOS.estoque.id}`);
    await p.locator('main tbody tr').filter({ hasText: PRECOS.estoque.descricao }).first().waitFor();
    linhas = await linhasDaLista();
    exigir(linhas.length === 1 && linhas[0].includes(PRECOS.estoque.descricao) && !UUID.test(linhas[0]), `filtro pelo produto_id da URL: ${JSON.stringify(linhas)}`);
    await semUuidNaTela('Estoque filtrado pelo produto');
    await p.goto(`${BASE}/cadastros/estoque`);
    await p.locator('main tbody tr').nth(1).waitFor();
    exigir((await linhasDaLista()).length === 2, `sem o filtro de produto: ${JSON.stringify(await linhasDaLista())}`);
  });

  await passo(`tenant A: Itens de preço da PA1 (T-0150, T-0155, T-0157 e Frente B), na página da tabela, base com mais de 250 produtos: cada linha mostra código, produto, unidade, qtd. na embalagem e preço unitário (o inativado também), filtro de filial com Matriz Manaus, nenhum UUID`, async () => {
    await abrirItensPa1();
    const filtroFilial = p.getByLabel('Filtrar por filial', { exact: true });
    const opcoesFilial = await filtroFilial.locator('option').allInnerTexts();
    exigir(opcoesFilial.some((o) => o.trim().startsWith('Matriz Manaus')), `filtro de filial sem Matriz Manaus: ${JSON.stringify(opcoesFilial)}`);
    const linhas = await linhasDaGrade();
    exigir(linhas.length === PRECOS.itens.length, `esperava ${PRECOS.itens.length} linhas: ${JSON.stringify(linhas)}`);
    for (const item of PRECOS.itens) {
      const l = linhas.find((x) => x.preco === reais(item.preco_centavos));
      exigir(l, `sem a linha do preço ${reais(item.preco_centavos)}: ${JSON.stringify(linhas)}`);
      exigir(l.codigo === item.codigo && l.produto === item.descricao, `linha de ${reais(item.preco_centavos)}: Código "${l.codigo}", Produto "${l.produto}", esperado "${item.codigo}", "${item.descricao}"`);
      exigir(l.unidade.length > 0 && l.qtdEmbalagem.length > 0, `linha de ${reais(item.preco_centavos)}: Unidade "${l.unidade}", Qtd. na Emb. "${l.qtdEmbalagem}"`);
    }
    await semUuidNaTela('Itens de preço da PA1');
    await print(p, '04j-itens-preco-pa1.png');
  });

  await passo('tenant A: Itens de preço, o campo Produto é combobox: 1 caractere não sugere; 2 ou mais mostram no máximo 20 opções sem UUID; setas mudam a opção ativa; Esc fecha e volta ao nome gravado', async () => {
    const campo = comboProduto(1);
    const original = await campo.inputValue();
    exigir((await campo.getAttribute('aria-autocomplete')) === 'list' && (await campo.getAttribute('aria-expanded')) === 'false', 'combobox sem aria-autocomplete=list ou aberto antes de digitar');
    await campo.click();
    await campo.fill('P');
    const lista = p.getByRole('listbox', { name: 'Sugestões: Produto, linha 1' });
    await lista.waitFor();
    await p.waitForTimeout(900); // mais que os 300 ms da espera da busca: se fosse consultar, já teria consultado
    exigir((await lista.getByRole('option').count()) === 0, 'com 1 caractere a lista trouxe sugestões');
    exigir(((await lista.textContent()) ?? '').includes('Digite 2 ou mais caracteres'), `aviso de 1 caractere: ${await lista.textContent()}`);
    await campo.fill('P0');
    await lista.getByRole('option').first().waitFor();
    const opcoes = (await lista.getByRole('option').allInnerTexts()).map((t) => t.trim());
    exigir(opcoes.length === 20, `"P0" casa com 260 produtos e a lista mostrou ${opcoes.length} (máximo 20)`);
    for (const o of opcoes) exigir(/^P\d{3,4} · \S/.test(o) && !UUID.test(o), `opção fora do "código · descrição": ${o}`);
    exigir((await campo.getAttribute('aria-expanded')) === 'true', 'lista aberta sem aria-expanded=true');
    const ativa = async () => (await lista.locator('[role="option"][aria-selected="true"]').allInnerTexts()).map((t) => t.trim());
    exigir(JSON.stringify(await ativa()) === JSON.stringify([opcoes[0]]), `opção ativa ao abrir: ${JSON.stringify(await ativa())}`);
    await campo.press('ArrowDown');
    await campo.press('ArrowDown');
    exigir(JSON.stringify(await ativa()) === JSON.stringify([opcoes[2]]), `depois de 2 setas para baixo: ${JSON.stringify(await ativa())}`);
    const desc = await campo.getAttribute('aria-activedescendant');
    exigir(desc && (await lista.locator(`[id="${desc}"]`).innerText()).trim() === opcoes[2], `aria-activedescendant não aponta a opção ativa: ${desc}`);
    await campo.press('ArrowUp');
    exigir(JSON.stringify(await ativa()) === JSON.stringify([opcoes[1]]), `depois da seta para cima: ${JSON.stringify(await ativa())}`);
    await print(p, '04k-itens-preco-sugestoes.png');
    await campo.press('Escape');
    await lista.waitFor({ state: 'detached' });
    exigir((await campo.getAttribute('aria-expanded')) === 'false', 'Esc não fechou (aria-expanded)');
    exigir((await campo.inputValue()) === original, `Esc não voltou ao nome gravado: "${await campo.inputValue()}" (era "${original}")`);
  });

  await passo('tenant A: Itens de preço, setas + Enter trocam o produto da linha 1; Salvar grava o produto escolhido (conferido na API) e recarregar mostra o nome', async () => {
    const linhas = await linhasDaGrade();
    const l1 = linhas[0];
    const antes = PRECOS.itens.find((i) => reais(i.preco_centavos) === l1.preco);
    exigir(antes, `linha 1 inesperada: ${JSON.stringify(l1)}`);
    const campo = comboProduto(1);
    await campo.click();
    await campo.fill(PRECOS.troca.codigo);
    const lista = p.getByRole('listbox', { name: 'Sugestões: Produto, linha 1' });
    await lista.getByRole('option', { name: rotuloProduto(PRECOS.troca), exact: true }).waitFor();
    const opcoes = (await lista.getByRole('option').allInnerTexts()).map((t) => t.trim());
    exigir(opcoes.length === 1, `a busca pelo código ${PRECOS.troca.codigo} trouxe ${JSON.stringify(opcoes)}`);
    await campo.press('ArrowDown');
    await campo.press('Enter');
    await lista.waitFor({ state: 'detached' });
    exigir((await campo.inputValue()) === PRECOS.troca.descricao, `depois do Enter o campo mostra "${await campo.inputValue()}"`);
    exigir((await linhasDaGrade())[0].codigo === PRECOS.troca.codigo, `depois do Enter a coluna Código da linha 1 mostra "${(await linhasDaGrade())[0].codigo}"`);
    exigir(rotaTabelaPa1(new URL(p.url())), `o Enter enviou o formulário ou saiu da página: ${p.url()}`);
    await p.getByRole('button', { name: 'Salvar itens', exact: true }).click();
    // Decisão 36 A: o retorno aparece logo abaixo do botão e não some sozinho. Conferido no fim, depois da API, para o defeito do
    // retorno não esconder se a gravação em si funcionou.
    const retorno = await p.locator('main [data-resultado-acao="sucesso"]').waitFor({ timeout: 15_000 }).then(() => null, async () => ((await p.locator('main').innerText()) ?? '').replace(/\s+/g, ' ').slice(-200));
    if (retorno !== null) await p.waitForLoadState('networkidle').catch(() => undefined);
    const itens = (await getApi(`/v1/cadastros/tabelas-preco/${PRECOS.tabela.id}/itens?limite=100`)).itens;
    const gravado = itens.find((i) => i.produto_id === PRECOS.troca.id);
    exigir(gravado && gravado.preco_centavos === antes.preco_centavos, `a API não tem o item do produto ${PRECOS.troca.codigo} com ${l1.preco}: ${JSON.stringify(itens.map((i) => [i.produto_id === PRECOS.troca.id ? 'TROCA' : '', i.preco_centavos]))}`);
    await p.reload();
    await selecionarItens();
    await comboProduto(1).waitFor();
    const depois = await linhasDaGrade();
    exigir(depois.some((x) => x.codigo === PRECOS.troca.codigo && x.produto === PRECOS.troca.descricao && x.preco === l1.preco), `depois de recarregar, sem a linha de ${PRECOS.troca.codigo}: ${JSON.stringify(depois)}`);
    await semUuidNaTela('Itens de preço da PA1 depois de salvar');
    exigir(retorno === null, `"Salvar itens" gravou (API e recarga conferem), mas a tela não mostrou o retorno de sucesso ("N item(ns) enviado(s)", decisão 36 A) em 15 s: ${retorno}`);
  });

  await passo('tenant A: Novo pedido (T-0150, T-0157), Cliente e Produto do item são busca: as opções mostram "código · descrição"; escolhido, o código vai à coluna Código e o campo mostra a descrição / razão social, nunca UUID', async () => {
    await p.goto(`${BASE}/pedido/pedidos/novo`);
    const cliente = p.getByRole('combobox', { name: 'Cliente', exact: true });
    await cliente.waitFor();
    exigir((await p.locator('main select#campo-cliente_id').count()) === 0, 'Cliente ainda é um <select>');
    // As sugestões mostram o nome como gravado ("Mercado Sol Ltda"), no tamanho do texto: nada de caixa alta nem letra miúda herdada
    // do rótulo do campo (o `.grade-12 > .campo > span` do pedido.css casa também com o `span.seletor-busca`).
    await cliente.click();
    await cliente.fill('Mercado Sol');
    const sugestao = p.locator(`[id="${await cliente.getAttribute('aria-controls')}"]`).getByRole('option').first();
    await sugestao.waitFor();
    const estilo = await sugestao.evaluate((el) => { const s = getComputedStyle(el); return { caixa: s.textTransform, tamanho: s.fontSize, texto: el.textContent?.trim() }; });
    await cliente.fill('');
    // /i: o innerText da opção sai em caixa alta (CSS, conferido no fim); o valor do campo, não
    await escolherNaBusca(cliente, 'Mercado Sol', /^Mercado Sol Ltda/i, /^Mercado Sol Ltda/);
    exigir(/^Mercado Sol Ltda/.test(await cliente.inputValue()), `Cliente escolhido: "${await cliente.inputValue()}"`);
    const produto = p.getByRole('combobox', { name: /^Produto do item/ }).first();
    await produto.waitFor();
    await escolherNaBusca(produto, PRECOS.itens[1].codigo, rotuloProduto(PRECOS.itens[1]), PRECOS.itens[1].descricao);
    exigir((await produto.inputValue()) === PRECOS.itens[1].descricao, `Produto do item: "${await produto.inputValue()}"`);
    const codigo = ((await p.locator('main .item-pedido:not(.item-cabeca) [data-rotulo="Código"]').first().textContent()) ?? '').trim();
    exigir(codigo === PRECOS.itens[1].codigo, `coluna Código do item 1: "${codigo}"`);
    await semUuidNaTela('Novo pedido');
    // O link legado abria uma página. Na janela, valide e descarte o rascunho antes de navegar.
    const janela = p.getByRole('dialog').filter({ has: cliente });
    if (await janela.isVisible()) {
      await p.keyboard.press('Escape');
      await p.getByRole('alertdialog').getByRole('button', { name: 'Descartar', exact: true }).click();
      await janela.waitFor({ state: 'detached' });
    }
    exigir(estilo.caixa === 'none', `as sugestões do Cliente saem com text-transform "${estilo.caixa}" (tamanho ${estilo.tamanho}): "${estilo.texto}" aparece em caixa alta na tela`);
  });

  await passo('tenant A: Parâmetros > Códigos fiscais (T-0123, T-0160) abre no NCM vigente, com a trilha Parâmetros › Códigos fiscais e a linha "Somente leitura"; a busca pelo código acha 2202.10.00; só leitura', async () => {
    await abrirGrupo(CODIGOS_FISCAIS.grupo);
    await nav().getByRole('link', { name: CODIGOS_FISCAIS.rotulo, exact: true }).click();
    await p.waitForURL((u) => new URL(u).pathname === CODIGOS_FISCAIS.rota);
    await p.getByRole('heading', { level: 1, name: CODIGOS_FISCAIS.rotulo, exact: true }).waitFor();
    await p.locator('main tbody tr').first().waitFor();
    const ativa = (await p.getByRole('navigation', { name: 'Seções' }).locator('a[aria-current="page"]').allTextContents()).map((t) => t.trim());
    exigir(ativa.join('|') === 'NCM', `seção aberta: ${ativa.join('|')}`);
    const niveis = (await niveisDaTrilha()).map((n) => n.rotulo);
    exigir(niveis.join('|') === `${CODIGOS_FISCAIS.grupo}|${CODIGOS_FISCAIS.rotulo}`, `trilha: ${niveis.join(' › ')}`);
    exigir(/Somente leitura · Fonte: Siscomex/.test(await textoMain()), 'sem a linha "Somente leitura · Fonte: Siscomex" abaixo do título (T-0160)');
    exigir((await linhasDaLista()).length > 1, 'NCM sem linhas (carga oficial)');
    exigir(!/Novo|Exportar CSV/.test(await textoMain()), 'tabela oficial com botão de escrita ou CSV');
    await print(p, '04d-oficiais-ncm.png');
    await filtrar('busca', '22021000');
    const linhas = await linhasDaLista();
    exigir(linhas.length >= 1 && linhas.every((l) => l.includes('2202.10.00')), `busca do NCM 22021000: ${JSON.stringify(linhas.slice(0, 3))}`);
  });

  await passo('tenant A: Códigos fiscais > CEST (a rota antiga /cadastros/oficiais redireciona) lista o código no formato 00.000.00 e o segmento', async () => {
    await p.goto(`${BASE}${CODIGOS_FISCAIS.antiga}`);
    await p.waitForURL((u) => new URL(u).pathname === CODIGOS_FISCAIS.rota);
    await p.getByRole('heading', { level: 1, name: CODIGOS_FISCAIS.rotulo, exact: true }).waitFor();
    await abrirSecao('CEST', `${CODIGOS_FISCAIS.rota}/cest`);
    const linhas = await linhasDaLista();
    exigir(linhas.length > 1 && linhas.every((l) => /\d{2}\.\d{3}\.\d{2}/.test(l)), `CEST: ${JSON.stringify(linhas.slice(0, 3))}`);
    await filtrar('busca', '0100100');
    const achadas = await linhasDaLista();
    exigir(achadas.length >= 1 && achadas.every((l) => l.includes('01.001.00')) && achadas[0].includes('AUTOPEÇAS'), `busca do CEST 0100100: ${JSON.stringify(achadas)}`);
  });

  await passo('tenant A: Códigos fiscais > CFOP, a busca por 5102 acha a venda de mercadoria de terceiros', async () => {
    await abrirSecao('CFOP', `${CODIGOS_FISCAIS.rota}/cfop`);
    await filtrar('busca', '5102');
    const linhas = await linhasDaLista();
    exigir(linhas.some((l) => l.startsWith('5102') && l.includes('Venda de mercadoria adquirida ou recebida de terceiros')), `CFOP 5102: ${JSON.stringify(linhas.slice(0, 3))}`);
  });

  await passo('tenant A: Códigos fiscais > Municípios (IBGE), o filtro de UF vai à API (só AM) e a busca acha Manaus 1302603', async () => {
    await abrirSecao('Municípios (IBGE)', `${CODIGOS_FISCAIS.rota}/ibge`);
    const ufs = (await campoFiltro('uf').locator('option').allTextContents()).map((t) => t.trim());
    exigir(ufs[0] === 'Todas' && ufs.length === 28 && ufs.includes('AM') && ufs.includes('RR'), `opções de UF: ${ufs.join(',')}`);
    await filtrar('uf', 'AM');
    let linhas = await linhasDaLista();
    exigir(linhas.length > 1 && linhas.every((l) => /\bAM\b/.test(l) && !/\b(RR|RO|PA|AC)\b/.test(l)), `UF AM: ${JSON.stringify(linhas.slice(0, 3))}`);
    await filtrar('busca', 'Manaus');
    linhas = await linhasDaLista();
    exigir(linhas.length === 1 && linhas[0].includes('1302603') && linhas[0].includes('Manaus'), `Manaus em AM: ${JSON.stringify(linhas)}`);
    await print(p, '04e-oficiais-ibge-am.png');
    await filtrar('uf', 'RR');
    exigir((await textoMain()).includes('Nenhum registro de Municípios (IBGE) com estes filtros.'), `Manaus em RR: ${JSON.stringify(await linhasDaLista())}`);
    await filtrar('busca', 'Boa Vista');
    linhas = await linhasDaLista();
    exigir(linhas.length === 1 && linhas[0].includes('1400100') && /\bRR\b/.test(linhas[0]), `Boa Vista em RR: ${JSON.stringify(linhas)}`);
  });

  await passo('tenant A: Condições de pagamento (T-0123, lote B) cria a condição Boleto 30/60/90 pela tela; a lista mostra as parcelas e o prazo médio 60', async () => {
    await p.goto(`${BASE}/cadastros/condicoes-pagamento`);
    await p.getByRole('heading', { level: 1, name: 'Condições de pagamento' }).waitFor();
    // T-0147 (padrão de cadastro, janela): "+ Novo" no rodapé abre a janela sobre a lista (?novo=1), sem trocar de página.
    await p.locator('main').getByRole('link', { name: '+ Novo', exact: true }).click();
    const janela = await esperarJanela('Nova condição', (u) => u.searchParams.get('novo') === '1');
    await janela.locator('#campo-codigo').fill('B306090');
    await janela.locator('#campo-descricao').fill('Boleto 30/60/90 e2e');
    await janela.locator('#campo-forma_tpag').selectOption('15');
    await janela.locator('#campo-parcelas').fill('30/60/90');
    await print(p, '04f-condicao-nova.png');
    await salvarNaJanela(janela, 'Salvar condição', '/cadastros/condicoes-pagamento', 'Condição salva.');
    const linha = await textoDaLinha('B306090');
    // Prazo médio de 30/60/90 = 60 dias (RN-CAD-15), calculado pela API e mostrado na lista.
    exigir(linha.includes('Boleto 30/60/90 e2e') && / 30\/60\/90 60( |$)/.test(linha), `linha da condição: ${linha}`);
  });

  await passo('tenant A: Condições de pagamento, a edição abre com "30/60/90" e grava a parcela de 120 dias e a descrição nova (PATCH)', async () => {
    // T-0173: todas as ações da linha ficam dentro do menu "Ações ▾".
    await linhaCom('B306090').first().getByRole('button', { name: /^Ações de / }).click();
    await p.getByRole('menuitem', { name: 'Editar', exact: true }).click();
    const janela = await esperarJanela(/^Editar condição(?: · Boleto 30\/60\/90 e2e)?$/i, (u) => UUID_INTEIRO.test(u.searchParams.get('editar') ?? ''));
    await janela.locator('#campo-parcelas').waitFor();
    // o formulário lê a condição da API depois de abrir: espera o valor chegar antes de conferir
    await p.waitForFunction(() => document.querySelector('[role="dialog"] #campo-codigo')?.value === 'B306090', null, { timeout: 30_000 }).catch(() => undefined);
    const parcelas = await janela.locator('#campo-parcelas').inputValue();
    exigir(parcelas === '30/60/90', `parcelas na edição: ${parcelas}`);
    exigir((await janela.locator('#campo-codigo').inputValue()) === 'B306090', 'código não veio na edição');
    await janela.locator('#campo-descricao').fill('Boleto 30/60/90/120 e2e');
    await janela.locator('#campo-parcelas').fill('30/60/90/120');
    await janela.locator('#campo-prazo_medio_dias').fill('');
    await salvarNaJanela(janela, 'Salvar alterações', '/cadastros/condicoes-pagamento', 'Condição salva.');
    const linha = await textoDaLinha('B306090');
    // Prazo médio vazio na edição = recalculado pelas parcelas: (30 + 60 + 90 + 120) / 4 = 75 dias.
    exigir(linha.includes('Boleto 30/60/90/120 e2e') && / 30\/60\/90\/120 75( |$)/.test(linha), `linha depois da edição: ${linha}`);
    await print(p, '04g-condicoes-lista.png');
  });

  await passo('tenant A: Transferir carteira (T-0151) no Ações ▾ da lista de usuários leva a carteira da Vendedora Centro para o Vendedor Rio Negro', async () => {
    await p.goto(`${BASE}/core/usuarios`);
    await p.getByRole('heading', { level: 1, name: 'Usuários' }).waitFor();
    await linhaCom('Vendedora Centro').first().waitFor();
    await linhaCom('Vendedora Centro').first().getByRole('button', { name: /^Ações/ }).click();
    const item = p.getByRole('menuitem', { name: 'Transferir carteira', exact: true });
    await item.waitFor({ timeout: 30_000 });
    await item.click();
    await p.waitForURL((u) => UUID_INTEIRO.test(new URL(u).searchParams.get('transferir') ?? ''));
    const janela = p.getByRole('dialog');
    await janela.waitFor();
    const para = janela.getByLabel(/^Para/);
    await para.locator('option', { hasText: 'Vendedor Rio Negro' }).first().waitFor({ state: 'attached', timeout: 30_000 });
    exigir((await para.locator('option', { hasText: 'Vendedora Centro' }).count()) === 0, 'a origem aparece como destino');
    await para.selectOption({ label: 'Vendedor Rio Negro' });
    await print(p, '04g2-transferir-carteira-usuario.png');
    await janela.getByRole('button', { name: 'Transferir', exact: true }).click();
    await janela.waitFor({ state: 'detached', timeout: 30_000 }).catch(async () => {
      throw new Error(`a janela não fechou: ${(await janela.innerText()).replace(/\s+/g, ' ').slice(0, 200)}`);
    });
    exigir(!new URL(p.url()).searchParams.has('transferir'), `a URL manteve a janela: ${p.url()}`);
    exigir((await textoMain()).includes('Carteira transferida.'), 'sem o aviso "Carteira transferida."');
  });

  await passo('tenant A: "Equipe e carteira" saiu (T-0151): /cadastros/equipe não abre a tela da equipe', async () => {
    await p.goto(`${BASE}${ROTA_EQUIPE}`);
    // `.first()`: a página "não encontrada" (app/not-found.tsx) tem o próprio <main> e, na transição do next dev, os dois coexistem.
    await p.locator('main').first().waitFor();
    // O T-0152 pode redirecionar a rota (para /parametros/carteira); em qualquer caso, a tela da equipe não volta.
    await p.waitForTimeout(1_000);
    const titulos = (await p.getByRole('heading', { level: 1 }).allTextContents()).map((t) => t.trim());
    exigir(!titulos.includes(EQUIPE), `a rota ${ROTA_EQUIPE} ainda abre "${EQUIPE}" (${p.url()})`);
  });

  await passo('tenant A: Usuários lista só os usuários de A (RLS na lista), cada linha com o botão "Ações" (T-0099), nada de B', async () => {
    await p.goto(`${BASE}/core/usuarios`);
    await p.getByRole('heading', { level: 1, name: 'Usuários' }).waitFor();
    await p.locator('main tbody tr').first().waitFor();
    const linhas = (await p.locator('main tbody tr').allTextContents()).join(' | ');
    exigir(linhas.includes(ADM_A.email) && linhas.includes(VEND_A.email), `usuários de A na lista: ${linhas.slice(0, 200)}`);
    exigir(!linhas.includes(ADM_B.email), 'vazou o usuário do tenant B na lista');
    const total = await p.locator('main tbody tr').count();
    const comAcoes = await p.locator('main tbody tr').filter({ has: p.locator('.mx-acoes-gatilho') }).count();
    exigir(comAcoes === total, `linhas com o botão Ações: ${comAcoes} de ${total}`);
    await print(p, '04b-usuarios-tenant-a.png');
  });

  await passo('tenant A: Licenças lista só os módulos contratados (cadastros, pedido e faturamento), ativos; fiscal e integração fora', async () => {
    await p.getByRole('main').getByRole('link', { name: 'Licenças', exact: true }).click();
    await p.getByRole('heading', { level: 1, name: 'Licenças' }).waitFor();
    const linhas = (await p.locator('main tbody tr').allTextContents()).map((l) => l.trim());
    // Nome do módulo na lista de licenças (NOMES_MODULOS do core), que a T-0142 não muda: segue "Integração FDV".
    const nomes = linhas.map((l) => l.match(/^(Cadastros|Pedidos|Faturamento|Fiscal|Integração FDV|Core)/)?.[1] ?? l.slice(0, 30)).sort();
    exigir(JSON.stringify(nomes) === JSON.stringify(['Cadastros', 'Faturamento', 'Pedidos']), `módulos na tela: ${nomes.join(', ')}`);
    exigir(linhas.every((l) => l.includes('Regular')), `licença fora de situação Regular: ${linhas.join(' | ')}`);
    await print(p, '05-licencas-tenant-a.png', { x: 290, y: 70, width: 1030, height: 496 });
  });

  await passo('RN-CORE-02: página de módulo sem licença no tenant (fiscal) é "não encontrada"', async () => {
    const r = await p.goto(`${BASE}/fiscal/regras-fiscais`);
    await exigirNaoEncontrada(r);
  });

  await passo('tenant A, vendedor de uma filial: entra direto, sem Faturamento no menu (perfil fora do manifesto)', async () => {
    await p.goto(`${BASE}/`);
    await sair();
    await entrar(VEND_A);
    await p.waitForURL((u) => new URL(u).pathname === '/');
    const t = await topo();
    exigir(t.includes(EMPRESA_A) && t.includes('Matriz Manaus'), `topo: ${t}`);
    const menu = (await nav().textContent()) ?? '';
    exigir(menu.includes('Clientes') && menu.includes('Pedidos'), 'faltou Cadastros ou Pedidos');
    exigir(!menu.includes('Notas fiscais'), 'vendedor vê Faturamento');
  });

  await passo('RN-CORE-02: tela sem permissão — vendedor em /faturamento/notas-fiscais (módulo licenciado, perfil sem acesso) é "não encontrada"', async () => {
    const r = await p.goto(`${BASE}/faturamento/notas-fiscais`);
    await exigirNaoEncontrada(r);
    await print(p, '06-sem-permissao-404.png');
  });

  await passo('tenant B em 1024 px: empresa e filial de B, só Cadastros licenciado; nada de A', async () => {
    await p.goto(`${BASE}/`);
    await sair();
    await p.setViewportSize({ width: 1024, height: 768 });
    await entrar(ADM_B);
    await p.waitForURL((u) => new URL(u).pathname === '/');
    const t = await topo();
    exigir(t.includes(EMPRESA_B) && t.includes('Loja Boa Vista'), `topo: ${t}`);
    exigir(!t.includes(EMPRESA_A) && !t.includes('Manaus') && !t.includes('Parintins'), 'vazou o tenant A no topo');
    const menu = (await nav().textContent()) ?? '';
    exigir(menu.includes('Clientes') && !menu.includes('Pedidos') && !menu.includes('Notas fiscais'), `menu de B: ${menu}`);
    await print(p, '07-inicio-tenant-b-1024.png');
  });

  await passo('tenant B: o Estoque de B não mostra o saldo de A (RLS na lista do estoque)', async () => {
    await p.goto(`${BASE}/cadastros/estoque`);
    await p.getByRole('heading', { level: 1, name: 'Estoque' }).waitFor();
    await p.locator('main table').first().waitFor();
    const main = await textoMain();
    exigir(main.includes('Nenhum saldo de estoque lançado.') && !main.includes(PRODUTO_ESTOQUE), `estoque de B: ${main.slice(0, 160)}`);
  });

  await passo('tenant B: /pedido/pedidos é "não encontrada" (licenciado em A, não em B: a licença é por tenant)', async () => {
    const r = await p.goto(`${BASE}/pedido/pedidos`);
    await exigirNaoEncontrada(r);
  });

  await passo('Sair encerra a sessão e volta ao login', async () => {
    await p.goto(`${BASE}/`);
    await sair();
    await p.goto(`${BASE}/cadastros/clientes`);
    await exigirLogin();
  });
} finally {
  await navegador.close();
}

const falhas = resultados.filter((r) => !r.ok);
console.log(JSON.stringify({ base: BASE, passos: resultados.length, ok: resultados.length - falhas.length, falhas, prints }, null, 2));
process.exit(falhas.length ? 1 : 0);
