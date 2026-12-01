import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { veAuditoriaEquipe } from '@macuxierp/platform-sdk';
import { auditoriaEquipe, euPlataforma, listarEquipe } from '@/lib/config/api';
import { ConfigIndisponivel, ConfigNaoAutenticado } from '@/lib/config/erros';
import { ROTA_ACESSO } from '@/lib/config/permissao';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { TabelaAuditoria } from './tabela-auditoria';

export const metadata: Metadata = { title: 'Auditoria' };

function Falha({ e }: { e: unknown }) {
  if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
  return (
    <>
      <h1>Auditoria</h1>
      <p className="erro">Não foi possível carregar a auditoria.</p>
      <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
    </>
  );
}

/** Auditoria da equipe (T-0140-B): só o Administrador da plataforma; a Consulta de equipe volta ao Acesso (a API também recusa). */
export default async function Auditoria() {
  const token = await exigirTokenConfig();
  let eu;
  try {
    eu = await euPlataforma(token);
  } catch (e) {
    return <Falha e={e} />;
  }
  if (eu.superadmin.perfil === undefined || !veAuditoriaEquipe(eu.superadmin.perfil, eu.matriz)) redirect(ROTA_ACESSO);
  try {
    const [auditoria, equipe] = await Promise.all([auditoriaEquipe(token), listarEquipe(token)]);
    // os nomes vêm da lista que o Administrador já vê; a API da auditoria manda só identificadores
    const nomes = Object.fromEntries(equipe.usuarios.map((u) => [u.id, u.nome]));
    return <TabelaAuditoria eventos={auditoria.eventos} nomes={nomes} />;
  } catch (e) {
    return <Falha e={e} />;
  }
}
