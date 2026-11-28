import type { Metadata } from 'next';
import { euPlataforma } from '@/lib/config/api';
import { exigirTokenConfig } from '@/lib/config/sessao';
import { DadosPerfil } from './dados-perfil';

export const metadata: Metadata = { title: 'Meu perfil' };

/** T-0139: dados do superadmin, só leitura, do `GET /auth/eu` da plataforma (sem API nova). */
export default async function PerfilPlataforma() {
  const eu = await euPlataforma(await exigirTokenConfig());
  return (
    <>
      <h1>Meu perfil</h1>
      <DadosPerfil nome={eu.superadmin.nome} email={eu.superadmin.email} />
    </>
  );
}
