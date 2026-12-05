import type { Metadata } from 'next';
import { ROTULOS_PERFIL } from '@macuxierp/platform-sdk';
import { contexto } from '@/lib/sessao';
import { TelaMeuPerfil } from '@/components/tela-meu-perfil';

export const metadata: Metadata = { title: 'Meu perfil' };

/** T-0171: tela Meu perfil (paridade ERP ↔ FDV) com troca/remoção de foto, dados sem redundância e tabela Filiais vinculadas. */
export default async function Perfil() {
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
