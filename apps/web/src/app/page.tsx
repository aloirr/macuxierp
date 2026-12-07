import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Casca } from './(shell)/casca';
import { Inicio } from './(shell)/inicio';
import { TelaLogin } from './login/tela';
import { temSessaoConfig } from '@/lib/config/sessao';
import { temSessaoBko } from '@/lib/sessao';
import { mensagemDoAvisoSessao } from '@/lib/sessao-expirada';

/** "/" é a tela de login sem sessão e o BKO com sessão (v0.3.27). Com sessão apenas do portal, redireciona para "/plataforma/inicio" para nunca derrubar o superadmin na tela de login. */
export async function generateMetadata(): Promise<Metadata> {
  return (await temSessaoBko()) || (await temSessaoConfig()) ? {} : { title: 'Acesse sua conta' };
}

export default async function Raiz({ searchParams }: { searchParams?: Promise<{ aviso?: string | string[] }> } = {}) {
  if (!(await temSessaoBko())) {
    if (await temSessaoConfig()) redirect('/plataforma/inicio');
    return <TelaLogin aviso={mensagemDoAvisoSessao((await searchParams)?.aviso)} />;
  }
  return (
    <Casca>
      <Inicio />
    </Casca>
  );
}
