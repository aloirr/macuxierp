import type { Metadata } from 'next';
import { permiteParPlataforma } from '@macuxierp/platform-sdk';
import { redirect } from 'next/navigation';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { euPlataforma, listarProgramas } from '@/lib/config/api';
import { ConfigIndisponivel, ConfigNaoAutenticado } from '@/lib/config/erros';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { ListaProgramas } from './lista-programas';

export const metadata: Metadata = { title: 'Repositórios de programas' };

function Falha({ e }: { e: unknown }) {
  return (
    <>
      <h1>Repositórios de programas</h1>
      <p className="erro">Não foi possível carregar os programas agora.</p>
      <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
    </>
  );
}

/**
 * Plataforma › Repositórios de programas (REP aprovado, 03/12/2026; migração 0119):
 * leitura aberta a qualquer membro autenticado da equipe; criar/editar/excluir exige `integracao × editar`
 * (a API revalida sempre).
 */
export default async function Programas() {
  const token = await exigirTokenConfig();
  let dados: Awaited<ReturnType<typeof carregar>>;
  try {
    dados = await carregar(token);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    return <Falha e={e} />;
  }
  const [eu, { itens }] = dados;
  const perfil = eu.superadmin.perfil;
  const podeGerir = perfil !== undefined && permiteParPlataforma(perfil, { assunto: 'integracao', verbo: 'editar' }, eu.matriz);
  return <ListaProgramas programas={itens} podeGerir={podeGerir} />;
}

async function carregar(token: string) {
  return Promise.all([euPlataforma(token), listarProgramas(token)]);
}
