#!/usr/bin/env node
/**
 * T-0140-B (testes): e2e do menu Acesso do /config pela TELA com a API REAL (`tests/e2e/api-acesso-equipe.ts`: plugins de
 * produção, Postgres local, 0093), no Chromium em 1366 px. Complementa o `apps/web/e2e/config-acesso.mjs` (API em memória):
 * aqui a recusa, a senha e a revogação vêm do banco. Só dados fictícios.
 * - Consulta de equipe (Luana): entra pela raiz, só lista, sem ações, sem Empresas, Integrações nem Auditoria; as telas
 *   de escrita e de Empresas não abrem;
 * - Administradora (Helena, a única): cria (senha provisória uma vez), e-mail repetido, tenta inativar e rebaixar a si mesma
 *   (último administrador: recusa com a mensagem do contrato, nada gravado), promove a Luana (a sessão dela cai), inativa o
 *   Marco, vê a auditoria; o novo usuário entra com a provisória e cai na troca de senha;
 * - identidade de empresa sem vínculo de plataforma: não chega ao Acesso.
 * Confere também, pelo registro da API (`dados.rotas`), que a tela chamou as rotas do contrato do SDK.
 * T-0159 (SIM-JANELA): "+ Novo" e "Editar" abrem a JANELA sobre a lista (`?novo=1`, `?editar=<id>`); salvar fecha a janela e a
 * lista atualiza; `/acesso/novo` e `/acesso/<id>` só redirecionam para a lista com a janela (a Consulta fica só na lista).
 *
 * Uso: `bash tests/e2e/rodar-acesso-equipe.sh [pasta dos prints]`, ou à mão:
 *   node tests/e2e/acesso-equipe.mjs --base http://localhost:3114 --dados <json da API> --saida <pasta dos prints>
 * Sai 0 se todos os passos passaram; 1 se algum falhou (lista no fim).
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { abrirNavegador, argumento, criarRoteiro, exigir, novoContexto, PORTAL } from './apoio-e2e.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = argumento('base', 'http://localhost:3114');
const SAIDA = argumento('saida', null);
const DADOS = argumento('dados', null);
if (!SAIDA || !DADOS) {
  console.error('uso: node tests/e2e/acesso-equipe.mjs --base <url do web> --dados <json do api-acesso-equipe.ts> --saida <pasta dos prints>');
  process.exit(2);
}
mkdirSync(SAIDA, { recursive: true });

const dados = JSON.parse(readFileSync(DADOS, 'utf8'));
const { helena, luana, marco } = dados.equipe;
const adm = dados.administrador;
/** Texto do contrato (MENSAGEM_ULTIMO_ADMIN_EQUIPE do SDK; o roteiro .mjs não importa TypeScript). */
const MENSAGEM_ULTIMO_ADMIN = 'Mantenha pelo menos um administrador ativo na equipe.';
const NOVA = { nome: 'Nilda Exemplo', email: 'nilda.acesso@exemplo.com' };
let senhaProvisoria = '';

const { resultados, prints, passo, print } = criarRoteiro(SAIDA, (s) => (senhaProvisoria ? s.replaceAll(senhaProvisoria, '<senha>') : s).replaceAll(helena.senha, '<senha>'));
const divergencias = [];

