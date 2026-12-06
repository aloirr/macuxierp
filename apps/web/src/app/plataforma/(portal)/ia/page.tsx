import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { euPlataforma, listarProvedoresIa } from '@/lib/config/api';
import { ConfigIndisponivel, ConfigNaoAutenticado, ConfigSemPermissao } from '@/lib/config/erros';
import { ROTA_ACESSO } from '@/lib/config/menu-config';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { TelaIaPlataforma } from './tela-ia';

export const metadata: Metadata = { title: 'Assistente IA' };

function Falha({ e }: { e: unknown }) {
  return (
    <>
      <h1>Assistente IA</h1>
      <p className="erro" role="alert">
        Não foi possível carregar os provedores do Assistente IA.
      </p>
      <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
    </>
  );
}

/**
 * Plataforma › Assistente IA (ADR 0090 / 0140): exclusivo do Master (`superadmin`).
 * Perfis Administrador e Analista são redirecionados a Usuários (e a API também devolve 403).
 */
export default async function IaPlataformaPagina() {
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
  return <TelaIaPlataforma inicial={dados} />;
}

/** `null` = não é Master (volta a Usuários). */
async function carregar(token: string) {
  const eu = await euPlataforma(token);
  if (eu.superadmin.perfil !== 'superadmin') return null;
  return listarProvedoresIa(token);
}
