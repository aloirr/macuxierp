#!/usr/bin/env node
/**
 * T-0056 (E3): e2e da Integração FDV com as TELAS REAIS (portal /plataforma do superadmin, antes /config, e BKO do tenant, next dev) e a API
 * REAL (`tests/e2e/api-portal-integracao.ts`: plugins de produção, Postgres local, RLS). Só dados fictícios. Molde:
 * `tests/e2e/bko-cadastro.mjs` (Playwright global por require('playwright'), Chromium já instalado, sem trace).
 * Sem Hub: nenhum worker de pé e o "Testar conexão" não é clicado (nada sai para o FDV).
 * T-0166 (RN-INF-14): as duas ligações abrem a janela Entidades; o roteiro confere suas sete colunas, os selos,
 * a projeção de Títulos e Notas e das três entidades ainda sem integração. A ficha, os logs e o histórico usam
 * a API e o banco efêmeros da empresa do e2e. O BKO conserva o contrato dos cadastros enviados.
 *
 * Uso: `bash tests/e2e/rodar-portal-integracao.sh [pasta dos prints]` (sobe a API e o next dev), ou à mão:
 *   node tests/e2e/portal-integracao.mjs --base http://localhost:3101 --dados <json da API> --saida <pasta dos prints>
 * Sai 0 se todos os passos passaram; 1 se algum falhou (lista no fim).
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { abrirItemDoMenu, abrirNavegador, argumento, criarRoteiro, entrar, exigir, novoContexto, PORTAL, semDefeitoVisivel, telaDoBko } from './apoio-e2e.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
// `pg` do platform-sdk (o mesmo do banco efêmero da API): só para gravar os lotes fictícios da empresa do e2e (T-0145a).
const pg = createRequire(fileURLToPath(new URL('../../packages/platform-sdk/package.json', import.meta.url)))('pg');

const BASE = argumento('base', 'http://localhost:3101');
const SAIDA = argumento('saida', null);
const DADOS = argumento('dados', null);
if (!SAIDA || !DADOS) {
  console.error('uso: node tests/e2e/portal-integracao.mjs --base <url do web> --dados <json do api-portal-integracao.ts> --saida <pasta dos prints>');
  process.exit(2);
}
mkdirSync(SAIDA, { recursive: true });

const dados = JSON.parse(readFileSync(DADOS, 'utf8'));
const API = dados.url;
// Segredos gerados a cada execução (nunca impressos): a senha nova do superadmin e a chave fictícia do conector.
const SENHA_NOVA = `Nova-${randomBytes(12).toString('base64url')}-9`;
const CHAVE = `mxc_${randomBytes(32).toString('base64url')}`;
const CONECTOR = 'erp-e2e-t0056';
const ROTULO = 'Produtos';
/** Linhas da tabela Cadastros: as do `ENTIDADES_ENVIO_FDV` do SDK, que o arnês passa nos dados (RD-2834: nunca um número fixo). */
const TOTAL_CADASTROS = dados.entidadesEnvioFdv?.length ?? 0;
if (TOTAL_CADASTROS === 0) {
  console.error('dados sem entidadesEnvioFdv: rode o arnês tests/e2e/api-portal-integracao.ts desta versão');
  process.exit(2);
}
const ENTIDADE = 'produto';

// A mensagem de erro nunca leva a chave: se vier nela, sai mascarada.
const { resultados, prints, passo, print } = criarRoteiro(SAIDA, (s) => s.replaceAll(CHAVE, '<chave>'));

