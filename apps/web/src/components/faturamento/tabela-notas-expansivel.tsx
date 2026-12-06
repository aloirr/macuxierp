'use client';
/**
 * Tabela expansível de Notas Fiscais (T-0222): mantém as colunas oficiais do faturamento e permite expandir
 * qualquer NF-e para consultar os itens (`nota_itens`) via `GET /v1/faturamento/notas/:id`, fiel à simulação aprovada.
 */
import Link from 'next/link';
import { Fragment, useState } from 'react';
import { z } from 'zod';
import { formatarCentavos, formatarQuantidade } from '@macuxierp/platform-sdk/formatar';
import { ler } from '@/lib/acoes-cliente';
import type { SeloVista } from '@/lib/descritor/tipos';
import { Selo } from '@/components/descritor/ui-cliente';
import './notas-fiscais.css';

export interface ItemNotaExpandido {
  readonly sequencia: number;
  readonly codigo?: string | null;
  readonly descricao?: string | null;
  readonly unidade?: string | null;
  readonly quantidade: number;
  readonly valor_centavos: number;
  readonly cfop?: string | null;
  readonly cst?: string | null;
}

export interface LinhaNotaTabela {
  readonly id: string;
  readonly numeroRotulo: string;
  readonly destino: string;
  readonly celulas: Readonly<Record<string, string>>;
  readonly selos?: Readonly<Record<string, readonly SeloVista[]>>;
}

export interface ColunaNotaTabela {
  readonly id: string;
  readonly rotulo: string;
  readonly tipo?: 'texto' | 'numero' | 'dinheiro' | 'data' | 'status';
}

