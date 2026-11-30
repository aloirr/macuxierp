/**
 * Projeção do vendedor (ADR 0025 §1.3 e §5.2; RN-CORE-46, RN-CAD-21). O usuário é o mestre; o `cadastros.vendedor` é a projeção dele,
 * com o MESMO UUID. O core chama `usuarioGravado` na mesma transação de toda gravação de usuário:
 * - perfil `vendedor`: upsert por `usuario_id` (nome, filial, inativo e exclusão; inativar ou excluir com carteira é 422 `RN-CAD-21`); o `codigo` do vendedor criado aqui é o próximo número
 *   livre do tenant, gerado sob `pg_advisory_xact_lock`;
 * - saída do perfil vendedor com clientes na carteira: 422 `RN-CAD-21` (desfaz a transação do core); sem carteira, o vendedor fica excluído;
 * - toda mudança publica `cadastros.vendedor.alterado@1` com o supervisor e o gerente do momento (também o `so_hierarquia`).
 * O ouvinte não recebe a transação: o apps/api entrega `contexto()` (a transação e a outbox da gravação em curso).
 */
import { erros, type Transacao } from '@macuxierp/platform-sdk';
import type { OuvinteUsuarioGravado, PortaHierarquia, UsuarioGravado } from '@macuxierp/core/contracts';
import { avaliarSaidaDoVendedorComCarteira, avaliarTrocaDePerfilComCarteira } from '../domain';
import { eventoVendedor } from './eventos';
import type { Repositorios } from './portas';
import { erroDeViolacoes } from './util';

/** A gravação do usuário em curso: a transação do tenant e a outbox dela. */
export interface ContextoDaGravacao {
  tx: Transacao;
  publicar(evento: { nome: string; agregado_id: string; payload: Record<string, unknown> }): Promise<unknown>;
}

export interface DependenciasProjecaoVendedor {
  repositorios(tx: Transacao): Repositorios;
  hierarquia: PortaHierarquia;
  contexto(): ContextoDaGravacao;
}

const LIMITE_NOME = 80;

export function criarProjecaoVendedor(d: DependenciasProjecaoVendedor): OuvinteUsuarioGravado {
  /** Publica o vendedor como está agora, com o supervisor e o gerente do usuário. */
  async function publicar(ctx: ContextoDaGravacao, r: Repositorios, id: string): Promise<void> {
    const v = await r.vendedores.obter(id);
    if (!v) return;
    const h = await d.hierarquia.hierarquiaDe(id);
    const ids = [h?.supervisor_id, h?.gerente_id].filter((x): x is string => typeof x === 'string');
    const resumos = new Map((ids.length === 0 ? [] : await d.hierarquia.resumos(ids)).map((u) => [u.id, u]));
    const ev = eventoVendedor(v, { supervisor: resumos.get(h?.supervisor_id ?? '') ?? null, gerente: resumos.get(h?.gerente_id ?? '') ?? null });
    await ctx.publicar({ nome: ev.nome, agregado_id: ev.agregado_id, payload: ev.payload });
  }

  return {
    async usuarioGravado(u: UsuarioGravado): Promise<void> {
      const ctx = d.contexto();
      const r = d.repositorios(ctx.tx);
      const atual = await r.vendedores.porUsuario(u.id);

      if (u.perfil !== 'vendedor') {
        if (!atual || atual.inativo) return; // nunca foi vendedor, ou já saiu
        // RN-CAD-21: a carteira é transferida antes de trocar o perfil.
        const carteira = await r.carteira.carteiraViva(atual.id);
        const troca = avaliarTrocaDePerfilComCarteira({ perfil_atual: 'vendedor', perfil_novo: u.perfil, clientes_na_carteira: carteira.length });
        if (!troca.ok) throw erroDeViolacoes([troca.violacao]);
        await r.vendedores.inativar(atual.id);
        await publicar(ctx, r, atual.id);
        return;
      }

      const inativo = !u.ativo || u.excluido;
      const nome = u.nome.trim().slice(0, LIMITE_NOME);
      if (!atual) {
        if (u.excluido) return; // nada a projetar
        const filial = u.filial_ids[0];
        if (!filial) throw erros.validacao({ filial_ids: 'O vendedor precisa de ao menos uma filial.' });
        const livre = u.external_id !== null && !(await r.vendedores.porExternalId(u.external_id));
        await r.vendedores.inserirDaProjecao({ id: u.id, codigo: await r.vendedores.proximoCodigo(), nome, filial_id: filial, external_id: livre ? u.external_id : null });
        if (inativo) await r.vendedores.inativar(u.id);
        await publicar(ctx, r, u.id);
        return;
      }

      // Filial: a atual, se ainda está na lista do usuário; senão, a primeira (RN-CORE-40 garante ao menos uma).
      const filial = u.filial_ids.includes(atual.filial_id) ? atual.filial_id : (u.filial_ids[0] ?? atual.filial_id);
      const patch: { nome?: string; filial_id?: string } = {};
      if (nome !== atual.nome) patch.nome = nome;
      if (filial !== atual.filial_id) patch.filial_id = filial;
      let mudou = Object.keys(patch).length > 0;
      if (mudou) await r.vendedores.atualizar(atual.id, patch);
      if (atual.inativo && !inativo) {
        await r.vendedores.reativar(atual.id);
        mudou = true;
      } else if (!atual.inativo && inativo) {
        // RN-CAD-21: excluir ou inativar o usuário vendedor com carteira é 422; a carteira é transferida antes.
        const saida = avaliarSaidaDoVendedorComCarteira({ excluido: u.excluido, clientes_na_carteira: (await r.carteira.carteiraViva(atual.id)).length });
        if (!saida.ok) throw erroDeViolacoes([saida.violacao]);
        await r.vendedores.inativar(atual.id);
        mudou = true;
      }
      if (mudou || u.so_hierarquia) await publicar(ctx, r, atual.id);
    },
  };
}