// ---- API direta (conferência do estado; os mesmos caminhos que o BFF usa) ----
const apiPortal = () => getPortalOk(dados.portal.ler);
async function apiStatusTenant() {
  const a = dados.administrador;
  const r = await fetch(`${API}/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ empresa: a.empresa, email: a.email, senha: a.senha }) });
  exigir(r.status === 200, `login do BKO na API: ${r.status}`);
  const { token_acesso } = await r.json();
  const s = await fetch(`${API}/v1/integracao-fdv/status`, { headers: { authorization: `Bearer ${token_acesso}` } });
  const corpo = await s.text();
  exigir(s.status === 200, `GET status do tenant: ${s.status}`);
  return JSON.parse(corpo);
}
const ligadaNa = (status) => status.cadastros.find((c) => c.entidade === ENTIDADE)?.ligada;

const navegador = await abrirNavegador(chromium);
const opcoes = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const portal = await (await novoContexto(navegador, opcoes)).newPage();
const bko = await (await novoContexto(navegador, opcoes)).newPage();
// O next dev compila cada página no primeiro acesso: prazo maior que o padrão.
portal.setDefaultTimeout(90_000);
bko.setDefaultTimeout(90_000);

const linha = (p, rotulo) => p.getByRole('row').filter({ hasText: new RegExp(`^\\s*${rotulo}`) });
/**
 * Situação da linha: a célula da coluna "Situação" da tabela (T-0145a: no portal o selo é o `Chip` da ui, sem a classe `.selo`);
 * sem essa coluna, o `.selo` da linha (BKO). Instalada no navegador por `instalarSituacao` (window.__situacao), antes de cada leitura.
 */
async function instalarSituacao(p) {
  const pagina = 'page' in p ? p.page() : p;
  await pagina.evaluate(() => {
    window.__situacao = (tr) => {
      const ths = [...(tr.closest('table')?.querySelectorAll('thead th') ?? [])];
      const i = ths.findIndex((th) => th.textContent?.trim() === 'Situação');
      return ((i >= 0 ? tr.children[i] : tr.querySelector('.selo'))?.textContent ?? '').trim();
    };
  });
}
const seloDe = async (p, rotulo) => {
  await instalarSituacao(p);
  return linha(p, rotulo).first().evaluate((tr) => window.__situacao(tr));
};
const htmlSemChave = async (p, onde) => exigir(!(await p.content()).includes(CHAVE), `a chave aparece no HTML de ${onde}`);

// A ficha antiga da empresa e a tela única da plataforma têm contratos distintos.
const TITULO_CHAVE = 'Chave da API e status';
const formChave = portal.getByRole('form', { name: 'Chave do Macuxi FDV' });
const fichaChave = portal.locator('dl.ficha[aria-label="ERP → Macuxi FDV"]');
/** O bloco "Chave da API e status" da tela Integração · Macuxi FDV: a ficha (ou o formulário) da chave, os contadores e Testar/Trocar. */
const blocoChave = portal.locator('section[aria-labelledby="h-ligacao-saida"]');
async function mostraPrefixo(prefixo) {
  exigir((await blocoChave.getByRole('button', { name: /Ver chave|Copiar chave/ }).count()) === 0, 'a saída oferece a chave inteira');
  return (await fichaChave.textContent()).includes(`Começa com ${prefixo}`);
}
const TITULO_SAIDA = 'Entidades · ERP → Macuxi FDV';
const TITULO_ENTRADA = 'Entidades · Sistema do cliente → ERP';
const SEL_CADASTROS = '[role="dialog"]';
const enviados = portal.getByRole('dialog', { name: TITULO_SAIDA, exact: true });
const janelaEntrada = portal.getByRole('dialog', { name: TITULO_ENTRADA, exact: true });
const tabelaSaida = enviados.getByRole('table', { name: TITULO_SAIDA, exact: true });
const COLUNAS_ENTIDADES = 'Entidade|Situação|Última carga|Lotes|Registros|Com erro|Ações';
const TS2 = ['Tabela escalonada', 'Transportadoras', 'Rotas'];
const TS3 = ['Títulos', 'Notas'];

async function abrirEntidades(bloco = blocoChave, janela = enviados) {
  if (!(await janela.isVisible())) await bloco.getByRole('button', { name: 'Entidades', exact: true }).click();
  await janela.waitFor();
  return janela;
}

async function conferirProjecao(janela) {
  const tabela = janela.getByRole('table');
  const cabecalho = await tabela.getByRole('columnheader').allTextContents();
  exigir(cabecalho.join('|') === COLUNAS_ENTIDADES, `colunas: ${cabecalho.join('|')}`);
  const nomes = await tabela.locator('tbody tr').evaluateAll((trs) => trs.map((tr) => tr.cells[0].textContent.trim()));
  exigir(nomes.slice(-5).join('|') === [...TS2, ...TS3].join('|'), `ordem das linhas adicionais: ${nomes.slice(-5).join('|')}`);
  for (const nome of [...TS2, ...TS3]) {
    const tr = linha(tabela, nome);
    const texto = TS2.includes(nome) ? 'Ainda não integrado' : 'Aguardando 1ª nota';
    const selo = tr.getByText(texto, { exact: true });
    const neutro = await selo.evaluate(el => el.style.background === 'var(--mx-cor-inativo-fundo)' && el.style.color === 'var(--mx-cor-texto-secundario)');
    exigir(neutro, `${nome}: estado ${texto} em tom neutro`);
    exigir(await tr.getByRole('button').count() === 0, `${nome} oferece ação sem rota no contrato`);
  }
  exigir(await janela.getByRole('button', { name: /Atualizar/ }).isVisible(), 'a janela não oferece Atualizar');
}
/** T-0161: o bloco "Chave da API e status" da ligação "Sistema do cliente → ERP" (aba Integrações da empresa): a chave, Trocar e Revogar. */
const recebidos = portal.locator('section[aria-labelledby="h-ligacao-entrada"]');
/** T-0161: o bloco "Cadastros" da mesma aba: a tabela dos cadastros recebidos (legenda "Cadastros recebidos"), com Visualizar log, Importar e Modelo. */
const cadastrosEntrada = portal.locator('section[aria-labelledby="h-cadastros-entrada"]');
/** T-0161: as colunas da tabela Cadastros, iguais na entrada (aba da empresa) e no FDV (uma coluna por campo, regra da T-0157). */
const COLUNAS_CADASTROS = 'Cadastro|Situação|Última carga|Registros|Com erro|Ações';
// T-0137 (RD-2422): o reenvio de tudo saiu da tabela dos recebidos ("Carga completa") para o "Ações" dos enviados.
const REENVIAR = 'Reenviar tudo ao FDV';
/** Botão do diálogo de reenvio (ROTULO_CONFIRMAR_REENVIO, apps/web/src/lib/config/integracao-fdv.ts). */
const CONFIRMAR_REENVIO = 'Reenviar';
/** #973 (RD-2423): o texto que fica no lugar da tabela "Cadastros" enquanto não há chave salva (envio-fdv.tsx). */
const ABAS = portal.getByRole('navigation', { name: 'Abas da empresa' });
/**
 * Abre a aba da empresa pelo link e espera o `?aba=` dela. Se a aba já é a atual (`aria-current="page"`), não clica de novo
 * (o clique recarregaria a página no meio do passo); confere só que é ela.
 */
async function abrirAba(nome, aba) {
  const link = ABAS.getByRole('link', { name: nome, exact: true });
  if ((await link.getAttribute('aria-current')) !== 'page') await link.click();
  await portal.waitForURL((u) => new URL(u).searchParams.get('aba') === aba);
  exigir((await link.getAttribute('aria-current')) === 'page', `a aba "${nome}" não ficou marcada como atual`);
  exigir((await ABAS.getByRole('link').allInnerTexts()).join('|') === 'Empresa|Integrações', 'as abas da empresa não são "Empresa" e "Integrações"');
}

// T-0159 (menu único, #1327/#1329): o portal usa o mesmo menu lateral do BKO ("Menu principal"), com o grupo Plataforma.
const MENU = portal.getByRole('navigation', { name: 'Menu principal' });
const CAMINHO_FDV = `${PORTAL}/integracoes`;
const TITULO_FDV = 'Integração';
const CAIXA_EMPRESA = MENU.locator('.seletor-empresa-lateral');
const URL_EMPRESA = `${PORTAL}/empresas/${dados.empresa.id}`;
const naTelaFdv = () => {
  const u = new URL(portal.url());
  return u.pathname === CAMINHO_FDV;
};
/**
 * Plataforma › Integração pelo menu e a empresa pela caixinha lateral (modal pesquisável "Trocar empresa", v0.3.46).
 */
async function abrirFdv(esperarBlocoSaida = true) {
  if (!naTelaFdv()) {
    await abrirItemDoMenu(portal, CAMINHO_FDV);
    await portal.waitForURL((u) => new URL(u).pathname === CAMINHO_FDV);
  }
  await portal.getByRole('heading', { level: 1, name: TITULO_FDV }).waitFor();
  const atual = ((await CAIXA_EMPRESA.locator('.seletor-empresa-nome').textContent()) ?? '').trim();
  if (atual !== dados.empresa.nome) {
    const botaoCaixa = MENU.locator('button.seletor-empresa-clicavel');
    await botaoCaixa.click();
    const modal = portal.getByRole('dialog', { name: 'Trocar empresa' });
    await modal.waitFor();
    await modal.getByLabel('Buscar empresa ou código').fill(dados.empresa.nome);
    await modal.getByRole('button', { name: new RegExp(dados.empresa.nome) }).first().click();
    await modal.waitFor({ state: 'detached' });
    await portal.waitForFunction(
      (esperado) => document.querySelector('.seletor-empresa-nome')?.textContent?.trim() === esperado,
      dados.empresa.nome,
    );
  }
  await (esperarBlocoSaida ? blocoChave : recebidos).waitFor();
  exigir((await portal.locator('main').getByRole('combobox', { name: /^Empresa\b/ }).count()) === 0, 'o combobox Empresa antigo ainda aparece no conteúdo');
  exigir((await MENU.getByRole('link', { name: 'Integração', exact: true }).getAttribute('aria-current')) === 'page', 'o item Integração do menu não está marcado');
  exigir(((await CAIXA_EMPRESA.locator('.seletor-empresa-nome').textContent()) ?? '').trim() === dados.empresa.nome, 'a caixinha lateral não mostra a empresa escolhida');
}

/**
 * Item `acao` do botão "Ações" da linha `rotulo` (T-0099: as ações da linha saíram dos botões soltos para o `MenuAcoes`).
 * Abre o menu e devolve o item; quem chama clica ou confere o estado (`aria-disabled`).
 */
async function itemDoMenu(rotulo, acao, onde = enviados) {
  // A tabela dos recebidos também tem "Ações de <cadastro>": o gatilho é o da tabela `onde` (por padrão, a dos enviados).
  if (onde === enviados) await abrirEntidades();
  const gatilho = onde.getByRole('button', { name: `Ações de ${rotulo}`, exact: true });
  // No next dev o primeiro clique pode chegar antes da hidratação e não abrir: tenta de novo até o menu abrir.
  for (let i = 0; i < 20 && (await gatilho.getAttribute('aria-expanded')) !== 'true'; i++) {
    await gatilho.click();
    await portal.waitForTimeout(250);
  }
  exigir((await gatilho.getAttribute('aria-expanded')) === 'true', `o menu "Ações de ${rotulo}" não abriu`);
  return menuAberto(rotulo).getByRole('menuitem', { name: acao, exact: true });
}
/** O menu "Ações de <rotulo>" aberto (só um abre por vez). */
const menuAberto = (rotulo) => portal.getByRole('menu', { name: `Ações de ${rotulo}` });
/** Linhas do registro de rotas da API (`MÉTODO rota status`), gravado pelo `api-portal-integracao.ts`. */
const rotasDaApi = () => readFileSync(dados.rotas, 'utf8').split('\n').filter(Boolean);
const itemDesabilitado = async (item) => (await item.getAttribute('aria-disabled')) === 'true';
const fecharMenu = (p) => p.keyboard.press('Escape');

/** Liga ou desliga o cadastro `rotulo` (Produtos por padrão); `esperado` é a Situação da linha depois (T-0145a: Em dia / Com erro / Enviando… / Desligado). */
async function ligarOuDesligar(acao, esperado, rotulo = ROTULO) {
  await (await itemDoMenu(rotulo, acao)).click();
  const dialogo = portal.getByRole('dialog', { name: `${acao} ${rotulo}?` });
  await dialogo.getByRole('heading', { name: `${acao} ${rotulo}?` }).waitFor();
  await dialogo.getByRole('button', { name: acao, exact: true }).click();
  await portal.getByRole('status').filter({ hasText: acao === 'Ligar' ? 'Cadastro ligado.' : 'Cadastro desligado.' }).waitFor();
  // a função é reinstalada a cada volta: o router.refresh pode trocar a página
  await portal.waitForFunction(
    ([r, e, sel]) => {
      const situacao = (tr) => {
        const ths = [...(tr.closest('table')?.querySelectorAll('thead th') ?? [])];
        const i = ths.findIndex((th) => th.textContent?.trim() === 'Situação');
        return ((i >= 0 ? tr.children[i] : tr.querySelector('.selo'))?.textContent ?? '').trim();
      };
      return [...document.querySelectorAll(`${sel} tbody tr`)].some((tr) => tr.textContent?.trim().startsWith(r) && situacao(tr) === e);
    },
    [rotulo, esperado, SEL_CADASTROS],
  );
}

/** Situação por cadastro como a tela mostra: [rótulo da 1ª célula, texto do selo], na ordem das linhas com selo (a tabela de clientes recebidos fica de fora). */
const selos = async (p) => {
  await instalarSituacao(p);
  return p.locator('tbody tr').evaluateAll((trs) =>
    trs.filter((tr) => window.__situacao(tr) !== '').map((tr) => {
      // T-0145a: o portal põe a carga (.carga-sob-nome, era o "Último envio" .envio-sob-nome) e a falha atual (.falha-sob-nome) na
      // 1ª célula; o rótulo é lido sem elas.
      const celula = tr.querySelector('td,th')?.cloneNode(true);
      celula?.querySelectorAll('.carga-sob-nome, .falha-sob-nome, .envio-sob-nome').forEach((el) => el.remove());
      return [celula?.textContent?.trim() ?? '', window.__situacao(tr)];
    }),
  );
};
const textoSelos = (l) => l.map(([r, s]) => `${r}=${s}`).join(', ');

/** O BKO (recarregado) mostra, cadastro a cadastro, o mesmo que o portal e o `GET /v1/integracao-fdv/status`; Produtos = `esperado`. */
async function bkoConfere(esperado) {
  await bko.reload();
  await bko.getByTestId('sinal').waitFor();
  const sinal = (await bko.getByTestId('sinal').textContent()) ?? '';
  // #920 (v0.3.30): a frase do sinal começa com maiúscula; com conector e sem envio, é exatamente esta.
  exigir(sinal.trim() === 'Ainda sem sinal do conector.', `sinal do BKO: ${sinal}`);
  const selo = await seloDe(bko, ROTULO);
  exigir(selo === esperado, `BKO mostra ${ROTULO} "${selo}", esperado "${esperado}"`);
  const noBko = await selos(bko);
  // T-0145a: o portal mostra a Situação do cadastro (Em dia / Com erro / Enviando… / Desligado); o BKO segue com Ligado/Desligado.
  // Só "Desligado" é desligado: qualquer outra Situação do portal é "Ligado" no BKO.
  await abrirEntidades();
  const noPortal = (await selos(enviados)).filter(([r]) => !TS2.includes(r) && !TS3.includes(r)).map(([r, s]) => [r, s === 'Desligado' ? 'Desligado' : 'Ligado']);
  exigir(noBko.length === TOTAL_CADASTROS && textoSelos(noBko) === textoSelos(noPortal), `BKO × portal: ${textoSelos(noBko)} || ${textoSelos(noPortal)}`);
  await htmlSemChave(bko, 'BKO');
  exigir((await bko.locator('main form, main input').count()) === 0, 'a tela do BKO tem formulário ou campo');
  exigir((await bko.locator('main').getByRole('button', { name: /Ligar|Desligar|chave|Testar|Carga|Reenviar/ }).count()) === 0, 'a tela do BKO tem botão de escrita');
  exigir(!(await bko.locator('main').innerText()).includes(REENVIAR), `o BKO mostra "${REENVIAR}"`);
  const api = await apiStatusTenant();
  const naApi = api.cadastros.map((c) => (c.ligada ? 'Ligado' : 'Desligado')).join(',');
  exigir(naApi === noBko.map(([, s]) => s).join(','), `API do tenant × BKO: ${naApi} || ${textoSelos(noBko)}`);
}

// ---- T-0131 (C-6): contadores Enviados/Aceitos, histórico "Envios ao Macuxi FDV" e Contato só leitura ----
// Ligado: a rota (#989/#1000/#1009) e a tela (#1001, 8ff24a9) estão no main; o passo reprova. Com `false` ele roda e só avisa
// "pendente" (para um ajuste futuro que entre antes da tela); `MX_LIGAR=ligacoesT0131` liga sem editar.
const LIGADA_T0131 = true;
const LIGAR_T0131 = LIGADA_T0131 || (process.env.MX_LIGAR ?? '').split(',').map((s) => s.trim()).includes('ligacoesT0131');
exigir(dados.ligacoes, 'o api-portal-integracao.ts não passou a rota das ligações (CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.ligacoes)');
const ROTA_LIGACOES = dados.ligacoes;
const apiLigacoes = () => getPortalOk(ROTA_LIGACOES);
/**
 * Na tela Integração · Macuxi FDV aberta: os contadores "Enviados" e "Aceitos" do bloco "Chave da API e status" batem com a API; a tabela
 * "Envios ao Macuxi FDV" saiu (T-0145a: o histórico mora no "Visualizar log" de cada cadastro, conferido em `conferirLog`); o Contato é
 * só leitura (ficha, sem campo); a tela passou pela rota do contrato (registro de rotas da API, GET 200).
 */
async function conferirLigacoes() {
  const api = await apiLigacoes();
  // T-0161: Enviados e Aceitos entram na mesma linha da ficha da chave (Código | Último contato | Chave | Enviados | Aceitos).
  await fichaChave.waitFor({ timeout: 10_000 });
  const naTela = await fichaChave.locator(':scope > div').evaluateAll((ds) =>
    ds.map((d) => `${d.querySelector('dt')?.textContent?.trim()}=${d.querySelector('dd')?.textContent?.trim()}`).filter((t) => /^(Enviados|Aceitos)=/.test(t)),
  );
  const esperado = [`Enviados=${api.saida.contadores.enviados.toLocaleString('pt-BR')}`, `Aceitos=${api.saida.contadores.aceitos.toLocaleString('pt-BR')}`];
  exigir(naTela.join('|') === esperado.join('|'), `contadores tela × API: ${naTela.join('|')} || ${esperado.join('|')}`);
  exigir(api.saida.contadores.aceitos <= api.saida.contadores.enviados, 'API: mais Aceitos que Enviados');
  await semEnviosAoFdv();
  exigir(api.saida.contato.conector_id === CONECTOR && api.saida.contato.ambiente === 'teste', `Contato na API: ${JSON.stringify({ c: api.saida.contato.conector_id, a: api.saida.contato.ambiente })}`);
  exigir((await fichaChave.locator('input, select, textarea').count()) === 0, 'o Contato tem campo editável');
  exigir(await mostraPrefixo(api.saida.contato.chave_prefixo), 'a ficha não mostra o prefixo do Contato');
  exigir(rotasDaApi().some((l) => /^GET \S*\/integracao-fdv\/ligacoes 200$/.test(l)), 'a tela não chamou o GET das ligações na API');
}
async function passoT0131(nome, fn) {
  await passo(`${nome}${LIGAR_T0131 ? '' : ' [desligado]'}`, async () => {
    try {
      await fn();
    } catch (e) {
      if (LIGAR_T0131) throw e;
      console.error(`[e2e] pendente (ligacoesT0131, T-0131; desligado): ${String(e?.message ?? e).split('\n')[0]}`);
    }
  });
}

// ---- T-0145a (RN-INF-14): tabela por cadastro, Visualizar log e Ver erros por lote, contra a API real ----
exigir(dados.banco && dados.outra?.lote && dados.rotasT0145a, 'o api-portal-integracao.ts não passou o banco, a outra empresa ou as rotas da T-0145a');
const R = dados.rotasT0145a;
const doTenant = (rota, tenant = dados.empresa.id) => rota.replace(':id', tenant);
const ROTULO_CLIENTE = 'Clientes';
/** Lotes da empresa do e2e, por chave curta (gravados em `semearLotes`). */
const LOTES = {};
/** Os códigos de registro dos erros do lote P2 de Produtos e como a tela tem de mostrá-los (documento mascarado na API, 0103). */
const REGISTROS_P2 = [
  { gravado: '12345678901', tela: '***8901', codigo: 'campo_invalido', campo: 'nome', telaCampo: 'Nome', telaErro: 'Campo inválido' }, // CPF fictício
  { gravado: '11.222.333/0001-81', tela: '***0181', codigo: 'referencia_ausente', campo: null, telaCampo: '—', telaErro: 'Referência ausente' }, // CNPJ fictício formatado
  { gravado: 'PROD-0042', tela: 'PROD-0042', codigo: 'campo_obrigatorio', campo: 'preco', telaCampo: 'Preço', telaErro: 'Campo obrigatório' }, // código interno: sai como está
];
/** O que nunca pode aparecer na janela: o documento inteiro, em qualquer formato. */
const DOCUMENTOS_INTEIROS = ['12345678901', '123.456.789-01', '11.222.333/0001-81', '11222333000181'];
// O rótulo em português de código e campo (`rotuloDoCodigoErro`/`rotuloDoCampoErro`, apps/web/src/lib/config/operacao-fdv.ts) é
// conferido contra o texto escrito à mão na massa (`telaCampo`/`telaErro`, com acento e sigla), não contra uma cópia da função.

let cookiePortal = null;
/** GET de uma rota do portal na API, com a sessão do superadmin (uma por execução). */
async function autenticarPortal() {
  if (!cookiePortal) {
    const r = await fetch(`${API}${dados.portal.prefixo}/auth/entrar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [dados.portal.csrf]: '1' },
      body: JSON.stringify({ email: dados.superadmin.email, senha: SENHA_NOVA }),
    });
    exigir(r.status === 200, `login do portal na API: ${r.status}`);
    cookiePortal = r.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith(`${dados.portal.cookie}=`));
    exigir(cookiePortal, 'login do portal sem cookie (T-0145a)');
  }
  return cookiePortal;
}
async function getPortal(caminho) {
  const r = await fetch(`${API}${caminho}`, { headers: { cookie: await autenticarPortal() } });
  return { status: r.status, corpo: await r.text() };
}
async function getPortalOk(caminho) {
  const r = await getPortal(caminho);
  exigir(r.status === 200, `GET ${caminho}: ${r.status}`);
  return JSON.parse(r.corpo);
}
const apiCadastros = () => getPortalOk(doTenant(R.cadastros));
const apiLog = (entidade) => getPortalOk(doTenant(R.log).replace(':entidade', entidade));
const apiErrosDoLote = (lote, tenant) => getPortal(doTenant(R.loteErros, tenant).replace(':lote', lote));

