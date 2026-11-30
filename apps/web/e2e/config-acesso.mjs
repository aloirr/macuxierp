#!/usr/bin/env node
/**
 * T-0140-B: fluxo do menu Acesso do /config no navegador, contra uma API FALSA em memória (dados fictícios, sem segredo):
 * Administrador (lista, cadastro com senha provisória uma vez, e-mail repetido, edição com e-mail fixo, último administrador,
 * inativar e reativar, auditoria), Consulta de equipe (só a lista) e identidade de empresa sem vínculo (acesso indisponível).
 * Gera as capturas em 1366 e 1920 px (cenários da simulação aprovada). Fora do vitest (não é *.test.ts). Playwright já instalado.
 *   node --experimental-transform-types --no-warnings e2e/config-acesso.mjs [--porta 3193] [--api 4013] [--prints <pasta>]
 * Sai 0 se tudo passou; 1 se algum passo falhou.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const arg = (n, p) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : p; };
const PORTA = Number(arg('porta', '3193'));
const PORTA_API = Number(arg('api', '4013'));
const PRINTS = arg('prints', null);
const BASE = `http://127.0.0.1:${PORTA}`;
const WEB = join(dirname(fileURLToPath(import.meta.url)), '..');
const falhas = [];
const confere = (ok, texto) => { console.log(`${ok ? 'ok ' : 'FALHOU'} ${texto}`); if (!ok) falhas.push(texto); };
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

// textos e códigos do contrato (MENSAGEM_ULTIMO_ADMIN_EQUIPE, CODIGO_EMAIL_EQUIPE_EM_USO e CODIGOS_IDEMPOTENCIA do SDK; o teste de ações os compara com as constantes). O SDK não tem subcaminho para eles (RD-2472, pedido ao engenheiro-software).
const MENSAGEM_ULTIMO_ADMIN_EQUIPE = 'Mantenha pelo menos um administrador ativo na equipe.';

// ---- dados fictícios ----
const ID = { helena: '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70', luana: '8a2b4c6d-1e3f-4a5b-9c7d-0e1f2a3b4c5d', marco: '5c6d7e8f-3a41-4c5d-8e9f-2a3b4c5d6e7f', roberto: '9b3c5d7e-2f40-4b6c-8d8e-1f2a3b4c5d6e' };
const SENHA = 'Zq7-provisoria-XYZ99';
let equipe = [];
let eventos = [];
let usadas = new Set();
let novos = 0;
const reiniciar = () => {
  equipe = [
    { id: ID.helena, nome: 'Helena Exemplo', email: 'helena@example.com', perfil: 'superadmin', situacao: 'ativo', ultimo_acesso_em: '2026-11-28T14:42:00.000Z' },
    { id: ID.luana, nome: 'Luana Exemplo', email: 'luana@example.com', perfil: 'consulta_equipe', situacao: 'ativo', ultimo_acesso_em: '2026-11-28T13:16:00.000Z' },
    { id: ID.marco, nome: 'Marco Exemplo', email: 'marco@example.com', perfil: 'consulta_equipe', situacao: 'troca_de_senha', ultimo_acesso_em: null },
    { id: ID.roberto, nome: 'Roberto Exemplo', email: 'roberto@example.com', perfil: 'consulta_equipe', situacao: 'inativo', ultimo_acesso_em: '2026-11-25T20:05:00.000Z' },
  ];
  eventos = [
    { id: '0a1b2c3d-0000-4000-8000-000000000001', acao: 'plataforma.equipe.situacao', ator_id: ID.helena, alvo_id: ID.roberto, request_id: 'req-1', ocorrido_em: '2026-11-28T15:05:00.000Z', antes: { perfil: 'consulta_equipe', ativo: true }, depois: { perfil: 'consulta_equipe', ativo: false } },
    { id: '0a1b2c3d-0000-4000-8000-000000000002', acao: 'plataforma.equipe.criar', ator_id: ID.helena, alvo_id: ID.marco, request_id: 'req-2', ocorrido_em: '2026-11-27T19:36:00.000Z', antes: null, depois: { perfil: 'consulta_equipe', ativo: true } },
    { id: '0a1b2c3d-0000-4000-8000-000000000003', acao: 'plataforma.equipe.editar', ator_id: ID.helena, alvo_id: ID.luana, request_id: 'req-3', ocorrido_em: '2026-11-26T13:20:00.000Z', antes: { perfil: 'superadmin', ativo: true }, depois: { perfil: 'consulta_equipe', ativo: true } },
  ];
  usadas = new Set();
  novos = 0;
};
const ehAdmin = (u) => u.perfil === 'superadmin' && u.situacao !== 'inativo';

// ---- API falsa: a identidade vem do valor do cookie (tok-admin, tok-consulta, tok-empresa) ----
const enviar = (res, status, corpo) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(corpo)); };
const erro = (res, status, codigo, mensagem = codigo, detalhes = undefined) => enviar(res, status, { codigo, mensagem, ...(detalhes ? { detalhes } : {}) });
const api = createServer((req, res) => {
  let corpo = '';
  req.on('data', (d) => { corpo += d; });
  req.on('end', () => {
    const caminho = new URL(req.url, 'http://x').pathname.replace('/v1/plataforma', '');
    const token = /macuxierp_config=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    const chave = req.headers['idempotency-key'];
    if (token === 'tok-empresa') return erro(res, 403, 'SEM_PERMISSAO');
    const admin = token === 'tok-admin';
    if (caminho === '/auth/eu') {
      return enviar(res, 200, admin
        ? { superadmin: { id: ID.helena, nome: 'Helena Exemplo', email: 'helena@example.com', perfil: 'superadmin' }, deve_trocar_senha: false, sessao_expira_em: '2026-12-01T04:00:00.000Z', permissoes: ['plataforma.empresas', 'plataforma.integracoes', 'plataforma.acesso'] }
        : { superadmin: { id: ID.luana, nome: 'Luana Exemplo', email: 'luana@example.com', perfil: 'consulta_equipe' }, deve_trocar_senha: false, sessao_expira_em: '2026-12-01T04:00:00.000Z', permissoes: ['plataforma.acesso'] });
    }
    if (caminho === '/equipe' && req.method === 'GET') return enviar(res, 200, { usuarios: equipe.map(({ perfil, ...u }) => (admin ? { ...u, perfil } : u)) });
    if (!admin && caminho.startsWith('/equipe')) return erro(res, 403, 'SEM_PERMISSAO');
    if (caminho === '/equipe/auditoria') return enviar(res, 200, { eventos });
    if (caminho === '/equipe' && req.method === 'POST') {
      if (!chave || usadas.has(chave)) return erro(res, 409, 'CONFLITO', 'Requisição já concluída', { codigo: 'idempotencia_ja_atendido' });
      usadas.add(chave);
      const c = JSON.parse(corpo || '{}');
      if (equipe.some((u) => u.email === c.email.trim().toLowerCase())) return erro(res, 409, 'CONFLITO', 'e-mail repetido', { codigo: 'email_equipe_em_uso' });
      novos += 1;
      const u = { id: `7d8e9f0a-4b52-4d6e-9f0a-3b4c5d6e7f${String(novos).padStart(2, '0')}`, nome: c.nome, email: c.email.trim().toLowerCase(), perfil: c.perfil, situacao: 'troca_de_senha', ultimo_acesso_em: null };
      equipe.push(u);
      return enviar(res, 201, { usuario: u, senha_provisoria: SENHA });
    }
    const m = /^\/equipe\/([^/]+)(\/situacao)?$/.exec(caminho);
    const alvo = m && equipe.find((u) => u.id === m[1]);
    if (m && !alvo) return erro(res, 404, 'NAO_ENCONTRADO');
    if (m && req.method === 'PATCH') {
      const e = JSON.parse(corpo || '{}');
      if (e.perfil && e.perfil !== 'superadmin' && ehAdmin(alvo) && equipe.filter(ehAdmin).length === 1) return erro(res, 409, 'ULTIMO_ADMIN_EQUIPE');
      Object.assign(alvo, e);
      return enviar(res, 200, alvo);
    }
    if (m && m[2] && req.method === 'POST') {
      const { ativo } = JSON.parse(corpo || '{}');
      if (!ativo && ehAdmin(alvo) && equipe.filter(ehAdmin).length === 1) return erro(res, 409, 'ULTIMO_ADMIN_EQUIPE');
      alvo.situacao = ativo ? 'ativo' : 'inativo';
      return enviar(res, 200, alvo);
    }
    return erro(res, 404, 'NAO_ENCONTRADO');
  });
});

// ---- servidor web (next dev) ----
let web = null;
let logWeb = '';
async function subirWeb() {
  web = spawn(process.execPath, [join(WEB, 'node_modules/next/dist/bin/next'), 'dev', '--port', String(PORTA), '--hostname', '127.0.0.1'], {
    cwd: WEB,
    env: { ...process.env, MACUXIERP_API_URL: `http://127.0.0.1:${PORTA_API}`, NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'development', MACUXI_E2E: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  web.stdout.on('data', (d) => { logWeb += d; });
  web.stderr.on('data', (d) => { logWeb += d; });
  for (let i = 0; i < 300; i++) {
    try { if ((await fetch(`${BASE}/config/entrar`)).status < 500) return; } catch { /* ainda subindo */ }
    await pausa(300);
  }
  throw new Error(`next dev não subiu\n${logWeb.slice(-800)}`);
}
const pararWeb = async () => { if (web) { try { process.kill(-web.pid, 'SIGKILL'); } catch { /* já saiu */ } await pausa(300); } };