const NotaItensSchema = z
  .object({
    itens: z.array(
      z
        .object({
          sequencia: z.number().int().min(1),
          codigo: z.string().nullable().optional(),
          descricao: z.string().nullable().optional(),
          unidade: z.string().nullable().optional(),
          quantidade: z.number().int(),
          valor_centavos: z.number().int(),
          cfop: z.string().nullable().optional(),
          cst: z.string().nullable().optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

const valorUnitarioCentavos = (it: ItemNotaExpandido): number => {
  if (it.quantidade <= 0) return 0;
  return Math.round((it.valor_centavos * 10_000) / it.quantidade);
};

export function TabelaNotasExpansivel({
  colunas,
  linhas,
  vazio,
  expandidaInicial,
  itensIniciais,
}: {
  colunas: readonly ColunaNotaTabela[];
  linhas: readonly LinhaNotaTabela[];
  vazio: string;
  expandidaInicial?: string | null;
  itensIniciais?: Readonly<Record<string, readonly ItemNotaExpandido[]>>;
}) {
  const [expandidas, setExpandidas] = useState<ReadonlySet<string>>(
    () => new Set(expandidaInicial ? [expandidaInicial] : []),
  );
  const [itensPorNota, setItensPorNota] = useState<Readonly<Record<string, readonly ItemNotaExpandido[]>>>(
    itensIniciais ?? {},
  );
  const [carregando, setCarregando] = useState<ReadonlySet<string>>(() => new Set());
  const [erros, setErros] = useState<Readonly<Record<string, string>>>({});

  async function alternar(notaId: string) {
    if (expandidas.has(notaId)) {
      setExpandidas((prev) => {
        const next = new Set(prev);
        next.delete(notaId);
        return next;
      });
      return;
    }
    setExpandidas((prev) => new Set(prev).add(notaId));
    if (itensPorNota[notaId] || carregando.has(notaId)) return;
    setCarregando((prev) => new Set(prev).add(notaId));
    const r = await ler(`/v1/faturamento/notas/${notaId}`);
    setCarregando((prev) => {
      const next = new Set(prev);
      next.delete(notaId);
      return next;
    });
    if (!r.ok) {
      setErros((prev) => ({ ...prev, [notaId]: r.mensagem }));
      return;
    }
    const parsed = NotaItensSchema.safeParse(r.dados);
    if (!parsed.success) {
      setErros((prev) => ({ ...prev, [notaId]: 'Não foi possível ler os itens desta nota.' }));
      return;
    }
    setItensPorNota((prev) => ({ ...prev, [notaId]: parsed.data.itens }));
  }

  if (linhas.length === 0) {
    return <p className="vazio-tabela">{vazio}</p>;
  }

  return (
    <div className="notas-tabela-wrap">
      <table className="tabela-notas">
        <thead>
          <tr>
            {colunas.map((c) => (
              <th
                key={c.id}
                scope="col"
                className={c.tipo === 'numero' || c.tipo === 'dinheiro' ? 'col-num' : undefined}
              >
                {c.rotulo}
              </th>
            ))}
            <th scope="col" className="col-num">
              Ações
            </th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((linha) => {
            const aberta = expandidas.has(linha.id);
            const itens = itensPorNota[linha.id];
            const estaCarregando = carregando.has(linha.id);
            const erro = erros[linha.id];
            return (
              <Fragment key={linha.id}>
                <tr className={aberta ? 'linha-expandida' : undefined}>
                  {colunas.map((c, idx) => {
                    const selosCelula = linha.selos?.[c.id];
                    const ehNum = c.tipo === 'numero' || c.tipo === 'dinheiro';
                    return (
                      <td key={c.id} className={ehNum ? 'col-num' : undefined}>
                        {idx === 0 && (
                          <button
                            type="button"
                            className="btn-expandir-nota"
                            aria-expanded={aberta}
                            aria-label={`${aberta ? 'Recolher' : 'Expandir'} itens da ${linha.numeroRotulo}`}
                            onClick={() => void alternar(linha.id)}
                          >
                            {aberta ? '▾' : '▸'}
                          </button>
                        )}
                        {selosCelula && selosCelula.length > 0
                          ? selosCelula.map((s, si) => <Selo key={si} selo={s} />)
                          : linha.celulas[c.id] || '—'}
                      </td>
                    );
                  })}
                  <td className="col-num">
                    <Link className="link-nota-detalhe" href={linha.destino}>
                      Abrir nota
                    </Link>
                  </td>
                </tr>
                {aberta && (
                  <tr className="linha-detalhe">
                    <td colSpan={colunas.length + 1}>
                      <div className="subbloco-itens">
                        <div className="subbloco-cab">
                          <span className="subbloco-titulo">
                            Itens da {linha.numeroRotulo}
                            {itens ? ` (${itens.length})` : ''}
                          </span>
                        </div>
                        {estaCarregando && <p className="apoio">Carregando itens da nota…</p>}
                        {erro && (
                          <p className="erro-campo" role="alert">
                            {erro}
                          </p>
                        )}
                        {!estaCarregando && !erro && itens && itens.length === 0 && (
                          <p className="apoio">Nenhum item registrado nesta nota.</p>
                        )}
                        {!estaCarregando && !erro && itens && itens.length > 0 && (
                          <table className="subtabela-nota-itens" aria-label={`Itens da ${linha.numeroRotulo}`}>
                            <thead>
                              <tr>
                                <th scope="col">#</th>
                                <th scope="col">Código</th>
                                <th scope="col">Produto</th>
                                <th scope="col">UN</th>
                                <th scope="col" className="col-num">
                                  Qtd
                                </th>
                                <th scope="col" className="col-num">
                                  Unitário
                                </th>
                                <th scope="col" className="col-num">
                                  Subtotal
                                </th>
                                <th scope="col">CFOP / CST</th>
                              </tr>
                            </thead>
                            <tbody>
                              {itens.map((it) => (
                                <tr key={it.sequencia}>
                                  <td>{it.sequencia}</td>
                                  <td>{it.codigo ?? '—'}</td>
                                  <td>{it.descricao ?? `Item ${it.sequencia}`}</td>
                                  <td>{it.unidade ?? 'UN'}</td>
                                  <td className="col-num">{formatarQuantidade(it.quantidade)}</td>
                                  <td className="col-num">{formatarCentavos(valorUnitarioCentavos(it))}</td>
                                  <td className="col-num">{formatarCentavos(it.valor_centavos)}</td>
                                  <td>{[it.cfop, it.cst].filter(Boolean).join(' / ') || '—'}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
