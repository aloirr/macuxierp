#!/usr/bin/env node
/**
 * T-0159 A2 (correção): print da tabela de itens do pedido novo com o "Ações ▾" aberto, em 1366 e 390 px (cabeçalho AÇÕES visível, coluna dentro da largura).
 * Uso: com o pg-local de pé, `source tests/e2e/apoio-e2e.sh; rodar_roteiro_dev tests/e2e/api-prints-t0158.ts apps/web/e2e/prints-t0159-a2-pedido.mjs 3203 3103 <saida>`.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const argumento = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const BASE = argumento('base', 'http://localhost:3103');
const SAIDA = argumento('saida', 'apps/web/prints/T-0159-A2');
const dados = JSON.parse(readFileSync(argumento('dados', ''), 'utf8'));
async function entrar(p, base, u) {
  await p.goto(`${base}/login`);
  await p.waitForLoadState('networkidle').catch(() => undefined);
  await p.getByLabel('E-mail').fill(u.email);
  await p.getByLabel('Senha', { exact: true }).fill(u.senha);
  await p.getByRole('button', { name: 'Entrar' }).click();
}
mkdirSync(SAIDA, { recursive: true });
const ADM = { ...dados.usuarios[0], senha: dados.senha };
const pronta = (p) => p.waitForLoadState('networkidle').catch(() => undefined);
const nav = await chromium.launch({ channel: 'chromium', args: ['--lang=pt-BR'] });
for (const [w, h] of [[1366, 768], [390, 844]]) {
  const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Manaus' });
  const p = await ctx.newPage();
  p.setDefaultTimeout(90_000);
  await entrar(p, BASE, ADM);
  await p.waitForURL((u) => !new URL(u).pathname.startsWith('/login'));
  if (new URL(p.url()).pathname.startsWith('/filial')) {
    await p.getByRole('radio').first().waitFor();
    await p.getByLabel(/Matriz Manaus/).check();
    await p.getByRole('button', { name: /Continuar|Entrar|Selecionar/ }).click();
    await p.waitForURL((u) => !new URL(u).pathname.startsWith('/filial'));
  }
  await pronta(p);
  await p.waitForTimeout(1500);
  for (let i = 0; i < 4; i++) { await p.goto(`${BASE}/pedido/pedidos/novo`); await pronta(p); if (new URL(p.url()).pathname === '/pedido/pedidos/novo') break; await p.waitForTimeout(1500); }
  await p.getByRole('combobox', { name: 'Cliente', exact: true }).waitFor();
  const c = p.getByRole('combobox', { name: 'Produto do item 1', exact: true });
  await c.click(); await c.fill('P001');
  await p.getByRole('listbox', { name: 'Sugestões: Produto do item 1' }).getByRole('option', { name: /P001/ }).first().click();
  await p.getByLabel('Quantidade do item 1', { exact: true }).fill('10');
  await p.getByRole('button', { name: /^Ações de item 1/ }).click();
  await p.getByRole('menuitem', { name: 'Remover item' }).waitFor();
  const cab = w > 640 ? await p.getByRole('columnheader', { name: 'Ações' }).boundingBox() : null;
  const tab = await p.locator('.cartao-itens').boundingBox();
  const bt = await p.getByRole('button', { name: /^Ações de item 1/ }).boundingBox();
  console.log(w, 'cabeçalho', JSON.stringify(cab), 'cartão', JSON.stringify(tab), 'botão', JSON.stringify(bt));
  await p.locator('.cartao-itens').scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${SAIDA}/pedido-item-acoes-aberto-${w}.png` });
  await ctx.close();
}
await nav.close();