await new Promise((r) => api.listen(PORTA_API, '127.0.0.1', r));
reiniciar();
if (PRINTS) mkdirSync(PRINTS, { recursive: true });
let browser = null;
try {
  await subirWeb();
  browser = await chromium.launch();
  const TAMANHOS = [[1366, 900], [1920, 1080]];
  const pagina = async (token, largura, altura) => {
    const ctx = await browser.newContext({ viewport: { width: largura, height: altura }, locale: 'pt-BR', timezoneId: 'America/Manaus' });
    await ctx.addCookies([{ name: 'mx_config', value: token, url: `${BASE}/config` }]);
    const p = await ctx.newPage();
    p.consoleDoNavegador = [];
    p.on('console', (m) => p.consoleDoNavegador.push(m.text())); // a senha provisória nunca passa pelo console
    return p;
  };
  const abrir = (p, caminho) => p.goto(`${BASE}${caminho}`, { waitUntil: 'networkidle', timeout: 120000 });
  const foto = async (p, nome, l, a) => { if (PRINTS) await p.screenshot({ path: join(PRINTS, `${nome}-${l}x${a}.png`), fullPage: false }); };
  const semSobra = async (p, nome) => {
    // regra 11: nada de largura fixa que deixe sobra lateral: o conteúdo ocupa a coluna principal até a borda direita
    const r = await p.evaluate(() => { const c = document.querySelector('#conteudo').getBoundingClientRect(); const f = document.querySelector('#conteudo .cartao-tabela, #conteudo .bloco')?.getBoundingClientRect(); return { cDir: c.right, fDir: f?.right ?? 0, largura: innerWidth, rolagemH: document.documentElement.scrollWidth > innerWidth }; });
    confere(!r.rolagemH && r.cDir - r.fDir <= 40, `${nome}: o cartão preenche a largura da coluna (sobra ${Math.round(r.cDir - r.fDir)} px) e sem rolagem horizontal`);
  };

  for (const [l, a] of TAMANHOS) {
    reiniciar();
    const p = await pagina('tok-admin', l, a);
    // --- Administrador: lista
    await abrir(p, '/plataforma/acesso');
    const cab = await p.locator('th').allInnerTexts();
    confere(cab.map((t) => t.trim().toLowerCase()).join('|') === 'nome|e-mail|perfil|situação|último acesso', `${l}: colunas Nome, E-mail, Perfil, Situação e Último acesso (${cab.join(', ')})`);
    confere((await p.getByRole('link', { name: 'Novo usuário' }).count()) === 1, `${l}: "Novo usuário" no rodapé, para o Administrador`);
    confere((await p.getByRole('link', { name: 'Auditoria' }).count()) === 1 && (await p.getByRole('button', { name: /Empresas/ }).count()) + (await p.getByRole('link', { name: 'Empresas' }).count()) >= 1, `${l}: menu com Empresas, Integrações, Acesso > Usuários e Auditoria`);
    await semSobra(p, `${l} lista`);
    await foto(p, 'administracao', l, a);
    await p.getByPlaceholder('Buscar por nome ou e-mail').fill('luana');
    confere((await p.locator('tbody tr').count()) === 1, `${l}: a busca filtra ao digitar`);
    await p.getByPlaceholder('Buscar por nome ou e-mail').fill('');

    // --- Cadastro: e-mail repetido, depois sucesso com senha provisória uma vez
    await abrir(p, '/plataforma/acesso/novo');
    await semSobra(p, `${l} cadastro`);
    await p.getByLabel('Nome', { exact: true }).fill('Nilda Exemplo');
    await p.getByLabel('E-mail', { exact: true }).fill('  HELENA@example.com ');
    await foto(p, 'novo', l, a);
    await p.getByRole('button', { name: 'Criar usuário' }).click();
    await p.getByText('Este e-mail já está em uso na equipe').waitFor();
    confere(true, `${l}: e-mail repetido (409) fica junto do campo e o cadastro continua aberto`);
    await foto(p, 'novo-email-em-uso', l, a);
    await p.locator('input[type="email"]').fill('nilda@example.com');
    await p.getByLabel('Perfil').selectOption('consulta_equipe');
    await p.getByRole('button', { name: 'Criar usuário' }).click();
    await p.getByTestId('senha-provisoria').waitFor();
    confere((await p.getByTestId('senha-provisoria').innerText()) === SENHA, `${l}: a senha provisória aparece uma vez, no diálogo`);
    confere((await p.getByText('canal seguro').count()) === 1, `${l}: aviso de entregar por canal seguro`);
    if (l === 1366 && PRINTS) await p.screenshot({ path: join(PRINTS, `senha-provisoria-${l}x${a}.png`) });
    await p.getByRole('button', { name: 'Já entreguei' }).click();
    await p.waitForURL('**/config/acesso?aviso=criado');
    await p.getByText('Usuário criado.').waitFor();
    confere((await p.getByText('Nilda Exemplo').count()) === 1 && (await p.getByText(SENHA).count()) === 0, `${l}: a lista traz a nova conta e a senha não está mais na página`);
    await p.reload({ waitUntil: 'networkidle' });
    const guardado = await p.evaluate(() => JSON.stringify({ s: { ...sessionStorage }, l: { ...localStorage }, u: location.href }));
    confere(!guardado.includes(SENHA) && !(await p.content()).includes(SENHA) && !p.consoleDoNavegador.join('\n').includes(SENHA), `${l}: a senha não está em storage, URL, console nem na página recarregada`);

    // --- Edição: e-mail fixo (texto), perfil, último administrador
    await abrir(p, `/plataforma/acesso/${ID.luana}`);
    confere((await p.locator('input[type="email"]').count()) === 0 && (await p.getByText('luana@example.com').count()) === 1, `${l}: edição mostra o e-mail só como texto`);
    await semSobra(p, `${l} edição`);
    await foto(p, 'editar-luana', l, a);
    const botoes = await p.locator('.rodape-pagina').getByRole('button').allInnerTexts();
    confere(botoes.join('|') === 'Salvar|Inativar usuário', `${l}: barra do rodapé com a ação destrutiva por último (${botoes.join(', ')})`);
    await p.getByLabel('Perfil').selectOption('superadmin');
    await p.getByRole('button', { name: 'Salvar' }).click();
    await p.getByText('precisa entrar novamente').waitFor();
    confere(equipe.find((u) => u.id === ID.luana).perfil === 'superadmin', `${l}: perfil alterado e aviso de nova autenticação`);
    // rebaixar o único administrador é recusado; o cadastro continua aberto
    equipe.find((u) => u.id === ID.luana).perfil = 'consulta_equipe';
    await abrir(p, `/plataforma/acesso/${ID.helena}`);
    await p.getByLabel('Perfil').selectOption('consulta_equipe');
    await p.getByRole('button', { name: 'Salvar' }).click();
    await p.getByText(MENSAGEM_ULTIMO_ADMIN_EQUIPE).waitFor();
    confere(new URL(p.url()).pathname === `/plataforma/acesso/${ID.helena}` && equipe[0].perfil === 'superadmin', `${l}: último administrador (409): mensagem do contrato, cadastro mantido, nada gravado`);
    await foto(p, 'ultimo-admin', l, a);
    await p.getByRole('button', { name: 'Inativar usuário' }).click();
    await p.getByRole('button', { name: 'Inativar usuário' }).last().click();
    await p.getByText(MENSAGEM_ULTIMO_ADMIN_EQUIPE).waitFor();
    confere(equipe[0].situacao === 'ativo', `${l}: inativar o último administrador também é recusado`);
    // inativar e reativar uma consulta
    await abrir(p, `/plataforma/acesso/${ID.marco}`);
    await p.getByRole('button', { name: 'Inativar usuário' }).click();
    await p.getByRole('button', { name: 'Inativar usuário' }).last().click();
    await p.waitForURL('**/config/acesso?aviso=inativado');
    confere(equipe.find((u) => u.id === ID.marco).situacao === 'inativo', `${l}: inativar leva à lista com o aviso`);
    await abrir(p, `/plataforma/acesso/${ID.marco}`);
    await p.getByRole('button', { name: 'Reativar usuário' }).click();
    await p.waitForURL('**/config/acesso?aviso=reativado');
    confere(equipe.find((u) => u.id === ID.marco).situacao === 'ativo', `${l}: reativar leva à lista com o aviso`);

    // --- Auditoria
    await abrir(p, '/plataforma/acesso/auditoria');
    if ((await p.locator('tbody tr').count()) !== 3) console.log(`pagina: ${new URL(p.url()).pathname} :: ${(await p.locator('body').innerText()).slice(0, 200).replace(/\s+/g, ' ')}`);
    confere((await p.locator('tbody tr').count()) === 3 && (await p.getByText('Inativou usuário').count()) === 1, `${l}: auditoria com os eventos da API`);
    await semSobra(p, `${l} auditoria`);
    await foto(p, 'auditoria', l, a);
    await p.context().close();

    // --- Consulta de equipe
    reiniciar();
    const c = await pagina('tok-consulta', l, a);
    await abrir(c, '/plataforma/acesso');
    const cabC = await c.locator('th').allInnerTexts();
    confere(cabC.map((t) => t.trim().toLowerCase()).join('|') === 'nome|e-mail|situação|último acesso', `${l}: Consulta vê Nome, E-mail, Situação e Último acesso (${cabC.join(', ')})`);
    confere((await c.getByRole('link', { name: 'Novo usuário' }).count()) === 0 && (await c.locator('tbody a, tbody button').count()) === 0, `${l}: Consulta sem "Novo usuário" e sem link de edição`);
    confere((await c.getByRole('link', { name: 'Auditoria' }).count()) === 0 && (await c.getByText('Empresas').count()) === 0 && (await c.getByText('Integrações').count()) === 0, `${l}: Consulta sem Empresas, Integrações e Auditoria no menu`);
    await foto(c, 'consulta', l, a);
    await abrir(c, '/plataforma');
    confere(new URL(c.url()).pathname === '/plataforma/acesso', `${l}: Consulta em /config volta ao Acesso`);
    await abrir(c, '/plataforma/acesso/novo');
    confere(new URL(c.url()).pathname === '/plataforma/acesso', `${l}: Consulta em Novo usuário volta à lista`);
    await abrir(c, '/plataforma/acesso/auditoria');
    confere(new URL(c.url()).pathname === '/plataforma/acesso', `${l}: Consulta em Auditoria volta à lista`);
    await c.context().close();

    // --- Identidade de empresa sem vínculo
    const e = await pagina('tok-empresa', l, a);
    await abrir(e, '/plataforma/acesso');
    confere((await e.getByRole('heading', { name: 'Acesso indisponível' }).count()) === 1 && (await e.locator('nav, table').count()) === 0, `${l}: membro de empresa vê "Acesso indisponível", sem menu nem lista`);
    await foto(e, 'sem-acesso', l, a);
    await e.context().close();
  }
} catch (e) {
  console.log(`FALHOU erro inesperado: ${String(e?.message ?? e).split('\n')[0]}`);
  falhas.push('erro inesperado');
} finally {
  if (browser) await browser.close();
  await pararWeb();
  api.close();
}
console.log(falhas.length === 0 ? '\nTodos os passos passaram.' : `\n${falhas.length} passo(s) falharam.`);
process.exit(falhas.length === 0 ? 0 : 1);
