/**
 * Contratos da exclusão permanente de empresa de teste/homologação no portal `/config` (paridade FDV ADR 0052 + trava
 * fiscal Regra 7, migração 0160). Só tipos, schemas Zod, caminhos e funções puras (sem SQL e sem Fastify).
 *
 * A confirmação de senha (`senha` no corpo do POST) segue `ConfirmarSenhaEntrada` (`confirmar-senha.ts`, ADR 0024 §3):
 * é separada pela API antes da validação deste corpo e nunca entra em log, auditoria ou cache.
 */
import { z } from 'zod';

/** Caminhos relativos a `PREFIXO_PLATAFORMA` (`/v1/plataforma`). */
export const CAMINHOS_EXCLUIR_EMPRESA_PLATAFORMA = Object.freeze({
  previa: '/empresas/:id/excluir/previa',
  excluir: '/empresas/:id/excluir',
} as const);

/** Motivos de bloqueio devolvidos pela prévia (`plataforma.empresa_excluir_previa`). */
export const MOTIVOS_BLOQUEIO_EXCLUIR_EMPRESA = Object.freeze(['producao_fiscal', 'empresa_sistema'] as const);
export type MotivoBloqueioExcluirEmpresa = (typeof MOTIVOS_BLOQUEIO_EXCLUIR_EMPRESA)[number];

/** Códigos HTTP de erro específicos mapeados a partir do HINT da migração 0160. */
export const CODIGOS_ERRO_EXCLUIR_EMPRESA = Object.freeze({
  producaoFiscal: 'EMPRESA_COM_PRODUCAO_FISCAL',
  empresaSistema: 'EMPRESA_SISTEMA',
  codigoConfirmacaoInvalido: 'CODIGO_CONFIRMACAO_INVALIDO',
} as const);

/** Mensagens fixas de erro devolvidas pela API (sem texto bruto do banco). */
export const MENSAGENS_EXCLUIR_EMPRESA = Object.freeze({
  producaoFiscal:
    'Não é possível excluir: há notas fiscais emitidas em produção (guarda obrigatória por 5 anos). Use Suspender no menu Ações.',
  empresaSistema: 'Esta empresa é protegida pelo sistema e não pode ser excluída.',
  codigoConfirmacaoInvalido: 'O código digitado não confere com o da empresa.',
} as const);

/** Resposta de `GET /v1/plataforma/empresas/:id/excluir/previa`. */
export const PreviaExcluirEmpresaResposta = z
  .object({
    empresa_id: z.string().uuid(),
    codigo: z.string().min(1).max(64),
    pode_excluir: z.boolean(),
    motivo_bloqueio: z.enum(MOTIVOS_BLOQUEIO_EXCLUIR_EMPRESA).nullable(),
    notas_producao: z.number().int().nonnegative(),
    notas_homologacao: z.number().int().nonnegative(),
    pedidos: z.number().int().nonnegative(),
    usuarios: z.number().int().nonnegative(),
  })
  .strict();
export type PreviaExcluirEmpresaResposta = z.infer<typeof PreviaExcluirEmpresaResposta>;

/** Corpo da rota `POST /v1/plataforma/empresas/:id/excluir` (após `separarSenhaDoCorpo` remover `senha`). */
export const ExcluirEmpresaEntrada = z
  .object({
    codigo_confirmacao: z.string().trim().min(1, 'Informe o código da empresa.').max(64),
  })
  .strict();
export type ExcluirEmpresaEntrada = z.infer<typeof ExcluirEmpresaEntrada>;

export const TabelaApagadaExcluirEmpresa = z
  .object({
    tabela: z.string().min(1).max(128),
    quantidade: z.number().int().nonnegative(),
  })
  .strict();

/** Resposta de `POST /v1/plataforma/empresas/:id/excluir`. */
export const ExcluirEmpresaResposta = z
  .object({
    empresa_id: z.string().uuid(),
    codigo: z.string().min(1).max(64),
    excluida: z.literal(true),
    apagados: z.array(TabelaApagadaExcluirEmpresa),
  })
  .strict();
export type ExcluirEmpresaResposta = z.infer<typeof ExcluirEmpresaResposta>;

/**
 * Compara o código digitado pelo superadmin com o código oficial da empresa (sem espaços nas pontas e sem diferenciar
 * maiúsculas/minúsculas). Função pura compartilhada entre API e Web.
 */
export function codigoConfirmacaoEmpresaConfere(digitado: string, codigoEmpresa: string): boolean {
  const esperado = codigoEmpresa.trim().toUpperCase();
  return esperado.length > 0 && digitado.trim().toUpperCase() === esperado;
}
