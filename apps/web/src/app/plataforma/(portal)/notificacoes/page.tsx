import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { ehAdministrador } from '@/lib/config/acesso';
import { euPlataforma, listarEmpresas, listarPublicacoes } from '@/lib/config/api';
import { ConfigIndisponivel, ConfigNaoAutenticado, ConfigSemPermissao } from '@/lib/config/erros';
import { ROTA_ACESSO } from '@/lib/config/menu-config';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { cursorDaUrl } from '@/lib/notificacoes-pagina';
import { PainelPublicacao } from './painel-publicacao';

export const metadata: Metadata = { title: 'Notificações' };

/**
 * T-0153 (RN-CORE-49): publicação de comunicados do sino, só superadministrador (Administrador da plataforma). A Consulta de equipe volta ao
 * Acesso; a API recusa de novo (403). Erro da API vira aviso na página.
 */
export default async function Notificacoes({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const cursor = cursorDaUrl((await searchParams).cursor);
  const token = await exigirTokenConfig();
  try {
    const eu = await euPlataforma(token);
    if (!ehAdministrador(eu.superadmin.perfil, eu.matriz)) redirect(ROTA_ACESSO);
    const [lista, empresas] = await Promise.all([listarPublicacoes(token, cursor), listarEmpresas(token)]);
    return (
      <>
        <h1>Notificações</h1>
        <PainelPublicacao publicacoes={lista.itens} proximoCursor={lista.proximo_cursor} empresas={empresas.itens.map((e) => ({ id: e.id, nome: e.nome }))} />
      </>
    );
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    if (e instanceof ConfigSemPermissao) redirect(ROTA_ACESSO);
    if (e && typeof e === 'object' && 'digest' in e) throw e; // redirect do Next
    return (
      <>
        <h1>Notificações</h1>
        <p className="erro">Não foi possível carregar as publicações.</p>
        <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
      </>
    );
  }
}
