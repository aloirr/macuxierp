import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { euPlataforma } from '@/lib/config/api';
import { exigirTokenConfig } from '@/lib/config/sessao';
import { temRefreshBko } from '@/lib/sessao';
import { DadosPerfil } from './dados-perfil';

export const metadata: Metadata = { title: 'Meu perfil' };

/** Com sessão própria do BKO (`mx_refresh`), o perfil é o do BKO (ADR 0012 §2-B, T-0159). Sem ela (superadmin unificado), exibe os dados do portal. */
export default async function PerfilPlataforma() {
  const token = await exigirTokenConfig();
  if (await temRefreshBko()) redirect('/perfil');
  const eu = await euPlataforma(token);
  return (
    <>
      <h1>Meu perfil</h1>
      <DadosPerfil nome={eu.superadmin.nome} email={eu.superadmin.email} fotoDataUrl={eu.superadmin.foto_data_url ?? null} />
    </>
  );
}
