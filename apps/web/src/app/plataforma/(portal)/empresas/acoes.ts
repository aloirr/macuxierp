'use server';
import { AlterarModulosEntrada, CriarEmpresaEntrada, SituacaoEmpresaEntrada } from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { alterarModulos, alterarSituacao, criarEmpresa, definirEmpresaAtivaPlataforma, lerEmpresa, lerSituacaoCnpj, listarEmpresas, redefinirSenhaPrimeiroAdmin } from '@/lib/config/api';
import { ConfigNaoAutenticado, EMPRESA_NAO_ENCONTRADA } from '@/lib/config/erros';
import { executarConfig, falha, type Resultado } from '@/lib/config/executar';
import { MOTIVO_INVALIDO, traduzirCriarEmpresa } from '@/lib/config/formularios';
import { COOKIE_ACESSO, COOKIE_FILIAL, emitirEGravarTokenEmpresa, temRefreshBko } from '@/lib/sessao';
import type { EmpresaPlataforma } from '@macuxierp/platform-sdk';
import type { FichaReceitaPlanaMascarada, SituacaoTrocaCnpj } from '@macuxierp/core/contracts';

/**
 * Ações do portal. Cada uma refaz a validação do contrato (a API revalida de novo, regra 2) e manda a Idempotency-Key.
 * O 1º administrador saiu na Config v4: os usuários da empresa ficam em `acoes-usuarios.ts`.
 */
const atualizar = (id: string) => {
  revalidatePath('/plataforma');
  revalidatePath(`/plataforma/empresas/${id}`);
  revalidatePath('/plataforma/licencas');
  revalidatePath('/empresa/dados-cadastrais');
  revalidatePath('/empresa/licencas');
};

export async function criarEmpresaAcao(entrada: { codigo: string; nome: string; fuso: string }, chave: string): Promise<Resultado<EmpresaPlataforma>> {
  const p = CriarEmpresaEntrada.safeParse({ codigo: entrada.codigo.trim() || undefined, nome: entrada.nome, fuso: entrada.fuso.trim() || undefined });
  if (entrada.codigo.trim() === '' || !p.success) return falha('', traduzirCriarEmpresa(p.success ? null : p.error, entrada.codigo));
  const r = await executarConfig('criar_empresa', (t) => criarEmpresa(t, p.data, chave));
  if (!r.ok) return r;
  revalidatePath('/plataforma');
  return { ok: true, valor: r.valor };
}

export interface EmpresaPlataformaAberta {
  empresa: EmpresaPlataforma;
  ficha: FichaReceitaPlanaMascarada | null;
  cnpj: SituacaoTrocaCnpj | null;
}

/**
 * Leitura isolada da empresa para edição no popup da Plataforma (ERP-UI-06):
 * usa EXCLUSIVAMENTE rotas `/v1/plataforma/empresas/:id` com token `mx_config` e `empresaId` explícito,
 * sem nunca chamar `definirEmpresaAtivaPlataforma` nem alterar `mx_acesso` ou `mx_filial`.
 */
export async function lerEmpresaPlataformaAcao(id: string): Promise<Resultado<EmpresaPlataformaAberta>> {
  if (!UUID.test(id)) return falha(EMPRESA_NAO_ENCONTRADA);
  return executarConfig('carregar', async (t) => {
    const lida = await lerEmpresa(t, id);
    const { ficha, ...empresa } = lida;
    let cnpj: SituacaoTrocaCnpj | null = null;
    try {
      cnpj = await lerSituacaoCnpj(t, id);
    } catch (e) {
      if (e instanceof ConfigNaoAutenticado) throw e;
      cnpj = null;
    }
    return { empresa, ficha, cnpj };
  });
}

export async function alterarModulosAcao(id: string, modulos: unknown) {
  const p = AlterarModulosEntrada.safeParse({ modulos });
  if (!p.success) return falha('Escolha ao menos um módulo para mudar.');
  const r = await executarConfig('modulos', (t) => alterarModulos(t, id, p.data));
  if (r.ok) atualizar(id);
  return r.ok ? ({ ok: true, valor: null } as const) : r;
}

export async function situacaoAcao(id: string, situacao: string, motivo: string, chave: string) {
  const p = SituacaoEmpresaEntrada.safeParse({ situacao, motivo });
  if (!p.success) return falha('', { motivo: MOTIVO_INVALIDO });
  const r = await executarConfig('situacao', (t) => alterarSituacao(t, id, p.data, chave));
  if (r.ok) atualizar(id);
  return r.ok ? ({ ok: true, valor: null } as const) : r;
}

/** Redefine a senha do 1º administrador pela lista (T-0134). A entrega é por e-mail (RN-CORE-58). */
export async function redefinirSenhaAdminAcao(id: string, chave: string) {
  if (!UUID.test(id)) return falha(EMPRESA_NAO_ENCONTRADA);
  const r = await executarConfig('usuario_senha', (t) => redefinirSenhaPrimeiroAdmin(t, id, chave));
  if (r.ok) atualizar(id);
  return r;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Próxima página da lista (botão "Carregar mais"). O cursor é validado aqui; a API revalida. */
export async function maisEmpresasAcao(busca: string, cursor: string) {
  if (!UUID.test(cursor)) return falha('Não foi possível carregar mais. Tente de novo.');
  const b = busca.trim().slice(0, 80);
  return executarConfig('carregar', (t) => listarEmpresas(t, { busca: b || undefined, cursor }));
}

/**
 * Troca a empresa ativa da caixinha lateral do superadmin (`ultima_empresa_id`).
 * Fase ERP-1C: após `PUT /v1/plataforma/auth/empresa-ativa`, emite e grava novo `mx_acesso` efêmero
 * (`POST /v1/plataforma/auth/token-empresa`), limpa `mx_filial` anterior e revalida o layout raiz `/`.
 */
export async function definirEmpresaAtivaAcao(empresaId: string) {
  if (!UUID.test(empresaId)) return falha(EMPRESA_NAO_ENCONTRADA);
  const r = await executarConfig(
    'carregar',
    async (t) => {
      const contexto = await definirEmpresaAtivaPlataforma(t, empresaId);
      if (!(await temRefreshBko())) {
        const emitido = await emitirEGravarTokenEmpresa(t, { empresaId, limparFilial: true });
        if (!emitido) {
          const jar = await cookies();
          jar.delete(COOKIE_ACESSO);
          jar.delete(COOKIE_FILIAL);
        }
      }
      return contexto;
    },
    { renovarAcesso: false },
  );
  if (r.ok) revalidatePath('/', 'layout');
  return r;
}
