/**
 * v0.3.33 (e2e das telas fiscais no liberar, decisão 137 A): a API de produção (`montarApiPg`, `modulos: 'producao'`, os
 * adaptadores SQL e a outbox reais, RLS no papel macuxierp_app) num banco efêmero do Postgres local, sem dublê. Um tenant
 * com cadastros e fiscal, um administrador (que tem `fiscal.regra.editar`) e UM modelo fictício no catálogo base
 * (`fiscal.regra_base`, tenant de referência), para o "Aplicar" da tela. Fora do vitest. Uso:
 * `bash tests/e2e/rodar-regras-fiscais.sh`. Grava o JSON de pronto em `--pronto`; no SIGTERM fecha e apaga o banco.
 *
 * Massa fictícia (sem pessoa nem regra de cliente real, sem valor fiscal; a senha é só deste banco efêmero):
 * - tenant "Comercial Tarumã Fictícia Ltda" (slug fiscal-e2e), filial "Matriz Tarumã";
 * - modelo do catálogo "ficticio.e2e.pis.01" ("PIS fictício do e2e, alíquota básica").
 */
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { filialValida } from '../../modules/cadastros/api/fixtures-teste';
import { gerarHashSenha } from '../../apps/api/src/auth/senha';
import { montarApiPg } from '../apoio/api-pg';
import { argumento as arg } from './apoio-e2e.mjs';

const PORTA = Number(arg('porta', '3206'));
const PRONTO = arg('pronto', '');

const api = await montarApiPg({ A: ['cadastros', 'fiscal'] });
const EMPRESA = { slug: 'fiscal-e2e', nome: 'Comercial Tarumã Fictícia Ltda' } as const;
await api.b.admin.query('UPDATE plataforma.tenant SET slug = $2, nome = $3 WHERE id = $1', [api.t.A, EMPRESA.slug, EMPRESA.nome]);

const fil = await api.chamar('A', 'POST', '/v1/cadastros/filiais', filialValida({ cnpj: '11222333000181', razao_social: 'Matriz Tarumã Ltda', nome_fantasia: 'Matriz Tarumã', padrao: true, emissora: true }));
if (fil.statusCode !== 201) throw new Error(`filial: ${fil.statusCode} ${fil.body}`);

// Catálogo base: um modelo fictício, aplicável (sem ST interestadual), no tenant de referência (padrão da coluna).
const MODELO = { chave: 'ficticio.e2e.pis.01', titulo: 'PIS fictício do e2e, alíquota básica' } as const;
await api.b.admin.query(
  `INSERT INTO fiscal.regra_base (chave, titulo, descricao, tributo, cst_pis, aliquota_pis, fonte_tipo, fonte_referencia, versao, vigencia_inicio, external_id)
   VALUES ($1, $2, 'Modelo fictício do e2e, sem valor fiscal.', 'pis', '01', 16500, 'outro', 'Modelo fictício do e2e, sem valor fiscal', 'e2e-2026.1', '2026-01-01', $3)`,
  [MODELO.chave, MODELO.titulo, `e2e:${MODELO.chave}`],
);

const senha = `e2e-${randomUUID()}`;
const usuario = { email: 'fiscal@fiscal-e2e.invalid', nome: 'Fiscal Fictício', perfil: 'administrador' } as const;
await api.b.admin.query('INSERT INTO plataforma.usuario (tenant_id, email, nome, senha_hash, perfil, filial_ids) VALUES ($1, $2, $3, $4, $5, $6)', [
  api.t.A, usuario.email, usuario.nome, await gerarHashSenha(senha), usuario.perfil, [fil.json().id],
]);

await api.app.listen({ port: PORTA, host: '127.0.0.1' });
if (PRONTO) writeFileSync(PRONTO, JSON.stringify({ url: `http://127.0.0.1:${PORTA}`, senha, empresa: EMPRESA, usuario: { email: usuario.email }, modelo: MODELO }));
console.error(`[api-regras-fiscais] ouvindo na porta ${PORTA} (banco ${api.b.nome})`);

for (const sinal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sinal, () => {
    void api.fechar().finally(() => process.exit(0));
  });
}
