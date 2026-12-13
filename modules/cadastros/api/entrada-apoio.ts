/**
 * Apoio compartilhado entre a entrada em lote (`/v1/entrada`, `entrada-lote.ts`, `entrada-sql.ts`, `entrada-memoria.ts`)
 * e a API REST Central (`/v1/<recurso>`, `api-rest-rotas.ts`, `api-rest-sql.ts`).
 *
 * Centraliza:
 * - Mapa único de tabelas para inativação lógica (`TABELA_ENTIDADE_INATIVACAO`, RD-2);
 * - Comparação segura de hashes SHA-256 em tempo constante (`hashesIguais`, RD-6);
 * - Extração de UFs, carregamento de formas para prazos e propagação de formas irmãs (RD-5);
 * - Publicação de eventos de inativação na outbox transacional (`RN-INF-18`, `RN-INF-22`, `RN-INF-23`).
 */
import { timingSafeEqual } from 'node:crypto';
import type { PortaHierarquia } from '@macuxierp/core/contracts';
import type { ContextoRota, Transacao } from '@macuxierp/platform-sdk';
import { PADRAO_UF, decidirChaveDaForma, tpagGuardadoDaForma, type ErroLinha } from '../domain';
import type { Estado } from './carga-entidades';
import { aplicarIrmasDaForma } from './carga-gravar';
import {
  eventoCatalogoNo,
  eventoCliente,
  eventoDoVendedor,
  eventoEstoque,
  eventoFilial,
  eventoPreco,
  eventoProduto,
  eventoSimples,
  publicarPronto,
} from './eventos';
import type { Repositorios } from './portas';
import { agregadoEstoque } from './uuid';

/** Forma de pagamento da `cadastros.entrada_forma`; `tpag` nulo = o ERP ainda não sabe o tPag dela. */
export interface FormaGuardada {
  codigo: string;
  nome: string;
  tpag: string | null;
}

export interface ConsultaFormasEntrada {
  lerForma(externalId: string): Promise<FormaGuardada | null>;
  formaPorCodigo(codigo: string, tpag: string | null): Promise<{ external_id: string | null } | null>;
  /** 1D-03: verifica se existe outra forma ativa no tenant com o mesmo `codigo` (case-insensitive) e `external_id` distinto. */
  formaAtivaPorCodigoOutroExternalId?(codigo: string, externalId: string): Promise<{ id: string; external_id: string; codigo: string } | null>;
}

/** 2B-02: dados canônicos de forma de pagamento derivados do `tPag` aceito (RN-CAD-09), quando ainda não existe forma vinculada no banco. */
export const FORMA_PADRAO_POR_TPAG: Readonly<Record<string, { external_id: string; codigo: string; nome: string; tpag: string }>> = Object.freeze({
  '01': { external_id: 'DINHEIRO', codigo: 'DINHEIRO', nome: 'Dinheiro', tpag: '01' },
  '03': { external_id: 'CARTAO_CREDITO', codigo: 'CARTAO_CREDITO', nome: 'Cartão de crédito', tpag: '03' },
  '04': { external_id: 'CARTAO_DEBITO', codigo: 'CARTAO_DEBITO', nome: 'Cartão de débito', tpag: '04' },
  '15': { external_id: 'BOLETO', codigo: 'BOLETO', nome: 'Boleto', tpag: '15' },
  '17': { external_id: 'PIX', codigo: 'PIX', nome: 'PIX', tpag: '17' },
});

/** 2B-02: resolve a forma ativa do tenant para um `tPag` aceito (primeiro `entrada_forma`, depois `condicao_pagamento`, por fim o padrão do `tPag`). */
export async function resolverFormaParaTpag(
  r: Repositorios,
  tpag: string,
): Promise<{ external_id: string; codigo: string; nome: string; tpag: string } | null> {
  const padrao = FORMA_PADRAO_POR_TPAG[tpag] ?? null;
  const banco = await r.carga.formaAtivaPorTpag?.(tpag);
  if (banco) {
    return {
      external_id: banco.external_id,
      codigo: banco.codigo || padrao?.codigo || '',
      nome: banco.nome || padrao?.nome || '',
      tpag: banco.tpag,
    };
  }
  return padrao;
}

