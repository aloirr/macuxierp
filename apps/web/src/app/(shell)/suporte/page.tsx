import type { Metadata } from 'next';
import { ROTULOS_PERFIL } from '@macuxierp/platform-sdk';
import { TelaSuporte } from '@/components/suporte/tela-suporte';
import { lerSessaoPlataformaOpcional } from '@/lib/config/sessao-opcional';
import { contexto, temRefreshBko } from '@/lib/sessao';

export const metadata: Metadata = { title: 'Suporte técnico' };

/**
 * Página `/suporte` do Macuxi ERP (T-0239 — Paridade 1:1 com T-0251 no FDV).
 * Preenche automaticamente nome, e-mail, empresa e perfil a partir da sessão ativa (BKO ou Plataforma).
 */
export default async function SuportePage() {
  if (!(await temRefreshBko())) {
    const plat = await lerSessaoPlataformaOpcional();
    if (plat) {
      return (
        <>
          <h1>Suporte técnico</h1>
          <TelaSuporte
            usuarioNome={plat.eu.superadmin.nome}
            usuarioEmail={plat.eu.superadmin.email ?? ''}
            empresaNome={plat.eu.empresa_ativa?.nome ?? 'Plataforma Macuxi'}
            perfil="Plataforma"
            sistemaPadrao="ERP"
            hrefVoltar="/"
          />
        </>
      );
    }
  }

  const { eu } = await contexto();
  return (
    <>
      <h1>Suporte técnico</h1>
      <TelaSuporte
        usuarioNome={eu.usuario.nome}
        usuarioEmail={eu.usuario.email ?? ''}
        empresaNome={eu.empresa.razao_social}
        perfil={ROTULOS_PERFIL[eu.usuario.perfil]}
        sistemaPadrao="ERP"
        hrefVoltar="/"
      />
    </>
  );
}
