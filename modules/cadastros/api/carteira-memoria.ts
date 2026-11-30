/** Carteira em memória: dublê do `RepoCarteira` e do histórico (o gatilho da 0098 no banco) para os testes de rota. Não entra em produção. */
import { randomUUID } from 'node:crypto';
import { paginar, type ConsultaPaginada } from '@macuxierp/platform-sdk';
import type { CarteiraConsulta } from '../contracts';
import type { LinhaMovimentoCarteira, RepoCarteira } from './portas';

type Reg = { id: string; inativo: boolean; external_id?: string | null } & Record<string, unknown>;
type Origem = 'bko' | 'carga' | 'integracao';

export function carteiraEmMemoria(clientes: Reg[], enderecos: Reg[]) {
  const movimentos: (Omit<LinhaMovimentoCarteira, 'quantidade'> & { cliente_id: string })[] = [];
  let ajuste: { lote?: string; autor?: string; origem: Origem } = { origem: 'bko' };
  let relogio = 0;

  const filtrar = (vendedorId: string, q: CarteiraConsulta) => {
    const busca = q.busca?.trim().toLowerCase();
    return clientes.filter((c) => {
      if (c.vendedor_id !== vendedorId || (!q.inativos && c.inativo)) return false;
      if (q.filial_id && c.filial_id !== q.filial_id) return false;
      if (!busca) return true;
      const doc = String(c.documento ?? '');
      return [c.razao_social, c.nome_fantasia].some((t) => String(t ?? '').toLowerCase().includes(busca))
        || String(c.external_id ?? '').toLowerCase().startsWith(busca) || (/^\d+$/.test(busca) && c.tipo_pessoa === 'PJ' && doc.startsWith(busca));
    });
  };

  const repo: RepoCarteira = {
    async listar(vendedorId, q) {
      const l = filtrar(vendedorId, q).filter((c) => !q.cursor || c.id > q.cursor).sort((a, b) => (a.id < b.id ? -1 : 1));
      const itens = l.map((c) => {
        const e = enderecos.find((x) => x.pai === c.id && x.tipo === 'principal' && !x.inativo);
        return {
          id: c.id, nome: String(c.razao_social), codigo: (c.external_id as string | null | undefined) ?? null,
          documento: c.tipo_pessoa === 'PJ' ? String(c.documento) : null, cidade: (e?.municipio_nome as string | undefined) ?? null,
          uf: (e?.uf as string | undefined) ?? null, bloqueado: false, inativo: c.inativo,
        };
      });
      return paginar(itens, q.limite);
    },
    async resumo(vendedorId, q) {
      return { total: clientes.filter((c) => c.vendedor_id === vendedorId && !c.inativo).length, encontrados: filtrar(vendedorId, q).length, bloqueados: 0 };
    },
    async historico(vendedorId, q: ConsultaPaginada) {
      const doVendedor = movimentos.filter((m) => m.vendedor_de === vendedorId || m.vendedor_para === vendedorId);
      const grupos = new Map<string, LinhaMovimentoCarteira>();
      for (const m of doVendedor) {
        const chave = [m.lote_id ?? m.id, m.movimento, m.vendedor_para, m.autor_id, m.origem].join('|');
        const g = grupos.get(chave);
        if (g) {
          g.quantidade += 1;
          if (g.vendedor_de !== m.vendedor_de) g.vendedor_de = null;
        } else {
          const { cliente_id: _c, ...resto } = m;
          grupos.set(chave, { ...resto, id: m.lote_id ?? m.id, quantidade: 1 });
        }
      }
      const todos = [...grupos.values()].sort((a, b) => (a.ocorrido_em === b.ocorrido_em ? (a.id < b.id ? 1 : -1) : a.ocorrido_em < b.ocorrido_em ? 1 : -1));
      const i = q.cursor ? todos.findIndex((g) => g.id === q.cursor) + 1 : 0;
      return paginar(todos.slice(i), q.limite);
    },
    async vendedoresAtuais(ids) {
      return new Map(clientes.filter((c) => ids.includes(c.id)).map((c) => [c.id, (c.vendedor_id as string | null | undefined) ?? null]));
    },
    async carteiraViva(vendedorId) {
      return clientes.filter((c) => c.vendedor_id === vendedorId && !c.inativo).map((c) => c.id).sort();
    },
    async mover(para, ids) {
      const mudou: string[] = [];
      for (const c of clientes) {
        if (!ids.includes(c.id) || ((c.vendedor_id as string | null | undefined) ?? null) === para) continue;
        const de = (c.vendedor_id as string | null | undefined) ?? null;
        c.vendedor_id = para;
        mudou.push(c.id);
        relogio += 1;
        movimentos.push({
          id: randomUUID(), lote_id: ajuste.lote ?? null, ocorrido_em: new Date(Date.UTC(2026, 10, 30, 12, 0, relogio)).toISOString(),
          movimento: de === null ? 'acrescentar' : para === null ? 'retirar' : 'transferir', vendedor_de: de, vendedor_para: para,
          autor_id: ajuste.autor ?? null, origem: ajuste.origem, cliente_id: c.id,
        });
      }
      return mudou;
    },
    async posicionar(p) {
      ajuste = p;
    },
  };
  return Object.assign(repo, { movimentos, ajusteAtual: () => ajuste });
}
