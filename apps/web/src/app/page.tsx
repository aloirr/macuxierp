import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Casca } from './(shell)/casca';
import { Inicio } from './(shell)/inicio';
import { TelaLogin } from './login/tela';
import { temSessaoConfig } from '@/lib/config/sessao';
import { temSessaoBko } from '@/lib/sessao';
import { mensagemDoAvisoSessao } from '@/lib/sessao-expirada';
import { consultarEstadoSetupSilencioso } from '@/lib/setup/api';

/** "/" é a tela de login sem sessão e a Casca única (BKO e Superadmin) com sessão (Fase ERP-1C). */
export async function generateMetadata(): Promise<Metadata> {
  return (await temSessaoBko()) || (await temSessaoConfig()) ? {} : { title: 'Acesse sua conta' };
}

export default async function Raiz({ searchParams }: { searchParams?: Promise<{ aviso?: string | string[] }> } = {}) {
  if (!(await temSessaoBko()) && !(await temSessaoConfig())) {
    const estadoSetup = await consultarEstadoSetupSilencioso();
    if (estadoSetup?.modo === 'primeira_configuracao') {
      redirect('/primeira-configuracao');
    }
    return <TelaLogin aviso={mensagemDoAvisoSessao((await searchParams)?.aviso)} />;
  }
  return (
    <Casca>
      <Inicio />
    </Casca>
  );
}
