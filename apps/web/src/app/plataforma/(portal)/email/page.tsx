import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { euPlataforma, lerPainelEmail, listarUsuariosElegiveisEmail } from '@/lib/config/api';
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
        Não foi possível carregar o painel de e-mail corporativo.
      </p>
      <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
    </>
  );
}

/**
 * Plataforma › E-mail (Frente E, ADR 0029 + T-0238): exclusivo do Master (`superadmin`).
 * Perfis Administrador e Analista são redirecionados a Usuários (e a API também devolve 403).
 */
export default async function EmailPlataformaPagina() {
  const token = await exigirTokenConfig();
  let dados: Awaited<ReturnType<typeof carregar>>;
  try {
    dados = await carregar(token);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    if (e instanceof ConfigSemPermissao) redirect(ROTA_ACESSO);
    return <Falha e={e} />;
  }
  if (dados === null) redirect(ROTA_ACESSO);
  return <TelaEmailPlataforma painelInicial={dados.painel} usuariosElegiveisInicial={dados.usuariosElegiveis} />;
}

/** `null` = não é Master (volta a Usuários). */
async function carregar(token: string) {
  const eu = await euPlataforma(token);
  if (eu.superadmin.perfil !== 'superadmin') return null;
  const [painel, elegiveisRes] = await Promise.all([
    lerPainelEmail(token),
    listarUsuariosElegiveisEmail(token).catch(() => ({ usuarios: [] })),
  ]);
  return { painel, usuariosElegiveis: elegiveisRes.usuarios };
}
