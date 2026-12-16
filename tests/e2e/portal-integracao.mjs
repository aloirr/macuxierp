#!/usr/bin/env node
/**
 * T-0170 / T-0171 / T-0173: e2e da Integração Padrão (API REST Central, sem Hub FDV legado) e Meu perfil
 * nas telas reais (portal /plataforma do superadmin e BKO do tenant, next dev) contra a API real
 * (`tests/e2e/api-portal-integracao.ts`: plugins de produção, Postgres local, RLS). Só dados fictícios.
 *
 * Uso: `bash tests/e2e/rodar-portal-integracao.sh [pasta dos prints]`
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { abrirItemDoMenu, abrirNavegador, argumento, criarRoteiro, entrar, exigir, novoContexto, PORTAL, telaDoBko } from './apoio-e2e.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = argumento('base', 'http://localhost:3101');
const SAIDA = argumento('saida', null);
const DADOS = argumento('dados', null);
if (!SAIDA || !DADOS) {
  console.error('uso: node tests/e2e/portal-integracao.mjs --base <url do web> --dados <json do api-portal-integracao.ts> --saida <pasta dos prints>');
  process.exit(2);
}
mkdirSync(SAIDA, { recursive: true });

const dados = JSON.parse(readFileSync(DADOS, 'utf8'));
const SENHA_NOVA = `Nova-${randomBytes(12).toString('base64url')}-9`;
const CONECTOR_REST = 'sistema-cliente-e2e';
const NOME_SOFTWARE = 'WinThor Matriz E2E';

const { resultados, prints, passo, print } = criarRoteiro(SAIDA);

const navegador = await abrirNavegador(chromium);
const opcoes = { viewport: { width: 1366, height: 900 }, deviceScaleFactor: 2 };
const portal = await (await novoContexto(navegador, opcoes)).newPage();
const bko = await (await novoContexto(navegador, opcoes)).newPage();
portal.setDefaultTimeout(90_000);
bko.setDefaultTimeout(90_000);

const MENU = portal.locator('nav[aria-label="Menu principal"]');
const CAIXA_EMPRESA = MENU.locator('.seletor-empresa-lateral');

async function selecionarEmpresaLateral(nomeEmpresa) {
  const atual = ((await CAIXA_EMPRESA.locator('.seletor-empresa-nome').textContent()) ?? '').trim();
  if (atual === nomeEmpresa) return;
  const botaoCaixa = MENU.locator('button.seletor-empresa-clicavel');
  await botaoCaixa.click();
  const modal = portal.getByRole('dialog', { name: 'Trocar empresa' });
  await modal.waitFor();
  await modal.getByLabel('Buscar empresa ou código').fill(nomeEmpresa);
  await modal.getByRole('button', { name: new RegExp(nomeEmpresa) }).first().click();
  await modal.waitFor({ state: 'detached' });
  await portal.waitForFunction(
    (esperado) => document.querySelector('.seletor-empresa-nome')?.textContent?.trim() === esperado,
    nomeEmpresa,
  );
}

async function abrirIntegracaoPlataforma() {
  await portal.goto(`${BASE}${PORTAL}/integracoes`, { waitUntil: 'networkidle' });
  const u = new URL(portal.url());
  exigir(u.pathname === '/empresa/integracao' && u.searchParams.get('aba') === 'api', `/plataforma/integracoes foi para ${u.pathname}${u.search}`);
  await portal.getByRole('heading', { level: 1, name: 'Integração' }).waitFor();
  await selecionarEmpresaLateral(dados.empresa.nome);
}

try {
  await passo('(a) superadmin troca senha provisória, entra na casca unificada e lista de Empresas vem sem coluna Macuxi FDV e com Ações ▾ (T-0170/T-0173)', async () => {
    await entrar(portal, BASE, dados.superadmin);
    await portal.getByRole('heading', { level: 1, name: 'Defina uma senha nova' }).waitFor();
    const definir = portal.getByRole('button', { name: 'Definir senha' });
    for (let i = 0; i < 20; i++) {
      await portal.getByLabel('Senha provisória atual').fill(dados.superadmin.senha);
      await portal.getByLabel('Senha nova', { exact: true }).fill(SENHA_NOVA);
      await portal.getByLabel('Confirme a senha nova').fill(SENHA_NOVA);
      if (await definir.isEnabled()) break;
      await portal.waitForTimeout(500);
    }
    await definir.click();
    await portal.locator('.casca-plataforma header.topo').waitFor();
    await abrirItemDoMenu(portal, PORTAL);
    await portal.waitForURL((u) => new URL(u).pathname === PORTAL);
    const linhaEmpresa = portal.getByRole('row').filter({ hasText: dados.empresa.nome }).first();
    await linhaEmpresa.waitFor();
    const cabecalhos = (await portal.locator('thead th').allInnerTexts()).map((t) => t.trim());
    exigir(!cabecalhos.includes('Macuxi FDV'), `coluna Macuxi FDV ainda aparece em Empresas: ${cabecalhos.join(', ')}`);
    exigir((await linhaEmpresa.getByRole('button', { name: `Ações de ${dados.empresa.nome}`, exact: true }).count()) === 1, 'botão Ações ▾ ausente na linha da empresa');
    exigir((await linhaEmpresa.getByRole('button', { name: 'Editar', exact: true }).count()) === 0, 'botão Editar solto fora de Ações ▾');
    await print(portal, '01-empresas-sem-fdv.png');
  });

  await passo('(b) Plataforma › Integração redireciona para /empresa/integracao?aba=api com API REST Padrão sem legado FDV (Simulação Enxuta v4)', async () => {
    await abrirIntegracaoPlataforma();
    await portal.getByRole('button', { name: '+ Nova integração', exact: true }).waitFor();
    const textoMain = await portal.locator('main').innerText();
    exigir(!/Conexão legada|Hub FDV|Macuxi FDV/.test(textoMain), `texto legado/FDV ainda aparece em Integração: ${textoMain}`);
    exigir(!/Documentação OpenAPI|Base REST:/.test(textoMain), `OpenAPI/Base REST ainda aparece na tela principal de Integração: ${textoMain}`);
    exigir((await portal.locator('.secao-legada').count()) === 0, 'seção legada ainda aparece na tela Integração');
    await print(portal, '02-integracao-padrao-vazia.png');
  });

  await passo('(c) cria, inspeciona Endpoints (Guia PDF + Base REST), consulta a situação e revoga via tabela Modelo 1 + Ações ▾', async () => {
    await portal.getByRole('button', { name: '+ Nova integração', exact: true }).click();
    const novaDlg = portal.getByRole('dialog', { name: 'Nova integração' });
    await novaDlg.waitFor();
    const textoModal = await novaDlg.innerText();
    exigir(!/\bSentido\b/i.test(textoModal), 'campo Sentido apareceu no modal Nova integração');
    exigir(!/Macuxi FDV/.test(textoModal), 'menção a Macuxi FDV apareceu no modal Nova integração');
    exigir(
      !/BI somente leitura|Força de vendas \/ App externo|Banco do cliente \/ Simulador|Conector \/ ERP local|ERP Nuvem|Marcar tudo/i.test(textoModal),
      `preset/sugestão não autorizada apareceu no modal Nova integração: ${textoModal}`,
    );
    exigir((await novaDlg.locator('.atalhos-selecao').count()) === 0, 'barra de atalhos/presets ainda aparece no modal Nova integração');

    await novaDlg.getByLabel(/Nome do software/).fill(NOME_SOFTWARE);
    await novaDlg.getByLabel(/Código identificador/).fill(CONECTOR_REST);
    await novaDlg.getByLabel('Ler em /v1/produtos', { exact: true }).check();
    await novaDlg.getByRole('button', { name: 'Gerar chave', exact: true }).click();

    const chaveDlg = portal.getByRole('dialog', { name: /Chave gerada/ });
    await chaveDlg.waitFor();
    exigir(((await chaveDlg.textContent()) ?? '').includes('mk_live_'), 'chave mk_live_ não exibida no modal de criação');
    await print(portal, '03-integracao-chave-gerada.png');

    await chaveDlg.locator('[data-rodape-dialogo]').getByRole('button', { name: 'Fechar', exact: true }).click();
    const confFechar = portal.getByRole('dialog', { name: 'Fechar sem copiar a chave?' });
    await confFechar.waitFor();
    await confFechar.getByRole('button', { name: 'Fechar sem copiar', exact: true }).click();
    await chaveDlg.waitFor({ state: 'detached' });

    const linha = portal.getByRole('row').filter({ hasText: NOME_SOFTWARE }).first();
    await linha.waitFor();
    exigir((await linha.getByRole('button', { name: 'Revogar', exact: true }).count()) === 0, 'botão Revogar solto fora de Ações ▾');

    const gatilho = linha.getByRole('button', { name: `Ações de ${NOME_SOFTWARE}`, exact: true });
    await gatilho.click();
    await portal.getByRole('menuitem', { name: 'Endpoints', exact: true }).click();
    const epDlg = portal.getByRole('dialog', { name: `Recursos e permissões · ${NOME_SOFTWARE}` });
    await epDlg.waitFor();
    const textoEp = await epDlg.innerText();
    exigir(
      !/BI somente leitura|Força de vendas \/ App externo|Banco do cliente \/ Simulador|Conector \/ ERP local|ERP Nuvem|Marcar tudo/i.test(textoEp),
      `preset/sugestão não autorizada apareceu no modal Endpoints: ${textoEp}`,
    );
    exigir((await epDlg.locator('.atalhos-selecao').count()) === 0, 'barra de atalhos/presets ainda aparece no modal Endpoints');
    exigir((await epDlg.getByRole('link', { name: 'Baixar Guia da API (PDF)', exact: true }).count()) === 1, 'link Baixar Guia da API (PDF) ausente no modal Endpoints');
    exigir((await epDlg.getByRole('link', { name: 'OpenAPI', exact: true }).count()) === 0, 'link OpenAPI ainda aparece no modal Endpoints');
    await epDlg.locator('[data-rodape-dialogo]').getByRole('button', { name: 'Fechar', exact: true }).click();
    await epDlg.waitFor({ state: 'detached' });

    await gatilho.click();
    await portal.getByRole('menuitem', { name: 'Copiar chave', exact: true }).waitFor();
    await portal.getByRole('menuitem', { name: 'Consultar situação', exact: true }).click();
    const aviso = portal.getByRole('status').filter({ hasText: NOME_SOFTWARE });
    await aviso.waitFor();
    const texto = await aviso.innerText();
    exigir(texto.includes('Chave ativa. Nenhum contato registrado. A conexão atual não foi testada.'), 'a consulta confundiu chave ativa com conexão atual');
    await print(portal, '04-integracao-tabela-ativa.png');

    await gatilho.click();
    await portal.getByRole('menuitem', { name: 'Revogar', exact: true }).click();
    const revDlg = portal.getByRole('dialog', { name: `Revogar integração · ${NOME_SOFTWARE}` });
    await revDlg.waitFor();
    await revDlg.getByLabel(/REVOGAR/).fill('REVOGAR');
    await revDlg.getByRole('button', { name: 'Revogar', exact: true }).click();
    await revDlg.waitFor({ state: 'detached' });
    await portal.getByRole('status').filter({ hasText: 'Integração revogada.' }).waitFor();
  });

  await passo('(c2) trocar empresa no seletor lateral recarrega a tela BKO atual (/empresa/dados-cadastrais) com dados da nova empresa (novo token efêmero)', async () => {
    await abrirItemDoMenu(portal, '/empresa/dados-cadastrais');
    await portal.waitForURL((u) => new URL(u).pathname === '/empresa/dados-cadastrais');
    await portal.getByRole('heading', { name: 'Identificação' }).waitFor();
    const campoRazao = portal.locator('#ficha-razao_social');
    await campoRazao.waitFor();
    const razaoAntes = (await campoRazao.inputValue()).trim();
    exigir(razaoAntes === dados.empresa.nome, `tela /empresa/dados-cadastrais trouxe "${razaoAntes}", esperado "${dados.empresa.nome}"`);

    await selecionarEmpresaLateral(dados.outra.nome);
    await portal.waitForFunction(
      (esperado) => document.querySelector('#ficha-razao_social')?.value?.trim() === esperado,
      dados.outra.nome,
      { timeout: 30_000 },
    );
    exigir(new URL(portal.url()).pathname === '/empresa/dados-cadastrais', `troca de empresa saiu de /empresa/dados-cadastrais para ${new URL(portal.url()).pathname}`);
    const razaoDepois = (await campoRazao.inputValue()).trim();
    exigir(razaoDepois === dados.outra.nome, `ficha não recarregou para "${dados.outra.nome}" (ficou "${razaoDepois}")`);

    await portal.goto(`${BASE}${PORTAL}/empresas/${dados.empresa.id}`, { waitUntil: 'networkidle' });
    exigir(new URL(portal.url()).pathname === '/empresa/dados-cadastrais', `/plataforma/empresas/[id] foi para ${new URL(portal.url()).pathname}`);
    await portal.waitForFunction(
      (esperado) => document.querySelector('.seletor-empresa-nome')?.textContent?.trim() === esperado,
      dados.empresa.nome,
    );
    await portal.waitForFunction(
      (esperado) => document.querySelector('#ficha-razao_social')?.value?.trim() === esperado,
      dados.empresa.nome,
      { timeout: 30_000 },
    );
  });

  await passo('(d) BKO: Empresa › Integração sem Macuxi FDV e Meu perfil com foto editável, e-mail no cabeçalho e tabela Filiais vinculadas (T-0170/T-0171)', async () => {
    await entrar(bko, BASE, dados.administrador);
    await bko.waitForURL((u) => new URL(u).pathname === '/');
    const monitor = telaDoBko('integracao-fdv', 'monitor');
    await abrirItemDoMenu(bko, monitor.rota);
    await bko.getByRole('heading', { level: 1, name: monitor.titulo, exact: true }).waitFor();
    const textoIntegracaoBko = await bko.locator('main').innerText();
    exigir(!/Macuxi FDV/.test(textoIntegracaoBko), `BKO Integração ainda cita Macuxi FDV: ${textoIntegracaoBko}`);

    await bko.goto(`${BASE}/perfil`, { waitUntil: 'networkidle' });
    await bko.getByRole('heading', { level: 1, name: 'Meu perfil' }).waitFor();
    const textoPerfil = await bko.locator('main').innerText();
    exigir(textoPerfil.includes(dados.administrador.email), 'Meu perfil sem o e-mail do administrador');
    exigir(/filiais vinculadas/i.test(textoPerfil), 'Meu perfil sem tabela Filiais vinculadas');
    exigir(!textoPerfil.includes('Conta ativa'), 'Meu perfil ainda exibe texto redundante "Conta ativa"');
    exigir((await bko.getByRole('button', { name: 'Alterar foto', exact: true }).count()) === 1, 'botão Alterar foto ausente em Meu perfil');
    await print(bko, '05-bko-meu-perfil.png');
  });
} finally {
  await navegador.close();
}

const falhas = resultados.filter((r) => !r.ok);
console.log(JSON.stringify({ base: BASE, passos: resultados.length, ok: resultados.length - falhas.length, falhas, prints }, null, 2));
process.exit(falhas.length ? 1 : 0);
