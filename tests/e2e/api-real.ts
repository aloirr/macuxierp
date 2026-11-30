/**
 * T-0008, parte 2: sobe a API de produção (`montarModulos` com os adaptadores SQL do main.ts, `tests/apoio/api-pg.ts`)
 * num banco efêmero do Postgres local, com DOIS tenants, para o e2e do shell (`tests/e2e/bko-cadastro.mjs`) rodar contra
 * a API real (`MACUXIERP_API_URL`). Fora do vitest. Uso, com o `pg-local.sh` de pé:
 *   node node_modules/.pnpm/vite-node@<versão>/node_modules/vite-node/vite-node.mjs tests/e2e/api-real.ts -- --porta 3200 --pronto <arquivo>
 * Grava `<arquivo>` (JSON com as credenciais fictícias de teste) quando está ouvindo; no SIGTERM fecha e apaga o banco.
 *
 * Massa (fictícia, sem pessoa real; senhas só deste banco efêmero):
 * - loja-a "Comercial Rio Negro Ltda": cadastros, pedido e faturamento; filiais "Matriz Manaus" e "Filial Parintins";
 *   administrador nas duas filiais e vendedor só na Matriz;
 * - loja-b "Distribuidora Monte Roraima Ltda": só cadastros; filial "Loja Boa Vista"; administrador;
 * - estoque (T-0123): em A, o produto "Refrigerante 2L" com saldo 1.250 UN na Matriz Manaus (entrada pela API); B sem saldo;
 * - equipe e carteira (T-0123, lote B): em A, o vendedor "V01 Vendedor Rio Negro" (Matriz) com o cliente "Mercado Sol Ltda" na carteira;
 * - hierarquia (T-0151, ADR 0025): em A, os usuários sem acesso "Gerente Norte" (gerente), "Supervisor Centro" (supervisor do
 *   gerente), "Vendedor Rio Negro" e "Vendedora Centro" (vendedores do supervisor); o V01 e o V03 do cadastro levam o usuario_id
 *   deles, e a V03 tem o cliente "Padaria Lua Ltda" (origem do "Transferir carteira" da lista de usuários). Sem a rota do cadastro de
 *   vendedores (fim da Equipe e carteira), os vendedores ficam só como usuários e os clientes sem vendedor.
 * - base grande (T-0150): em A, mais 260 produtos P0001..P0260 e a tabela "PA1" com 4 itens de produtos fora dos 200 primeiros
 *   da lista (um deles inativado), mais o saldo de 40 UN de um deles na Matriz (2 saldos em A).
 * O JSON de pronto leva `precos` (tabela, itens e produtos) para o roteiro conferir a tela contra a API.
 */
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { clienteValido, filialValida, produtoValido } from '../../modules/cadastros/api/fixtures-teste';
import { gerarHashSenha } from '../../apps/api/src/auth/senha';
import { montarApiPg } from '../apoio/api-pg';
import { argumento as arg } from './apoio-e2e.mjs';

const PORTA = Number(arg('porta', '3200'));
const PRONTO = arg('pronto', '');

const api = await montarApiPg({ A: ['cadastros', 'pedido', 'faturamento'], B: ['cadastros'] });
const EMPRESAS = { A: { slug: 'loja-a', nome: 'Comercial Rio Negro Ltda' }, B: { slug: 'loja-b', nome: 'Distribuidora Monte Roraima Ltda' } } as const;
for (const k of ['A', 'B'] as const) await api.b.admin.query('UPDATE plataforma.tenant SET slug = $2, nome = $3 WHERE id = $1', [api.t[k], EMPRESAS[k].slug, EMPRESAS[k].nome]);

async function filial(k: 'A' | 'B', nome: string, cnpj: string, padrao: boolean): Promise<string> {
  const r = await api.chamar(k, 'POST', '/v1/cadastros/filiais', filialValida({ cnpj, razao_social: `${nome} Ltda`, nome_fantasia: nome, padrao, emissora: padrao }));
  if (r.statusCode !== 201) throw new Error(`filial ${nome}: ${r.statusCode} ${r.body}`);
  return r.json().id as string;
}
const fA1 = await filial('A', 'Matriz Manaus', '11222333000181', true);
const fA2 = await filial('A', 'Filial Parintins', '11444777000161', false);
const fB1 = await filial('B', 'Loja Boa Vista', '11222333000181', true);

