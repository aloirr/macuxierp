#!/usr/bin/env node
/**
 * R-20261127-061730 (v0.3.20, prioridade crítica do Alexandre), atualizado para o login único na raiz (v0.3.27, #886, decisão
 * 42 = A): e2e do login único entre o BKO e o portal /config, com as telas reais (next dev) e a API real
 * (`tests/e2e/api-login-config.ts`, Postgres local). Só dado fictício, nunca a rede.
 *
 * Fluxo atual (ADR 0021, T-0133): a tela de login é "/" sem sessão, só com E-mail e Senha; /login e /config/entrar
 * respondem 308 para "/" (o fragmento fica). Quem decide BKO ou /config é a API, pelo e-mail. O esperado:
 * - a administradora com o mesmo e-mail de um superadmin entra no BKO (opção A);
 * - /config sem sessão do portal volta a "/" sem fragmento, com os campos vazios e sem campo Empresa;
 * - o e-mail só de superadmin abre o /config, nunca a tela do BKO;
 * - o link do e-mail (`/login#email=…`, rota antiga, e `/#email=…`) preenche o e-mail e limpa o hash; a senha nunca vem do link.
 * - (v0.3.33, T-0140; T-0165) Meu perfil mostra o e-mail do superadmin (0091, #1042); o menu Acesso abre /config/acesso, cuja lista
 *   (GET /v1/plataforma/equipe, 0092, #1053) traz o superadmin com Nome, E-mail, Perfil "Master", Situação "Ativo" e
 *   "Somente leitura"; a resposta da API real (equipe e /auth/eu) traz o último acesso do passo (4) e não tem senha, hash nem MFA.
 * Com `MACUXI_E2E_WEB=producao` o executor roda o roteiro no build de produção do web (`next build` + `next start`).
 *
 * Uso: `bash tests/e2e/rodar-login-config.sh [pasta dos prints]`, ou à mão:
 *   node tests/e2e/login-config.mjs --base http://localhost:3104 --dados <json da API> --saida <pasta dos prints>
 * Sai 0 se todos os passos passaram; 1 se algum falhou (lista no fim).
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { abrirItemDoMenu, abrirNavegador, argumento, criarRoteiro, entrar, exigir, novoContexto, PORTAL } from './apoio-e2e.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = argumento('base', 'http://localhost:3104');
const SAIDA = argumento('saida', null);
const DADOS = argumento('dados', null);
if (!SAIDA || !DADOS) {
  console.error('uso: node tests/e2e/login-config.mjs --base <url do web> --dados <json do api-login-config.ts> --saida <pasta dos prints>');
  process.exit(2);
}
mkdirSync(SAIDA, { recursive: true });

const dados = JSON.parse(readFileSync(DADOS, 'utf8'));
const { administrador: adm, superadmin: sa } = dados;
/** Texto fictício posto no link para provar que a senha nunca sai dele. */
const SENHA_NO_LINK = 'Senha-ficticia-no-link-9';

const { resultados, passo, prints, print } = criarRoteiro(SAIDA, (s) => s.replaceAll(sa.senha, '<senha>').replaceAll(adm.senha, '<senha>'));

const navegador = await abrirNavegador(chromium);
const opcoes = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };
const novaPagina = async () => {
  const p = await (await novoContexto(navegador, opcoes)).newPage();
  p.setDefaultTimeout(90_000); // o next dev compila cada página no primeiro acesso
  return p;
};

const campo = (p, nome) => p.locator(`form input[name="${nome}"]`);
const caminho = (p) => new URL(p.url()).pathname;
/** Valores dos campos depois do efeito de montagem do formulário (fragmento do link, que sai da barra). */
async function camposDoLogin(p, { email } = {}) {
  await campo(p, 'email').waitFor();
  const pronto = (e) => location.hash === '' && (!e || document.querySelector('form input[name="email"]')?.value === e);
  await p.waitForFunction(pronto, email, { timeout: 10_000 }).catch(() => undefined);
  return {
    email: await campo(p, 'email').inputValue(),
    senha: await p.getByLabel('Senha', { exact: true }).inputValue(),
    empresas: (await campo(p, 'empresa').count()) + (await p.getByLabel('Empresa').count()),
    destinos: await campo(p, 'destino').count(),
  };
}

