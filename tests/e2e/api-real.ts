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
const pronto = { url: `http://127.0.0.1:${PORTA}`, senha, empresas: EMPRESAS, usuarios: usuarios.map((u) => ({ empresa: EMPRESAS[u.k].slug, email: u.email, perfil: u.perfil })) };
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