// Estoque (T-0123, lote A): um saldo em A para a lista do BKO mostrar filial e produto pelo nome; quantidade × 10^4 (Qtd4).
const prod = await api.chamar('A', 'POST', '/v1/cadastros/produtos', produtoValido({ cest: '0300700' }));
if (prod.statusCode !== 201) throw new Error(`produto: ${prod.statusCode} ${prod.body}`);
const mov = await api.chamar('A', 'POST', '/v1/cadastros/estoque/movimentos', { filial_id: fA1, produto_id: prod.json().id, tipo: 'entrada', quantidade: 1250_0000, motivo: 'Saldo inicial e2e' });
if (mov.statusCode !== 201) throw new Error(`movimento de estoque: ${mov.statusCode} ${mov.body}`);

// Hierarquia (T-0151): gerente → supervisor → vendedores, todos usuários sem acesso (RN-CORE-46), pela API do core.
async function usuarioSemAcesso(nome: string, perfil: string, superior_id: string | null): Promise<string> {
  const r = await api.chamar('A', 'POST', '/v1/core/usuarios', { nome, perfil, acessa_sistema: false, filial_ids: [fA1], superior_id });
  if (r.statusCode !== 201) throw new Error(`usuário ${nome}: ${r.statusCode} ${r.body}`);
  return r.json().id as string;
}
const gerente = await usuarioSemAcesso('Gerente Norte', 'gerente', null);
const supervisor = await usuarioSemAcesso('Supervisor Centro', 'supervisor', gerente);
const uRioNegro = await usuarioSemAcesso('Vendedor Rio Negro', 'vendedor', supervisor);
const uCentro = await usuarioSemAcesso('Vendedora Centro', 'vendedor', supervisor);

// Equipe e carteira (T-0123, lote B): a carteira de origem precisa de um cliente para a transferência pela tela (D7). O vendedor do
// cadastro leva o usuario_id (ADR 0025). Sem a rota (404 genérico, fim da Equipe e carteira), o cliente fica sem vendedor.
async function vendedor(codigo: string, nome: string, usuario_id: string): Promise<string | null> {
  const r = await api.chamar('A', 'POST', '/v1/cadastros/vendedores', { codigo, nome, filial_id: fA1, usuario_id });
  if (r.statusCode === 404 && r.json<{ codigo?: string }>().codigo === 'NAO_ENCONTRADO' && r.body.includes('Rota não encontrada')) {
    console.error(`[api-real] sem POST /v1/cadastros/vendedores: ${nome} fica só como usuário`);
    return null;
  }
  if (r.statusCode !== 201) throw new Error(`vendedor ${codigo}: ${r.statusCode} ${r.body}`);
  return r.json().id as string;
}
const vend = await vendedor('V01', 'Vendedor Rio Negro', uRioNegro);
const vendCentro = await vendedor('V03', 'Vendedora Centro', uCentro);
for (const [razao_social, documento, vendedor_id] of [['Mercado Sol Ltda', undefined, vend], ['Padaria Lua Ltda', '21333444000119', vendCentro]] as const) {
  const cli = await api.chamar('A', 'POST', '/v1/cadastros/clientes', clienteValido(fA1, { razao_social, ...(documento ? { documento } : {}), ...(vendedor_id ? { vendedor_id } : {}) }));
  if (cli.statusCode !== 201) throw new Error(`cliente ${razao_social}: ${cli.statusCode} ${cli.body}`);
}