/** 1D-03: mensagem estruturada para recusa de segunda forma de pagamento ativa com mesmo `codigo` enum no tenant. */
export function mensagemConflitoCodigoForma(externalId: string, codigo: string, existenteExternalId: string): string {
  return `Forma de pagamento '${externalId}' recusada: já existe outra forma ativa com o código '${codigo.toUpperCase()}' (external_id '${existenteExternalId}').`;
}

export interface ConfigTabelaInativacao {
  readonly tabela: string;
  readonly ondeAtivo: string;
  readonly temAtivo: boolean;
}

/** Fonte única das tabelas de cadastros para inativação lógica (API REST `DELETE` e carga completa `RN-INF-22`). */
export const TABELA_ENTIDADE_INATIVACAO: Readonly<Record<string, ConfigTabelaInativacao>> = Object.freeze({
  filial: Object.freeze({ tabela: 'cadastros.filial', ondeAtivo: 'deleted_at IS NULL AND padrao = false', temAtivo: false }),
  vendedor: Object.freeze({ tabela: 'cadastros.vendedor', ondeAtivo: 'deleted_at IS NULL', temAtivo: false }),
  catalogo_no: Object.freeze({ tabela: 'cadastros.catalogo_no', ondeAtivo: 'deleted_at IS NULL AND ativo = true', temAtivo: true }),
  forma_pagamento: Object.freeze({ tabela: 'cadastros.entrada_forma', ondeAtivo: 'deleted_at IS NULL AND ativo = true', temAtivo: true }),
  prazo_pagamento: Object.freeze({ tabela: 'cadastros.condicao_pagamento', ondeAtivo: 'deleted_at IS NULL', temAtivo: false }),
  produto: Object.freeze({ tabela: 'cadastros.produto', ondeAtivo: 'deleted_at IS NULL', temAtivo: false }),
  produto_unidade: Object.freeze({ tabela: 'cadastros.produto_unidade', ondeAtivo: 'deleted_at IS NULL', temAtivo: false }),
  preco: Object.freeze({ tabela: 'cadastros.tabela_preco_item', ondeAtivo: 'deleted_at IS NULL', temAtivo: false }),
  estoque: Object.freeze({ tabela: 'cadastros.estoque_saldo', ondeAtivo: 'deleted_at IS NULL', temAtivo: false }),
  cliente: Object.freeze({ tabela: 'cadastros.cliente', ondeAtivo: 'deleted_at IS NULL', temAtivo: false }),
  cliente_endereco: Object.freeze({ tabela: 'cadastros.cliente_endereco', ondeAtivo: 'deleted_at IS NULL', temAtivo: false }),
});

const HEX_64 = /^[0-9a-f]{64}$/i;

/** Comparação em tempo constante de dois digests SHA-256 em hexadecimal (case-insensitive). */
export function hashesIguais(esperadoHex: string, recebidoHex: string): boolean {
  if (!HEX_64.test(esperadoHex) || !HEX_64.test(recebidoHex)) return false;
  return timingSafeEqual(Buffer.from(esperadoHex.toLowerCase(), 'hex'), Buffer.from(recebidoHex.toLowerCase(), 'hex'));
}

/** UFs presentes em um ou mais registros (filial, cliente e endereço): evita consultas repetidas de municípios (RN-CAD-03). */
export function ufsDosRegistros(registros: readonly Record<string, unknown>[]): Set<string> {
  const ufs = new Set<string>();
  const ver = (v: unknown) => {
    if (typeof v === 'string' && PADRAO_UF.test(v)) ufs.add(v);
  };
  for (const r of registros) {
    ver(r.uf);
    const e = r.endereco;
    if (e && typeof e === 'object') ver((e as Record<string, unknown>).uf);
  }
  return ufs;
}

/**
 * Carrega as formas de pagamento conhecidas (de `condicao_pagamento` ou `entrada_forma`) e o mapa de chave canônica
 * para resolução de `prazo_pagamento` (RN-CAD-09).
 */
