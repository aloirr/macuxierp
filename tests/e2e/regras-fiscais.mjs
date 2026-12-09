#!/usr/bin/env node
/**
 * v0.3.33 (e2e das telas fiscais no liberar, decisão 137 A): as Regras fiscais do BKO no Chromium, contra a API REAL
 * (`tests/e2e/api-regras-fiscais.ts`: montagem de produção, outbox real, Postgres local, RLS), sem dublê no fetch.
 * Origem: na API real, criar, editar, excluir e "Aplicar" do catálogo em /v1/fiscal/regras davam 500 (o evento
 * `fiscal.regra.alterada` publicado sem o `@1`), e nenhum teste passava pela escrita real. Cobre, pelas telas:
 *  1. o menu "Regras fiscais" abre a lista;
 *  2. criar: "+ Novo" (barra do rodapé da lista, padrão de cadastro da T-0147), preenche e "Salvar regra" → a lista mostra a regra
 *     (POST /v1/fiscal/regras, RN-FIS-04);
 *  3. editar: "Editar" da linha, troca a alíquota e "Salvar alterações" → a lista mostra a alíquota nova (PUT com If-Match);
 *  4. excluir com If-Match: a regra aberta numa aba velha (If-Match vencido) é recusada com o aviso de "mudou depois de
 *     aberta" e a regra continua; aberta de novo, "Excluir regra" a tira da lista (DELETE com If-Match);
 *  5. aplicar do catálogo: "Aplicar" no modelo fictício, confirma → a regra aplicada aparece na lista (POST .../aplicar).
 * Uso: `bash tests/e2e/rodar-regras-fiscais.sh [pasta dos prints]`, ou à mão:
 *   node tests/e2e/regras-fiscais.mjs --base http://localhost:3106 --dados <dados.json> --saida <pasta dos prints>
 * Sai 0 se todos os passos passaram; 1 se algum falhou (lista no fim). Playwright global, sem trace. Só dados fictícios.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { abrirItemDoMenu, abrirNavegador, argumento, criarRoteiro, entrar, exigir, novoContexto } from './apoio-e2e.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = argumento('base', 'http://localhost:3106');
const SAIDA = argumento('saida', null);
const DADOS = argumento('dados', null);
if (!SAIDA || !DADOS) {
  console.error('uso: node tests/e2e/regras-fiscais.mjs --base <url do shell> --dados <json do api-regras-fiscais.ts> --saida <pasta dos prints>');
  process.exit(2);
}
mkdirSync(SAIDA, { recursive: true });

const dados = JSON.parse(readFileSync(DADOS, 'utf8'));
const USUARIO = { email: dados.usuario.email, senha: dados.senha };
const LISTA = '/fiscal/regras-fiscais';
const CATALOGO = `${LISTA}/catalogo`;
const UUID_EXATO = /^[0-9a-f-]{36}$/;
const ehUrlEdicao = (u) => {
  const url = new URL(u);
  return (url.pathname === LISTA && UUID_EXATO.test(url.searchParams.get('editar') ?? '')) || new RegExp(`^${LISTA}/[0-9a-f-]{36}$`).test(url.pathname);
};
const ehUrlNovo = (u) => {
  const url = new URL(u);
  return (url.pathname === LISTA && url.searchParams.get('novo') === '1') || url.pathname === `${LISTA}/nova`;
};
/** NCM e referência fictícios da regra criada pela tela (a referência marca a massa do e2e). */
const NCM = '22029900';
const REFERENCIA = 'Regra fictícia do e2e, sem valor fiscal';

const { resultados, prints, passo: passoDoRoteiro, print } = criarRoteiro(SAIDA);
/**
 * Passo que depende da regra criada pela tela: sem ela (o "criar" caiu), cai na hora com o motivo, em vez de esperar 60 s
 * por uma linha que não existe. O "aplicar do catálogo" não depende dela e roda sempre.
 */
let regraCriada = false;
const passo = (nome, fn, { precisaDaRegra = false } = {}) =>
  passoDoRoteiro(nome, async () => {
    if (precisaDaRegra && !regraCriada) throw new Error('não roda: a regra não foi criada pela tela (veja o passo "criar")');
    await fn();
  });
const navegador = await abrirNavegador(chromium);
const contexto = await novoContexto(navegador, { viewport: { width: 1366, height: 900 } });
const p = await contexto.newPage();
// O next dev compila cada página no primeiro acesso: prazo maior que o padrão.
p.setDefaultTimeout(60_000);