// Base grande de produtos (T-0150): 260 produtos P0001..P0260 ("Produto e2e 0001"...), mais que a lista curta de 200 do BKO.
// A lista da API ordena por id (UUID), não por código: os "alvos" são os produtos que NÃO estão entre os 200 primeiros da lista
// (GET ?limite=200), conferidos aqui, para a tela provar que rotula por id e não pela lista curta.
const PRODUTOS_BASE = 260;
const codigoBase = (n: number) => `P${String(n).padStart(4, '0')}`;
type ProdutoBase = { id: string; codigo: string; descricao: string };
const produtosBase: ProdutoBase[] = [];
for (let n = 1; n <= PRODUTOS_BASE; n++) {
  const codigo = codigoBase(n);
  const descricao = `Produto e2e ${String(n).padStart(4, '0')}`;
  const r = await api.chamar('A', 'POST', '/v1/cadastros/produtos', produtoValido({ codigo, descricao, cest: '0300700' }));
  if (r.statusCode !== 201) throw new Error(`produto ${codigo}: ${r.statusCode} ${r.body}`);
  produtosBase.push({ id: r.json().id as string, codigo, descricao });
}
const primeiros = await api.chamar('A', 'GET', '/v1/cadastros/produtos?limite=200');
if (primeiros.statusCode !== 200) throw new Error(`lista de produtos: ${primeiros.statusCode} ${primeiros.body}`);
const nosPrimeiros = new Set((primeiros.json().itens as { id: string }[]).map((i) => i.id));
if (nosPrimeiros.size !== 200) throw new Error(`a lista curta devia ter 200 produtos: ${nosPrimeiros.size}`);
// Fora dos 200, do maior código para o menor: alvos com código alto sempre que a ordem por id deixar.
const foraDos200 = produtosBase.filter((x) => !nosPrimeiros.has(x.id)).sort((a, b) => b.codigo.localeCompare(a.codigo));
if (foraDos200.length < 5) throw new Error(`poucos produtos fora dos 200: ${foraDos200.length}`);
const [alvo1, alvo2, alvo3, inativado, troca] = foraDos200 as [ProdutoBase, ProdutoBase, ProdutoBase, ProdutoBase, ProdutoBase];
// Tabela "PA1" com 4 itens na Matriz Manaus apontando para produtos fora dos 200: três ativos e um inativado (DELETE, RN-CAD-08:
// continua com nome, o `?ids=` traz o inativo). "Produto removido" não tem como acontecer com a API real: inativar é o único
// "apagar" (deleted_at) e a FK (tenant_id, produto_id) do item de preço impede apagar o produto de fato; fica no unitário do web
// (apps/web/src/components/cadastros-outros/itens-preco.test.tsx).
const tab = await api.chamar('A', 'POST', '/v1/cadastros/tabelas-preco', { nome: 'PA1', vigencia_inicio: '2026-01-01' });
if (tab.statusCode !== 201) throw new Error(`tabela PA1: ${tab.statusCode} ${tab.body}`);
const tabelaPa1 = tab.json().id as string;
const itensPa1 = [
  { p: alvo1, preco: 1250 },
  { p: alvo2, preco: 990 },
  { p: alvo3, preco: 4500 },
  { p: inativado, preco: 300 },
];
const put = await api.chamar('A', 'PUT', `/v1/cadastros/tabelas-preco/${tabelaPa1}/itens`, { itens: itensPa1.map((i) => ({ filial_id: fA1, produto_id: i.p.id, preco_centavos: i.preco })) });
if (put.statusCode !== 200) throw new Error(`itens da PA1: ${put.statusCode} ${put.body}`);
const ina = await api.chamar('A', 'DELETE', `/v1/cadastros/produtos/${inativado.id}`);
if (ina.statusCode !== 200) throw new Error(`inativar ${inativado.codigo}: ${ina.statusCode} ${ina.body}`);
// Saldo do alvo 1 na Matriz: o filtro de produto (busca) da lista do Estoque tem duas linhas para separar.
const mov2 = await api.chamar('A', 'POST', '/v1/cadastros/estoque/movimentos', { filial_id: fA1, produto_id: alvo1.id, tipo: 'entrada', quantidade: 40_0000, motivo: 'Saldo e2e T-0150' });
if (mov2.statusCode !== 201) throw new Error(`movimento do alvo: ${mov2.statusCode} ${mov2.body}`);

const senha = `e2e-${randomUUID()}`;
const hash = await gerarHashSenha(senha);
const usuarios = [
  { k: 'A', email: 'adm@loja-a.invalid', nome: 'Administração A', perfil: 'administrador', filiais: [fA1, fA2] },
  { k: 'A', email: 'vendas@loja-a.invalid', nome: 'Vendas A', perfil: 'vendedor', filiais: [fA1] },
  { k: 'B', email: 'adm@loja-b.invalid', nome: 'Administração B', perfil: 'administrador', filiais: [fB1] },
] as const;
for (const u of usuarios) {
  await api.b.admin.query('INSERT INTO plataforma.usuario (tenant_id, email, nome, senha_hash, perfil, filial_ids) VALUES ($1, $2, $3, $4, $5, $6)', [api.t[u.k], u.email, u.nome, hash, u.perfil, u.filiais]);
}

await api.app.listen({ port: PORTA, host: '127.0.0.1' });
const pronto = {
  url: `http://127.0.0.1:${PORTA}`, senha, empresas: EMPRESAS, usuarios: usuarios.map((u) => ({ empresa: EMPRESAS[u.k].slug, email: u.email, perfil: u.perfil })),
  // T-0150: a PA1 e os produtos dela (ids deste banco efêmero), para o roteiro conferir a tela e a gravação pela API.
  precos: {
    tabela: { id: tabelaPa1, nome: 'PA1' }, total_produtos: PRODUTOS_BASE + 1,
    itens: itensPa1.map((i) => ({ ...i.p, preco_centavos: i.preco })), inativado, troca, estoque: alvo1,
  },
};
if (PRONTO) writeFileSync(PRONTO, JSON.stringify(pronto));
console.error(`[api-real] ouvindo em ${pronto.url} (banco ${api.b.nome})`);

for (const sinal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sinal, () => {
    void api
      .fechar()
      .then(() => console.error('[api-real] banco efêmero apagado'))
      .finally(() => process.exit(0));
  });
}
