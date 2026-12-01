'use client';
/**
 * Tabela da lista de pedidos (T-0158, "S2 aprovado com rolagem"): as 18 colunas da camada do módulo na `TabelaFixa` da ui, com Filial,
 * Número e Cliente fixos à esquerda e rolagem dentro do cartão. O "%" e o "R$" ficam na 2ª linha do cabeçalho; a célula leva só o número.
 */
import { useRouter } from 'next/navigation';
import { TabelaFixa, type ColunaTabelaFixa } from '@macuxierp/ui';
import { COLUNAS_LISTA, type ColunaDaLista } from '@macuxierp/pedido/web';
import type { AcaoVista, SeloVista } from '@/lib/descritor/tipos';
import { AcoesDetalhe } from '@/components/descritor/acoes-detalhe';
import { Selo } from '@/components/descritor/ui-cliente';

export interface LinhaDaTabela {
  id: string;
  celulas: Readonly<Record<string, string>>;
  selos: readonly SeloVista[];
  /** Editar à vista e o menu "Ações" (a primeira é a principal). */
  acoes: readonly AcaoVista[];
  destino: string;
  rotulo: string;
}

/** Larguras das colunas fixas (px): obrigatórias na `TabelaFixa`, que soma as anteriores para o `left` de cada uma. */
export const LARGURA_FIXA: Readonly<Record<string, number>> = { filial: 96, numero: 76, cliente: 168 };
export const FIXAS = { largas: ['filial', 'numero', 'cliente'], estreitas: ['filial', 'numero'] } as const;

const tipoDa = (c: ColunaDaLista): ColunaTabelaFixa<LinhaDaTabela>['tipo'] =>
  c.id === 'acoes' ? 'acoes' : c.id === 'situacao' ? 'status' : c.id === 'data' ? 'data' : c.alinhar === 'direita' ? 'dinheiro' : 'texto';

export function TabelaPedidos({ linhas, rota, rotaDaPagina, textoVazio }: { linhas: readonly LinhaDaTabela[]; rota: string; rotaDaPagina: string; textoVazio: string }) {
  const router = useRouter();
  const colunas: ColunaTabelaFixa<LinhaDaTabela>[] = COLUNAS_LISTA.map((c) => ({
    id: c.id,
    titulo: c.titulo,
    ...(c.unidade ? { unidade: c.unidade } : {}),
    tipo: tipoDa(c),
    ...(LARGURA_FIXA[c.id] ? { largura: LARGURA_FIXA[c.id] } : {}),
    celula:
      c.id === 'acoes'
        ? (l) => (l.acoes.length > 0 ? <AcoesDetalhe acoes={l.acoes} rota={rota} rotaDaPagina={rotaDaPagina} origem="linha" menu comPrincipal={l.acoes[0]?.id === 'editar'} rotuloLinha={l.rotulo} /> : null)
        : c.id === 'situacao'
          ? (l) => <span className="selos">{l.selos.map((s) => <Selo key={s.texto} selo={s} />)}</span>
          : (l) => l.celulas[c.id] ?? '',
  }));
  return (
    <TabelaFixa
      colunas={colunas}
      linhas={[...linhas]}
      chaveLinha={(l) => l.id}
      fixas={{ largas: [...FIXAS.largas], estreitas: [...FIXAS.estreitas] }}
      aoClicarLinha={(l) => router.push(l.destino)}
      rotuloLinha={(l) => l.rotulo}
      textoVazio={textoVazio}
    />
  );
}
