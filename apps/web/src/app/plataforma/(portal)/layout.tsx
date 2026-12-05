import { CODIGO_TROCAR_SENHA } from '@macuxierp/platform-sdk';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Casca } from '@/app/(shell)/casca';
import { AvisoSessao } from '@/components/sessao/aviso-sessao';
import { euPlataforma } from '@/lib/config/api';
import { ConfigNaoAutenticado, ConfigSemPermissao, ErroPlataforma } from '@/lib/config/erros';
import { ROTA_ENCERRAR, ROTA_SEGUNDO_FATOR, ROTA_SENHA, exigirTokenConfig } from '@/lib/config/sessao';
import { ehEmpresaEquipe } from '@/lib/menu-casca';
import { contexto, temSessaoBko } from '@/lib/sessao';
import { AcessoIndisponivel } from './acesso-indisponivel';
import { SessaoVencida } from './sessao-vencida';

/**
 * Guarda do grupo /plataforma (portal do time Macuxi, ADR 0012) dentro da MESMA casca do BKO (T-0159: menu lateral e cabeçalho únicos).
 * Sem cookie próprio ou com token recusado pela API, redireciona (o redirect do Next já sai com Location relativo; um proxy.ts não serve: o Next recusa Location relativo nele).
 * O token do BKO nunca chega aqui (outro cookie, outro prefixo da API). Páginas e ações conferem de novo (a API sempre revalida).
 * Token recusado (401) com a sessão do BKO ainda viva: a casca abre com o aviso "Entrar de novo" (POST); sem sessão do BKO, vai à rota de encerramento.
 * Sessão, senha, segundo fator e "acesso indisponível" ficam fora da casca (`app/plataforma/{sessao,senha,segundo-fator,acesso-indisponivel}`).
 */
export default async function CascaPlataforma({ children }: { children: ReactNode }) {
  const token = await exigirTokenConfig();
  let eu;
  try {
    eu = await euPlataforma(token);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) {
      if (await temSessaoBko()) return <Casca><SessaoVencida /></Casca>;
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
  // Sem sessão do BKO (superadmin só de plataforma, login único com destino `config`): não há segunda pessoa a conferir; casca só-Plataforma, token do portal segue exigido.
  if (!(await temSessaoBko())) {
    return (
      <Casca plataforma={{ filtro: { permissoes: eu.permissoes, perfil: eu.superadmin.perfil, matriz: eu.matriz }, soPlataforma: { nome: eu.superadmin.nome, fotoDataUrl: eu.superadmin.foto_data_url ?? null }, empresaAtiva: eu.empresa_ativa, empresas: eu.empresas }}>
        {children}
        <AvisoSessao app="config" />
      </Casca>
    );
  }
  // §2-A.1 do ADR 0012: mesma pessoa nas duas sessões; vale a permissão mais restrita (e-mail normalizado igual, `acesso_config` do BKO e empresa da equipe, §2-B.2).
  const { eu: bko } = await contexto();
  const normal = (e?: string) => e?.trim().toLowerCase();
  const outraPessoa = eu.superadmin.email !== undefined && bko.usuario.email !== undefined && normal(eu.superadmin.email) !== normal(bko.usuario.email);
  if (outraPessoa || bko.acesso_config !== true || !ehEmpresaEquipe(bko.empresa)) redirect(ROTA_ENCERRAR);
  return (
    <Casca plataforma={{ filtro: { permissoes: eu.permissoes, perfil: eu.superadmin.perfil, matriz: eu.matriz }, empresaAtiva: eu.empresa_ativa, empresas: eu.empresas }}>
      {children}
      <AvisoSessao app="config" />
    </Casca>
  );
}