/** SQL no banco efêmero da API como admin (massa fictícia; fora da RLS). Mesmas variáveis do `pg-testes.ts`. */
async function noBanco(sql, params = []) {
  const c = new pg.Client({
    host: process.env.MACUXI_PG_HOST ?? '127.0.0.1',
    port: Number(process.env.MACUXI_PG_PORTA ?? 5432),
    user: process.env.MACUXI_PG_ADMIN_USUARIO ?? 'postgres',
    password: process.env.MACUXI_PG_ADMIN_SENHA,
    database: dados.banco,
  });
  await c.connect();
  try {
    return (await c.query(sql, params)).rows;
  } finally {
    await c.end();
  }
}
/**
 * Grava um lote da empresa do e2e com a chave ativa (`minutos` antes de agora). Estado final = concluído (com `hub` = recebidas e
 * com_erro); `enviando` = em voo, sem retorno do Hub.
 */
async function gravarLote(chave, entidade, minutos, registros, comErro, estado = comErro ? 'concluido_com_erros' : 'concluido') {
  const voo = estado === 'enviando';
  const contagens = voo ? { registros } : { registros, hub: { recebidas: registros, com_erro: comErro } };
  const [l] = await noBanco(
    `INSERT INTO integracao_fdv.lote_envio (tenant_id, entidade, credencial_id, modo, chave_idempotencia, estado, contagens, corpo, hub_lote_id, enviado_em, concluido_em, created_at)
     SELECT $1, $2, c.id, 'delta', $3, $4, $5::jsonb, CASE WHEN $6 THEN '{}'::jsonb END, CASE WHEN $6 THEN NULL ELSE gen_random_uuid() END,
            now() - make_interval(mins => $7), CASE WHEN $6 THEN NULL ELSE now() - make_interval(mins => $7) END, now() - make_interval(mins => $7)
       FROM integracao_fdv.credencial c WHERE c.tenant_id = $1 AND c.substituida_em IS NULL AND c.deleted_at IS NULL
     RETURNING id`,
    [dados.empresa.id, entidade, randomBytes(32).toString('hex'), estado, JSON.stringify(contagens), voo, minutos],
  );
  exigir(l?.id, `lote ${chave} não gravado (sem chave ativa?)`);
  LOTES[chave] = l.id;
  return l.id;
}
async function gravarErros(lote, entidade, erros) {
  for (const [i, e] of erros.entries()) {
    await noBanco(
      `INSERT INTO integracao_fdv.lote_erro (tenant_id, lote_envio_id, indice, origem, entidade, registro_external_id, codigo, campo) VALUES ($1, $2, $3, 'hub', $4, $5, $6, $7)`,
      [dados.empresa.id, lote, i, entidade, e.gravado, e.codigo, e.campo],
    );
  }
}
/**
 * Massa da T-0145a, por cadastro, com lotes com e sem erro: Produtos P1 (há 60 min, 120 sem erro) e P2 (há 30 min, 50 com 3 erros:
 * a última carga, sozinha na janela de 10 min); Clientes C0 (há 24 min, 30 sem erro) e C1 (há 20 min, 20 com 2 erros), os dois na
 * mesma carga. A outra empresa já tem o lote dela (api-portal-integracao.ts).
 */
async function semearLotes() {
  await gravarLote('P1', 'produto', 60, 120, 0);
  await gravarErros(await gravarLote('P2', 'produto', 30, 50, 3), 'produto', REGISTROS_P2);
  await gravarLote('C0', 'cliente', 24, 30, 0);
  await gravarErros(await gravarLote('C1', 'cliente', 20, 20, 2), 'cliente', [
    { gravado: 'CLI-0007', codigo: 'campo_invalido', campo: 'cnpj' },
    { gravado: '98765432100', codigo: 'referencia_ausente', campo: 'vendedor' },
  ]);
}

