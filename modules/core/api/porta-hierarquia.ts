/**
 * Implementação da porta pública `PortaHierarquia` (contracts; ADR 0025, RN-CORE-45 a 47): o cadastros, o pedido e o
 * faturamento consultam o trio do momento, a equipe e o escopo sem ler o schema `plataforma`. Devolve só ids e o resumo
 * (nome e `external_id`); nunca e-mail nem telefone. A regra do escopo é `escopoDaEquipe` (domain).
 */
import type { Transacao } from '@macuxierp/platform-sdk';
import { Id, type EscopoDaEquipe, type HierarquiaDoUsuario, type PerfilHierarquia, type PortaHierarquia, type ResumoUsuario } from '../contracts';
import { escopoDaEquipe } from '../domain';
import type { RepositorioCore } from './portas';

export interface OpcoesPortaHierarquia {
  repo: RepositorioCore;
  /** Executa no tenant do chamador (transação com RLS). A plataforma liga isto ao contexto da requisição. */
  noTenant<T>(fn: (tx: Transacao) => Promise<T>): Promise<T>;
}

/** RN-CORE-47 dentro de uma transação já aberta (as rotas do core usam esta, sem abrir outra). */
export async function escopoDoAtor(repo: Pick<RepositorioCore, 'subordinados'>, tx: Transacao, ator: { id: string; perfil: PerfilHierarquia }): Promise<EscopoDaEquipe> {
  const comEquipe = ator.perfil === 'gerente' || ator.perfil === 'supervisor';
  return escopoDaEquipe(ator, comEquipe ? await repo.subordinados(tx, ator.id) : []);
}

export function criarPortaHierarquia(o: OpcoesPortaHierarquia): PortaHierarquia {
  const { repo } = o;
  return {
    async hierarquiaDe(usuario_id: string): Promise<HierarquiaDoUsuario | null> {
      const id = Id.parse(usuario_id);
      return o.noTenant(async (tx) => (await repo.hierarquias(tx, [id]))[0] ?? null);
    },
    async subordinados(usuario_id: string, perfil?: PerfilHierarquia): Promise<string[]> {
      const id = Id.parse(usuario_id);
      return o.noTenant((tx) => repo.subordinados(tx, id, perfil));
    },
    async resumos(ids: readonly string[]): Promise<ResumoUsuario[]> {
      const validos = ids.map((i) => Id.parse(i));
      return o.noTenant((tx) => repo.resumos(tx, validos));
    },
    async escopoDe(ator: { id: string; perfil: PerfilHierarquia }): Promise<EscopoDaEquipe> {
      return o.noTenant((tx) => escopoDoAtor(repo, tx, { id: Id.parse(ator.id), perfil: ator.perfil }));
    },
    /**
     * RN-CORE-46: o cadastros chama ao receber vendedor de carga ou integração. Não chama os ouvintes: o vendedor já
     * existe no cadastros (é de lá que a chamada vem), então não há o que projetar de volta.
     */
    async garantirVendedorSemAcesso(dados): Promise<void> {
      const d = { ...dados, id: Id.parse(dados.id), filial_id: Id.parse(dados.filial_id) };
      await o.noTenant((tx) => repo.garantirVendedorSemAcesso(tx, d));
    },
  };
}