const linhas = async (pg = p) => (await pg.locator('main tbody tr').allInnerTexts()).map((l) => l.replace(/\s+/g, ' ').trim());
const linhaCom = (texto, pg = p) => pg.locator('main tbody tr', { hasText: texto });
/** Espera a lista sem janela de cadastro aberta (nem ?novo=1 nem ?editar=<id>). */
async function esperarLista(pg = p) {
  await pg.waitForURL((u) => {
    const url = new URL(u);
    return url.pathname === LISTA && !url.searchParams.has('novo') && !url.searchParams.has('editar');
  }, { timeout: 60_000 });
  await pg.getByRole('heading', { level: 1, name: 'Regras fiscais' }).waitFor();
  await pg.waitForLoadState('networkidle').catch(() => undefined);
}
/** O aviso de falha da ação (ResultadoAcao com role=alert/status) ou o erro do campo, para a mensagem do passo. */
async function avisoNaTela(pg = p) {
  const t = await pg.locator('[role="alert"], [role="status"], .erro-campo').allInnerTexts().catch(() => []);
  return t.map((x) => x.trim()).filter(Boolean).join(' | ').slice(0, 300);
}
/** Clica no botão da barra e espera voltar à lista; se a tela não voltar, o passo cai com o aviso que ela mostrou. */
async function salvarEVoltar(pg, rotulo) {
  await pg.getByRole('button', { name: rotulo, exact: true }).click();
  try {
    await esperarLista(pg);
  } catch {
    throw new Error(`"${rotulo}" não voltou à lista; a tela mostra: ${(await avisoNaTela(pg)) || '(nada)'}`);
  }
}
/** Abre a aba especificada dentro do formulário de regra fiscal (ERP-UI-03). */
async function abrirAbaRegra(pg, rotulo) {
  await pg.getByRole('tab', { name: rotulo, exact: true }).click();
}
/** Abre a regra pelo item "Editar" do menu "Ações ▾" da linha (ERP-UI-03: abre em janela modal sobre a lista). */
async function abrirRegra(pg, texto) {
  await linhaCom(texto, pg).first().getByRole('button', { name: /^Ações de / }).click();
  await pg.getByRole('menuitem', { name: 'Editar', exact: true }).click();
  await pg.waitForURL((u) => ehUrlEdicao(u));
  await pg.locator('#campo-tributo').waitFor();
  await abrirAbaRegra(pg, 'ICMS e ST');
  await pg.locator('#campo-aliquota_icms').waitFor();
  await pg.waitForLoadState('networkidle').catch(() => undefined);
}

