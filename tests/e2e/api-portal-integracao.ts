/**
 * T-0056 (E3): a API de produção (`subirApiE2e`, `tests/e2e/apoio-api.ts`: módulos do `main.ts`, plugin de plataforma do
 * portal /config e a chave mestra do conector) para o e2e `tests/e2e/portal-integracao.mjs` rodar as telas reais do /config
 * e do BKO contra ela (`MACUXIERP_API_URL`). Uso: `bash tests/e2e/rodar-portal-integracao.sh`. O superadmin entra com a
 * senha provisória e troca. Nenhuma chamada ao Hub: sem worker de pé, nada sai para o FDV (o "Testar conexão" só registra o pedido).
 *
 * T-0145a (RN-INF-14): uma OUTRA empresa fictícia, com chave e um lote com erro, para o roteiro conferir que o "Ver erros" de um lote
 * dela não abre pela empresa do e2e (`outra.lote`). Os lotes da empresa do e2e o roteiro grava depois de salvar a chave (`banco`).
 */
import { randomBytes } from 'node:crypto';
import { CAMINHOS_INTEGRACAO_FDV_PLATAFORMA as C, CABECALHO_CSRF_CONFIG, COOKIE_CONFIG, ENTIDADES_ENVIO_FDV, PREFIXO_PLATAFORMA } from '../../packages/platform-sdk/src/index';
import { criarTenant } from '../../packages/platform-sdk/src/pg-testes';
import { subirApiE2e } from './apoio-api';

await subirApiE2e({
  slug: 'e2e-ifdv',
  nome: 'Comercial Igarapé Fictício Ltda',
  modulos: ['core', 'cadastros', 'integracao-fdv'],
  sa: { email: 'sa-e2e-ifdv@exemplo.invalid', deveTrocar: true },
  adm: 'adm-e2e-ifdv@exemplo.invalid',
  versao: 'api-portal-integracao',
  porta: '3201',
  registrarRotas: true,
  extra: async ({ b, tenant }) => ({
    banco: b.nome,
    outra: await outraEmpresaComLote(b.admin),
    // T-0145a: as rotas da tela por cadastro e do Ver erros (SDK), para o roteiro conferir a tela contra a API e o isolamento.
    rotasT0145a: {
      configuracao: `${PREFIXO_PLATAFORMA}${C.configuracao}`,
      cadastros: `${PREFIXO_PLATAFORMA}${C.cadastros}`,
      log: `${PREFIXO_PLATAFORMA}${C.log}`,
      loteErros: `${PREFIXO_PLATAFORMA}${C.loteErros}`,
    },
    // T-0131: a rota do /config das ligações (`CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.ligacoes`, #989), para o roteiro conferir a tela contra a API.
    ligacoes: `${PREFIXO_PLATAFORMA}${C.ligacoes.replace(':id', tenant)}`,
    // RD-2834: o número de linhas da tabela Cadastros vem do SDK (`ENTIDADES_ENVIO_FDV`), nunca escrito à mão no roteiro.
    entidadesEnvioFdv: [...ENTIDADES_ENVIO_FDV],
    portal: { prefixo: PREFIXO_PLATAFORMA, cookie: COOKIE_CONFIG, csrf: CABECALHO_CSRF_CONFIG, ler: `${PREFIXO_PLATAFORMA}${C.ler.replace(':id', tenant)}`, credencial: `${PREFIXO_PLATAFORMA}${C.credencial.replace(':id', tenant)}`, cargaCompleta: `${PREFIXO_PLATAFORMA}${C.cargaCompleta}` },
  }),
});

/** Outra empresa (licenciada no FDV) com chave fictícia, um lote concluído com erro e um erro por linha com código próprio. */
async function outraEmpresaComLote(admin: Parameters<typeof criarTenant>[0]): Promise<{ id: string; slug: string; nome: string; lote: string; registro: string }> {
  const slug = 'e2e-ifdv-outra';
  const nome = 'Distribuidora Secundária Fictícia Ltda';
  const id = await criarTenant(admin, slug, ['core', 'integracao-fdv']);
  await admin.query('UPDATE plataforma.tenant SET nome = $2 WHERE id = $1', [id, nome]);
  await admin.query('INSERT INTO core.empresa (tenant_id, razao_social, cnpj) VALUES ($1, $2, $3)', [id, nome, '00000000000272']);
  const registro = 'OUTRA-REG-77';
  const cred = await admin.query<{ id: string }>(
    "INSERT INTO integracao_fdv.credencial (tenant_id, conector_id, ambiente, chave_cifrada, chave_prefixo) VALUES ($1, 'erp-e2e-outra', 'teste', $2, 'mxc_out') RETURNING id",
    [id, randomBytes(40)],
  );
  const lote = await admin.query<{ id: string }>(
    `INSERT INTO integracao_fdv.lote_envio (tenant_id, entidade, credencial_id, modo, chave_idempotencia, estado, contagens, hub_lote_id, enviado_em, concluido_em)
     VALUES ($1, 'produto', $2, 'delta', $3, 'concluido_com_erros', '{"registros": 4, "hub": {"recebidas": 4, "com_erro": 1}}', gen_random_uuid(), now() - interval '5 minutes', now() - interval '5 minutes') RETURNING id`,
    [id, cred.rows[0]!.id, randomBytes(32).toString('hex')],
  );
  await admin.query(
    "INSERT INTO integracao_fdv.lote_erro (tenant_id, lote_envio_id, indice, origem, entidade, registro_external_id, codigo, campo) VALUES ($1, $2, 0, 'hub', 'produto', $3, 'campo_invalido', 'nome')",
    [id, lote.rows[0]!.id, registro],
  );
  return { id, slug, nome, lote: lote.rows[0]!.id, registro };
}
