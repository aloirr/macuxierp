/**
 * Montagem dos payloads dos eventos `cadastros.*` (validados contra `EVENTOS`). Usada pelas rotas (que publicam pelo
 * `ContextoRota`) e pela carga inicial (que grava na outbox pelo worker): o mesmo evento nos dois caminhos.
 */
import type { PortaHierarquia, ResumoUsuario } from '@macuxierp/core/contracts';
import { criarEvento, type ContextoRota, type EnvelopeEvento, type Outbox, type Transacao } from '@macuxierp/platform-sdk';
import {
  EVENTOS, type CatalogoNo, type Cliente, type Filial, type PrecoItemComChave, type Produto, type TabelaPreco, type NomeEventoCadastros,
} from '../contracts';
import { categoriaDoProduto, type MovimentoDeTroca } from '../domain';
import type { Repositorios } from './portas';
import { comNomeMunicipio } from './enderecos';
import { agregadoPreco } from './uuid';

type Dict = Record<string, unknown>;
export interface EventoPronto {
  nome: NomeEventoCadastros;
  agregado_id: string;
  payload: Dict;
}

const pronto = (nome: NomeEventoCadastros, agregado_id: string, payload: unknown): EventoPronto => ({
  nome, agregado_id, payload: EVENTOS[nome].parse(payload) as Dict,
});

/** C-1: nome do município pelo código IBGE (`null` se o código não está na tabela oficial). */
async function nomes(r: Repositorios, codigos: readonly string[]): Promise<(ibge: string) => string | null> {
  const mapa = await r.oficiais.nomesMunicipios([...new Set(codigos)]);
  return (ibge) => mapa.get(ibge) ?? null;
}

export async function eventoFilial(r: Repositorios, f: Filial): Promise<EventoPronto> {
  const nome = await nomes(r, [f.endereco.municipio_ibge]);
  return pronto('cadastros.filial.alterada@1', f.id, { ...f, endereco: { ...f.endereco, municipio_nome: nome(f.endereco.municipio_ibge) }, inativo: f.inativo });
}

/** C-1 e C-3: cada endereço sai com `id` e `municipio_nome`. */
export async function eventoCliente(r: Repositorios, c: Cliente): Promise<EventoPronto> {
  const enderecos = await comNomeMunicipio(r, (c.enderecos ?? []) as readonly { municipio_ibge: string }[]);
  return pronto('cadastros.cliente.alterado@1', c.id, { ...c, enderecos, inativo: c.inativo });
}

/** T-0146 / ADR 0035 (RN-CAD-18): `catalogo_no_external_id`, `arvore_catalogo` e `categoria` (nome do nó de nível 1) derivados da árvore; o resto vem do produto. */
export async function eventoProduto(r: Repositorios, p: Produto): Promise<EventoPronto> {
  const cadeia = p.catalogo_no_id ? await r.catalogo.cadeia(p.catalogo_no_id) : [];
  const arvore = cadeia.length > 0 ? [...cadeia].sort((a, b) => a.nivel - b.nivel).map((n) => n.nome) : null;
  return pronto('cadastros.produto.alterado@1', p.id, {
    ...p,
    unidades: await r.produtos.unidades.listar(p.id),
    inativo: p.inativo,
    catalogo_no_external_id: cadeia[0]?.external_id ?? null,
    categoria: p.catalogo_no_id ? categoriaDoProduto(p.catalogo_no_id, new Map(cadeia.map((n) => [n.id, { id: n.id, nome: n.nome, pai_id: n.pai_id, nivel: n.nivel, ativo: !n.inativo }]))) : null,
    arvore_catalogo: arvore,
    referencias: p.referencias ?? [],
    oferece_junto: p.oferece_junto ?? [],
  });
}

/** T-0146: nó do catálogo; `pai_external_id` nulo = raiz (ou pai sem external_id). */
export async function eventoCatalogoNo(r: Repositorios, n: CatalogoNo): Promise<EventoPronto> {
  const pai = n.pai_id ? await r.catalogo.obter(n.pai_id) : null;
  return pronto('cadastros.catalogo_no.alterado@1', n.id, { ...n, pai_external_id: pai?.external_id ?? null, inativo: n.inativo });
}

/** C-2 */
export const eventoTabelaPreco = (t: TabelaPreco): EventoPronto => pronto('cadastros.tabela_preco.alterada@1', t.id, { ...t, inativo: t.inativo });

export const eventoPreco = (i: PrecoItemComChave, t: TabelaPreco): EventoPronto =>
  pronto('cadastros.preco.alterado@1', agregadoPreco(i.tabela_preco_id, i.filial_id, i.produto_id), {
    ...i, vigencia_inicio: t.vigencia_inicio, vigencia_fim: t.vigencia_fim, inativo: t.inativo,
  });