/** Nenhum resto da tabela "Envios ao Macuxi FDV" (T-0145a): nem a seção, nem o título, nem o texto em lugar algum da página. */
async function semEnviosAoFdv() {
  exigir((await portal.locator('section[aria-labelledby="h-envios-saida"]').count()) === 0, 'a seção "Envios ao Macuxi FDV" (h-envios-saida) voltou');
  exigir(!(await portal.locator('body').innerText()).includes('Envios ao Macuxi FDV'), 'sobrou "Envios ao Macuxi FDV" na tela');
}

/** Situação esperada pela RN-INF-14 (precedência do desenho): Desligado > Com erro (falha atual ou carga com erro) > Enviando… > Em dia. */
function situacaoEsperada(ficha, resumo) {
  if (!ficha.ligada) return 'Desligado';
  if ((resumo?.com_erro ?? 0) > 0) return 'Com erro';
  if (resumo?.envio_parado_motivo || (!resumo && ficha.falha)) return 'Envio parado';
  if (ficha.lote_em_voo || resumo?.enviando) return 'Enviando…';
  return 'Em dia';
}
/** Última carga no fuso da empresa; a quantidade de lotes tem coluna própria. */
const cargaEsperada = (r, fuso) => r?.ultima_carga_em
  ? new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(r.ultima_carga_em)).replace(', ', ' ')
  : '—';
const linhasEsperadas = (r) => (r?.ultima_carga_em ? `${r.aceitos.toLocaleString('pt-BR')} de ${r.registros.toLocaleString('pt-BR')}` : '—');
/** T-0161: "Com erro" do cadastro = o `com_erro` da API; "—" sem carga. */
const comErroEsperado = (r) => (r?.ultima_carga_em ? r.com_erro.toLocaleString('pt-BR') : '—');

/** Confere as sete colunas da janela, a ordem das projeções e cada contagem das entidades do contrato contra a API e a massa. */
async function conferirCadastros(fixos = {}) {
  const [ficha, resumo, [empresa]] = await Promise.all([
    apiPortal(), apiCadastros(), noBanco('SELECT fuso FROM plataforma.tenant WHERE id = $1', [dados.empresa.id]),
  ]);
  exigir(resumo.cadastros.every((c) => c.aceitos <= c.registros), 'API: mais aceitos que registros');
  await abrirEntidades();
  await conferirProjecao(enviados);
  const tabela = tabelaSaida;
  await tabela.waitFor();
  const cab = await tabela.getByRole('columnheader').evaluateAll((ths) => ths.map((th) => th.textContent?.trim()));
  exigir(cab.join('|') === COLUNAS_ENTIDADES, `colunas da tabela Cadastros: ${cab.join('|')}`);
  const tela = await tabela.locator('tbody tr').evaluateAll((trs) =>
    trs.map((tr) => {
      const tds = [...tr.querySelectorAll('td,th')];
      const nome = tds[0]?.cloneNode(true);
      nome?.querySelectorAll('.carga-sob-nome, .falha-sob-nome').forEach((el) => el.remove());
      return { rotulo: nome?.textContent?.trim() ?? '', sob: tds[0]?.querySelector('.carga-sob-nome')?.textContent?.trim() ?? null, situacao: tds[1]?.textContent?.trim() ?? '', carga: tds[2]?.textContent?.trim() ?? '', lotes: tds[3]?.textContent?.trim() ?? '', linhas: tds[4]?.textContent?.trim() ?? '', comErro: tds[5]?.textContent?.trim() ?? '' };
    }),
  );
  exigir(ficha.cadastros.length === TOTAL_CADASTROS && tela.length === TOTAL_CADASTROS + TS2.length + TS3.length, `linhas da tabela Cadastros: ${tela.length}, ficha ${ficha.cadastros.length}`);
  const por = new Map(resumo.cadastros.map((r) => [r.entidade, r]));
  ficha.cadastros.forEach((c, i) => {
    const t = tela[i];
    const r = por.get(c.entidade);
    exigir(t.carga === cargaEsperada(r, empresa.fuso), `${t.rotulo}: Última carga "${t.carga}" × API ${JSON.stringify(r && { em: r.ultima_carga_em, lotes: r.lotes })}`);
    exigir(t.lotes === (r?.ultima_carga_em ? String(r.lotes) : '—'), `${t.rotulo}: Lotes ${t.lotes}`);
    exigir(t.linhas === linhasEsperadas(r), `${t.rotulo}: Registros "${t.linhas}" × API "${linhasEsperadas(r)}"`);
    exigir(t.comErro === comErroEsperado(r), `${t.rotulo}: Com erro "${t.comErro}" × API "${comErroEsperado(r)}"`);
    exigir(t.situacao === situacaoEsperada(c, r), `${t.rotulo}: Situação "${t.situacao}" × regra "${situacaoEsperada(c, r)}"`);
    // T-0161: cada campo na sua coluna; a carga não se repete sob o nome (no celular o Cadastro fica fixo e a tabela rola)
    exigir(t.sob === null, `${t.rotulo}: carga sob o nome "${t.sob}" (T-0161: uma coluna por campo)`);
    const f = fixos[t.rotulo];
    if (f) exigir(t.situacao === f.situacao && t.linhas === f.linhas && t.lotes === String(f.lotes) && (f.comErro === undefined || t.comErro === f.comErro), `${t.rotulo} × massa: ${JSON.stringify(t)} || ${JSON.stringify(f)}`);
  });
  exigir(rotasDaApi().some((l) => l === `GET ${R.cadastros} 200`), 'a tela não chamou o GET dos cadastros na API');
  return tela;
}

/** Texto, classes, cor e fundo (calculados) do selo na célula `coluna` da linha `tr` (MC-0219: o tom de erro é o mesmo no cadastro e no log). */
const estiloDoSelo = (tr, coluna) =>
  tr.evaluate((el, i) => {
    const selo = el.children[i]?.querySelector('span') ?? null;
    const s = selo ? getComputedStyle(selo) : null;
    return { texto: selo?.textContent?.trim() ?? '', classes: selo?.className ?? '', cor: s?.color ?? null, fundo: s?.backgroundColor ?? null };
  }, coluna);

/** Abre o log da entidade e verifica a ordem das ações de leitura. */
async function abrirLog(rotulo) {
  const item = await itemDoMenu(rotulo, 'Visualizar log');
  const itens = (await menuAberto(rotulo).getByRole('menuitem').allInnerTexts()).map((t) => t.trim());
  exigir(itens[0] === 'Baixar documentação (JSON modelo)' && itens[1] === 'Visualizar log', `ordem das ações de leitura de ${rotulo}: ${itens.join('|')}`);
  exigir(!itens.includes('Log'), `o menu de ${rotulo} ainda tem o item "Log"`);
  await item.click();
  const janela = portal.getByRole('dialog');
  await janela.getByRole('heading', { name: `Visualizar log: ${rotulo}`, exact: true }).waitFor();
  await janela.getByRole('table', { name: 'Envios recentes' }).or(janela.getByText('Nenhum envio ainda.')).first().waitFor();
  return janela;
}

/** T-0159 (A2, #1330): gatilho do "Ações ▾" da linha do lote no log (MenuAcoes da ui, `aria-label` "Ações de lote de <data>"). */
const GATILHO_LOTE = /^Ações de lote de /;
/**
 * Abre o "Ver erros" do (único) lote com erro do log: o "Ações ▾" da linha e o item "Ver erros". No next dev o 1º clique pode chegar
 * antes da hidratação e não abrir: tenta de novo até o menu abrir.
 */
async function abrirVerErros(janela) {
  const gatilho = janela.getByRole('button', { name: GATILHO_LOTE }).first();
  for (let i = 0; i < 20 && (await gatilho.getAttribute('aria-expanded')) !== 'true'; i++) {
    await gatilho.click();
    await portal.waitForTimeout(250);
  }
  exigir((await gatilho.getAttribute('aria-expanded')) === 'true', 'o "Ações" do lote com erro não abriu');
  await portal.getByRole('menu', { name: GATILHO_LOTE }).getByRole('menuitem', { name: 'Ver erros', exact: true }).click();
}

/**
 * O "Visualizar log" do cadastro contra o `GET .../log` da API: colunas Quando, Situação, Registros, Aceitos, Com erro (e Ações), uma
 * linha por lote, do mais novo ao mais velho, com os números da API; "Ver erros" só na linha com erro. Devolve a janela e o log da API.
 */
async function conferirLog(rotulo, entidade, esperado) {
  const janela = await abrirLog(rotulo);
  const api = await apiLog(entidade);
  exigir(!JSON.stringify(api).includes(dados.outra.lote), 'o log da empresa traz o lote da outra empresa');
  const ems = api.envios.map((e) => Date.parse(e.em));
  exigir(ems.every((v, i) => i === 0 || ems[i - 1] >= v), 'API: log fora da ordem do mais novo ao mais velho');
  const tabela = janela.getByRole('table', { name: 'Envios recentes' });
  const cab = await tabela.getByRole('columnheader').evaluateAll((ths) => ths.map((th) => th.textContent?.trim()));
  exigir(cab.slice(0, 5).join('|') === 'Quando|Situação|Registros|Aceitos|Com erro', `colunas do log: ${cab.join('|')}`);
  const tela = await tabela.locator('tbody tr').evaluateAll((trs) =>
    trs.map((tr) => [...tr.querySelectorAll('td,th')].map((td) => td.textContent?.trim() ?? '')),
  );
  exigir(tela.length === api.envios.length && tela.length === esperado.length, `lotes no log de ${rotulo}: tela ${tela.length}, API ${api.envios.length}, massa ${esperado.length}`);
  api.envios.forEach((e, i) => {
    const [, situacao, registros, aceitos, comErro, acoes] = tela[i];
    const m = esperado[i];
    exigir(e.id === LOTES[m.lote], `${rotulo}, linha ${i + 1}: lote ${e.id} na API, esperado ${m.lote}`);
    exigir(registros === String(e.registros) && aceitos === String(e.aceitos ?? '—') && comErro === String(e.com_erro), `${rotulo}, linha ${i + 1}: tela ${tela[i].join('|')} × API ${JSON.stringify(e)}`);
    exigir(registros === String(m.registros) && aceitos === String(m.registros - m.comErro) && comErro === String(m.comErro), `${rotulo}, linha ${i + 1} × massa: ${tela[i].join('|')} || ${JSON.stringify(m)}`);
    exigir(situacao === (m.comErro ? 'Com erro' : 'Concluído'), `${rotulo}, linha ${i + 1}: Situação "${situacao}"`);
    // T-0159 (A2, #1330): o "Ver erros" do lote mora no "Ações ▾" da linha; a célula mostra o gatilho "Ações" só no lote com erro.
    const temAcoes = (acoes ?? '').startsWith('Ações');
    exigir(temAcoes === m.comErro > 0, `${rotulo}, linha ${i + 1}: "Ações" (Ver erros) ${temAcoes ? 'no lote sem erro' : 'falta no lote com erro'}`);
  });
  exigir((await janela.getByRole('button', { name: GATILHO_LOTE }).count()) === esperado.filter((m) => m.comErro).length, `${rotulo}: número de "Ações" (Ver erros)`);
  return { janela, api };
}

