import { z } from 'zod';
import { FALHA } from '../textos';
import type { Enviar } from './cargas';

const SEM_CONEXAO = 'Sem conexão com o servidor. Tente de novo.';

/**
 * Cliente e contratos do fluxo "Excluir empresa" em `Plataforma › Empresas` (paridade FDV ADR 0052 + trava fiscal
 * Regra 7, migração 0160). Os schemas Zod espelham 1:1 `@macuxierp/platform-sdk/src/portal-excluir-empresa.ts` para
 * o PR da web compilar e passar CI de forma independente antes do merge do PR da API.
 */

export const CAMINHOS_API_EXCLUIR_EMPRESA = Object.freeze({
  previa: '/empresas/:id/excluir/previa',
  excluir: '/empresas/:id/excluir',
} as const);

export const CODIGOS_ERRO_EXCLUIR_EMPRESA_WEB = Object.freeze({
  producaoFiscal: 'EMPRESA_COM_PRODUCAO_FISCAL',
  empresaSistema: 'EMPRESA_SISTEMA',
  codigoConfirmacaoInvalido: 'CODIGO_CONFIRMACAO_INVALIDO',
} as const);

export const MENSAGENS_EXCLUIR_EMPRESA_WEB = Object.freeze({
  travaFiscal:
    'Não é possível excluir: há notas fiscais emitidas em produção (guarda obrigatória por 5 anos). Use Suspender no menu Ações.',
  empresaSistema: 'Esta empresa é protegida pelo sistema e não pode ser excluída.',
  codigoInvalido: 'O código digitado não confere com o da empresa.',
} as const);

export const PreviaExcluirEmpresaWeb = z
  .object({
    empresa_id: z.string().uuid(),
    codigo: z.string().min(1).max(64),
    pode_excluir: z.boolean(),
    motivo_bloqueio: z.enum(['producao_fiscal', 'empresa_sistema']).nullable(),
    notas_producao: z.number().int().nonnegative(),
    notas_homologacao: z.number().int().nonnegative(),
    pedidos: z.number().int().nonnegative(),
    usuarios: z.number().int().nonnegative(),
  })
  .strict();
export type PreviaExcluirEmpresaWeb = z.infer<typeof PreviaExcluirEmpresaWeb>;

export const ExcluirEmpresaRespostaWeb = z
  .object({
    empresa_id: z.string().uuid(),
    codigo: z.string().min(1).max(64),
    excluida: z.literal(true),
    apagados: z.array(
      z
        .object({
          tabela: z.string().min(1).max(128),
          quantidade: z.number().int().nonnegative(),
        })
        .strict(),
    ),
  })
  .strict();
export type ExcluirEmpresaRespostaWeb = z.infer<typeof ExcluirEmpresaRespostaWeb>;

export type RetornoExcluir<T> =
  | { ok: true; valor: T }
  | { ok: false; erro: string; codigo?: string; campos?: Record<string, string>; redirecionar?: string };

/** Compara o código digitado com o código oficial da empresa (sem espaços nas pontas e sem diferenciar caixa). */
export function codigoEmpresaConfere(digitado: string, codigoEmpresa: string): boolean {
  const esperado = codigoEmpresa.trim().toUpperCase();
  return esperado.length > 0 && digitado.trim().toUpperCase() === esperado;
}

const baseExcluir = (empresaId: string) => `/plataforma/empresas/${encodeURIComponent(empresaId)}/excluir`;

interface CorpoRespostaExcluir {
  ok?: boolean;
  previa?: unknown;
  exclusao?: unknown;
  erro?: string;
  codigo?: string;
  campos?: Record<string, string>;
  redirecionar?: string;
}

function falhaDeExcluir(corpo: CorpoRespostaExcluir | null): Extract<RetornoExcluir<never>, { ok: false }> {
  return {
    ok: false,
    erro: typeof corpo?.erro === 'string' && corpo.erro ? corpo.erro : FALHA,
    ...(typeof corpo?.codigo === 'string' ? { codigo: corpo.codigo } : {}),
    ...(corpo?.campos && typeof corpo.campos === 'object' ? { campos: corpo.campos } : {}),
    ...(typeof corpo?.redirecionar === 'string' ? { redirecionar: corpo.redirecionar } : {}),
  };
}

export async function pedirPreviaExcluirEmpresa(
  empresaId: string,
  enviar: Enviar = fetch,
  signal?: AbortSignal,
): Promise<RetornoExcluir<PreviaExcluirEmpresaWeb>> {
  try {
    const r = await enviar(`${baseExcluir(empresaId)}/previa`, { method: 'GET', signal });
    const corpo = (await r.json().catch(() => null)) as CorpoRespostaExcluir | null;
    if (r.ok && corpo?.ok) {
      const p = PreviaExcluirEmpresaWeb.safeParse(corpo.previa);
      if (p.success) return { ok: true, valor: p.data };
    }
    return falhaDeExcluir(corpo);
  } catch {
    return { ok: false, erro: SEM_CONEXAO };
  }
}

export async function pedirExcluirEmpresa(
  empresaId: string,
  codigoConfirmacao: string,
  senha: string,
  enviar: Enviar = fetch,
): Promise<RetornoExcluir<ExcluirEmpresaRespostaWeb>> {
  try {
    const r = await enviar(baseExcluir(empresaId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ codigo_confirmacao: codigoConfirmacao.trim(), senha }),
    });
    const corpo = (await r.json().catch(() => null)) as CorpoRespostaExcluir | null;
    if (r.ok && corpo?.ok) {
      const p = ExcluirEmpresaRespostaWeb.safeParse(corpo.exclusao);
      if (p.success) return { ok: true, valor: p.data };
    }
    return falhaDeExcluir(corpo);
  } catch {
    return { ok: false, erro: SEM_CONEXAO };
  }
}
