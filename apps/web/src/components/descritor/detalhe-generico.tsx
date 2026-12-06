import { BotaoAtualizar } from '@/components/botao-atualizar';
import type { DetalheVista } from '@/lib/descritor/tipos';
import { AcoesDetalhe } from './acoes-detalhe';
import { FaixaPendencias, Selo, TabelaVista } from './ui-cliente';

/**
 * Detalhe genérico a partir da vista (Onda 1 — regras 11 e 12): cabeçalho, pendências, tabelas em `.cartao-tabela`,
 * decisão, histórico e uma única barra de ações fixa no rodapé (downloads disponíveis + ações disponíveis + Atualizar,
 * sem botões mortos nem link "Voltar para a lista" duplicando a trilha).
 */
export function DetalheGenerico({ vista, rota, rotaDaPagina }: { vista: DetalheVista; rota: string; rotaDaPagina: string; voltar?: string }) {
  const downloadsAtivos = (vista.downloads ?? []).filter((d) => !d.desabilitado);
  const acoesAtivas = vista.acoes.filter((a) => !a.desabilitada);

  return (
    <article>
      {vista.faixa && <p className="faixa-aviso faixa-homologacao" role="status">{vista.faixa}</p>}
      <h1>{vista.titulo} {vista.selo && <Selo selo={vista.selo} />}</h1>
      <dl className="dados">{vista.cabecalho.map((c) => <div key={c.rotulo} className={c.linhaInteira ? 'dado-linha-inteira' : undefined}><dt>{c.rotulo}</dt><dd className={c.numerico ? 'num' : undefined}>{c.valor || '—'}</dd></div>)}</dl>
      <FaixaPendencias itens={vista.pendencias.map((p) => ({ nivel: p.bloqueante ? 'bloqueante' : 'aceitavel', codigoRn: p.codigoRn, texto: p.texto }))} />
      {vista.tabelas.map((t) => (
        <section key={t.titulo}>
          <h3>{t.titulo}</h3>
          <div className="cartao-tabela">
            <div className="tabela-rolavel com-sinal-rolagem">
              <TabelaVista colunas={t.colunas} linhas={t.linhas.map((l, i) => ({ chave: String(i), celulas: l }))} vazio="Nada a mostrar." />
            </div>
          </div>
        </section>
      ))}
      {vista.decisao && vista.decisao.length > 0 && (
        <section><h3>Decisão</h3><dl className="dados">{vista.decisao.map((c) => <div key={c.rotulo}><dt>{c.rotulo}</dt><dd>{c.valor || '—'}</dd></div>)}</dl></section>
      )}
      {vista.historico && (
        <section>
          <h3>Histórico</h3>
          {vista.historico.length === 0 ? <p className="apoio">Sem eventos.</p> : <ol>{vista.historico.map((e, i) => <li key={i}><span className="num">{e.quando}</span> · {e.texto}</li>)}</ol>}
        </section>
      )}
      <div className="rodape-pagina" role="region" aria-label="Ações da página">
        <div className="barra-acoes" style={{ margin: 0 }}>
          {downloadsAtivos.map((d) => (
            <a
              key={d.rotulo}
              className={d.principal ? 'mx-botao' : 'mx-botao-secundario'}
              href={`/baixar-arquivo?${new URLSearchParams({ caminho: d.href }).toString()}`}
            >
              {d.rotulo}
            </a>
          ))}
          <BotaoAtualizar />
          {acoesAtivas.length > 0 && <AcoesDetalhe acoes={acoesAtivas} rota={rota} rotaDaPagina={rotaDaPagina} compacta />}
        </div>
      </div>
    </article>
  );
}
