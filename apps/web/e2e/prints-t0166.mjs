#!/usr/bin/env node
/**
 * T-0166 (fase 1, lotes a e b): prints da tela única Plataforma › Integração (dois blocos, janela Entidades, Testar conexão) em 1366 e 390 px. Telas reais (next dev) contra a API real de `tests/e2e/api-portal-integracao.ts`
 * (banco efêmero, dados fictícios). Os lotes de entrada são gravados direto no banco efêmero. Autônomo.
 * Uso: com o pg-local de pé, `source tests/e2e/apoio-e2e.sh; rodar_roteiro_dev tests/e2e/api-portal-integracao.ts apps/web/e2e/prints-t0166.mjs 3201 3101 <saida>`.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const argumento = (n, p) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : p; };
const BASE = argumento('base', 'http://localhost:3101');
const SAIDA = argumento('saida', 'apps/web/prints/T-0166');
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
await p.getByRole('link', { name: 'Gerenciar em Integração' }).waitFor();
// lotes fictícios da entrada
const lote = (ent, min, rec, err, erros = []) => noBanco(
  `INSERT INTO cadastros.entrada_lote (tenant_id, credencial_id, conector_id, entidade, idempotency_key, hash_corpo, corpo, recebidos, com_erro, estado, concluido_em, created_at, erros, contagens)
   SELECT tenant_id, id, conector_id, $2::cadastros.entrada_entidade, $3, repeat('a', 64), NULL, $4, $5, $6, now() - make_interval(mins => $1), now() - make_interval(mins => $1), $8::jsonb, jsonb_build_object('erros_total', $9::int)
   FROM cadastros.entrada_credencial WHERE tenant_id = $7 AND substituida_em IS NULL AND revogada_em IS NULL`,
  [min, ent, randomBytes(8).toString('hex'), rec, err, err ? 'concluido_com_erros' : 'concluido', dados.empresa.id, JSON.stringify(erros), erros.length]);
await noBanco(`UPDATE cadastros.entrada_credencial SET nome = 'Loja Matriz', ultimo_uso_em = now() - interval '3 minutes' WHERE tenant_id = $1 AND revogada_em IS NULL`, [dados.empresa.id]);
await lote('produto', 90, 120, 0);
await lote('produto', 30, 50, 3, [{ indice: 4, external_id: 'SKU-0007', campo: 'ncm', codigo: 'ncm_invalido' }, { indice: 9, external_id: '12345678000199', campo: 'unidade', codigo: 'unidade_obrigatoria' }, { indice: 17, external_id: 'SKU-0031', campo: 'preco_centavos', codigo: 'preco_negativo' }]);
await lote('cliente', 20, 40, 2);

// chave do FDV
await p.goto(`${BASE}/plataforma/integracoes?empresa=${dados.empresa.id}`, { waitUntil: 'networkidle' });
const form = p.getByRole('form', { name: 'Chave do Macuxi FDV' });
if (await form.count()) {
  await form.getByLabel('Código').fill('erp-prints');
  await form.getByLabel('Chave', { exact: true }).fill(CHAVE);
  await p.getByRole('button', { name: 'Salvar chave' }).click();
  await p.getByRole('button', { name: 'Trocar chave' }).first().waitFor();
}

// FDV: um lote fictício concluído com 1 erro em Produtos (selo "Com erro") e Produtos e Clientes ligados pela própria tela
await noBanco(
  `INSERT INTO integracao_fdv.lote_envio (tenant_id, entidade, credencial_id, modo, chave_idempotencia, estado, contagens, hub_lote_id, enviado_em, concluido_em)
   SELECT tenant_id, 'produto', id, 'delta', $2, 'concluido_com_erros', '{"registros": 1284, "hub": {"recebidas": 1284, "com_erro": 5}}', gen_random_uuid(), now() - interval '5 minutes', now() - interval '5 minutes'
   FROM integracao_fdv.credencial WHERE tenant_id = $1 LIMIT 1`,
  [dados.empresa.id, randomBytes(32).toString('hex')]);
await noBanco(
  `INSERT INTO integracao_fdv.lote_erro (tenant_id, lote_envio_id, indice, origem, entidade, registro_external_id, codigo, campo)
   SELECT tenant_id, id, 0, 'hub', 'produto', 'SKU-0007', 'campo_invalido', 'nome' FROM integracao_fdv.lote_envio WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1`,
  [dados.empresa.id]);
await p.goto(`${BASE}/plataforma/integracoes?empresa=${dados.empresa.id}`, { waitUntil: 'networkidle' });
for (const nome of ['Produtos', 'Clientes']) {
  await p.getByRole('button', { name: 'Entidades' }).last().click();
  await p.getByRole('dialog').waitFor();
  const l = p.getByRole('row').filter({ hasText: new RegExp(`^\\s*${nome}`) }).first();
  await l.getByRole('button', { name: /^Ações/ }).click();
  await p.getByText('Ligar', { exact: true }).first().click();
  await p.getByRole('button', { name: 'Ligar', exact: true }).click();
  await p.getByText('Cadastro ligado.').waitFor();
  await p.keyboard.press('Escape');
  await p.waitForTimeout(500);
}
// a prévia do Zerar pedidos vem do módulo de pedido, que a API do roteiro não tem: resposta fictícia, só contagens
await p.route('**/pedidos/zerar/previa', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, previa: { empresa_id: dados.empresa.id, simulado: true, apagados: [{ tabela: 'pedido', quantidade: 7 }], apagados_fdv: 4, mantidos: [{ motivo: 'nota', quantidade: 3 }, { motivo: 'titulo', quantidade: 1 }] } }) }));
const TELA = `${BASE}/plataforma/integracoes?empresa=${dados.empresa.id}`;
for (const [w, h] of [[1366, 800], [390, 844]]) {
  await p.setViewportSize({ width: w, height: h });
  await p.goto(TELA, { waitUntil: 'networkidle' });
  await semIndicador(p);
  await p.getByRole('heading', { name: 'ERP → Macuxi FDV' }).or(p.getByText('Macuxi FDV').first()).first().waitFor();
  await p.screenshot({ path: `${SAIDA}/integracao-${w}.png`, fullPage: true });
  // Testar conexão do bloco do FDV: o sinal só vem com o worker; sem ele a mensagem é o "Falhou" (o roteiro só prova que o resultado aparece no bloco)
  await p.getByRole('button', { name: 'Testar conexão' }).last().click();
  await p.getByText(/Falhou:|Conexão funcionando/).first().waitFor({ timeout: 60_000 });
  await p.screenshot({ path: `${SAIDA}/teste-conexao-${w}.png`, fullPage: true });
  // Entidades da entrada
  await p.goto(TELA, { waitUntil: 'networkidle' });
  await semIndicador(p);
  await p.getByRole('button', { name: 'Entidades' }).first().click();
  await p.getByRole('dialog').waitFor();
  await p.screenshot({ path: `${SAIDA}/entidades-entrada-${w}.png` });
  await p.keyboard.press('Escape');
  // Entidades do FDV, com o menu Ações aberto
  await p.getByRole('button', { name: 'Entidades' }).last().click();
  await p.getByRole('dialog').waitFor();
  await p.screenshot({ path: `${SAIDA}/entidades-fdv-${w}.png` });
  const linha = p.getByRole('row').filter({ hasText: /^\s*Produtos/ }).first();
  await linha.getByRole('button', { name: /^Ações/ }).click();
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${SAIDA}/entidades-fdv-acoes-${w}.png` });
  await p.keyboard.press('Escape');
  // Zerar limpo (padrão de confirmação destrutiva), Revogar do FDV e Editar integração
  await linha.getByRole('button', { name: /^Ações/ }).click();
  await p.getByText('Zerar', { exact: true }).first().click();
  await p.getByRole('dialog').getByText(/^Apaga /).waitFor();
  await p.getByRole('dialog').getByLabel(/Digite/).fill('ZERAR').catch(() => undefined);
  await p.screenshot({ path: `${SAIDA}/zerar-${w}.png` });
  await p.getByRole('button', { name: 'Cancelar' }).click();
  await p.getByRole('button', { name: 'Fechar', exact: true }).last().click();
  await p.getByRole('button', { name: 'Zerar pedidos…' }).click();
  await p.getByRole('dialog').getByText(/^Apaga |^Não há pedidos/).waitFor();
  await p.screenshot({ path: `${SAIDA}/zerar-pedidos-${w}.png` });
  await p.getByRole('dialog').getByRole('button', { name: /Cancelar|Fechar/ }).first().click();
  await p.getByRole('button', { name: 'Revogar', exact: true }).last().click();
  await p.getByRole('dialog').waitFor();
  await p.screenshot({ path: `${SAIDA}/revogar-fdv-${w}.png` });
  await p.getByRole('button', { name: 'Cancelar' }).click();
  await p.getByRole('button', { name: 'Editar', exact: true }).last().click();
  await p.getByRole('dialog').waitFor();
  await p.screenshot({ path: `${SAIDA}/editar-integracao-${w}.png` });
  await p.keyboard.press('Escape');
}
await navegador.close();
console.log('prints ok');
