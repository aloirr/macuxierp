#!/usr/bin/env node
/**
 * T-0165 (engenheiro-apps): prints REAIS das telas 1 a 7 da simulação aprovada ("T65 aprovado"), em 1366 e 390 px: Plataforma > Usuários
 * (lista do Master, Editar com e-mail trocado, Novo, confirmação do envio, aviso "Senha temporária enviada", visão do Analista) e Perfis
 * (lista do Master e janela da matriz do Analista). Telas reais (next dev) contra a API real (banco efêmero, dados fictícios, Master, dois
 * Administradores e três Analistas). Autônomo; confere que não há rolagem horizontal. Sai 1 se algo falhar.
 * Uso: node apps/web/e2e/prints-t0165.mjs --base http://localhost:3165 --dados <json da API> --saida <pasta>
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const argumento = (n, p) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : p; };
const BASE = argumento('base', 'http://localhost:3165');
const SAIDA = argumento('saida', 'apps/web/prints/T-0165');
const dados = JSON.parse(readFileSync(argumento('dados', ''), 'utf8'));
mkdirSync(SAIDA, { recursive: true });
const { ana, bruno, carla, daniel } = dados.equipe;
const SENHA = dados.master.senha;
const falhas = [];

const navegador = await chromium.launch({ channel: 'chromium', args: ['--lang=pt-BR'] });
const semIndicador = (p) => p.addStyleTag({ content: 'nextjs-portal, [data-nextjs-toast], #__next-build-watcher { display: none !important; }' });

async function sessao(largura, email) {
  const ctx = await navegador.newContext({ viewport: { width: largura, height: largura < 800 ? 844 : 800 }, deviceScaleFactor: 2, locale: 'pt-BR', timezoneId: 'America/Manaus' });
  const p = await ctx.newPage();
  p.setDefaultTimeout(90_000);
  await p.goto(`${BASE}/`);
  await p.waitForLoadState('networkidle').catch(() => undefined);
  await p.locator('form input[name="email"]').fill(email);
  await p.getByLabel('Senha', { exact: true }).fill(SENHA);
  await p.getByRole('button', { name: 'Entrar', exact: true }).click();
  await p.waitForURL((u) => new URL(u).pathname.startsWith('/plataforma'));
  return p;
}
const abrir = async (p, caminho) => {
  await p.goto(`${BASE}${caminho}`, { waitUntil: 'networkidle' });
  await semIndicador(p);
};
async function foto(p, nome, largura) {
  await p.waitForTimeout(400);
  const rolagem = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (rolagem > 0) falhas.push(`${nome}-${largura}: rolagem horizontal de ${rolagem}px`);
  await p.screenshot({ path: `${SAIDA}/${nome}-${largura}.png`, fullPage: true });
  console.error(`[print] ${nome}-${largura}`);
}
async function abrirAcoes(p, nome) {
  await p.getByRole('button', { name: `Ações de ${nome}` }).first().click();
  await p.getByRole('menu').waitFor();
}

for (const largura of [1366, 390]) {
  const master = await sessao(largura, dados.master.email);
  const admin = await sessao(largura, ana.email);
  const analista = await sessao(largura, bruno.email);

  // 1: lista do Master, "Ações ▾" aberto numa linha
  await abrir(master, '/plataforma/acesso');
  await abrirAcoes(master, carla.nome);
  await foto(master, '1-lista-administrador', largura);

  // 2: Editar com o e-mail trocado ("Sua senha" aparece)
  await abrir(admin, `/plataforma/acesso?editar=${carla.id}`);
  await admin.getByRole('dialog').waitFor();
  await admin.getByLabel('E-mail').fill('carla.dias@novodominio.com.br');
  await admin.getByLabel('Sua senha').fill(SENHA);
  await foto(admin, '2-editar-email-alterado', largura);

  // 3: "+ Novo", sem Master no seletor
  await abrir(admin, '/plataforma/acesso?novo=1');
  await admin.getByRole('dialog').waitFor();
  await admin.getByLabel('Nome').fill('Fernanda Melo');
  await admin.getByLabel('E-mail').fill('fernanda.melo@exemplo.com.br');
  const opcoes = await admin.getByLabel('Perfil').locator('option').allTextContents();
  if (opcoes.join('|') !== 'Selecione|Administrador|Analista') falhas.push(`seletor de perfil: ${opcoes.join('|')}`);
  await foto(admin, '3-novo-perfil-aberto', largura);

  // 4a: confirmação do envio (e-mail mascarado); 4b: o aviso. O limite é de 1 envio por minuto por conta: cada largura usa uma conta.
  const alvo = largura === 1366 ? carla : daniel;
  await abrir(admin, '/plataforma/acesso');
  await abrirAcoes(admin, alvo.nome);
  await admin.getByRole('menuitem', { name: 'Enviar senha temporária' }).click();
  await admin.getByRole('dialog').waitFor();
  if (!(await admin.getByRole('dialog').textContent())?.includes(`${alvo.email[0]}***@exemplo.com.br`)) falhas.push('e-mail mascarado ausente na confirmação');
  await foto(admin, '4a-confirmar-envio', largura);
  await admin.getByRole('dialog').getByRole('button', { name: 'Enviar', exact: true }).click();
  await admin.getByText('Senha temporária enviada.').waitFor().catch(() => falhas.push('aviso "Senha temporária enviada" não apareceu'));
  await foto(admin, '4b-senha-enviada', largura);

  // 5: visão do Analista (sem "+ Novo" e sem ações)
  await abrir(analista, '/plataforma/acesso');
  if ((await analista.getByRole('button').filter({ hasText: /Editar|Ações/ }).count()) > 0 || (await analista.getByText('+ Novo').count()) > 0) falhas.push('Analista vê ações');
  await foto(analista, '5-lista-analista', largura);

  // 6 e 7: Perfis (só o Master)
  await abrir(master, '/plataforma/perfis');
  await foto(master, '6-perfis-lista-master', largura);
  await abrir(master, '/plataforma/perfis?editar=consulta_equipe');
  await master.getByRole('dialog').waitFor();
  await foto(master, '7-perfis-editar-analista', largura);
  await abrir(admin, '/plataforma/perfis');
  if (new URL(admin.url()).pathname !== '/plataforma/acesso') falhas.push('Administrador abriu Perfis');

  for (const p of [master, admin, analista]) await p.context().close();
}
await navegador.close();
if (falhas.length) {
  console.error(`FALHAS:\n${falhas.join('\n')}`);
  process.exit(1);
}
console.error('[print] ok');
