/**
 * T-0158: massa dos prints e do e2e das telas do pedido com o ajuste do cabeçalho (API de produção, `montarModulos` com os
 * adaptadores SQL, banco efêmero do Postgres local). Par do `prints-t0158.mjs`; uso: `bash tests/e2e/rodar-prints.sh t0158 <pasta>`.
 *
 * Massa (fictícia; senha só deste banco efêmero), empresa loja-a "Comercial Rio Negro Ltda" (cadastros, pedido e faturamento):
 * - filial "Matriz Manaus"; vendedor "Vendedor Rio Negro" (código V01); cliente "Mercado Sol Ltda" (código C000123);
 * - produtos P001 "Refrigerante 2L" e P002 "Agua mineral 12x500ml"; tabela "Tabela Varejo" (padrão) com 48,00 e 125,00;
 * - condições "30 dias" (Financ. +2%, `ajuste_pct_bp` 200) e "A vista" (sem ajuste);
 * - pedidos manuais: (1) o exemplo da tarefa, 10 × P001 + 4 × P002 no "30 dias" com desconto 5% = 949,62 (Financ. +19,60);
 *   (2) os mesmos itens com acréscimo R$ 20,00 = 1.019,60; (3) 3 × P001 "A vista" = 144,00.
 * O JSON de pronto leva os ids e os valores esperados (da regra, não da API) para o roteiro conferir a tela.
 */
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { clienteValido, filialValida, produtoValido } from '../../modules/cadastros/api/fixtures-teste';
import { gerarHashSenha } from '../../apps/api/src/auth/senha';
import { montarApiPg } from '../apoio/api-pg';
import { argumento as arg } from './apoio-e2e.mjs';

const PORTA = Number(arg('porta', '3203'));
const PRONTO = arg('pronto', '');

const api = await montarApiPg({ A: ['cadastros', 'pedido', 'faturamento'] });
const EMPRESA = { slug: 'loja-a', nome: 'Comercial Rio Negro Ltda' };
await api.b.admin.query('UPDATE plataforma.tenant SET slug = $2, nome = $3 WHERE id = $1', [api.t.A, EMPRESA.slug, EMPRESA.nome]);

async function criar(url: string, corpo: object, metodo: 'POST' | 'PUT' = 'POST'): Promise<string> {
  const r = await api.app.inject({ method: metodo, url, headers: { ...api.auth('A'), 'idempotency-key': randomUUID() }, payload: corpo });
  if (r.statusCode >= 300) throw new Error(`${url}: ${r.statusCode} ${r.body}`);
  return (r.json() as { id?: string }).id ?? '';
}

const filial = await criar('/v1/cadastros/filiais', filialValida({ razao_social: 'Matriz Manaus Ltda', nome_fantasia: 'Matriz Manaus', padrao: true, emissora: true }));
const vendedor = await criar('/v1/core/usuarios', { nome: 'Vendedor Rio Negro', perfil: 'vendedor', acessa_sistema: false, filial_ids: [filial], external_id: 'V01' });
const cliente = await criar('/v1/cadastros/clientes', clienteValido(filial, { razao_social: 'Mercado Sol Ltda', external_id: 'C000123', vendedor_id: vendedor }));
const p1 = await criar('/v1/cadastros/produtos', produtoValido({ codigo: 'P001', descricao: 'Refrigerante 2L', cest: '0300700' }));
const p2 = await criar('/v1/cadastros/produtos', produtoValido({ codigo: 'P002', descricao: 'Agua mineral 12x500ml', cest: '0300700' }));
const tabela = await criar('/v1/cadastros/tabelas-preco', { nome: 'Tabela Varejo', vigencia_inicio: '2026-01-01', padrao: true });
await criar(`/v1/cadastros/tabelas-preco/${tabela}/itens`, {
  itens: [
    { filial_id: filial, produto_id: p1, preco_centavos: 4800, desconto_maximo_bp: 1000 },
    { filial_id: filial, produto_id: p2, preco_centavos: 12_500, desconto_maximo_bp: 1000 },
  ],
}, 'PUT');
const cond30 = await criar('/v1/cadastros/condicoes-pagamento', { codigo: '30', descricao: '30 dias', forma_tpag: '15', prazos_dias: [30], prazo_medio_dias: 30, ajuste_pct_bp: 200 });
const condVista = await criar('/v1/cadastros/condicoes-pagamento', { codigo: 'AV', descricao: 'A vista', forma_tpag: '01', prazos_dias: [0], prazo_medio_dias: 0 });

const base = { filial_id: filial, cliente_id: cliente, vendedor_id: vendedor, tabela_preco_id: tabela };
const itens = [{ produto_id: p1, quantidade: 100_000 }, { produto_id: p2, quantidade: 40_000 }];
const exemplo = await criar('/v1/pedido/pedidos', { ...base, condicao_pagamento_id: cond30, itens, desconto_pct_bp: 500 });
const comAcrescimo = await criar('/v1/pedido/pedidos', { ...base, condicao_pagamento_id: cond30, itens, acrescimo_valor_centavos: 2000 });
const aVista = await criar('/v1/pedido/pedidos', { ...base, condicao_pagamento_id: condVista, itens: [{ produto_id: p1, quantidade: 30_000 }] });

const senha = `e2e-${randomUUID()}`;
await api.b.admin.query('INSERT INTO plataforma.usuario (tenant_id, email, nome, senha_hash, perfil, filial_ids) VALUES ($1, $2, $3, $4, $5, $6)', [
  api.t.A, 'adm@loja-a.invalid', 'Administração A', await gerarHashSenha(senha), 'administrador', [filial],
]);

await api.app.listen({ port: PORTA, host: '127.0.0.1' });
const pronto = {
  url: `http://127.0.0.1:${PORTA}`,
  senha,
  empresas: { A: EMPRESA },
  usuarios: [{ empresa: EMPRESA.slug, email: 'adm@loja-a.invalid', perfil: 'administrador' }],
  t0158: {
    filial, cliente, tabela, cond30, condVista, produtos: { p1, p2 },
    // Valores da regra (RN-PED-10), escritos aqui: 48,00 × 1,02 = 48,96; 125,00 × 1,02 = 127,50; 999,60 − 5% (49,98) = 949,62.
    pedidos: [
      { id: exemplo, total: '949,62', tabela: '980,00', financeiro: '19,60', desconto: '49,98', acrescimo: '0,00' },
      { id: comAcrescimo, total: '1.019,60', tabela: '980,00', financeiro: '19,60', desconto: '0,00', acrescimo: '20,00' },
      { id: aVista, total: '144,00', tabela: '144,00', financeiro: '0,00', desconto: '0,00', acrescimo: '0,00' },
    ],
  },
};
if (PRONTO) writeFileSync(PRONTO, JSON.stringify(pronto));
console.error(`[api-prints-t0158] ouvindo em ${pronto.url} (banco ${api.b.nome})`);

for (const sinal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sinal, () => {
    void api
      .fechar()
      .then(() => console.error('[api-prints-t0158] banco efêmero apagado'))
      .finally(() => process.exit(0));
  });
}
