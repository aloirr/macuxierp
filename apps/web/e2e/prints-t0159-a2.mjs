#!/usr/bin/env node
/**
 * T-0159 A2: prints do "Ações ▾" no log do portal (base: T-0161). Antes: prints da aba Integrações da empresa (bloco "Chave da API e status" e "Cadastros" da entrada, janela "Visualizar log") e do
 * bloco da chave em Integrações FDV, em 1366 e 390 px. Telas reais (next dev) contra a API real de `tests/e2e/api-portal-integracao.ts`
 * (banco efêmero, dados fictícios). Os lotes de entrada são gravados direto no banco efêmero. Autônomo.
 * Uso: com o pg-local de pé, `source tests/e2e/apoio-e2e.sh; rodar_roteiro_dev tests/e2e/api-portal-integracao.ts apps/web/e2e/prints-t0161.mjs 3201 3101 <saida>`.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const argumento = (n, p) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : p; };
const BASE = argumento('base', 'http://localhost:3101');
const SAIDA = argumento('saida', 'apps/web/prints/T-0159-A2');
const dados = JSON.parse(readFileSync(argumento('dados', ''), 'utf8'));
mkdirSync(SAIDA, { recursive: true });
const SENHA_NOVA = `Nova-${randomBytes(12).toString('base64url')}-9`;
const CHAVE = `mxc_${randomBytes(32).toString('base64url')}`;

/** SQL no banco efêmero pelo `psql` (sem ler arquivo de outro pacote); os valores são só os fictícios deste roteiro e entram como literais. */
async function noBanco(sql, params = []) {
  const literal = (v) => (typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
  const texto = params.reduceRight((t, v, i) => t.replaceAll(`$${i + 1}`, () => literal(v)), sql);
  execFileSync('psql', ['-q', '-v', 'ON_ERROR_STOP=1', '-h', process.env.MACUXI_PG_HOST ?? '127.0.0.1', '-p', String(process.env.MACUXI_PG_PORTA ?? 5432), '-U', process.env.MACUXI_PG_ADMIN_USUARIO ?? 'postgres', '-d', dados.banco, '-c', texto], { env: { ...process.env, PGPASSWORD: process.env.MACUXI_PG_ADMIN_SENHA ?? '' }, stdio: ['ignore', 'ignore', 'inherit'] });
  return [];
}
const semIndicador = (p) => p.addStyleTag({ content: 'nextjs-portal, [data-nextjs-toast], #__next-build-watcher { display: none !important; }' });
const navegador = await chromium.launch({ channel: 'chromium', args: ['--lang=pt-BR'] });
const ctx = await navegador.newContext({ viewport: { width: 1366, height: 800 }, locale: 'pt-BR', timezoneId: 'America/Manaus' });
const p = await ctx.newPage();
p.setDefaultTimeout(90_000);
const EMP = `/plataforma/empresas/${dados.empresa.id}`;

await p.goto(`${BASE}/login`);
await p.waitForLoadState('networkidle').catch(() => undefined);
await p.getByLabel('E-mail').fill(dados.superadmin.email);
await p.getByLabel('Senha', { exact: true }).fill(dados.superadmin.senha);
await p.getByRole('button', { name: 'Entrar' }).click();
await p.getByRole('heading', { level: 1, name: 'Defina uma senha nova' }).waitFor();
const definir = p.getByRole('button', { name: 'Definir senha' });
for (let i = 0; i < 20; i++) {
  await p.getByLabel('Senha provisória atual').fill(dados.superadmin.senha);
  await p.getByLabel('Senha nova', { exact: true }).fill(SENHA_NOVA);
  await p.getByLabel('Confirme a senha nova').fill(SENHA_NOVA);
  if (await definir.isEnabled()) break;
  await p.waitForTimeout(500);
}
await definir.click();
await p.waitForURL((u) => new URL(u).pathname === '/plataforma');

// chave de entrada: a API do e2e não tem o pepper, então a credencial fictícia entra direto no banco efêmero (HMAC aleatório)
await noBanco(
  `INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo) VALUES ($1, 'cliente-prints', decode($2, 'hex'), 'AbCd1234')`,
  [dados.empresa.id, randomBytes(32).toString('hex')]);
await p.goto(`${BASE}${EMP}?aba=integracao`, { waitUntil: 'networkidle' });
await p.getByRole('button', { name: 'Trocar chave' }).waitFor();
// lotes fictícios da entrada
const lote = (ent, min, rec, err, erros = []) => noBanco(
  `INSERT INTO cadastros.entrada_lote (tenant_id, credencial_id, conector_id, entidade, idempotency_key, hash_corpo, corpo, recebidos, com_erro, estado, concluido_em, created_at, erros, contagens)
   SELECT tenant_id, id, conector_id, $2::cadastros.entrada_entidade, $3, repeat('a', 64), NULL, $4, $5, $6, now() - make_interval(mins => $1), now() - make_interval(mins => $1), $8::jsonb, jsonb_build_object('erros_total', $9::int)
   FROM cadastros.entrada_credencial WHERE tenant_id = $7 AND substituida_em IS NULL AND revogada_em IS NULL`,
  [min, ent, randomBytes(8).toString('hex'), rec, err, err ? 'concluido_com_erros' : 'concluido', dados.empresa.id, JSON.stringify(erros), erros.length]);
await lote('produto', 90, 120, 0);
await lote('produto', 30, 50, 3, [{ indice: 4, external_id: 'SKU-0007', campo: 'ncm', codigo: 'ncm_invalido' }, { indice: 9, external_id: '12345678000199', campo: 'unidade', codigo: 'unidade_obrigatoria' }, { indice: 17, external_id: 'SKU-0031', campo: 'preco_centavos', codigo: 'preco_negativo' }]);
await lote('cliente', 20, 40, 2);

// chave do FDV
await p.goto(`${BASE}/plataforma/integracoes/fdv?empresa=${dados.empresa.id}`, { waitUntil: 'networkidle' });
const form = p.getByRole('form', { name: 'Chave do Macuxi FDV' });
if (await form.count()) {
  await form.getByLabel('Código').fill('erp-prints');
  await form.getByLabel('Chave', { exact: true }).fill(CHAVE);
  await p.getByRole('button', { name: 'Salvar chave' }).click();
  await p.getByRole('button', { name: 'Trocar chave' }).waitFor();
}

const SO = (process.env.LARGURAS ?? '1366,390').split(',').map(Number);
for (const [w, h] of [[1366, 800], [390, 844]].filter(([x]) => SO.includes(x))) {
  await p.setViewportSize({ width: w, height: h });
  await p.goto(`${BASE}${EMP}?aba=integracao`, { waitUntil: 'networkidle' });
  await semIndicador(p);
  await p.getByRole('heading', { name: 'Cadastros' }).waitFor();
  const linha = p.getByRole('row').filter({ hasText: /^\s*Produtos/ }).first();
  await linha.scrollIntoViewIfNeeded();
  // celular: a tabela de cadastros rola na horizontal (Cadastro fixo à esquerda); rola até o fim, espera a rolagem assentar e clica pelo mouse (o clique do Playwright rola a tabela e o menu fecha com a rolagem)
  await linha.evaluate((el) => { const c = el.closest('.tabela-rolavel'); if (c) c.scrollLeft = c.scrollWidth; });
  await p.waitForTimeout(800);
  const gat = await linha.getByRole('button', { name: /^Ações/ }).boundingBox();
  await p.mouse.click(gat.x + gat.width / 2, gat.y + gat.height / 2);
  await p.getByText('Visualizar log', { exact: true }).first().click({ timeout: 5000 });
  await p.getByRole('dialog').waitFor();
  // "Ações ▾" do lote com erro, aberto
  const alto = await p.evaluate(() => document.documentElement.scrollHeight); // o menu fecha com o redimensionamento do fullPage: a janela cresce antes do clique
  await p.setViewportSize({ width: w, height: Math.min(Math.max(alto + 160, 700), 2400) });
  await p.waitForTimeout(400);
  const gatilho = p.getByRole('dialog').getByRole('button', { name: /^Ações de lote/ }).first();
  await gatilho.click();
  await p.getByRole('menuitem', { name: 'Ver erros' }).waitFor();
  await p.screenshot({ path: `${SAIDA}/portal-log-acoes-aberto-${w}.png` });
}
await navegador.close();
console.log('prints ok');
