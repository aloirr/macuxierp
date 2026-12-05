import type { Pedido } from '@macuxierp/pedido/contracts';
import { dadosDoDetalhe, resumoDoDetalhe, type ReferenciasDetalhe } from '@macuxierp/pedido/web';
import type { AcaoVista, DetalheVista } from '@/lib/descritor/tipos';
import { AcoesDetalhe } from '@/components/descritor/acoes-detalhe';
import { FaixaPendencias, Selo, TabelaVista } from '@/components/descritor/ui-cliente';
import './pedido.css';

/**
 * Detalhe do pedido (T-0158 / Onda 1): nove dados em 3×3 no bloco de 8 colunas, Resumo em 4, itens e barra única no
 * rodapé da página na ordem [Primário] [Secundário] [Destrutivo], sem "Voltar à lista" duplicando a trilha.
 */
export function DetalhePedido({ pedido, vista, referencias, fuso, rota, rotaDaPagina, faturar }: { pedido: Pedido; vista: DetalheVista; referencias: ReferenciasDetalhe; fuso: string; voltar?: string; rota: string; rotaDaPagina: string; faturar: AcaoVista | null }) {
  const dados = dadosDoDetalhe(pedido, referencias, fuso);
  const resumo = resumoDoDetalhe(pedido);
  // Ordem padrão: primário (Faturar) à esquerda, secundários no meio e destrutivo (Cancelar) à direita.
  const acoes = [...(faturar ? [faturar] : []), ...vista.acoes.filter((a) => a.id !== 'cancelar'), ...vista.acoes.filter((a) => a.id === 'cancelar')];
  return (
    <article className="pedido-detalhe">
      <h1>{vista.titulo} {vista.selo && <Selo selo={vista.selo} />}{resumo.selo && <> <Selo selo={{ texto: resumo.selo.texto, tom: resumo.selo.tom }} /></>}</h1>
      <div className="pedido-grade">
        <section className="bloco-pedido bloco-8" aria-labelledby="t-dados">
          <h2 id="t-dados">Dados do pedido</h2>
          <dl className="cartao-pedido dados-3">
            {dados.map((d) => <div key={d.rotulo}><dt>{d.rotulo}</dt><dd>{d.valor}</dd></div>)}
          </dl>
        </section>
        <section className="bloco-pedido bloco-4" aria-labelledby="t-resumo">
          <h2 id="t-resumo">Resumo</h2>
          <div className="cartao-pedido">
            <dl className="resumo-pedido">
              {resumo.linhas.map((l) => <div key={l.rotulo} className={`resumo-${l.tipo}`}><dt>{l.rotulo}</dt><dd>{l.valor}</dd></div>)}
            </dl>
          </div>
        </section>
        {vista.pendencias.length > 0 && (
          <div className="bloco-12"><FaixaPendencias itens={vista.pendencias.map((p) => ({ nivel: p.bloqueante ? 'bloqueante' : 'aceitavel', codigoRn: p.codigoRn, texto: p.texto }))} /></div>
        )}
        {vista.tabelas.map((t) => (
          <section key={t.titulo} className="bloco-pedido bloco-12" aria-labelledby="t-itens">
            <h2 id="t-itens">{t.titulo}</h2>
            <div className="cartao-tabela"><TabelaVista colunas={t.colunas} linhas={t.linhas.map((l, i) => ({ chave: String(i), celulas: l }))} vazio="Nada a mostrar." /></div>
          </section>
        ))}
        {vista.decisao && vista.decisao.length > 0 && (
          <section className="bloco-pedido bloco-12" aria-labelledby="t-decisao">
            <h2 id="t-decisao">Decisão</h2>
            <dl className="cartao-pedido dados-3">{vista.decisao.map((c) => <div key={c.rotulo}><dt>{c.rotulo}</dt><dd>{c.valor || '—'}</dd></div>)}</dl>
          </section>
        )}
        {vista.historico && vista.historico.length > 0 && (
          <section className="bloco-pedido bloco-12" aria-labelledby="t-historico">
            <h2 id="t-historico">Histórico</h2>
            <ol className="cartao-pedido historico-pedido">{vista.historico.map((e, i) => <li key={i}><span className="num">{e.quando}</span> · {e.texto}</li>)}</ol>
          </section>
        )}
      </div>
      {acoes.length > 0 && (
        <div className="pedido-rodape">
          <div className="barra-acoes barra-pagina">
            <AcoesDetalhe acoes={acoes} rota={rota} rotaDaPagina={rotaDaPagina} compacta />
          </div>
        </div>
      )}
    </article>
  );
}
