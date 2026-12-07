import type { Metadata } from 'next';
import { ROTULOS_PERFIL } from '@macuxierp/platform-sdk';
import { lerSessaoPlataformaOpcional } from '@/lib/config/sessao-opcional';
import { contexto, temRefreshBko } from '@/lib/sessao';
import { TelaMeuPerfil } from '@/components/tela-meu-perfil';

export const metadata: Metadata = { title: 'Meu perfil' };

/**
 * Tela canônica unificada `/perfil` (T-0171 + Fase ERP-1D):
 * - Superadmin puro (`!temRefreshBko()` com `mx_config`): lê `euPlataforma`, liga `salvarFotoPerfilPlataformaAcao` (`modo="plataforma"`) e `hrefSenha="/plataforma/senha"`.
 * - Usuário BKO (ou sessão dupla com `mx_refresh`): lê `contexto()`, mostra filiais vinculadas e liga `salvarFotoPerfilBkoAcao` (`modo="bko"`).
 */
export default async function Perfil() {
  if (!(await temRefreshBko())) {
    const plat = await lerSessaoPlataformaOpcional();
    if (plat) {
      return (
        <>
          <h1>Meu perfil</h1>
          <TelaMeuPerfil
            modo="plataforma"
            nome={plat.eu.superadmin.nome}
            email={plat.eu.superadmin.email ?? null}
            perfil="Plataforma"
            empresa={plat.eu.empresa_ativa?.nome ?? null}
            fotoDataUrl={plat.eu.superadmin.foto_data_url ?? null}
            hrefSenha="/plataforma/senha"
            hrefInicio="/"
          />
        </>
      );
    }
  }

  const { eu } = await contexto();
  return (
    <>
      <h1>Meu perfil</h1>
      <TelaMeuPerfil
        modo="bko"
        nome={eu.usuario.nome}
        email={eu.usuario.email ?? null}
        perfil={ROTULOS_PERFIL[eu.usuario.perfil]}
        empresa={eu.empresa.razao_social}
        ultimoAcesso={eu.usuario.ultimo_acesso_em ?? null}
        fuso={eu.empresa.fuso}
        fotoDataUrl={eu.usuario.foto_data_url ?? null}
        filiais={eu.filiais}
        hrefSenha="/senha"
        hrefInicio="/"
      />
    </>
  );
}