try {
  await passo('login do administrador fictício e o menu "Regras fiscais" abre a lista do fiscal', async () => {
    await entrar(p, BASE, USUARIO);
    // Uma filial só: o login cai direto no BKO (na raiz), com o menu principal.
    const menu = p.getByRole('navigation', { name: 'Menu principal' });
    await menu.waitFor({ timeout: 60_000 });
    await abrirItemDoMenu(p, LISTA); // o grupo do fiscal abre antes (acordeão, T-0142)
    await esperarLista();
  });

  await passo('criar (RN-FIS-04): "+ Novo", preenche o ICMS fictício e "Salvar regra" → a regra aparece na lista (POST /v1/fiscal/regras)', async () => {
    await p.goto(`${BASE}${LISTA}`);
    await esperarLista();
    // T-0147 / ERP-UI-03: "+ Novo" na barra do rodapé abre a janela modal sobre a lista (?novo=1).
    await p.locator('main').getByRole('link', { name: '+ Novo', exact: true }).click();
    await p.waitForURL((u) => ehUrlNovo(u));
    await p.locator('#campo-tributo').waitFor();
    await p.waitForLoadState('networkidle').catch(() => undefined);
    await p.locator('#campo-tributo').selectOption('icms');
    await p.locator('#campo-ncm_prefixo').fill(NCM);
    await p.locator('#campo-cfop').fill('5102');
    await p.locator('#campo-uf_origem').selectOption('AM');
    await p.locator('#campo-uf_destino').selectOption('AM');
    await p.locator('#campo-crt').selectOption('3');
    await p.locator('#campo-fonte_tipo').selectOption('outro');
    await p.locator('#campo-fonte_referencia').fill(REFERENCIA);
    await p.locator('#campo-versao').fill('e2e-1');
    await p.locator('#campo-vigencia_inicio').fill('2026-01-01');
    await abrirAbaRegra(p, 'ICMS e ST');
    await p.locator('#campo-codigo').waitFor();
    await p.locator('#campo-codigo').selectOption('00');
    await p.locator('#campo-aliquota_icms').fill('20');
    await print(p, '01-regra-nova.png');
    await salvarEVoltar(p, 'Salvar regra');
    const l = (await linhas()).find((x) => x.includes(NCM));
    exigir(l && l.includes('20%'), `linha da regra criada: ${l ?? '(não está na lista)'}`);
    regraCriada = true;
    await print(p, '02-lista-com-regra.png');
  });

  await passo('editar (PUT com If-Match): abre a regra, troca a alíquota para 18,5 e "Salvar alterações" → a lista mostra 18,5%', async () => {
    await abrirRegra(p, NCM);
    exigir((await p.locator('#campo-aliquota_icms').inputValue()) === '20', 'a alíquota não veio na edição');
    await p.locator('#campo-aliquota_icms').fill('18,5');
    await salvarEVoltar(p, 'Salvar alterações');
    const l = (await linhas()).find((x) => x.includes(NCM));
    exigir(l && l.includes('18,5%'), `linha da regra editada: ${l ?? '(não está na lista)'}`);
  }, { precisaDaRegra: true });

  await passo('excluir com If-Match: a aba aberta antes da edição é recusada ("mudou depois de aberta") e a regra continua; aberta de novo, "Excluir regra" a tira da lista', async () => {
    // Aba velha: abre a regra (If-Match = updated_at de agora) e, noutra aba, salva uma edição (o updated_at muda).
    const velha = await contexto.newPage();
    velha.setDefaultTimeout(60_000);
    await velha.goto(`${BASE}${LISTA}`);
    await esperarLista(velha);
    await abrirRegra(velha, NCM);
    await abrirRegra(p, NCM);
    await p.locator('#campo-aliquota_icms').fill('19');
    await salvarEVoltar(p, 'Salvar alterações');
    // A exclusão na aba velha leva o If-Match vencido: a API recusa (409) e a tela avisa, sem sair do formulário.
    await velha.getByRole('button', { name: 'Excluir regra', exact: true }).click();
    await velha.getByRole('dialog', { name: 'Excluir esta regra?' }).getByRole('button', { name: 'Excluir regra', exact: true }).click();
    await velha.getByText(/mudou depois de aberta/).first().waitFor({ timeout: 30_000 }).catch(async () => {
      throw new Error(`a exclusão com If-Match vencido não foi recusada; a tela mostra: ${(await avisoNaTela(velha)) || '(nada)'} (URL ${velha.url()})`);
    });
    exigir(ehUrlEdicao(velha.url()), 'a aba velha saiu do formulário depois da recusa');
    await print(velha, '03-excluir-recusado-if-match.png');
    await velha.close();
    await p.goto(`${BASE}${LISTA}`);
    await esperarLista();
    exigir((await linhas()).some((x) => x.includes(NCM) && x.includes('19%')), 'a regra sumiu ou mudou depois da exclusão recusada');
    // Aberta de novo (If-Match atual): a exclusão vale e a regra sai da lista.
    await abrirRegra(p, NCM);
    await p.getByRole('button', { name: 'Excluir regra', exact: true }).click();
    const dialogo = p.getByRole('dialog', { name: 'Excluir esta regra?' });
    await dialogo.waitFor();
    await print(p, '04-excluir-confirmar.png');
    await dialogo.getByRole('button', { name: 'Excluir regra', exact: true }).click();
    try {
      await esperarLista();
    } catch {
      throw new Error(`"Excluir regra" não voltou à lista; a tela mostra: ${(await avisoNaTela()) || '(nada)'}`);
    }
    exigir(!(await linhas()).some((x) => x.includes(NCM)), 'a regra excluída continua na lista');
  }, { precisaDaRegra: true });

  await passo('aplicar do catálogo: "Aplicar" no modelo fictício, confirma → a regra aplicada aparece na lista (POST /v1/fiscal/catalogo/:id/aplicar)', async () => {
    await p.goto(`${BASE}${CATALOGO}`);
    await p.getByRole('heading', { level: 1, name: 'Catálogo base' }).waitFor();
    await p.waitForLoadState('networkidle').catch(() => undefined);
    const linha = linhaCom(dados.modelo.titulo);
    await linha.first().waitFor();
    // "Aplicar" é a ação principal da linha: botão direto ou item do menu "Ações".
    const direto = linha.getByRole('button', { name: 'Aplicar', exact: true });
    if (await direto.count()) await direto.first().click();
    else {
      await linha.getByRole('button', { name: /^Ações/ }).first().click();
      await p.getByRole('menuitem', { name: 'Aplicar', exact: true }).click();
    }
    const dialogo = p.getByRole('dialog');
    await dialogo.waitFor();
    await print(p, '05-aplicar-confirmar.png');
    await dialogo.getByRole('button', { name: 'Aplicar', exact: true }).click();
    await dialogo.waitFor({ state: 'detached', timeout: 30_000 }).catch(() => undefined);
    await p.waitForLoadState('networkidle').catch(() => undefined);
    const aviso = await avisoNaTela();
    exigir(!/não foi possível|erro|tente de novo/i.test(aviso), `o "Aplicar" foi recusado: ${aviso}`);
    await p.goto(`${BASE}${LISTA}?tributo=pis`);
    await esperarLista();
    const l = await linhas();
    exigir(l.some((x) => x.includes('PIS')), `a regra aplicada do catálogo não está na lista: ${l.join(' | ').slice(0, 200) || '(vazia)'}; aviso da aplicação: ${aviso || '(nada)'}`);
    await print(p, '06-lista-com-aplicada.png');
  });
} finally {
  await navegador.close();
}

const falhas = resultados.filter((r) => !r.ok);
console.error(`\n[e2e] regras fiscais: ${resultados.length - falhas.length}/${resultados.length} passos ok; prints: ${prints.length} em ${SAIDA}`);
for (const f of falhas) console.error(`[e2e] FALHA ${f.nome}: ${f.erro}`);
process.exit(falhas.length ? 1 : 0);