/** Evento "simples": o próprio cadastro mais `inativo`. */
export const eventoSimples = (nome: NomeEventoCadastros, e: { id: string; inativo: boolean }): EventoPronto => pronto(nome, e.id, { ...e });

export const eventoEstoque = (agregado_id: string, s: { filial_id: string; produto_id: string; quantidade: number }): EventoPronto =>
  pronto('cadastros.estoque.alterado@1', agregado_id, s);

/** Grava o evento pronto na outbox da transação (rotas e carga de CSV usam o mesmo caminho). */
export async function publicarPronto(c: ContextoRota, e: EventoPronto): Promise<void> {
  await c.publicar({ nome: e.nome, agregado_id: e.agregado_id, versao: 1, // @deprecated no SDK, ignorada (T-0034), mas ainda exigida pelo tipo
    payload: e.payload });
}

/** ADR 0010, item 3: mudou o external_id (inclusive a adoção, nulo → valor): o evento leva o valor de antes. */
export function comExternalIdAnterior(ev: EventoPronto, e: unknown, antes: unknown): EventoPronto {
  if (!antes) return ev;
  const anterior = ((antes as Dict).external_id as string | null | undefined) ?? null;
  if (anterior === (((e as Dict).external_id as string | null | undefined) ?? null)) return ev;
  return { ...ev, payload: EVENTOS[ev.nome].parse({ ...ev.payload, external_id_anterior: anterior }) as Dict };
}

/** O evento de preço é por item: mudou a vigência ou inativou a tabela, os itens vão de novo à outbox. */
export async function republicarItensDaTabela(c: ContextoRota, r: Repositorios, t: TabelaPreco): Promise<void> {
  let cursor: string | undefined;
  do {
    const pagina = await r.tabelasPreco.itens(t.id, { limite: 1000, cursor });
    for (const i of pagina.itens) await publicarPronto(c, eventoPreco(i, t));
    cursor = pagina.proximo_cursor ?? undefined;
  } while (cursor);
}

/** ADR 0025 (§5.3): o vendedor sai com o supervisor e o gerente do momento (`null` = sem superior), para o FDV receber a hierarquia. */
export const eventoVendedor = (v: { id: string; inativo: boolean }, h: { supervisor: ResumoUsuario | null; gerente: ResumoUsuario | null }): EventoPronto =>
  pronto('cadastros.vendedor.alterado@1', v.id, { ...v, supervisor: h.supervisor, gerente: h.gerente });

/** A fonte única do `cadastros.vendedor.alterado@1` (projeção do usuário e CRUD): com a porta ligada, o supervisor e o gerente do momento; sem ela, sem a hierarquia. */
export async function eventoDoVendedor(hierarquia: PortaHierarquia | undefined, v: { id: string; inativo: boolean }): Promise<EventoPronto> {
  if (!hierarquia) return eventoSimples('cadastros.vendedor.alterado@1', v);
  const h = await hierarquia.hierarquiaDe(v.id);
  const ids = [h?.supervisor_id, h?.gerente_id].filter((x): x is string => typeof x === 'string');
  const resumos = new Map((ids.length === 0 ? [] : await hierarquia.resumos(ids)).map((u) => [u.id, u]));
  return eventoVendedor(v, { supervisor: resumos.get(h?.supervisor_id ?? '') ?? null, gerente: resumos.get(h?.gerente_id ?? '') ?? null });
}

/** `cadastros.carteira.alterada@2` (`agregado_id` = lote) e, só para `de` e `para` existentes, o `@1` de cada vendedor de origem. */
export function eventosCarteira(p: {
  lote_id: string;
  movimento: MovimentoDeTroca;
  para: string | null;
  itens: readonly { cliente_id: string; de: string | null }[];
}): EventoPronto[] {
  const evs: EventoPronto[] = [pronto('cadastros.carteira.alterada@2', p.lote_id, { lote_id: p.lote_id, movimento: p.movimento, para: p.para, itens: p.itens })];
  if (p.para === null) return evs;
  const porOrigem = new Map<string, string[]>();
  for (const i of p.itens) if (i.de !== null) porOrigem.set(i.de, [...(porOrigem.get(i.de) ?? []), i.cliente_id]);
  for (const [de, cliente_ids] of porOrigem) evs.push(pronto('cadastros.carteira.alterada@1', p.para, { de, para: p.para, cliente_ids }));
  return evs;
}

/** Grava o evento pronto na outbox da transação do consumidor, herdando tenant e request_id do evento que o causou (ator `sistema`). */
export async function gravarProntoNaOutbox(outbox: Outbox, tx: Transacao, causa: Pick<EnvelopeEvento, 'tenant_id' | 'request_id'>, ev: EventoPronto, agora: Date): Promise<void> {
  await outbox.gravar(tx, criarEvento({ nome: ev.nome, tenant_id: causa.tenant_id, agregado_id: ev.agregado_id, ator: 'sistema', request_id: causa.request_id, payload: ev.payload }, agora));
}
