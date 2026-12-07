import type { Metadata } from 'next';
import { Casca } from './(shell)/casca';
import { Inicio } from './(shell)/inicio';
import { TelaLogin } from './login/tela';
import { temSessaoConfig } from '@/lib/config/sessao';
import { temSessaoBko } from '@/lib/sessao';
import { mensagemDoAvisoSessao } from '@/lib/sessao-expirada';

/** "/" é a tela de login sem sessão e a Casca única (BKO e Superadmin) com sessão (Fase ERP-1C). */
export async function generateMetadata(): Promise<Metadata> {
  return (await temSessaoBko()) || (await temSessaoConfig()) ? {} : { title: 'Acesse sua conta' };
}

export default async function Raiz({ searchParams }: { searchParams?: Promise<{ aviso?: string | string[] }> } = {}) {
  if (!(await temSessaoBko()) && !(await temSessaoConfig())) {
    return <TelaLogin aviso={mensagemDoAvisoSessao((await searchParams)?.aviso)} />;
  }
  return (
    <Casca>
      <Inicio />
    </Casca>
  );
}