export async function carregarFormasParaPrazo(
  r: Repositorios,
  entrada: ConsultaFormasEntrada,
  formaExternalIds: Iterable<unknown>,
): Promise<{ formas: Map<string, FormaGuardada>; formaCanonica: Map<string, string | null> }> {
  const formas = new Map<string, FormaGuardada>();
  const formaCanonica = new Map<string, string | null>();
  const unicos = new Set<string>();
  for (const x of formaExternalIds) {
    if (typeof x === 'string' && x.length > 0) unicos.add(x);
  }
  for (const ext of unicos) {
    const c = (await r.carga.condicoesDaForma(ext))[0];
    if (c?.forma_codigo && c.forma_nome) {
      formas.set(ext, { codigo: c.forma_codigo, nome: c.forma_nome, tpag: c.forma_tpag });
    } else {
      const f = await entrada.lerForma(ext);
      if (f) formas.set(ext, f);
    }
    const f = formas.get(ext);
    if (f) {
      const dec = decidirChaveDaForma(ext, await entrada.formaPorCodigo(f.codigo, f.tpag));
      if (dec.alias) formaCanonica.set(ext, dec.external_id);
    }
  }
  return { formas, formaCanonica };
}

/**
 * Resolve o `tPag` da forma e propaga alterações para as condições irmãs já gravadas no banco (`RN-CAD-09`).
 * Compartilhado entre `POST/PUT/PATCH /v1/formas-pagamento` e o worker de lotes (`entrada-lote.ts`).
 */
export async function propagarIrmasDaForma(
  entrada: ConsultaFormasEntrada,
  st: Estado,
  forma: { readonly external_id: string; readonly codigo: string; readonly nome: string; readonly tpag: string; readonly linha: number },
): Promise<{ tpag: string | null; erros: ErroLinha[]; aplicada: boolean }> {
  const tpag = tpagGuardadoDaForma(forma);
  const chaveForma = decidirChaveDaForma(forma.external_id, await entrada.formaPorCodigo(forma.codigo, tpag));
  if (chaveForma.external_id === null) return { tpag, erros: [], aplicada: false };
  const o = await aplicarIrmasDaForma(
    {
      chave: chaveForma.external_id,
      external_id: chaveForma.external_id,
      codigo: forma.codigo,
      nome: forma.nome,
      ...(tpag === null ? {} : { tpag }),
      linha: forma.linha,
      condicoes: [],
    },
    st,
  );
  return { tpag, erros: o.erros, aplicada: o.aplicada };
}

export interface SnapshotInativacao {
  readonly id: string;
  readonly external_id?: string | null;
  readonly codigo?: unknown;
  readonly nome?: unknown;
  readonly pai_id?: unknown;
  readonly nivel?: unknown;
  readonly ordem?: unknown;
  readonly filial_id?: unknown;
  readonly produto_id?: unknown;
  readonly cliente_id?: unknown;
}

/**
 * Publica eventos de inativação na outbox (`plataforma.evento`) para os registros efetivamente inativados
 * via `DELETE /v1/<recurso>/:id` (`RN-INF-18`) ou via carga completa (`RN-INF-22` / `RN-INF-23`).
 */
