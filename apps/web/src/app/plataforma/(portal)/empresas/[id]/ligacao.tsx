import type { ReactNode } from 'react';
import { SeloTom } from '@/components/selo-tom';
import type { FichaLigacao, Ligacao } from '@/lib/config/ligacoes';

/** Título "De → Para" (docs/design/integracao-duas-ligacoes): a seta é só visual; o leitor ouve "De para o/a Para". */
export function TituloLigacao({ ligacao, id, nivel = 'h2' }: { ligacao: Ligacao; id: string; nivel?: 'h2' | 'h3' }) {
  const Nivel = nivel;
  return (
    <Nivel id={id}>
      {ligacao.de.nome} <span className="seta" aria-hidden="true">→</span>
      <span className="sr-only"> para {ligacao.para.artigo} </span> {ligacao.para.nome}
    </Nivel>
  );
}

/**
 * A ficha da ligação na grade da simulação aprovada (445e459): Código, Ambiente (só na saída), Último contato e Chave, lado a lado; o
 * destino da saída ("Macuxi FDV") entra como valor. A Situação vai para o selo na linha do título (`SeloDaLigacao`); o apoio fica abaixo.
 */
export function FichaDaLigacao({ ficha, rotulo, semChave = false, extras = [], aoLado }: { ficha: FichaLigacao; rotulo: string; /** Itens a mais na mesma linha (Enviados e Aceitos da saída). */ extras?: readonly { id: string; rotulo: string; valor: string }[]; /** A Chave sai da ficha quando o campo "Copiar chave" a mostra (com o começo no rótulo). */ semChave?: boolean; /** Campo que entra na mesma linha da ficha (a chave, com Ver e Copiar). */ aoLado?: ReactNode }) {
  return (
    <>
      <div className={aoLado ? 'ficha-linha' : undefined}>
      <dl className="ficha" aria-label={rotulo}>
        {ficha.nome && <div><dt>Nome</dt><dd>{ficha.nome}</dd></div>}
        <div><dt>Código</dt><dd className="sem-quebra">{ficha.codigo}</dd></div>
        {ficha.ambiente && <div><dt>Ambiente</dt><dd>{ficha.ambiente}</dd></div>}
        {ficha.ligadoA && <div><dt>Ligado a</dt><dd>{ficha.ligadoA}</dd></div>}
        <div><dt>Último contato</dt><dd>{ficha.ultimoContato}</dd></div>
        {!semChave && <div><dt>Chave</dt><dd>{ficha.chave}</dd></div>}
        {extras.map((c) => <div key={c.id}><dt>{c.rotulo}</dt><dd className="numero">{c.valor}</dd></div>)}
      </dl>
      {aoLado}
      </div>
      {ficha.apoio.map((a) => <p key={a} className="apoio apoio-situacao">{a}</p>)}
    </>
  );
}

/** Situação da ligação: selo com texto (a cor nunca fala sozinha), à direita do título. Sem chave, não há selo. */
export function SeloDaLigacao({ ficha }: { ficha: FichaLigacao | null }) {
  return ficha ? <SeloTom tom={ficha.situacao.tom}>{ficha.situacao.texto}</SeloTom> : null;
}

/** Cartão de uma ligação: título e selo numa linha, depois o cartão com a ficha, a tabela e UMA barra de botões (regra 12). */
export function CartaoLigacao({ ligacao, ficha = null, titulo, children }: { ligacao: Ligacao; ficha?: FichaLigacao | null; /** Título próprio no lugar de "De → Para" (a tela do FDV usa "Chave da API e status"). */ titulo?: string; children: ReactNode }) {
  const id = `h-ligacao-${ligacao.id}`;
  return (
    <section className="bloco ligacao" aria-labelledby={id}>
      <div className="cabeca-ligacao">
        {titulo ? <h2 id={id}>{titulo}</h2> : <TituloLigacao ligacao={ligacao} id={id} />}
        <SeloDaLigacao ficha={ficha} />
      </div>
      <div className="cartao-ligacao">{children}</div>
    </section>
  );
}
