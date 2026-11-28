import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { listarEquipe } from '@/lib/config/api';
import { ConfigIndisponivel, ConfigNaoAutenticado } from '@/lib/config/erros';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { ListaEquipe } from './lista-equipe';

export const metadata: Metadata = { title: 'Acesso' };

export default async function Acesso() {
  const token = await exigirTokenConfig();
  try {
    const { usuarios } = await listarEquipe(token);
    return <ListaEquipe usuarios={usuarios} />;
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    return (
      <>
        <h1>Acesso</h1>
        <p className="erro">Não foi possível carregar a equipe.</p>
        <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
      </>
    );
  }
}
