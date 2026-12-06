import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { euPlataforma, lerPainelEmail } from '@/lib/config/api';
import { ConfigIndisponivel, ConfigNaoAutenticado, ConfigSemPermissao } from '@/lib/config/erros';
import { ROTA_ACESSO } from '@/lib/config/menu-config';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { TelaEmailPlataforma } from './tela-email';

export const metadata: Metadata = { title: 'E-mail' };

function Falha({ e }: { e: unknown }) {
  return (
    <>
      <h1>E-mail</h1>
      <p className="erro" role="alert">
        Não foi possível carregar o painel do Macuxi Mail.
      </p>
      <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
    </>
  );
}

/**
 * Plataforma › E-mail (Frente E, ADR 0029): exclusivo do Master (`superadmin`).
 * Perfis Administrador e Analista são redirecionados a Usuários (e a API também devolve 403).
 */
export default async function EmailPlataformaPagina() {
  const token = await exigirTokenConfig();
  let painel: Awaited<ReturnType<typeof carregar>>;
  try {
    painel = await carregar(token);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    if (e instanceof ConfigSemPermissao) redirect(ROTA_ACESSO);
    return <Falha e={e} />;
  }
  if (painel === null) redirect(ROTA_ACESSO);
  return <TelaEmailPlataforma painelInicial={painel} />;
}

/** `null` = não é Master (volta a Usuários). */
async function carregar(token: string) {
  const eu = await euPlataforma(token);
  if (eu.superadmin.perfil !== 'superadmin') return null;
  return lerPainelEmail(token);
}