export async function publicarEventosInativacaoEntidade(
  ctxRota: ContextoRota,
  r: Repositorios,
  entidade: string,
  ids: readonly string[],
  opcoes?: {
    readonly tx?: Transacao;
    readonly hierarquia?: PortaHierarquia;
    readonly snapshots?: ReadonlyMap<string, SnapshotInativacao>;
  },
): Promise<void> {
  if (ids.length === 0) return;
  const tx = opcoes?.tx;
  const temSql = tx !== undefined && typeof tx.consultar === 'function';
  const snaps = opcoes?.snapshots;

  switch (entidade) {
    case 'filial': {
      for (const id of ids) {
        const f = await r.filiais.obter(id);
        if (f) await publicarPronto(ctxRota, await eventoFilial(r, f));
      }
      return;
    }
    case 'vendedor': {
      for (const id of ids) {
        const v = await r.vendedores.obter(id);
        if (v) await publicarPronto(ctxRota, await eventoDoVendedor(opcoes?.hierarquia, v));
      }
      return;
    }
    case 'catalogo_no': {
      const porSql = temSql
        ? new Map(
            (
              await tx.consultar<{
                id: string;
                codigo: string;
                nome: string;
                pai_id: string | null;
                nivel: number;
                ordem: number;
                external_id: string | null;
              }>(
                'SELECT id, codigo, nome, pai_id, nivel::int AS nivel, ordem, external_id FROM cadastros.catalogo_no WHERE id = ANY($1::uuid[])',
                [[...ids]],
              )
            ).map((x) => [x.id, x]),
          )
        : null;
      for (const id of ids) {
        const fonte = snaps?.get(id) ?? porSql?.get(id);
        if (!fonte) continue;
        await publicarPronto(
          ctxRota,
          await eventoCatalogoNo(r, {
            id,
            codigo: String(fonte.codigo ?? ''),
            nome: String(fonte.nome ?? ''),
            pai_id: (fonte.pai_id as string | null) ?? null,
            nivel: Number(fonte.nivel ?? 1),
            ordem: Number(fonte.ordem ?? 0),
            external_id: fonte.external_id ?? null,
            inativo: true,
          }),
        );
      }
      return;
    }
    case 'forma_pagamento':
      return;
    case 'prazo_pagamento': {
      for (const id of ids) {
        const cond = await r.condicoesPagamento.obter(id);
        if (cond) await publicarPronto(ctxRota, eventoSimples('cadastros.condicao_pagamento.alterada@1', cond));
      }
      return;
    }
    case 'produto': {
      for (const id of ids) {
        const p = await r.produtos.obter(id);
        if (p) await publicarPronto(ctxRota, await eventoProduto(r, p));
      }
      return;
    }
    case 'produto_unidade': {
      const produtoIds = new Set<string>();
      for (const id of ids) {
        const pId = snaps?.get(id)?.produto_id;
        if (typeof pId === 'string' && pId.length > 0) produtoIds.add(pId);
      }
      if (produtoIds.size === 0 && temSql) {
        const rows = await tx.consultar<{ produto_id: string }>(
          'SELECT DISTINCT produto_id FROM cadastros.produto_unidade WHERE id = ANY($1::uuid[])',
          [[...ids]],
        );
        for (const row of rows) produtoIds.add(row.produto_id);
      }
      for (const produtoId of produtoIds) {
        const p = await r.produtos.obter(produtoId);
        if (p) await publicarPronto(ctxRota, await eventoProduto(r, p));
      }
      return;
    }
    case 'preco': {
      const itens = await r.substituicao.itensPreco(ids);
      const tabelas = new Map<string, Awaited<ReturnType<Repositorios['tabelasPreco']['obter']>>>();
      for (const item of itens) {
        if (!tabelas.has(item.tabela_preco_id)) {
          tabelas.set(item.tabela_preco_id, await r.tabelasPreco.obter(item.tabela_preco_id));
        }
        const tab = tabelas.get(item.tabela_preco_id);
        if (tab) await publicarPronto(ctxRota, eventoPreco(item, { ...tab, inativo: true }));
      }
      return;
    }
    case 'estoque': {
      const pares: { filial_id: string; produto_id: string }[] = [];
      for (const id of ids) {
        const snap = snaps?.get(id);
        if (typeof snap?.filial_id === 'string' && typeof snap?.produto_id === 'string') {
          pares.push({ filial_id: snap.filial_id, produto_id: snap.produto_id });
        }
      }
      if (pares.length === 0 && temSql) {
        const rows = await tx.consultar<{ filial_id: string; produto_id: string }>(
          'SELECT filial_id, produto_id FROM cadastros.estoque_saldo WHERE id = ANY($1::uuid[])',
          [[...ids]],
        );
        pares.push(...rows);
      }
      for (const par of pares) {
        await publicarPronto(
          ctxRota,
          eventoEstoque(agregadoEstoque(par.filial_id, par.produto_id), {
            filial_id: par.filial_id,
            produto_id: par.produto_id,
            quantidade: 0,
          }),
        );
      }
      return;
    }
    case 'cliente': {
      for (const id of ids) {
        const cli = await r.clientes.obter(id);
        if (cli) await publicarPronto(ctxRota, await eventoCliente(r, cli));
      }
      return;
    }
    case 'cliente_endereco': {
      const clienteIds = new Set<string>();
      for (const id of ids) {
        const cliId = snaps?.get(id)?.cliente_id;
        if (typeof cliId === 'string' && cliId.length > 0) clienteIds.add(cliId);
      }
      if (clienteIds.size === 0 && temSql) {
        const rows = await tx.consultar<{ cliente_id: string }>(
          'SELECT DISTINCT cliente_id FROM cadastros.cliente_endereco WHERE id = ANY($1::uuid[])',
          [[...ids]],
        );
        for (const row of rows) clienteIds.add(row.cliente_id);
      }
      for (const clienteId of clienteIds) {
        const cli = await r.clientes.obter(clienteId);
        if (cli) await publicarPronto(ctxRota, await eventoCliente(r, cli));
      }
      return;
    }
  }
}