/**
 * "Ver erros" do lote `lote` (linha `indice` do log): troca o conteúdo da MESMA janela (o mesmo elemento de diálogo, só um aberto) para
 * "Erros do lote", com Registro · Campo · Erro: o código do registro com o documento mascarado, o campo e o motivo em português, igual à
 * API; nenhum documento inteiro nem nome. "← Voltar ao log" devolve a lista de lotes na mesma janela.
 */
async function conferirVerErros(janela, rotulo, lote, erros, imprimir) {
  const antes = await janela.elementHandle();
  await abrirVerErros(janela);
  await janela.getByRole('heading', { name: `Erros do lote: ${rotulo}`, exact: true }).waitFor();
  exigir((await portal.getByRole('dialog').count()) === 1, 'o "Ver erros" abriu outra janela');
  exigir(await antes.evaluate((el) => el.isConnected && el.querySelector('h2,h3')?.textContent?.includes('Erros do lote')), 'o "Ver erros" não trocou o conteúdo da mesma janela');
  const tabela = janela.getByRole('table', { name: 'Erros do lote' });
  await tabela.waitFor();
  const cab = await tabela.getByRole('columnheader').evaluateAll((ths) => ths.map((th) => th.textContent?.trim()));
  exigir(cab.join('|') === 'Registro|Campo|Erro', `colunas do Ver erros: ${cab.join('|')}`);
  const tela = await tabela.locator('tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td,th')].map((td) => td.textContent?.trim() ?? '')));
  const api = await apiErrosDoLote(lote, dados.empresa.id);
  exigir(api.status === 200, `GET erros do lote: ${api.status}`);
  const corpo = JSON.parse(api.corpo);
  exigir(corpo.lote_id === lote || corpo.lote?.id === lote, 'API: erros de outro lote');
  exigir(tela.length === erros.length && corpo.erros.length === erros.length, `erros do lote: tela ${tela.length}, API ${corpo.erros.length}, massa ${erros.length}`);
  erros.forEach((e, i) => {
    const [registro, campo, erro] = tela[i];
    exigir(registro === e.tela && corpo.erros[i].registro === e.tela, `erro ${i + 1}: Registro "${registro}" (API "${corpo.erros[i].registro}"), esperado "${e.tela}"`);
    exigir(campo === e.telaCampo && erro === e.telaErro, `erro ${i + 1}: Campo "${campo}", Erro "${erro}" (esperado "${e.telaCampo}", "${e.telaErro}")`);
    exigir(!/_/.test(erro) && !/_/.test(campo), `erro ${i + 1}: código cru na tela (${campo} | ${erro})`);
  });
  const html = await janela.innerHTML();
  for (const d of [...DOCUMENTOS_INTEIROS, '98765432100']) exigir(!html.includes(d), `o Ver erros mostra o documento inteiro ${d.replace(/\d(?=\d{4})/g, '*')}`);
  exigir(!html.includes(dados.empresa.nome) && !html.includes(dados.outra.registro), 'o Ver erros traz nome da empresa ou registro da outra empresa');
  const resumo = (await janela.getByTestId('resumo-lote').innerText()).replace(/\s+/g, ' ');
  exigir(resumo.includes(`${erros.length} com erro`), `resumo do lote: ${resumo}`);
  exigir(rotasDaApi().some((l) => l === `GET ${R.loteErros} 200`), 'a tela não chamou o GET dos erros do lote na API');
  if (imprimir) await imprimir();
  await janela.getByRole('button', { name: '← Voltar ao log', exact: true }).click();
  await janela.getByRole('heading', { name: `Visualizar log: ${rotulo}`, exact: true }).waitFor();
  await janela.getByRole('table', { name: 'Envios recentes' }).waitFor();
  exigir((await portal.getByRole('dialog').count()) === 1 && (await antes.evaluate((el) => el.isConnected)), 'o "Voltar ao log" não voltou na mesma janela');
}
const fecharJanela = async (janela) => {
  const titulo = await janela.getByRole('heading').first().elementHandle();
  await janela.getByRole('button', { name: 'Fechar', exact: true }).last().click();
  if (titulo) await titulo.waitForElementState('hidden');
};

/** Prints da T-0145a (1366 e 390): a tela inteira, o Visualizar log de Produtos e o Ver erros do lote com erro. Pasta: `MX_PRINTS_T0145A`. */
const PASTA_T0145A = process.env.MX_PRINTS_T0145A || null;
if (PASTA_T0145A) mkdirSync(PASTA_T0145A, { recursive: true });
async function printT0145a(arquivo, inteira = false) {
  if (!PASTA_T0145A) return;
  await portal.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await portal.screenshot({ path: `${PASTA_T0145A}/${arquivo}`, fullPage: inteira });
}

