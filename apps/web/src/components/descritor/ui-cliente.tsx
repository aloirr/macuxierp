'use client';
/**
 * Fronteira cliente dos componentes do `@macuxierp/ui` (usam estado e foco): as telas de servidor importam daqui, com props só de
 * dados serializáveis. O desenho é do pacote (docs/design/componentes-pedido.md); aqui só se mapeia a vista do descritor.
 */
import type { CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { TabelaDensa, type ColunaTabela } from '@macuxierp/ui';
import type { AcaoVista, ColunaVista, SeloVista } from '@/lib/descritor/tipos';
import { AcoesDetalhe } from './acoes-detalhe';

export { FaixaPendencias } from '@macuxierp/ui';

/** Os tons `ok` e `neutro` usam as classes do selo ativo e inativo (mesma marca). */
const CLASSE_SELO = { ok: 'selo-ativo', neutro: 'selo-inativo', aviso: 'selo-aviso', erro: 'selo-erro' } as const;

/** Selo com dica (tooltip nativo, `title`); nos cadastros "Ativo"/"Ativa" sai em texto neutro sem pílula (V2). */
export function Selo({ selo }: { selo: SeloVista }) {
  if (selo.tom === 'ok' && (selo.texto === 'Ativo' || selo.texto === 'Ativa')) {
    return <span className="situacao-ativa-texto" title={selo.dica}>{selo.texto}</span>;
  }
  return <span className={`selo ${CLASSE_SELO[selo.tom]}`} title={selo.dica}>{selo.texto}</span>;
}

interface LinhaDados {
  chave: string;
  celulas: Readonly<Record<string, string>>;
  /** Selos por coluna; a coluna sem selo mostra o texto de `celulas`. */
  selos?: Readonly<Record<string, readonly SeloVista[]>>;
  /** Rota ao clicar na linha (lista); ausente = linha sem clique. */
  destino?: string;
  rotulo?: string;
  /** Nome do registro no menu da linha: "Ações de <nome>" (sem ele, vale `rotulo`). */
  nomeMenu?: string;
  /** Ação da linha (ex.: "Emitir nota"); a coluna "Ações" só existe se alguma linha tem. */
  acao?: AcaoVista;
  /** Outras ações da linha, depois de `acao`. */
  maisAcoes?: readonly AcaoVista[];
}

/** Tabela densa da ui com linhas em texto. Linha com `destino` abre a rota (mouse, Enter e Espaço). */
export function TabelaVista({ colunas, linhas, vazio, acoes }: { colunas: readonly ColunaVista[]; linhas: readonly LinhaDados[]; vazio: string; acoes?: { rota: string; rotaDaPagina: string } }) {
  const router = useRouter();
  const cols: ColunaTabela<LinhaDados>[] = colunas.map((c) => ({ id: c.id, titulo: c.rotulo, tipo: c.tipo ?? (c.numerica ? 'numero' : 'texto'), ...(c.largura ? { largura: c.largura } : {}), celula: (l) => { const x = l.selos?.[c.id]; return x && x.length > 0 ? <span className="selos">{x.map((v) => <Selo key={v.texto} selo={v} />)}</span> : (c.tipo === 'dinheiro' || c.tipo === 'numero' || c.tipo === 'data' ? <span className="sem-quebra">{l.celulas[c.id] ?? ''}</span> : (l.celulas[c.id] ?? '')); } }));
  if (acoes && linhas.some((l) => l.acao || l.maisAcoes?.length)) {
    cols.push({ id: '__acoes', titulo: 'Ações', celula: (l) => { const todas = [...(l.acao ? [l.acao] : []), ...(l.maisAcoes ?? [])]; return todas.length > 0 ? <AcoesDetalhe acoes={todas} rota={acoes.rota} rotaDaPagina={acoes.rotaDaPagina} origem="linha" menu comPrincipal={Boolean(l.acao)} {...((l.nomeMenu ?? l.rotulo) ? { rotuloLinha: (l.nomeMenu ?? l.rotulo)! } : {})} /> : null; } });
  }
  const temAcoes = cols.some((c) => c.id === '__acoes');
  const clicavel = linhas.some((l) => l.destino);
  // Celular: a 1ª coluna e a coluna Código (quando não é a 1ª) ficam fixas; a posição do Código vai no atributo e o CSS único (globals.css) fixa a coluna.
  // A 1ª coluna fixa tem a largura do conteúdo (maior texto entre cabeçalho e linhas, em ch), no máximo 8rem; texto longo vira reticências (globals.css).
  const nPrimeira = colunas.length > 0 ? Math.max(colunas[0]!.rotulo.length, ...linhas.map((l) => (l.celulas[colunas[0]!.id] ?? '').length)) : 0;
  const iCodigo = colunas.findIndex((c) => c.id === 'codigo' || c.id.endsWith('__codigo'));
  return (
    <div className={temAcoes ? 'tabela-rolavel com-acoes cabeca-acoes-so-leitor' : 'tabela-rolavel'} {...(iCodigo > 0 ? { 'data-codigo-col': iCodigo + 1 } : {})} style={{ '--mx-largura-coluna-fixa': `min(8rem, calc(${nPrimeira}ch + 2rem))` } as CSSProperties}>
    <TabelaDensa
      colunas={cols}
      linhas={[...linhas]}
      chaveLinha={(l) => l.chave}
      textoVazio={vazio}
      {...(clicavel ? { aoClicarLinha: (l: LinhaDados) => l.destino && router.push(l.destino), rotuloLinha: (l: LinhaDados) => l.rotulo ?? 'Abrir' } : {})}
    />
    </div>
  );
}
