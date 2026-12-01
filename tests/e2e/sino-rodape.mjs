#!/usr/bin/env node
/**
 * T-0153: e2e do sino de notificações e do rodapé legal do BKO, com as telas reais (next dev) e a API real
 * (`tests/e2e/api-sino-rodape.ts`, Postgres local, 3 comunicados fictícios publicados pelo portal). Só dado fictício.
 * - RN-CORE-51: o rodapé legal (`role="contentinfo"`, um só por página) aparece no login e numa página do shell com o texto
 *   exato "© <ano de Manaus> Macuxi · Macuxi ERP v<MACUXI_VERSAO>" (decisão vigente: sem links); com MACUXI_E2E_RODAPE_URLS=1
 *   (o executor liga MACUXI_URL_TERMOS_USO e MACUXI_URL_PRIVACIDADE) vem antes "Termos de uso · Política de privacidade · ",
 *   com o endereço da configuração.
 * - RN-CORE-48 e RN-CORE-50: o sino do cabeçalho tem o `aria-label` "Notificações, 3 não lidas" (sem número visível); o
 *   clique abre o painel `role="dialog"` com os comunicados, o foco entra no painel; Esc fecha e o foco volta ao sino; o
 *   clique fora também fecha; "Marcar todas como lidas" zera o rótulo e vale depois de recarregar (gravou na API); "Ver todas"
 *   leva a /notificacoes com os mesmos comunicados.
 * Uso: `bash tests/e2e/rodar-sino-rodape.sh [pasta dos prints]`, ou à mão:
 *   node tests/e2e/sino-rodape.mjs --base http://localhost:3115 --dados <json da API> --saida <pasta dos prints>
 * Sai 0 se todos os passos passaram; 1 se algum falhou (lista no fim).
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { abrirNavegador, argumento, criarRoteiro, entrar, exigir, novoContexto } from './apoio-e2e.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = argumento('base', 'http://localhost:3115');
const SAIDA = argumento('saida', null);
const DADOS = argumento('dados', null);
if (!SAIDA || !DADOS) {
  console.error('uso: node tests/e2e/sino-rodape.mjs --base <url do web> --dados <json do api-sino-rodape.ts> --saida <pasta dos prints>');
  process.exit(2);
}
mkdirSync(SAIDA, { recursive: true });

const dados = JSON.parse(readFileSync(DADOS, 'utf8'));
const adm = dados.administrador;
const { nao_lidas: NAO_LIDAS, titulos } = dados.notificacoes;
const COM_URLS = process.env.MACUXI_E2E_RODAPE_URLS === '1';
const URL_TERMOS = process.env.MACUXI_URL_TERMOS_USO ?? '';
const URL_PRIVACIDADE = process.env.MACUXI_URL_PRIVACIDADE ?? '';
const VERSAO = (process.env.MACUXI_VERSAO ?? '').replace(/^v/i, '');
/** RN-CORE-51: fora da sessão o ano é o de Manaus (o tenant do e2e também está em Manaus). */
const ANO = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Manaus', year: 'numeric' }).format(new Date());

const { resultados, passo, prints, print } = criarRoteiro(SAIDA, (s) => s.replaceAll(adm.senha, '<senha>'));
const navegador = await abrirNavegador(chromium);

/** Confere o rodapé legal da página: um só `contentinfo`, ano, produto com versão e os links conforme a configuração. */
async function conferirRodape(p, onde) {
  const rodape = p.getByRole('contentinfo');
  await rodape.first().waitFor();
  exigir((await rodape.count()) === 1, `${onde}: ${await rodape.count()} rodapés (contentinfo) na página`);
  const texto = ((await rodape.textContent()) ?? '').replace(/\s+/g, ' ').trim();
  const base = `© ${ANO} Macuxi · Macuxi ERP${VERSAO ? ` v${VERSAO}` : ''}`;
  const esperado = `Termos de uso · Política de privacidade · ${base}`; // T-0154: os dois links aparecem sempre
  exigir(texto === esperado, `${onde}: rodapé "${texto}", esperado "${esperado}"`);
  const termos = rodape.getByRole('link', { name: 'Termos de uso' });
  const privacidade = rodape.getByRole('link', { name: 'Política de privacidade' });
  // T-0154: sem as variáveis, os links apontam para as páginas públicas do próprio BKO (/termos e /privacidade).
  const hrefTermos = COM_URLS ? URL_TERMOS : '/termos';
  const hrefPrivacidade = COM_URLS ? URL_PRIVACIDADE : '/privacidade';
  exigir((await termos.count()) === 1 && (await privacidade.count()) === 1, `${onde}: ${await termos.count()} link(s) "Termos de uso" e ${await privacidade.count()} "Política de privacidade"`);
  exigir((await termos.getAttribute('href')) === hrefTermos, `${onde}: "Termos de uso" aponta para ${await termos.getAttribute('href')}, esperado ${hrefTermos}`);
  exigir((await privacidade.getAttribute('href')) === hrefPrivacidade, `${onde}: "Política de privacidade" aponta para ${await privacidade.getAttribute('href')}, esperado ${hrefPrivacidade}`);
}