try {
  await passo('(a) superadmin entra no login único com a senha provisória e a tela manda trocar; troca e chega à lista', async () => {
    await entrar(portal, BASE, dados.superadmin);
    await portal.getByRole('heading', { level: 1, name: 'Defina uma senha nova' }).waitFor();
    // Formulário controlado pelo React: no next dev frio, o que se preenche antes da hidratação se perde e o "Definir senha" fica
    // desabilitado (o clique esperava 90 s). Preenche de novo até o botão habilitar.
    const definir = portal.getByRole('button', { name: 'Definir senha' });
    for (let i = 0; i < 20; i++) {
      await portal.getByLabel('Senha provisória atual').fill(dados.superadmin.senha);
      await portal.getByLabel('Senha nova', { exact: true }).fill(SENHA_NOVA);
      await portal.getByLabel('Confirme a senha nova').fill(SENHA_NOVA);
      if (await definir.isEnabled()) break;
      await portal.waitForTimeout(500);
    }
    await definir.click();
    await portal.waitForURL((u) => new URL(u).pathname === PORTAL);
    await portal.getByRole('row').filter({ hasText: dados.empresa.nome }).first().waitFor();
  });

  await passo('(b0) abre a empresa pela lista e a aba Integrações: só "Sistema do cliente → ERP" (T-0161: blocos "Chave da API e status" e "Cadastros", sem a tabela de envios nem Atualizar solto); nada do FDV (nem cartão, chave, cadastros enviados ou envios ao FDV)', async () => {
    await portal.getByRole('row').filter({ hasText: dados.empresa.nome }).getByRole('link').click();
    await portal.getByRole('heading', { level: 1, name: dados.empresa.nome }).waitFor();
    await abrirAba('Integrações', 'integracao');
    await recebidos.getByRole('heading', { level: 2, name: TITULO_CHAVE, exact: true }).waitFor();
    await cadastrosEntrada.getByRole('heading', { level: 2, name: 'Cadastros', exact: true }).waitFor();
    await cadastrosEntrada.getByRole('table', { name: 'Cadastros recebidos', exact: true }).waitFor();
    const blocos = await portal.locator('main h2').allTextContents(); // textContent: o innerText vem em caixa alta (CSS)
    exigir(blocos.map((t) => t.trim()).join('|') === `${TITULO_CHAVE}|Cadastros`, `blocos da aba Integrações: ${blocos.join('|')}`);
    exigir(!/Envios do sistema do cliente ao ERP/.test(await portal.locator('main').innerText()), 'a tabela "Envios do sistema do cliente ao ERP" voltou (T-0161)');
    exigir((await portal.locator('main').getByRole('button', { name: 'Atualizar', exact: true }).count()) === 0, 'o botão Atualizar solto voltou à aba Integrações (T-0161)');
    exigir((await blocoChave.count()) === 0, 'a aba Integrações da empresa mostra o cartão "ERP → Macuxi FDV"');
    exigir((await formChave.count()) + (await fichaChave.count()) === 0, 'a aba Integrações da empresa mostra a chave do Macuxi FDV');
    exigir((await portal.locator('section[aria-labelledby="h-envios-saida"]').count()) === 0, 'a aba Integrações da empresa mostra "Envios ao Macuxi FDV"');
    exigir((await portal.getByRole('button', { name: /Testar conexão|Salvar chave/ }).count()) === 0, 'a aba Integrações da empresa tem botão da chave do FDV');
    const main = await portal.locator('main').innerText();
    exigir(!/Macuxi FDV|Cadastros enviados|Reenviar tudo ao FDV/.test(main), `a aba Integrações da empresa fala do FDV: ${main.match(/.{0,40}(Macuxi FDV|Cadastros enviados|Reenviar tudo ao FDV).{0,20}/)?.[0]}`);
    await print(portal, '00-empresa-integracoes-sem-fdv.png');
  });

  await passo('(b) a empresa selecionada abre as integrações; sem chave de saída, mostra API REST e legado de entrada; sem entidades habilitadas na API', async () => {
    await noBanco(
      'INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo) VALUES ($1, $2, $3, $4)',
      [dados.empresa.id, 'cliente-e2e', randomBytes(32), 'testeE2E'],
    );
    await abrirFdv(false);
    // T-0168 Fase 4 (ADR 0027): empresa sem saída legada não exibe o formulário legado antigo; exibe + Nova integração (API REST) e a seção Conexão legada (Hub FDV) com a entrada ativa.
    exigir(await portal.getByRole('button', { name: '+ Nova integração', exact: true }).isVisible(), 'botão + Nova integração (API REST) ausente');
    exigir((await blocoChave.count()) === 0, 'bloco legado de saída apareceu antes de existir credencial legada');
    await abrirEntidades(recebidos, janelaEntrada);
    await conferirProjecao(janelaEntrada);
    const acoes = await itemDoMenu(ROTULO, 'Visualizar log', janelaEntrada);
    exigir(await acoes.isVisible(), 'log de entrada indisponível');
    exigir((await menuAberto(ROTULO).getByRole('menuitem').allTextContents()).map(t => t.trim()).join('|') === 'Baixar documentação (JSON modelo)|Visualizar log', 'ações de entrada incompatíveis com uma integração que recebe');
    await fecharMenu(portal);
    await fecharJanela(janelaEntrada);
    await print(portal, '01-portal-integracao-sem-chave.png');
    const api = await apiPortal();
    exigir(api.credencial_id === null, 'API do portal: credencial antes de salvar a chave');
    exigir(api.cadastros.length === TOTAL_CADASTROS && api.cadastros.every((c) => !c.ligada), `API do portal sem chave: ${api.cadastros.filter((c) => c.ligada).length} de ${api.cadastros.length} ligados`);
    exigir(api.entidades_habilitadas.length === 0, `habilitadas sem chave: ${api.entidades_habilitadas.join(',')}`);
  });

  await passo('(c) grava credencial legada em transição + cria e revoga integração API REST (+ Nova integração sem Sentido)', async () => {
    // Semeia a credencial legada de saída pela API do portal (cenário real de empresa em transição legada) para exercitar toda a regressão do BlocoSaida.
    const gravou = await fetch(`${API}${dados.portal.credencial}`, {
      method: 'PUT',
      headers: { cookie: await autenticarPortal(), 'content-type': 'application/json', [dados.portal.csrf]: '1' },
      body: JSON.stringify({ conector_id: CONECTOR, chave: CHAVE, ambiente: 'teste' }),
    });
    exigir(gravou.ok, `PUT credencial legada pela API do portal: HTTP ${gravou.status}`);
    await portal.reload();
    await abrirFdv();

    // Com a credencial legada ativa, a seção "Conexão legada (Hub FDV)" mostra a ficha (sem chave em claro) e o "Trocar chave".
    await fichaChave.waitFor();
    exigir((await formChave.count()) === 0, 'o formulário da chave apareceu com credencial ativa');
    // Trocar a chave que existe pede confirmação (36 A), com Nova chave e Ambiente; grava de novo a mesma chave fictícia.
    await blocoChave.getByRole('button', { name: 'Trocar chave', exact: true }).click();
    const dialogo = portal.getByRole('dialog');
    await dialogo.getByRole('heading', { name: 'Trocar a chave do Macuxi FDV?' }).waitFor();
    await dialogo.getByLabel('Nova chave').fill(CHAVE);
    await dialogo.getByLabel('Ambiente').selectOption('teste');
    await dialogo.getByRole('button', { name: 'Trocar chave', exact: true }).click();
    await dialogo.waitFor({ state: 'detached' });
    const api = await apiPortal();
    exigir(api.credencial_id && api.conector_id === CONECTOR && api.ambiente === 'teste', `API do portal: ${JSON.stringify({ c: api.conector_id, a: api.ambiente })}`);
    const ficha = (await fichaChave.textContent()) ?? '';
    exigir(await mostraPrefixo(api.chave_prefixo), `a ficha não mostra o prefixo: ${ficha.replaceAll(CHAVE, '<chave>')}`);
    await portal.reload();
    await fichaChave.waitFor();
    exigir((await portal.locator('input[name="chave"]').count()) === 0, 'um campo de chave voltou depois de recarregar');
    await htmlSemChave(portal, `${PORTAL} depois de salvar e recarregar`);
    await abrirFdv();
    // "Ligar um por um" (R-20261123-150400, 0042): a primeira chave nasce sem cadastro ligado e sem carga inicial;
    // todos os de ENTIDADES_ENVIO_FDV na tela "Desligado", com Ligar habilitado. A carga inicial sai ao ligar (evento no banco; a tela e a API não a mostram).
    await abrirEntidades();
    await conferirProjecao(enviados);
    const tela = (await selos(enviados)).filter(([r]) => !TS2.includes(r) && !TS3.includes(r));
    exigir(tela.length === TOTAL_CADASTROS && tela.every(([, s]) => s === 'Desligado'), `selos depois de salvar a chave: ${textoSelos(tela)}`);
    exigir(api.entidades_habilitadas.length === 0, `habilitadas depois de salvar a chave: ${api.entidades_habilitadas.join(',')}`);
    exigir(api.cadastros.every((c) => !c.ligada), 'API do portal: algum cadastro ligado depois de salvar a chave');
    exigir(!(await itemDesabilitado(await itemDoMenu(ROTULO, 'Ligar'))), 'Ligar desabilitado com chave');
    // T-0137: com o cadastro desligado, o "Reenviar tudo ao FDV" não aparece no menu.
    exigir((await menuAberto(ROTULO).getByRole('menuitem', { name: REENVIAR }).count()) === 0, `"${REENVIAR}" aparece com Produtos desligado`);
    await fecharMenu(portal);
    await fecharJanela(enviados);
    exigir(await blocoChave.locator('table').count() === 0, 'a tabela de entidades ficou fora da janela');
    const botoes = (await blocoChave.locator('.barra-bloco').getByRole('button').allTextContents()).map(t => t.trim());
    exigir(botoes.join('|') === 'Entidades|Editar|Testar conexão|Trocar chave|Zerar pedidos…|Revogar', `barra da saída: ${botoes.join('|')}`);
    await blocoChave.getByRole('button', { name: 'Editar', exact: true }).click();
    const editar = portal.getByRole('dialog', { name: 'Editar integração' });
    exigir(await editar.getByLabel('Registros por lote').isVisible(), 'Editar não oferece Registros por lote');
    exigir(((await editar.getByLabel('Nome').inputValue()) ?? '').trim() === 'ERP → Macuxi FDV', 'Nome padrão não veio pré-preenchido no Editar');
    await editar.getByRole('button', { name: 'Cancelar' }).click();
    // T-0168 Fase 4: botão + Nova integração no rodapé fixo cria integração API REST (sem campo Sentido), mostra chave única mk_live_ e permite revogar.
    await portal.getByRole('button', { name: '+ Nova integração', exact: true }).click();
    const novaDlg = portal.getByRole('dialog', { name: 'Nova integração' });
    await novaDlg.waitFor();
    exigir((await novaDlg.getByLabel('Sentido').count()) === 0, 'campo proibido "Sentido" apareceu no modal Nova integração');
    await novaDlg.getByLabel(/Nome do software/).fill('FDV Secundário');
    await novaDlg.getByLabel(/Código identificador/).fill(`${CONECTOR}-2`);
    await novaDlg.getByRole('button', { name: 'Gerar chave', exact: true }).click();
    const chaveDlg = portal.getByRole('dialog', { name: /Chave gerada/ });
    await chaveDlg.waitFor();
    exigir(((await chaveDlg.textContent()) ?? '').includes('mk_live_'), 'modal de chave gerada não exibiu chave mk_live_');
    await chaveDlg.locator('[data-rodape-dialogo]').getByRole('button', { name: 'Fechar', exact: true }).click();
    const confFechar = portal.getByRole('dialog', { name: 'Fechar sem copiar a chave?' });
    await confFechar.waitFor();
    await confFechar.getByRole('button', { name: 'Fechar sem copiar', exact: true }).click();
    await chaveDlg.waitFor({ state: 'detached' });
    const cartaoRest = portal.locator('article').filter({ hasText: 'FDV Secundário' }).first();
    await cartaoRest.waitFor();
    await cartaoRest.getByRole('button', { name: 'Revogar', exact: true }).click();
    const revDlg = portal.getByRole('dialog', { name: 'Revogar integração · FDV Secundário' });
    await revDlg.waitFor();
    await revDlg.getByLabel(/REVOGAR/).fill('REVOGAR');
    await revDlg.getByRole('button', { name: 'Revogar', exact: true }).click();
    await revDlg.waitFor({ state: 'detached' });
    await portal.getByRole('status').filter({ hasText: 'Integração revogada.' }).waitFor();
    await semEnviosAoFdv();
    await print(portal, '02-portal-chave-salva.png');
  });

  await passoT0131('(c2) T-0131: com a chave, o bloco "Chave da API e status" mostra Enviados e Aceitos iguais à API e o Contato só leitura; sem a tabela "Envios ao Macuxi FDV"', async () => {
    await conferirLigacoes();
    await print(portal, '02b-portal-ligacoes-contadores.png');
  });

  await passo('(c3) T-0145a: com lotes (com e sem erro) de Produtos e Clientes, a tabela Cadastros mostra Última carga, Situação e Linhas iguais à API e à massa; o lote da outra empresa não abre pela empresa do e2e', async () => {
    await semearLotes();
    await portal.reload();
    await abrirFdv();
    // Desligados: a Situação é "Desligado" mesmo com carga; Produtos = só o P2 na janela (47 aceitos de 50); Clientes = C0 + C1 (48 de 50).
    await conferirCadastros({ Produtos: { situacao: 'Desligado', linhas: '47 de 50', lotes: 1, comErro: '3' }, [ROTULO_CLIENTE]: { situacao: 'Desligado', linhas: '48 de 50', lotes: 2, comErro: '2' } });
    await conferirLigacoes();
    // Isolamento (ADR 0013): o "Ver erros" de um lote da outra empresa, pedido pela empresa do e2e, é 404 sem dizer se existe; pela
    // própria empresa ele abre (a rota funciona, então o 404 é o isolamento e não a rota quebrada).
    const alheio = await apiErrosDoLote(dados.outra.lote, dados.empresa.id);
    exigir(alheio.status === 404 && !alheio.corpo.includes(dados.outra.registro) && !alheio.corpo.includes(dados.outra.lote), `Ver erros do lote da outra empresa pela empresa do e2e: ${alheio.status}`);
    const daOutra = await apiErrosDoLote(dados.outra.lote, dados.outra.id);
    exigir(daOutra.status === 200 && daOutra.corpo.includes(dados.outra.registro), `Ver erros do lote da outra empresa por ela mesma: ${daOutra.status}`);
    const cruzado = await apiErrosDoLote(LOTES.P2, dados.outra.id);
    exigir(cruzado.status === 404 && !cruzado.corpo.includes('***8901'), `Ver erros do lote do e2e pela outra empresa: ${cruzado.status}`);
    exigir(!(await portal.content()).includes(dados.outra.lote), 'a tela traz o código do lote da outra empresa');
    await print(portal, '02c-portal-cadastros-com-lotes.png');
  });

  await passo('(d1) liga Produtos com confirmação: tela "Com erro" (a última carga tem erro, RN-INF-14) e API só com o produto habilitado e ligado', async () => {
    await ligarOuDesligar('Ligar', 'Com erro');
    const api = await apiPortal();
    exigir(api.entidades_habilitadas.join(',') === ENTIDADE, `habilitadas: ${api.entidades_habilitadas.join(',')}`);
    exigir(ligadaNa(api) === true, `API do portal: ${ENTIDADE} ligada=${ligadaNa(api)}`);
    exigir(api.cadastros.filter((c) => c.ligada).length === 1, `ligados na API: ${api.cadastros.filter((c) => c.ligada).length}`);
    await portal.reload();
    await abrirEntidades();
    exigir((await seloDe(enviados, ROTULO)) === 'Com erro', 'depois de recarregar, Produtos não está "Com erro"');
    await htmlSemChave(portal, `${PORTAL} depois de ligar`);
    await print(portal, '03-portal-produtos-ligado.png');
  });

  await passo('(d1b) T-0137: o bloco do cliente fica sem "Carga completa" e sem Registros; "Reenviar tudo ao FDV" de Produtos (ligado) pede confirmação e chega à rota do contrato', async () => {
    // Sistema do cliente → ERP, na aba Integrações da empresa (T-0161): o bloco "Cadastros" com uma coluna por campo, as mesmas do FDV,
    // todas à vista; no celular (390) nenhuma some: a tabela rola com o Cadastro fixo à esquerda.
    await portal.goto(`${BASE}${URL_EMPRESA}?aba=integracao`);
    const tabelaEntrada = cadastrosEntrada.getByRole('table', { name: 'Cadastros recebidos', exact: true });
    await tabelaEntrada.waitFor();
    const visiveis = () => tabelaEntrada.getByRole('columnheader').evaluateAll((ths) => ths.filter((th) => th.offsetParent !== null).map((th) => th.textContent?.trim()));
    exigir((await visiveis()).join('|') === COLUNAS_CADASTROS, `colunas à vista do bloco do cliente: ${(await visiveis()).join('|')}`);
    try {
      await portal.setViewportSize({ width: 390, height: 844 });
      await tabelaEntrada.locator('tbody tr').first().waitFor();
      exigir((await visiveis()).join('|') === COLUNAS_CADASTROS, `colunas do bloco do cliente em 390: ${(await visiveis()).join('|')}`);
      const fixa = await tabelaEntrada.evaluate((t) => {
        const th = t.querySelector('thead th');
        const td = t.querySelector('tbody td, tbody th');
        const caixa = t.closest('.tabela-rolavel');
        return { th: th && getComputedStyle(th).position, td: td && getComputedStyle(td).position, rola: caixa ? caixa.scrollWidth > caixa.clientWidth : false };
      });
      exigir(fixa.th === 'sticky' && fixa.td === 'sticky' && fixa.rola, `tabela do bloco do cliente em 390 (Cadastro fixo e rolagem): ${JSON.stringify(fixa)}`);
    } finally {
      await portal.setViewportSize(opcoes.viewport);
    }
    exigir(!/Carga completa|Reenviar/.test(await cadastrosEntrada.innerText()), 'o bloco do cliente mostra "Carga completa" ou "Reenviar"');
    // Produtos está ligado (d1): o "Ações de Produtos" do bloco do cliente traz "Visualizar log" (1º, T-0161), Importar e Modelo (T-0099: um botão por linha).
    await itemDoMenu(ROTULO, 'Importar', cadastrosEntrada);
    const doCliente = (await menuAberto(ROTULO).getByRole('menuitem').allInnerTexts()).map((t) => t.trim());
    exigir(doCliente.join('|') === 'Visualizar log|Importar|Modelo', `menu de Produtos no bloco do cliente: ${doCliente.join('|')}`);
    await fecharMenu(portal);
    // ERP → Macuxi FDV (Integrações > Macuxi FDV > Integração): o "Ações de Produtos" traz o reenvio habilitado (Produtos ligado, sem lote em voo).
    await abrirFdv();
    const item = await itemDoMenu(ROTULO, REENVIAR);
    await item.waitFor();
    exigir(!(await itemDesabilitado(item)), `"${REENVIAR}" desabilitado com Produtos ligado`);
    const antes = rotasDaApi().length;
    await item.click();
    const dialogo = portal.getByRole('dialog', { name: 'Reenviar todos os Produtos ao FDV?' });
    await dialogo.getByRole('heading', { name: 'Reenviar todos os Produtos ao FDV?', exact: true }).waitFor();
    // #1044 (RD-2443): aviso curto e botão "Reenviar" (o título já diz o quê e para onde; o item do menu segue REENVIAR)
    exigir((await dialogo.innerText()).includes('Pode demorar e inativar cadastros no FDV.'), 'o diálogo sem o aviso do reenvio');
    const botoes = (await dialogo.getByRole('button').allInnerTexts()).map((t) => t.trim());
    exigir(botoes.join('|') === `Cancelar|${CONFIRMAR_REENVIO}`, `botões do diálogo: ${botoes.join('|')}`);
    await print(portal, '03b-portal-reenviar-tudo-confirmacao.png');
    await dialogo.getByRole('button', { name: CONFIRMAR_REENVIO, exact: true }).click();
    await portal.getByRole('status').filter({ hasText: 'Reenvio pedido: Produtos.' }).waitFor();
    // A ação passa pelo BFF: a API registrou um POST na rota do contrato do SDK (`CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.cargaCompleta`), com sucesso.
    // O registro sai no onResponse, logo depois da resposta: espera até 5 s por ele.
    let novas = [];
    for (let i = 0; i < 20 && novas.length === 0; i++, await portal.waitForTimeout(250)) novas = rotasDaApi().slice(antes).filter((l) => l.startsWith(`POST ${dados.portal.cargaCompleta} `));
    exigir(novas.length === 1 && /\s2\d\d$/.test(novas[0]), `POST ${dados.portal.cargaCompleta} na API: ${novas.join(' ; ') || 'nenhum'}`);
    exigir((await seloDe(enviados, ROTULO)) === 'Com erro', 'Produtos deixou de estar "Com erro" depois do reenvio');
    await htmlSemChave(portal, `${PORTAL} depois do reenvio`);
    await print(portal, '03c-portal-reenvio-pedido.png');
  });

  await passoT0131('(d1c) T-0131: depois do reenvio, contadores e histórico seguem iguais à API (recarregada)', async () => {
    await portal.reload();
    await conferirLigacoes();
  });

  await passo('(d1d) T-0166: "Visualizar log" segue "Baixar documentação"; o log de Produtos e o de Clientes têm os lotes da API e da massa, "Ver erros" só no lote com erro, que troca a mesma janela para Registro · Campo · Erro (documento mascarado) e volta ao log', async () => {
    await portal.reload();
    await abrirFdv();
    await conferirCadastros({ Produtos: { situacao: 'Com erro', linhas: '47 de 50', lotes: 1, comErro: '3' } });
    // MC-0219: o "Com erro" do cadastro e o do log são o mesmo selo de erro (classe e cor); o com_erro > 0 do log, no vermelho do erro.
    const seloCadastro = await estiloDoSelo(tabelaSaida.locator('tbody tr').filter({ hasText: ROTULO }).first(), 1);
    let { janela } = await conferirLog(ROTULO, ENTIDADE, [
      { lote: 'P2', registros: 50, comErro: 3 },
      { lote: 'P1', registros: 120, comErro: 0 },
    ]);
    const linhasDoLog = janela.getByRole('table', { name: 'Envios recentes' }).locator('tbody tr');
    const seloLog = await estiloDoSelo(linhasDoLog.first(), 1);
    exigir(seloCadastro.texto === 'Com erro' && seloLog.texto === 'Com erro', `textos dos selos: cadastro "${seloCadastro.texto}", log "${seloLog.texto}"`);
    exigir(seloCadastro.classes.includes('selo-erro') && seloLog.classes.includes('selo-erro'), `classe do selo "Com erro": cadastro "${seloCadastro.classes}", log "${seloLog.classes}"`);
    exigir(seloCadastro.cor === seloLog.cor && seloCadastro.fundo === seloLog.fundo, `cor do selo "Com erro": cadastro ${seloCadastro.cor}/${seloCadastro.fundo} × log ${seloLog.cor}/${seloLog.fundo}`);
    const numeros = await linhasDoLog.evaluateAll((trs) => trs.map((tr) => { const el = tr.children[4]?.querySelector('.erro-numero'); return el ? getComputedStyle(el).color : null; }));
    exigir(numeros[0] === seloLog.cor && numeros[1] === null, `com_erro do log: P2 ${numeros[0]} (esperado ${seloLog.cor}, vermelho do erro), P1 ${numeros[1]} (esperado sem destaque)`);
    await print(portal, '03d-portal-visualizar-log.png');
    await conferirVerErros(janela, ROTULO, LOTES.P2, REGISTROS_P2, () => print(portal, '03e-portal-ver-erros.png'));
    await fecharJanela(janela);
    ({ janela } = await conferirLog(ROTULO_CLIENTE, 'cliente', [
      { lote: 'C1', registros: 20, comErro: 2 },
      { lote: 'C0', registros: 30, comErro: 0 },
    ]));
    await conferirVerErros(janela, ROTULO_CLIENTE, LOTES.C1, [
      { tela: 'CLI-0007', codigo: 'campo_invalido', campo: 'cnpj', telaCampo: 'CNPJ', telaErro: 'Campo inválido' },
      { tela: '***2100', codigo: 'referencia_ausente', campo: 'vendedor', telaCampo: 'Vendedor', telaErro: 'Referência ausente' },
    ]);
    await fecharJanela(janela);
    await semEnviosAoFdv();
  });

  await passo('(p) T-0145a: prints 1366 e 390 (tela, Visualizar log e Ver erros) sem texto proibido nem rolagem horizontal', async () => {
    // Em 390 o menu lateral vira gaveta: a tela é aberta pela URL da empresa (já conferida pelo menu em abrirFdv), sem o menu.
    // O print sai antes da conferência (o defeito fica no print); os defeitos se juntam e o passo cai no fim, com o que transborda.
    const antes = await apiPortal();
    const [cursorAntes] = await noBanco("SELECT pausada_motivo, pausada_em FROM integracao_fdv.cursor_entidade WHERE tenant_id = $1 AND entidade = 'filial'", [dados.empresa.id]);
    try {
      await gravarLote('V1', 'vendedor', 25, 8, 0);
      await gravarLote('E1', 'estoque', 0, 40, 0, 'enviando');
      await portal.reload();
      await abrirFdv();
      await ligarOuDesligar('Ligar', 'Em dia', 'Vendedores');
      await ligarOuDesligar('Ligar', 'Enviando…', 'Estoque');
      await ligarOuDesligar('Ligar', 'Em dia', 'Filiais');
      await noBanco(
        `INSERT INTO integracao_fdv.cursor_entidade (tenant_id, entidade, pausada_motivo, pausada_em)
         VALUES ($1, 'filial', 'versao', now())
         ON CONFLICT (tenant_id, entidade) DO UPDATE SET pausada_motivo = 'versao', pausada_em = now()`,
        [dados.empresa.id],
      );
      await portal.reload();
      const [cursor] = await noBanco("SELECT pausada_motivo FROM integracao_fdv.cursor_entidade WHERE tenant_id = $1 AND entidade = 'filial' AND deleted_at IS NULL", [dados.empresa.id]);
      exigir(cursor?.pausada_motivo === 'versao', 'massa da filial: o cursor ativo não registrou a pausa por versão');
      const estado = await apiPortal();
      exigir(estado.modulo_licenciado && estado.credencial_id === antes.credencial_id && estado.cadastros.some(c => c.entidade === 'filial' && c.ligada), 'a filial ativa não aparece na credencial licenciada da massa');
      const resumoFilial = (await apiCadastros()).cadastros.find(c => c.entidade === 'filial');
      exigir(resumoFilial?.envio_parado_motivo === 'versao' && resumoFilial.com_erro === 0, `GET /cadastros: pausa real da filial sem erro de linha; motivo=${resumoFilial?.envio_parado_motivo ?? 'ausente'}, com_erro=${resumoFilial?.com_erro}`);
      const linhas = await conferirCadastros({ Produtos: { situacao: 'Com erro', linhas: '47 de 50', lotes: 1, comErro: '3' }, Vendedores: { situacao: 'Em dia', linhas: '8 de 8', lotes: 1, comErro: '0' } });
      for (const estado of ['Em dia', 'Com erro', 'Envio parado', 'Enviando…', 'Desligado', 'Ainda não integrado', 'Aguardando 1ª nota']) {
        exigir(linhas.some(l => l.situacao === estado), `a janela não mostra ${estado}`);
      }
      const filial = linha(tabelaSaida, 'Filiais');
      exigir(await filial.getByText('Versão não aceita', { exact: true }).isVisible(), 'Envio parado sem seu motivo');
      const defeitos = [];
      const conferir = async (onde) => {
        try {
          await semDefeitoVisivel(portal, onde);
        } catch (e) {
          const largos = await portal.evaluate(() => {
            const w = document.documentElement.clientWidth;
            return [...document.querySelectorAll('body *')]
              .filter((el) => el.getBoundingClientRect().right > w + 1 && !el.closest('.tabela-rolavel') && el.getBoundingClientRect().width > 0)
              .slice(0, 4)
              .map((el) => ({ cabecalho: el.closest('header, .menu-usuario') !== null, texto: `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}.${[...el.classList].join('.')} (${Math.round(el.getBoundingClientRect().right)} > ${w})` }));
          });
          const msg = `${String(e?.message ?? e)}${largos.length ? `: ${largos.map((l) => l.texto).join(', ')}` : ''}`;
          // O cabeçalho do shell (menu do usuário) não é desta tela nem desta tarefa (T-0149/T-0150 mexem nele): vira aviso, não falha.
          if (/rolagem horizontal/.test(msg) && largos.length > 0 && largos.every((l) => l.cabecalho)) console.error(`[e2e] aviso (cabeçalho do shell, fora da T-0145a): ${msg}`);
          else defeitos.push(msg);
        }
      };
      for (const [nome, viewport] of [['1366', { width: 1366, height: 900 }], ['390', { width: 390, height: 844 }]]) {
        await portal.setViewportSize(viewport);
        await portal.reload();
        await portal.getByRole('heading', { level: 1, name: TITULO_FDV }).waitFor();
        await abrirEntidades();
        await tabelaSaida.waitFor();
        await printT0145a(`t0145a-${nome}-tela.png`, true);
        await conferir(`tela ${nome}`);
        const janela = await abrirLog(ROTULO);
        await janela.getByRole('table', { name: 'Envios recentes' }).waitFor();
        await printT0145a(`t0145a-${nome}-visualizar-log.png`);
        await conferir(`Visualizar log ${nome}`);
        await abrirVerErros(janela);
        await janela.getByRole('table', { name: 'Erros do lote' }).waitFor();
        await printT0145a(`t0145a-${nome}-ver-erros.png`);
        await conferir(`Ver erros ${nome}`);
        await fecharJanela(janela);
      }
      exigir(defeitos.length === 0, defeitos.join(' ; '));
    } finally {
      await portal.setViewportSize(opcoes.viewport);
      await noBanco(
        "UPDATE integracao_fdv.cursor_entidade SET pausada_motivo = $2, pausada_em = $3 WHERE tenant_id = $1 AND entidade = 'filial'",
        [dados.empresa.id, cursorAntes?.pausada_motivo ?? null, cursorAntes?.pausada_em ?? null],
      );
      const volta = await fetch(`${API}${doTenant(R.configuracao)}`, {
        method: 'PUT',
        headers: { cookie: await autenticarPortal(), 'content-type': 'application/json', [dados.portal.csrf]: '1' },
        body: JSON.stringify({ entidades_habilitadas: antes.entidades_habilitadas, limite_registros_lote: antes.limite_registros_lote }),
      });
      exigir(volta.ok, `restaurar a configuração da massa: HTTP ${volta.status}`);
      const depois = await apiPortal();
      exigir(depois.credencial_id === antes.credencial_id && depois.entidades_habilitadas.join('|') === antes.entidades_habilitadas.join('|'), 'o portal não restaurou os cadastros ligados da massa');
    }
  });

  await passo('(d1e) T-0145a: carga nova sem erro deixa Produtos "Em dia"; um lote em voo, "Enviando…"; concluído, "Em dia" com os dois lotes na carga', async () => {
    // A carga nova corrigiu os registros do P2: os erros dele ficam resolvidos (erro aberto é falha atual e mantém "Com erro").
    await noBanco(`UPDATE integracao_fdv.lote_erro SET resolvido_em = now(), resolvido_no_lote_envio_id = $2 WHERE lote_envio_id = $1`, [LOTES.P2, await gravarLote('P3', 'produto', 0, 10, 0)]);
    await portal.reload();
    await abrirFdv();
    await conferirCadastros({ Produtos: { situacao: 'Em dia', linhas: '10 de 10', lotes: 1, comErro: '0' } });
    await gravarLote('P4', 'produto', 0, 5, 0, 'enviando');
    await portal.reload();
    await abrirFdv();
    // em voo, sem retorno do Hub: entra na carga sem aceitos
    await conferirCadastros({ Produtos: { situacao: 'Enviando…', linhas: '10 de 15', lotes: 2 } });
    await noBanco(
      `UPDATE integracao_fdv.lote_envio SET estado = 'concluido', hub_lote_id = gen_random_uuid(), concluido_em = now(), contagens = '{"registros": 5, "hub": {"recebidas": 5, "com_erro": 0}}' WHERE id = $1`,
      [LOTES.P4],
    );
    await portal.reload();
    await abrirFdv();
    await conferirCadastros({ Produtos: { situacao: 'Em dia', linhas: '15 de 15', lotes: 2, comErro: '0' } });
  });

  await passo('(e1) administrador entra no BKO; Integração FDV mostra Produtos Ligado, igual ao portal e à API, sem chave nem escrita', async () => {
    await entrar(bko, BASE, dados.administrador);
    await bko.waitForURL((u) => new URL(u).pathname === '/');
    // Pelo href e pelo título do descritor do módulo, não pelo texto de tela (T-0142 troca o rótulo para "Macuxi FDV").
    // T-0152: a tela mora em Empresa › Integração (`/empresa/integracao`), com o título do shell; rota e título lidos do código.
    const monitor = telaDoBko('integracao-fdv', 'monitor');
    await abrirItemDoMenu(bko, monitor.rota); // o grupo do módulo abre antes (acordeão, T-0142)
    await bko.getByRole('heading', { level: 1, name: monitor.titulo, exact: true }).waitFor();
    await bkoConfere('Ligado');
    await print(bko, '04-bko-produtos-ligado.png');
  });

  await passo('(d2) desliga Produtos com confirmação: tela "Desligado" e API sem cadastro habilitado', async () => {
    await ligarOuDesligar('Desligar', 'Desligado');
    const api = await apiPortal();
    exigir(!api.entidades_habilitadas.includes(ENTIDADE), `habilitadas: ${api.entidades_habilitadas.join(',')}`);
    exigir(ligadaNa(api) === false, `API do portal: ${ENTIDADE} ligada=${ligadaNa(api)}`);
    exigir(api.cadastros.every((c) => !c.ligada), `ligados na API: ${api.cadastros.filter((c) => c.ligada).length}`);
    await htmlSemChave(portal, `${PORTAL} depois de desligar`);
    await print(portal, '05-portal-produtos-desligado.png');
  });

  await passo('(e2) BKO recarregado mostra Produtos Desligado, igual ao portal e à API', async () => {
    await bkoConfere('Desligado');
    await print(bko, '06-bko-produtos-desligado.png');
  });
} finally {
  await navegador.close();
}

const falhas = resultados.filter((r) => !r.ok);
console.log(JSON.stringify({ base: BASE, passos: resultados.length, ok: resultados.length - falhas.length, falhas, prints }, null, 2));
process.exit(falhas.length ? 1 : 0);
