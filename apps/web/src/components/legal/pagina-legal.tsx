import type { CSSProperties } from 'react';
import { AssinaturaErp } from '@macuxierp/ui/marca';
import { DOCUMENTOS_LEGAIS, lerDocumentoLegal, type Bloco, type DocumentoLegal, type ItemLista } from '@/lib/legal-fonte';
import { ALTURA_TOPO } from '@/lib/marca-topo';
import { TextoInline } from './texto-inline';

function Itens({ itens }: { itens: ItemLista[] }) {
  return (
    <ul>
      {itens.map((it, i) => (
        <li key={i}><TextoInline texto={it.texto} />{it.filhos.length > 0 && <Itens itens={it.filhos} />}</li>
      ))}
    </ul>
  );
}

function Blocos({ blocos }: { blocos: Bloco[] }) {
  return blocos.map((b, i) => {
    if (b.tipo === 'p') return <p key={i}><TextoInline texto={b.texto} /></p>;
    if (b.tipo === 'aviso') return <p key={i} className="legal-aviso"><TextoInline texto={b.texto} /></p>;
    if (b.tipo === 'lista') return <Itens key={i} itens={b.itens} />;
    return (
      <div key={i} className="legal-tabela" role="region" tabIndex={0} aria-label="Tabela">
        <table>
          <thead><tr>{b.cabecalho.map((c, j) => <th key={j} scope="col"><TextoInline texto={c} /></th>)}</tr></thead>
          <tbody>{b.linhas.map((l, j) => <tr key={j}>{l.map((c, k) => <td key={k}><TextoInline texto={c} /></td>)}</tr>)}</tbody>
        </table>
      </div>
    );
  });
}

/** T-0154: página pública (sem login, sem tenant, sem API). Topo claro (simulação T1 aprovada) com a assinatura positiva, índice "Nesta página" e texto de leitura. */
export function PaginaLegal({ qual }: { qual: DocumentoLegal }) {
  const doc = lerDocumentoLegal(qual);
  const outro: DocumentoLegal = qual === 'termos' ? 'privacidade' : 'termos';
  return (
    <>
      <header className="topo topo-bko topo-claro" style={{ '--altura-topo': `${ALTURA_TOPO}px` } as CSSProperties}>
        <div className="legal-topo-miolo">
        <a className="marca" href="/" aria-label="Macuxi ERP, início"><AssinaturaErp variante="A" fundo="branco" altura={32} /></a>
        <span className="espaco" />
        <nav className="legal-nav" aria-label="Documentos legais">
          {(Object.keys(DOCUMENTOS_LEGAIS) as DocumentoLegal[]).map((k) => (
            <a key={k} href={DOCUMENTOS_LEGAIS[k].rota} aria-current={k === qual ? 'page' : undefined}>{DOCUMENTOS_LEGAIS[k].rotulo}</a>
          ))}
        </nav>
        </div>
      </header>
      <div className="legal">
        <details className="legal-indice">
          <summary>Nesta página</summary>
          <nav aria-label="Nesta página">
            <ul>{doc.secoes.map((s) => <li key={s.id}><a href={`#${s.id}`}>{s.titulo}</a></li>)}</ul>
          </nav>
        </details>
        <main id="conteudo" className="legal-texto">
          <h1>{doc.titulo.replace(/ — Macuxi ERP$/, '')}</h1>
          <Blocos blocos={doc.abertura} />
          {doc.secoes.map((s) => (
            <section key={s.id} id={s.id} aria-labelledby={`${s.id}-t`}>
              <h2 id={`${s.id}-t`}>{s.titulo}</h2>
              <Blocos blocos={s.blocos} />
            </section>
          ))}
          <div className="legal-rodape-acoes" role="navigation" aria-label="Ações da página legal">
            <a className="mx-botao mx-botao-secundario" href={DOCUMENTOS_LEGAIS[outro].rota}>
              Ler {DOCUMENTOS_LEGAIS[outro].rotulo}
            </a>
            <a className="mx-botao mx-botao-neutro" href="/">
              Voltar ao início
            </a>
          </div>
        </main>
      </div>
    </>
  );
}