const sufixo = COM_URLS ? 'com-urls' : 'sem-urls';
let pagina;
try {
  pagina = await (await novoContexto(navegador, { viewport: { width: 1366, height: 800 }, deviceScaleFactor: 1 })).newPage();
  pagina.setDefaultTimeout(90_000); // o next dev compila cada página no primeiro acesso

  await passo(`(1) RN-CORE-51: o login mostra o rodapé legal (${sufixo})`, async () => {
    await pagina.goto(`${BASE}/`);
    await pagina.getByLabel('E-mail').waitFor();
    await conferirRodape(pagina, 'login');
    await print(pagina, `01-login-rodape-${sufixo}.png`);
  });

  await passo(`(2) RN-CORE-51: a página inicial do shell, depois do login, mostra o mesmo rodapé (${sufixo})`, async () => {
    await entrar(pagina, BASE, adm);
    await pagina.getByRole('navigation', { name: 'Menu principal' }).waitFor();
    await conferirRodape(pagina, 'shell');
  });

  const sino = () => pagina.getByRole('button', { name: /^Notificações, / });
  const painel = () => pagina.getByRole('dialog');
  /** O sino nasce "nenhuma não lida" e só depois da primeira busca mostra o total: espera o rótulo, não lê de primeira. */
  const esperarRotulo = async (rotulo, ms = 15_000) => {
    const fim = Date.now() + ms;
    let atual = '';
    while (Date.now() < fim) {
      atual = (await sino().getAttribute('aria-label')) ?? '';
      if (atual === rotulo) return;
      await pagina.waitForTimeout(200);
    }
    exigir(false, `aria-label do sino: "${atual}", esperado "${rotulo}"`);
  };

  await passo(`(3) RN-CORE-50: o sino do cabeçalho tem o aria-label "Notificações, ${NAO_LIDAS} não lidas", sem número visível`, async () => {
    await sino().waitFor();
    await esperarRotulo(`Notificações, ${NAO_LIDAS} não lidas`);
    exigir(!/\d/.test((await sino().innerText()).trim()), 'o sino mostra número visível');
    exigir((await sino().getAttribute('aria-expanded')) === 'false', 'o sino começa aberto');
  });

  await passo('(4) RN-CORE-48: o clique abre o painel (dialog) com os 3 comunicados e o foco entra no painel', async () => {
    await sino().click();
    await painel().waitFor();
    exigir((await sino().getAttribute('aria-expanded')) === 'true', 'aria-expanded do sino não virou true');
    for (const t of titulos) await painel().getByText(t).first().waitFor({ timeout: 15_000 });
    await pagina.waitForFunction(() => !!document.activeElement?.closest('[role="dialog"]'), null, { timeout: 5_000 });
    await print(pagina, `02-sino-aberto-${sufixo}.png`);
  });

  await passo('(5) Esc fecha o painel e o foco volta ao sino', async () => {
    await pagina.keyboard.press('Escape');
    await painel().waitFor({ state: 'hidden', timeout: 5_000 });
    const focado = await pagina.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');
    exigir(focado.startsWith('Notificações, '), `o foco ficou em "${focado}", não no sino`);
  });

  await passo('(6) o clique fora do painel também fecha', async () => {
    await sino().click();
    await painel().waitFor();
    await pagina.mouse.click(5, 790);
    await painel().waitFor({ state: 'hidden', timeout: 5_000 });
  });

  await passo('(7) RN-CORE-50: "Marcar todas como lidas" zera o rótulo e continua zerado depois de recarregar', async () => {
    await sino().click();
    await painel().waitFor();
    await painel().getByRole('button', { name: 'Marcar todas como lidas' }).click();
    await esperarRotulo('Notificações, nenhuma não lida');
    await pagina.keyboard.press('Escape');
    await pagina.reload();
    await sino().waitFor();
    // a página recarregada nasce com "nenhuma": espera a busca terminar (o painel lista os itens) antes de conferir o rótulo
    await sino().click();
    for (const t of titulos) await painel().getByText(t).first().waitFor({ timeout: 15_000 });
    await esperarRotulo('Notificações, nenhuma não lida', 3_000);
    await pagina.keyboard.press('Escape');
  });

  await passo('(8) "Ver todas" leva a /notificacoes com os comunicados da empresa e o rodapé', async () => {
    await sino().click();
    await painel().waitFor();
    await painel().getByRole('link', { name: 'Ver todas' }).click();
    await pagina.waitForURL(/\/notificacoes(\?|$)/);
    const principal = pagina.getByRole('main');
    for (const t of titulos) await principal.getByText(t).first().waitFor({ timeout: 30_000 });
    exigir((await principal.getByText('Lida', { exact: true }).count()) === titulos.length, 'a lista de /notificacoes não traz os comunicados como lidos');
    await conferirRodape(pagina, '/notificacoes');
    await print(pagina, `03-ver-todas-${sufixo}.png`);
  });
} finally {
  await navegador.close();
}

const falhas = resultados.filter((r) => !r.ok);
console.log(JSON.stringify({ base: BASE, rodape: sufixo, passos: resultados.length, ok: resultados.length - falhas.length, falhas, prints }, null, 2));
process.exit(falhas.length ? 1 : 0);
