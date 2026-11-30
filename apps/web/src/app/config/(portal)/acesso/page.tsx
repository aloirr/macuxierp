import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { euPlataforma, listarEquipe } from '@/lib/config/api';
import { avisoEquipe, ehAdministrador } from '@/lib/config/acesso';
import { ConfigIndisponivel, ConfigNaoAutenticado } from '@/lib/config/erros';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { ListaEquipe } from './lista-equipe';

export const metadata: Metadata = { title: 'Usuários' };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function Usuarios({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const token = await exigirTokenConfig();
  try {
    const [eu, { usuarios }] = await Promise.all([euPlataforma(token), listarEquipe(token)]);
    return <ListaEquipe usuarios={usuarios} gerir={ehAdministrador(eu.superadmin.perfil)} aviso={avisoEquipe(um(sp.aviso))} />;
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    return (
      <>
        <h1>Usuários</h1>
        <p className="erro">Não foi possível carregar a equipe.</p>
        <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
      </>
    );
  }
}