let pagina;
try {
  pagina = await novaPagina();

  await passo('(1) a administradora, com o mesmo e-mail de um superadmin, entra pela raiz só com e-mail e senha e cai no BKO em "/"', async () => {
    await pagina.goto(`${BASE}/`);
    await campo(pagina, 'email').waitFor();
    exigir(caminho(pagina) === '/', `a raiz sem sessão saiu para ${caminho(pagina)}`);
    await entrar(pagina, BASE, adm);
    await pagina.getByRole('heading', { name: 'Início' }).waitFor({ timeout: 30_000 });
    exigir(caminho(pagina) === '/', `BKO em ${caminho(pagina)}`);
    exigir((await pagina.locator(`nav#menu-principal a[href="${PORTAL}"]`).count()) === 0, 'usuário BKO sem mx_config viu link do grupo Plataforma');
  });

  await passo('(1b) usuário comum do BKO tentando acessar /plataforma/acesso recebe Acesso indisponível sem perder a sessão BKO', async () => {
    await pagina.goto(`${BASE}${PORTAL}/acesso`, { waitUntil: 'networkidle' });
    await pagina.getByRole('heading', { level: 1, name: 'Acesso indisponível' }).waitFor({ timeout: 30_000 });
    exigir(!(await pagina.content()).includes(sa.email), 'usuário BKO viu dado de superadmin em /plataforma/acesso');
    await pagina.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await pagina.getByRole('heading', { name: 'Início' }).waitFor({ timeout: 30_000 });
    exigir(caminho(pagina) === '/', `sessão BKO não preservada ao voltar para "/": caiu em ${caminho(pagina)}`);
    await pagina.context().close();
  });

  await passo('(2) rotas antigas do login: /login, /login?destino=/config e /config/entrar respondem 308 para "/"', async () => {
    for (const c of ['/login', '/login?destino=%2Fconfig', '/config/entrar']) {
      const r = await fetch(`${BASE}${c}`, { redirect: 'manual' });
      const loc = r.headers.get('location') ?? '';
      exigir(r.status === 308 && new URL(loc, BASE).pathname === '/', `${c} -> ${r.status} Location ${loc}`);
    }
  });

  const portal = await novaPagina();
  await passo('(3) /config sem sessão do portal: volta a "/" sem fragmento, com e-mail e senha vazios, sem campo Empresa nem destino', async () => {
    await portal.goto(`${BASE}${PORTAL}`);
    await portal.waitForURL((u) => new URL(u).pathname === '/');
    const v = await camposDoLogin(portal);
    exigir(v.email === '' && v.senha === '', 'e-mail e senha não vêm preenchidos');
    exigir(v.empresas === 0, 'a tela ainda pede a empresa');
    exigir(v.destinos === 0, 'o formulário ainda tem o campo destino');
    exigir((await portal.evaluate(() => location.hash)) === '', 'o fragmento ficou na barra de endereço');
    await print(portal, '01-config-vai-ao-login.png');
  });

  await passo('(4) o e-mail só de superadmin entra só com e-mail e senha e abre a casca unificada na raiz "/" com menu modular (módulos da empresa + Plataforma)', async () => {
    await campo(portal, 'email').fill(sa.email);
    await portal.getByLabel('Senha', { exact: true }).fill(sa.senha);
    await portal.getByRole('button', { name: 'Entrar', exact: true }).click();
    await portal.locator('.casca-plataforma header.topo').waitFor({ timeout: 30_000 });
    await portal.getByRole('heading', { name: 'Início' }).waitFor({ timeout: 30_000 });
    await portal.waitForLoadState('networkidle').catch(() => undefined);
    exigir(caminho(portal) === '/', `superadmin abriu ${caminho(portal)} em vez da raiz "/"`);
    const menu = portal.locator('nav#menu-principal');
    const hrefs = await menu.locator('a[href]').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    for (const esperado of ['/empresa/dados-cadastrais', '/empresa/licencas', '/empresa/integracao', PORTAL, `${PORTAL}/acesso`]) {
      exigir(hrefs.includes(esperado), `menu modular sem link canônico ${esperado}: ${hrefs.join(', ')}`);
    }
    for (const duplicado of [`${PORTAL}/licencas`, `${PORTAL}/integracoes`, `${PORTAL}/perfil`, `${PORTAL}/inicio`]) {
      exigir(!hrefs.includes(duplicado), `menu modular ainda traz link legado duplicado ${duplicado}`);
    }
    await print(portal, '02-portal-config-aberto.png');
  });

  await passo('(4a) /plataforma/perfil redireciona para /perfil (tela canônica) com nome, e-mail e perfil Plataforma', async () => {
    await portal.goto(`${BASE}${PORTAL}/perfil`, { waitUntil: 'networkidle' });
    exigir(caminho(portal) === '/perfil', `/plataforma/perfil ficou em ${caminho(portal)} em vez de /perfil`);
    await portal.getByRole('heading', { name: 'Meu perfil', level: 1 }).waitFor({ timeout: 30_000 });
    const bloco = portal.getByRole('region', { name: 'Dados cadastrais' });
    const valorDe = async (rotulo) => (await bloco.locator('dl > div', { has: portal.locator('dt', { hasText: new RegExp(`^${rotulo}$`, 'i') }) }).locator('dd').innerText()).trim();
    exigir((await bloco.locator('h2').innerText()).trim() !== '', 'o nome do superadmin está vazio em Meu perfil');
    exigir((await bloco.locator('.perfil-subtitulo').innerText()).trim() === sa.email, 'o e-mail do superadmin não aparece em Meu perfil');
    exigir((await valorDe('Perfil de acesso')) === 'Plataforma', 'o perfil não é "Plataforma"');
    await print(portal, '04-config-meu-perfil.png');
  });

  await passo('(4b) Acesso: o menu abre /plataforma/acesso e a lista traz o superadmin com Nome, E-mail, Perfil "Master", Situação "Ativo" e "Somente leitura"', async () => {
    await portal.goto(`${BASE}/`);
    await abrirItemDoMenu(portal, `${PORTAL}/acesso`); // grupo Plataforma > Usuários (acordeão, T-0140-B)
    await portal.waitForURL((u) => new URL(u).pathname === `${PORTAL}/acesso`, { timeout: 30_000 });
    await portal.getByRole('heading', { name: /^Usuários/, level: 1 }).waitFor({ timeout: 30_000 }); // título da tela desde o #1091 (T-0140-B)
    exigir((await portal.getByText('Não foi possível carregar a equipe.').count()) === 0, 'a tela Acesso mostrou o erro de carga');
    const tabela = portal.locator('table');
    // textContent: o cabeçalho sai em caixa alta só pelo CSS
    const titulos = (await tabela.locator('thead th').allTextContents()).map((t) => t.trim());
    // T-0147/T-0165: colunas da equipe da Plataforma sem "Último acesso" e com "Ações" só para o leitor de tela.
    exigir(JSON.stringify(titulos) === JSON.stringify(['Nome', 'E-mail', 'Perfil', 'Situação', 'Ações']), `colunas: ${titulos.join(' | ')}`);
    const linhas = await tabela.locator('tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => (td.textContent ?? '').trim())));
    const minha = linhas.find((l) => l[1] === sa.email);
    exigir(minha, `o superadmin da sessão não está na lista (${linhas.length} linha(s))`);
    exigir(minha[0] !== '' && minha[0] !== '—', 'Nome vazio');
    // T-0165: o superadmin aparece como "Master" e sua própria linha fica em "Somente leitura" (hierarquia RN-CORE-54).
    exigir(minha[2] === 'Master', `Perfil "${minha[2]}"`);
    exigir(minha[3] === 'Ativo', `Situação "${minha[3]}"`);
    exigir(minha[4] === 'Somente leitura', `Ações "${minha[4]}"`);
    await print(portal, '05-config-acesso.png');
  });

  await passo('(4c) a resposta da equipe e a do perfil, na API real, não trazem senha, hash nem MFA (nem na tela)', async () => {
    const token = (await portal.context().cookies()).find((c) => c.name === 'mx_config')?.value;
    exigir(token, 'sem o cookie de sessão do /config');
    const cookie = `macuxierp_config=${token}`;
    // campo de segredo: senha*, *hash*, *totp*, *mfa*, *segredo* (o sinal deve_trocar_senha do /auth/eu não é segredo)
    const proibido = /^senha|hash|totp|mfa|segredo/i;
    const equipe = await fetch(`${dados.url}/v1/plataforma/equipe`, { headers: { cookie } });
    exigir(equipe.status === 200, `GET /v1/plataforma/equipe -> ${equipe.status}`);
    exigir((equipe.headers.get('cache-control') ?? '').includes('no-store'), 'GET /v1/plataforma/equipe sem cache-control no-store');
    const corpo = await equipe.json();
    const chaves = [...new Set(corpo.usuarios.flatMap((u) => Object.keys(u)))].sort();
    exigir(JSON.stringify(chaves) === JSON.stringify(['data_nascimento', 'email', 'email_recuperacao', 'id', 'nome', 'perfil', 'permanente', 'situacao', 'ultimo_acesso_em']), `campos da equipe: ${chaves.join(', ')}`);
    exigir(!Object.keys(corpo).some((k) => proibido.test(k)), 'a raiz da resposta da equipe tem campo de segredo');
    exigir(corpo.usuarios.some((u) => u.email === sa.email && u.situacao === 'ativo' && u.ultimo_acesso_em), 'a API não devolve o superadmin ativo com último acesso');
    const eu = await (await fetch(`${dados.url}/v1/plataforma/auth/eu`, { headers: { cookie } })).json();
    exigir(eu.superadmin?.email === sa.email, 'GET /v1/plataforma/auth/eu sem o e-mail do superadmin');
    const chavesEu = JSON.stringify(eu, (k, v) => (k !== '' && proibido.test(k) ? `<<${k}>>` : v));
    exigir(!chavesEu.includes('<<'), `GET /v1/plataforma/auth/eu tem campo de segredo: ${chavesEu.match(/<<([^>]+)>>/)?.[1]}`);
    const html = await portal.content();
    exigir(!/\$argon2|totp_segredo|senha_hash/i.test(html), 'o HTML da tela Acesso traz hash ou segredo');
    exigir(!html.includes(sa.senha), 'o HTML da tela Acesso traz a senha');
  });

  await passo('(4d) URLs legadas (/plataforma/inicio, /licencas, /integracoes, /empresas/[id]) redirecionam para telas canônicas preservando empresa', async () => {
    await portal.goto(`${BASE}${PORTAL}/inicio`, { waitUntil: 'networkidle' });
    exigir(caminho(portal) === '/', `/plataforma/inicio foi para ${caminho(portal)}`);

    await portal.goto(`${BASE}${PORTAL}/licencas`, { waitUntil: 'networkidle' });
    exigir(caminho(portal) === '/empresa/licencas', `/plataforma/licencas foi para ${caminho(portal)}`);
    await portal.getByRole('heading', { level: 1, name: 'Licenças' }).waitFor({ timeout: 30_000 });

    await portal.goto(`${BASE}${PORTAL}/integracoes`, { waitUntil: 'networkidle' });
    const urlInt = new URL(portal.url());
    exigir(urlInt.pathname === '/empresa/integracao' && urlInt.searchParams.get('aba') === 'api', `/plataforma/integracoes foi para ${urlInt.pathname}${urlInt.search}`);
    await portal.getByRole('heading', { level: 1, name: 'Integração' }).waitFor({ timeout: 30_000 });

    await portal.goto(`${BASE}${PORTAL}/empresas/${dados.empresa.id}`, { waitUntil: 'networkidle' });
    exigir(caminho(portal) === '/empresa/dados-cadastrais', `/plataforma/empresas/[id] foi para ${caminho(portal)}`);
    const nomeSeletor = ((await portal.locator('.seletor-empresa-nome').textContent()) ?? '').trim();
    exigir(nomeSeletor === dados.empresa.nome, `empresa selecionada no seletor "${nomeSeletor}", esperado "${dados.empresa.nome}"`);
    await portal.context().close();
  });

  await passo('(5) link do e-mail na rota antiga (/login#email=…): cai em "/", com o e-mail preenchido, a senha vazia e o hash limpo', async () => {
    const p = await novaPagina();
    await p.goto(`${BASE}/login#email=${encodeURIComponent(sa.email)}`);
    const v = await camposDoLogin(p, { email: sa.email });
    exigir(caminho(p) === '/', `o link terminou em ${caminho(p)}`);
    exigir(v.email === sa.email, 'campo E-mail não veio do link');
    exigir(v.senha === '', 'senha preenchida');
    exigir(v.empresas === 0, 'a tela ainda pede a empresa');
    exigir((await p.evaluate(() => location.hash)) === '', 'o hash do link ficou na barra de endereço');
    await print(p, '03-link-email.png');
    await p.context().close();
  });

  await passo('(6) link do e-mail na raiz (/#email=…) com "senha" no hash: e-mail preenchido, senha vazia, hash limpo', async () => {
    const p = await novaPagina();
    await p.goto(`${BASE}/#email=${encodeURIComponent(adm.email)}&senha=${encodeURIComponent(SENHA_NO_LINK)}`);
    const v = await camposDoLogin(p, { email: adm.email });
    exigir(v.email === adm.email, 'campo E-mail não veio do link');
    exigir(v.senha === '', 'a senha veio do link');
    exigir((await p.evaluate(() => location.hash)) === '', 'o hash do link ficou na barra de endereço');
    exigir(!(await p.content()).includes(SENHA_NO_LINK), 'o texto da senha do link aparece no HTML');
    await p.context().close();
  });
} finally {
  await navegador.close();
}

const falhas = resultados.filter((r) => !r.ok);
console.log(JSON.stringify({ base: BASE, passos: resultados.length, ok: resultados.length - falhas.length, falhas, prints }, null, 2));
process.exit(falhas.length ? 1 : 0);
