import { CODIGO_TROCAR_SENHA } from '@macuxierp/platform-sdk';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Casca } from '@/app/(shell)/casca';
import { euPlataforma } from '@/lib/config/api';
import { ConfigNaoAutenticado, ConfigSemPermissao, ErroPlataforma } from '@/lib/config/erros';
import { ROTA_ENCERRAR, ROTA_SEGUNDO_FATOR, ROTA_SENHA, tokenConfig } from '@/lib/config/sessao';
import { ehEmpresaEquipe } from '@/lib/menu-casca';
import { ROTA_LOGIN } from '@/lib/rota-login';
import { contexto, temRefreshBko, temSessaoBko } from '@/lib/sessao';
import { AcessoIndisponivel } from './acesso-indisponivel';
import { SessaoVencida } from './sessao-vencida';

/**
 * Guarda do grupo `/plataforma` (portal do time Macuxi, ADR 0012; Fase ERP-1C) dentro da MESMA `Casca` única do BKO.
 * - Usuário comum do BKO (sem `mx_config`): bloqueado com `AcessoIndisponivel` sem derrubar a sessão do BKO.
 * - Sem nenhuma sessão: redireciona para `/` (login).
 * - Token recusado (401) com sessão BKO própria (`mx_refresh`): abre na `Casca` o aviso "Entrar de novo" (POST); sem `mx_refresh`, vai à rota de encerramento.
 * - Sessão dupla (com `mx_refresh`): confere mesma pessoa, `acesso_config` e empresa da equipe (§2-A.1 / §2-B.2).
 * - Superadmin unificado (sem `mx_refresh`): usa a mesma `Casca` com `operador` + `empresaAtiva` + `empresas`, carregando o menu modular completo.
 */
export default async function CascaPlataforma({ children }: { children: ReactNode }) {
  const token = await tokenConfig();
  if (!token) {
    if (await temSessaoBko()) return <AcessoIndisponivel />;
    redirect(ROTA_LOGIN);
  }
  const temRefresh = await temRefreshBko();
  let eu;
  try {
    eu = await euPlataforma(token);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) {
      if (temRefresh) return <Casca><SessaoVencida /></Casca>;
      redirect(ROTA_ENCERRAR);
    }
    if (e instanceof ErroPlataforma && e.codigo === CODIGO_TROCAR_SENHA) redirect(ROTA_SENHA);
    if (e instanceof ErroPlataforma && e.status === 401 && e.codigo === 'SEGUNDO_FATOR_PENDENTE') redirect(ROTA_SEGUNDO_FATOR);
    // identidade sem vínculo de plataforma (ex.: membro de empresa): sem menu, sem lista, só o aviso (T-0140-B)
    if (e instanceof ConfigSemPermissao) return <AcessoIndisponivel />;
    throw e;
  }
  if (eu.deve_trocar_senha) redirect(ROTA_SENHA);
  if (eu.segundo_fator_pendente || eu.proximo_passo === 'cadastrar_totp' || eu.proximo_passo === 'segundo_fator') {
    redirect(ROTA_SEGUNDO_FATOR);
  }
  if (temRefresh) {
    // §2-A.1 do ADR 0012: mesma pessoa nas duas sessões; vale a permissão mais restrita (e-mail normalizado igual, `acesso_config` do BKO e empresa da equipe, §2-B.2).
    const { eu: bko } = await contexto();
    const normal = (e?: string) => e?.trim().toLowerCase();
    const outraPessoa = eu.superadmin.email !== undefined && bko.usuario.email !== undefined && normal(eu.superadmin.email) !== normal(bko.usuario.email);
    if (outraPessoa || bko.acesso_config !== true || !ehEmpresaEquipe(bko.empresa)) redirect(ROTA_ENCERRAR);
  }
  return (
    <Casca
      plataforma={{
        filtro: { permissoes: eu.permissoes, perfil: eu.superadmin.perfil, matriz: eu.matriz },
        ...(temRefresh ? {} : { operador: { nome: eu.superadmin.nome, fotoDataUrl: eu.superadmin.foto_data_url ?? null } }),
        empresaAtiva: eu.empresa_ativa,
        empresas: eu.empresas,
      }}
    >
      {children}
    </Casca>
  );
}