const navegador = await abrirNavegador(chromium);
const opcoes = { viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1 };
const novaPagina = async () => {
  const p = await (await novoContexto(navegador, opcoes)).newPage();
  p.setDefaultTimeout(90_000); // o next dev compila cada página no primeiro acesso
  p.consoleDoNavegador = [];
  p.on('console', (m) => p.consoleDoNavegador.push(m.text()));
  return p;
};
const caminho = (p) => new URL(p.url()).pathname;
/** Caminho com a query (a janela vive na query da lista). */
const endereco = (p) => { const u = new URL(p.url()); return `${u.pathname}${u.search}`; };
const ROTA_LISTA = `${PORTAL}/acesso`;
const ROTA_NOVO = `${ROTA_LISTA}?novo=1`;
const rotaEditar = (id) => `${ROTA_LISTA}?editar=${id}`;
/** A janela de cadastro sobre a lista (Dialogo do packages/ui, role="dialog" com o título). */
const janela = (p, titulo) => p.getByRole('dialog', { name: titulo });
/** Abre a janela de edição pelo item "Editar" do menu "Ações ▾" da linha (T-0173). */
async function editarPelaLinha(p, u) {
  await abrir(p, ROTA_LISTA);
  await p.locator('tbody tr', { hasText: u.email }).getByRole('button', { name: /^Ações de / }).click();
  await p.getByRole('menuitem', { name: 'Editar', exact: true }).click();
  await janela(p, 'Editar usuário').waitFor();
  exigir(endereco(p) === rotaEditar(u.id), `o "Editar" levou a ${endereco(p)} (esperado ${rotaEditar(u.id)})`);
}
/** Confirma no diálogo "Inativar <nome>?" (por cima da janela; o botão de mesmo nome da janela fica inerte por baixo). */
const confirmarInativar = (p) => p.getByRole('dialog', { name: /^Inativar / }).getByRole('button', { name: 'Inativar usuário' }).click();
const abrir = (p, c) => p.goto(`${BASE}${c}`, { waitUntil: 'networkidle' });

/** Entra pela raiz (login único) só com e-mail e senha. */
async function entrarPelaRaiz(p, u) {
  await p.goto(`${BASE}/`);
  await p.waitForLoadState('networkidle').catch(() => undefined);
  await p.locator('form input[name="email"]').fill(u.email);
  await p.getByLabel('Senha', { exact: true }).fill(u.senha);
  await p.getByRole('button', { name: 'Entrar', exact: true }).click();
}

// ---- API direta (conferência do estado no banco; não passa pela tela) ----
let cookieApi = '';
async function api(caminhoApi) {
  if (!cookieApi) {
    const r = await fetch(`${dados.url}/v1/plataforma/auth/entrar`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-macuxierp-config': '1' }, body: JSON.stringify({ email: helena.email, senha: helena.senha }) });
    exigir(r.status === 200, `login da conferência na API: ${r.status}`);
    cookieApi = r.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('macuxierp_config='));
  }
  const r = await fetch(`${dados.url}/v1/plataforma${caminhoApi}`, { headers: { cookie: cookieApi } });
  exigir(r.status === 200, `GET ${caminhoApi}: ${r.status}`);
  return r.json();
}
const membro = async (id) => (await api('/equipe')).usuarios.find((u) => u.id === id);
const rotasDaApi = () => readFileSync(dados.rotas, 'utf8').split('\n').filter(Boolean);

