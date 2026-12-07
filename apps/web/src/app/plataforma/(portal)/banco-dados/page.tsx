import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { euPlataforma, lerStatusBanco } from '@/lib/config/api';
import { ConfigIndisponivel, ConfigNaoAutenticado, ConfigSemPermissao } from '@/lib/config/erros';
import { ROTA_ACESSO } from '@/lib/config/menu-config';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { TelaBancoDados } from './tela-banco-dados';

export const metadata: Metadata = { title: 'Banco de Dados' };

function Falha({ e }: { e: unknown }) {
  return (
    <>
      <h1>Banco de Dados</h1>
      <p className="erro" role="alert">
        Não foi possível carregar o monitoramento do banco de dados.
      </p>
      <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
    </>
  );
}

/**
 * Plataforma › Banco de Dados (Frente D, ADR 0028, RF-BD-01, RN-BD-01): exclusivo do Master (`superadmin`).
 * Perfis Administrador e Analista são redirecionados a Usuários (e a API também devolve 403).
 */
export default async function BancoDadosPagina() {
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
  return <TelaBancoDados statusInicial={dados.status} totpAtivo={dados.totpAtivo} />;
}

/** `null` = não é Master (volta a Usuários). */
async function carregar(token: string) {
  const eu = await euPlataforma(token);
  if (eu.superadmin.perfil !== 'superadmin') return null;
  const status = await lerStatusBanco(token);
  return { status, totpAtivo: Boolean(eu.totp_ativo) };
}