let consulta;
try {
  // ------------------------------------------------------------------ Consulta de equipe
  consulta = await novaPagina();
  await passo('(C1) a Consulta entra pela raiz e cai no Acesso: só a lista, sem coluna Perfil, sem "+ Novo" nem link de edição', async () => {
    await entrarPelaRaiz(consulta, luana);
    await consulta.locator('.casca-plataforma header.topo').waitFor({ timeout: 30_000 });
    await abrir(consulta, PORTAL);
    exigir(caminho(consulta) === `${PORTAL}/acesso`, `/config levou a ${caminho(consulta)}`);
    const cab = (await consulta.locator('th').allInnerTexts()).map((t) => t.trim().toLowerCase());
    exigir(cab.join('|') === 'nome|e-mail|situação|último acesso', `colunas: ${cab.join(', ')}`);
    exigir((await consulta.locator('tbody tr').count()) === 3, `linhas: ${await consulta.locator('tbody tr').count()} (esperado 3)`);
    // T-0147: o "+ Novo" (antes "Novo usuário") fica na barra do rodapé; a Consulta não vê nenhum link para a criação.
    exigir((await consulta.locator(`a[href="${ROTA_NOVO}"], a[href="${PORTAL}/acesso/novo"]`).count()) === 0, 'Consulta vê o "+ Novo"');
    exigir((await consulta.locator('tbody a, tbody button').count()) === 0, 'Consulta vê link ou botão nas linhas');
    exigir(!(await consulta.content()).includes(adm.email), 'a lista traz o e-mail da empresa (dado de tenant)');
    await print(consulta, 'consulta-lista-1366.png');
  });
  await passo('(C2) a Consulta não vê Empresas, Integrações, Auditoria nem "Equipe Macuxi" no menu; as telas e janelas de escrita, auditoria e Empresas não abrem', async () => {
    const nav = (await consulta.locator('nav').allInnerTexts()).join(' ');
    exigir(!/Empresas|Integra|Auditoria|Equipe Macuxi/.test(nav), `menu: ${nav.replace(/\s+/g, ' ')}`);
    // T-0159: as rotas antigas e a query da janela levam à lista, sem janela para a Consulta.
    for (const c of [`${PORTAL}/acesso/novo`, `${PORTAL}/acesso/auditoria`, `${PORTAL}/acesso/${marco.id}`, ROTA_NOVO, rotaEditar(marco.id)]) {
      await abrir(consulta, c);
      exigir(caminho(consulta) === ROTA_LISTA, `${c} ficou em ${caminho(consulta)}`);
      exigir((await consulta.getByRole('dialog').count()) === 0, `${c} abriu janela para a Consulta`);
    }
    for (const c of [`${PORTAL}/empresas`, `${PORTAL}/integracoes/fdv`]) {
      await abrir(consulta, c);
      const html = await consulta.content();
      const ficou = caminho(consulta);
      if (ficou === c) {
        // a tela abriu na rota: não pode trazer dado de empresa (a API é 403); registra o que a tela mostra
        exigir(!html.includes(dados.empresa.nome), `${c}: a Consulta viu o nome da empresa`);
        divergencias.push(`${c} para a Consulta: a tela fica em ${c} (sem dado de empresa) em vez de voltar ao Acesso`);
      }
    }
  });

  // ------------------------------------------------------------------ Administradora
  const p = await novaPagina();
  await passo('(A1) a Administradora entra e vê a lista com Perfil, "Ações" por linha, "+ Novo" (janela) no rodapé e Auditoria; o menu da Plataforma tem um nível só', async () => {
    await entrarPelaRaiz(p, helena);
    await p.locator('.casca-plataforma header.topo').waitFor({ timeout: 30_000 });
    await abrir(p, `${PORTAL}/acesso`);
    const cab = (await p.locator('th').allInnerTexts()).map((t) => t.trim().toLowerCase());
    // T-0140-B: a coluna "Ações" (cabeçalho só para o leitor de tela) com "Editar" e "Ações de <usuário>" em cada linha.
    exigir(cab.join('|') === 'nome|e-mail|perfil|situação|último acesso|ações', `colunas: ${cab.join(', ')}`);
    const linhas = await p.locator('tbody tr').count();
    exigir(linhas > 0 && (await p.locator('tbody').getByRole('button', { name: /^Ações de / }).count()) === linhas, `linhas sem "Ações de <usuário>": ${linhas}`);
    const novo = p.locator('.barra-rodape-lista').getByRole('link', { name: '+ Novo', exact: true });
    exigir((await novo.count()) === 1 && (await novo.getAttribute('href')) === ROTA_NOVO, `"+ Novo" do rodapé: ${await novo.getAttribute('href').catch(() => 'ausente')} (esperado ${ROTA_NOVO})`);
    exigir((await p.getByRole('link', { name: 'Auditoria' }).count()) === 1, 'sem Auditoria no menu');
    // T-0159: Plataforma num nível só, sem o grupo "Equipe Macuxi".
    exigir(!(await p.locator('nav').allInnerTexts()).join(' ').includes('Equipe Macuxi'), 'o menu ainda traz "Equipe Macuxi"');
    await print(p, 'admin-lista-1366.png');
  });

  await passo('(A2) "+ Novo" abre a janela sobre a lista; cria a Nilda: senha provisória uma vez; a janela fecha e a lista traz a Nilda; a senha some da página, do storage, da URL e do console', async () => {
    await abrir(p, ROTA_LISTA);
    await p.locator('.barra-rodape-lista').getByRole('link', { name: '+ Novo', exact: true }).click();
    const j = janela(p, 'Novo usuário');
    await j.waitFor();
    exigir(endereco(p) === ROTA_NOVO, `o "+ Novo" levou a ${endereco(p)}`);
    exigir((await p.locator('tbody tr').count()) > 0, 'a lista não ficou por baixo da janela');
    await print(p, 'admin-janela-novo-1366.png');
    await j.getByLabel('Nome', { exact: true }).fill(NOVA.nome);
    await j.getByLabel('E-mail', { exact: true }).fill(`  ${NOVA.email.toUpperCase()} `);
    await j.getByLabel('Perfil').selectOption('consulta_equipe');
    await j.getByRole('button', { name: 'Criar usuário' }).click();
    await p.getByTestId('senha-provisoria').waitFor();
    senhaProvisoria = (await p.getByTestId('senha-provisoria').innerText()).trim();
    exigir(senhaProvisoria.length >= 12, 'senha provisória curta ou vazia');
    exigir((await p.getByText('canal seguro').count()) >= 1, 'sem o aviso do canal seguro');
    await p.getByRole('button', { name: 'Já entreguei' }).click();
    await p.waitForURL(`**${PORTAL}/acesso?aviso=criado`);
    await j.waitFor({ state: 'detached' });
    await p.locator('tbody tr', { hasText: NOVA.nome }).first().waitFor({ timeout: 15_000 }).catch(() => undefined);
    exigir((await p.locator('tbody tr', { hasText: NOVA.nome }).count()) === 1, 'a lista não trouxe a Nilda depois de salvar');
    await p.reload({ waitUntil: 'networkidle' });
    const guardado = await p.evaluate(() => JSON.stringify({ s: { ...sessionStorage }, l: { ...localStorage }, u: location.href }));
    exigir(!guardado.includes(senhaProvisoria) && !(await p.content()).includes(senhaProvisoria) && !p.consoleDoNavegador.join('\n').includes(senhaProvisoria), 'a senha ficou na página, storage, URL ou console');
    const nova = (await api('/equipe')).usuarios.find((u) => u.email === NOVA.email);
    exigir(nova && nova.perfil === 'consulta_equipe' && nova.situacao === 'troca_de_senha', `no banco: ${JSON.stringify(nova && { perfil: nova.perfil, situacao: nova.situacao })}`);
    exigir(rotasDaApi().includes('POST /v1/plataforma/equipe 201'), 'a API não registrou POST /v1/plataforma/equipe 201');
  });

  await passo('(A3) a rota antiga /acesso/novo leva à janela; e-mail repetido (caixa e espaços): o erro fica no campo, a janela segue aberta e nada é criado; Cancelar fecha', async () => {
    const antes = (await api('/equipe')).usuarios.length;
    await abrir(p, `${PORTAL}/acesso/novo`);
    exigir(endereco(p) === ROTA_NOVO, `/acesso/novo levou a ${endereco(p)} (esperado ${ROTA_NOVO})`);
    const j = janela(p, 'Novo usuário');
    await j.waitFor();
    await j.getByLabel('Nome', { exact: true }).fill('Outra Exemplo');
    await j.getByLabel('E-mail', { exact: true }).fill(` ${luana.email.toUpperCase()}`);
    await j.getByRole('button', { name: 'Criar usuário' }).click();
    await j.getByText('Este e-mail já está em uso na equipe').waitFor();
    exigir(endereco(p) === ROTA_NOVO, `saiu para ${endereco(p)}`);
    exigir((await api('/equipe')).usuarios.length === antes, 'criou outra conta');
    await j.getByRole('link', { name: 'Cancelar', exact: true }).click();
    await j.waitFor({ state: 'detached' });
    exigir(endereco(p) === ROTA_LISTA, `Cancelar levou a ${endereco(p)}`);
  });

  await passo('(A4) "Editar" da linha abre a janela; a única Administradora tenta inativar a si mesma: recusa com a mensagem do contrato, nada gravado', async () => {
    await editarPelaLinha(p, helena);
    await print(p, 'admin-janela-editar-1366.png');
    await janela(p, 'Editar usuário').getByRole('button', { name: 'Inativar usuário' }).click();
    await confirmarInativar(p);
    await p.getByText(MENSAGEM_ULTIMO_ADMIN).waitFor();
    exigir(endereco(p) === rotaEditar(helena.id), `saiu para ${endereco(p)}`);
    const h = await membro(helena.id);
    exigir(h.situacao === 'ativo' && h.perfil === 'superadmin', `no banco: ${h.situacao}/${h.perfil}`);
    exigir(rotasDaApi().includes('POST /v1/plataforma/equipe/:id/situacao 409'), 'a API não registrou o 409 da situação');
    await print(p, 'admin-ultimo-admin-1366.png');
  });

  await passo('(A5) a rota antiga /acesso/<id> leva à janela; tenta rebaixar a si mesma a Consulta: recusa, perfil mantido; Descartar fecha', async () => {
    await abrir(p, `${PORTAL}/acesso/${helena.id}`);
    exigir(endereco(p) === rotaEditar(helena.id), `/acesso/<id> levou a ${endereco(p)} (esperado ${rotaEditar(helena.id)})`);
    const j = janela(p, 'Editar usuário');
    await j.waitFor();
    await j.getByLabel('Perfil').selectOption('consulta_equipe');
    await j.getByRole('button', { name: 'Salvar' }).click();
    await j.getByText(MENSAGEM_ULTIMO_ADMIN).waitFor();
    exigir((await membro(helena.id)).perfil === 'superadmin', 'perfil mudou');
    exigir(rotasDaApi().includes('PATCH /v1/plataforma/equipe/:id 409'), 'a API não registrou o 409 da edição');
    await j.getByRole('link', { name: 'Descartar', exact: true }).click();
    await j.waitFor({ state: 'detached' });
    exigir(endereco(p) === ROTA_LISTA, `Descartar levou a ${endereco(p)}`);
  });

  await passo('(A6) promove a Luana a Administradora pela janela: a janela fecha, a lista mostra o aviso e o perfil novo; a sessão aberta da Luana cai (volta ao login)', async () => {
    await editarPelaLinha(p, luana);
    const j = janela(p, 'Editar usuário');
    exigir((await j.locator('input[type="email"]').count()) === 0 && (await j.getByText(luana.email).count()) >= 1, 'o e-mail não está fixo (só texto)');
    await j.getByLabel('Perfil').selectOption('superadmin');
    await j.getByRole('button', { name: 'Salvar' }).click();
    await p.getByText('precisa entrar novamente').waitFor();
    await j.waitFor({ state: 'detached' });
    exigir(caminho(p) === ROTA_LISTA && !new URL(p.url()).searchParams.has('editar'), `depois de salvar ficou em ${endereco(p)}`);
    exigir((await membro(luana.id)).perfil === 'superadmin', 'perfil não mudou no banco');
    const linha = (await p.locator('tbody tr', { hasText: luana.email }).innerText()).replace(/\s+/g, ' ');
    exigir(/Administrador/.test(linha), `a lista não atualizou o perfil da Luana: ${linha}`);
    await abrir(consulta, `${PORTAL}/acesso`);
    exigir(!caminho(consulta).startsWith(PORTAL), `a sessão da Luana seguiu aberta em ${caminho(consulta)}`);
  });

  await passo('(A7) inativa o Marco pela janela: a janela fecha, a lista mostra o aviso e "inativo"; "inativo" no banco', async () => {
    await editarPelaLinha(p, marco);
    await janela(p, 'Editar usuário').getByRole('button', { name: 'Inativar usuário' }).click();
    await confirmarInativar(p);
    await p.waitForURL(`**${PORTAL}/acesso?aviso=inativado`);
    await janela(p, 'Editar usuário').waitFor({ state: 'detached' });
    exigir((await membro(marco.id)).situacao === 'inativo', 'Marco segue ativo no banco');
    const linha = (await p.locator('tbody tr', { hasText: marco.email }).innerText()).replace(/\s+/g, ' ');
    exigir(/inativ/i.test(linha), `a lista não atualizou a situação do Marco: ${linha}`);
  });

  await passo('(A8) a auditoria mostra criar, editar e inativar, sem nome nem e-mail no corpo da API', async () => {
    await abrir(p, `${PORTAL}/acesso/auditoria`);
    const n = await p.locator('tbody tr').count();
    exigir(n >= 3, `linhas da auditoria: ${n}`);
    for (const t of ['Criou usuário', 'Alterou perfil', 'Inativou usuário']) exigir((await p.getByText(t).count()) >= 1, `sem "${t}"`);
    const corpo = JSON.stringify(await api('/equipe/auditoria'));
    for (const proibido of [NOVA.email, NOVA.nome, luana.email, 'Luana', marco.email]) exigir(!corpo.includes(proibido), 'a auditoria da API traz nome ou e-mail');
    await print(p, 'admin-auditoria-1366.png');
  });

  await passo('(A9) a Nilda entra com a senha provisória e cai na troca obrigatória de senha', async () => {
    const n = await novaPagina();
    await entrarPelaRaiz(n, { email: NOVA.email, senha: senhaProvisoria });
    await n.waitForURL((u) => new URL(u).pathname.startsWith(PORTAL), { timeout: 30_000 });
    await n.waitForLoadState('networkidle').catch(() => undefined);
    exigir(/senha/.test(caminho(n)), `a Nilda caiu em ${caminho(n)}`);
    await n.context().close();
  });

  await passo('(A10) a tela chamou as rotas do contrato do SDK (registro da API)', async () => {
    const r = rotasDaApi();
    for (const esperado of ['GET /v1/plataforma/equipe 200', 'GET /v1/plataforma/equipe/auditoria 200', 'PATCH /v1/plataforma/equipe/:id 200', 'POST /v1/plataforma/equipe/:id/situacao 200']) {
      exigir(r.includes(esperado), `faltou ${esperado}`);
    }
    exigir(!r.some((l) => / 5\d\d$/.test(l)), `a API respondeu 5xx: ${r.filter((l) => / 5\d\d$/.test(l)).join('; ')}`);
    exigir(!r.some((l) => / 404$/.test(l) && l.includes('/equipe')), 'rota da equipe em 404');
  });
  await p.context().close();

  // ------------------------------------------------------------------ identidade de empresa
  await passo('(E1) a administradora da empresa (sem identidade de plataforma) entra no BKO, recebe Acesso indisponível em /plataforma/acesso e mantém a sessão BKO', async () => {
    const e = await novaPagina();
    await entrarPelaRaiz(e, adm);
    // a raiz é também o login: espera o BKO (o título "Início"), não só o caminho
    await e.getByRole('heading', { name: 'Início' }).waitFor({ timeout: 30_000 });
    exigir((await e.getByText('Configuração', { exact: true }).count()) === 0, 'o BKO oferece a Configuração a quem não tem identidade de plataforma');
    await abrir(e, `${PORTAL}/acesso`);
    const ficou = caminho(e);
    const html = await e.content();
    exigir(!html.includes(helena.email) && !html.includes('Helena Exemplo'), 'a identidade de empresa viu a equipe');
    const indisponivel = (await e.getByRole('heading', { name: 'Acesso indisponível' }).count()) === 1;
    exigir(indisponivel, `identidade de empresa em ${PORTAL}/acesso ficou em ${ficou} sem a página "Acesso indisponível"`);
    await print(e, 'empresa-sem-acesso-1366.png');
    await abrir(e, '/');
    await e.getByRole('heading', { name: 'Início' }).waitFor({ timeout: 30_000 });
    exigir(caminho(e) === '/', `sessão BKO não preservada após Acesso indisponível: caiu em ${caminho(e)}`);
    await e.context().close();
  });
} finally {
  await navegador.close();
}

const falhas = resultados.filter((r) => !r.ok);
console.log(JSON.stringify({ base: BASE, passos: resultados.length, ok: resultados.length - falhas.length, falhas, divergencias, prints }, null, 2));
process.exit(falhas.length ? 1 : 0);
