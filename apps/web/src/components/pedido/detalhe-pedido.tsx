import type { Pedido } from '@macuxierp/pedido/contracts';
import {
  calcularGatilhoFreteCifPedido,
  criticasDoDetalhe,
  dadosDoDetalhe,
  itensComCortesDoDetalhe,
  passosStepperOperacional,
  resumoDoDetalhe,
  simularImpostosPedido,
  type ReferenciasDetalhe,
} from '@macuxierp/pedido/web';
import { formatarValorCentavos } from '@macuxierp/platform-sdk/formatar';
import type { AcaoVista, DetalheVista } from '@/lib/descritor/tipos';
import { BotaoAtualizar } from '@/components/botao-atualizar';
import { AcoesDetalhe } from '@/components/descritor/acoes-detalhe';
import { AvisoCadastroSalvo } from '@/components/descritor/janela-cadastro';
import { FaixaPendencias, Selo, TabelaVista } from '@/components/descritor/ui-cliente';
import './pedido.css';

export interface RegraComercialFilialDetalhe {
  readonly minimo_cif_cents?: number;
  readonly minimo_faturamento_cents?: number;
  readonly modalidade_frete_padrao?: string | null;
}

const reais = (c: number): string => `R$\u00a0${formatarValorCentavos(c)}`;
const qtdFmt = (q: number): string => (Number.isInteger(q) ? String(q) : q.toLocaleString('pt-BR', { maximumFractionDigits: 4 }));

/**
 * Detalhe do pedido (T-0158 / T-0220 / Fase 2): dados em 3×3 (8 cols) + Resumo (4 cols), stepper horizontal de
 * `posicao_operacional`, bloco de críticas (só quando houver), tabela Modelo 1 de itens com `Qtd pedida`,
 * `Qtd atendida` e `Corte`, bloco inferior 12 colunas (`Frete CIF grátis` + `Resumo fiscal por fora`) e
 * barra única de ações no rodapé [Primário] [Secundário] [Destrutivo].
 */
export function DetalhePedido({
  pedido,
  vista,
  referencias,
  fuso,
  rota,
  rotaDaPagina,
  faturar,
  regraFilial,
}: {
  pedido: Pedido;
  vista: DetalheVista;
  referencias: ReferenciasDetalhe;
  fuso: string;
  voltar?: string;
  rota: string;
  rotaDaPagina: string;
  faturar: AcaoVista | null;
  regraFilial?: RegraComercialFilialDetalhe | null;
}) {
  const dados = dadosDoDetalhe(pedido, referencias, fuso);
  const resumo = resumoDoDetalhe(pedido);
  const passos = passosStepperOperacional(pedido);
  const criticas = criticasDoDetalhe(pedido);
  const itensCortes = itensComCortesDoDetalhe(pedido);
  const minimoCif = regraFilial?.minimo_cif_cents ?? 0;
  const cif = calcularGatilhoFreteCifPedido({ valor_pedido_cents: pedido.total_centavos, minimo_cif_cents: minimoCif });
  const pctCif = Math.min(100, Math.round(cif.percentual_bps / 100));
  const modalidadeFrete = (pedido.frete?.modalidade ?? regraFilial?.modalidade_frete_padrao ?? 'CIF').toUpperCase();
  const impostos = simularImpostosPedido({
    suframa_ativo: false,
    itens:
      pedido.itens.length > 0
        ? pedido.itens.map((i) => ({
            sequencia: i.sequencia,
            produto_id: i.produto_id,
            quantidade_escala4: i.quantidade,
            valor_unitario_cents: i.preco_unitario_centavos,
            desconto_cents: i.desconto_centavos,
            mva_bp: 0,
            aliquota_icms_proprio_bp: 0,
            aliquota_icms_st_bp: 0,
            aliquota_ipi_bp: 0,
            desconto_suframa_bp: 0,
          }))
        : [
            {
              sequencia: 1,
              quantidade_escala4: 10_000,
              valor_unitario_cents: pedido.total_centavos,
              desconto_cents: 0,
              mva_bp: 0,
              aliquota_icms_proprio_bp: 0,
              aliquota_icms_st_bp: 0,
              aliquota_ipi_bp: 0,
              desconto_suframa_bp: 0,
            },
          ],
  });

  // Ordem padrão: primário (Faturar) à esquerda, secundários no meio e destrutivo (Cancelar) à direita.
  const acoes = [...(faturar ? [faturar] : []), ...vista.acoes.filter((a) => a.id !== 'cancelar'), ...vista.acoes.filter((a) => a.id === 'cancelar')];
  const tabelasComplementares = itensCortes.length > 0 ? vista.tabelas.filter((t) => t.titulo !== 'Itens') : vista.tabelas;

  return (
    <article className="pedido-detalhe">
      <h1>
        {vista.titulo} {vista.selo && <Selo selo={vista.selo} />}
        {resumo.selo && (
          <>
            {' '}
            <Selo selo={{ texto: resumo.selo.texto, tom: resumo.selo.tom }} />
          </>
        )}
      </h1>
      <div className="pedido-grade">
        <section className="bloco-pedido bloco-8" aria-labelledby="t-dados">
          <h2 id="t-dados">Dados do pedido</h2>
          <dl className="cartao-pedido dados-3">
            {dados.map((d) => (
              <div key={d.rotulo}>
                <dt>{d.rotulo}</dt>
                <dd>{d.valor}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="bloco-pedido bloco-4" aria-labelledby="t-resumo">
          <h2 id="t-resumo">Resumo</h2>
          <div className="cartao-pedido">
            <dl className="resumo-pedido">
              {resumo.linhas.map((l) => (
                <div key={l.rotulo} className={`resumo-${l.tipo}`}>
                  <dt>{l.rotulo}</dt>
                  <dd>{l.valor}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* T-0220: Stepper horizontal 4 colunas (Recebido -> Liberado -> Separação -> Faturado) */}
        <section className="bloco-12 stepper-operacional" aria-label="Estágio operacional do pedido">
          {passos.map((passo) => (
            <div
              key={passo.id}
              className={`step-item step-${passo.estado}`}
              aria-current={passo.estado === 'atual' ? 'step' : undefined}
            >
              <span className="step-num">{passo.numero}</span>
              <div className="step-texto">
                <span className="step-titulo">
                  {passo.titulo}
                  {passo.seloExcecao && (
                    <span className={`selo-excecao selo-excecao-${passo.seloExcecao.tom}`}>
                      {passo.seloExcecao.texto}
                    </span>
                  )}
                </span>
                <span className="step-apoio">{passo.apoio}</span>
              </div>
            </div>
          ))}
        </section>

        {/* T-0220: Bloco de críticas estruturadas — exibido SOMENTE quando houver críticas */}
        {criticas.length > 0 && (
          <section className="bloco-12 bloco-criticas" aria-labelledby="t-criticas">
            <h2 id="t-criticas" className="criticas-titulo">
              Críticas do pedido ({criticas.length})
            </h2>
            <ul className="criticas-lista">
              {criticas.map((c, idx) => (
                <li key={`${c.codigo}-${idx}`} className="critica-linha">
                  <div className="critica-principal">
                    <span className="critica-codigo">{c.codigo}</span>
                    <span className="critica-msg">{c.mensagem}</span>
                  </div>
                  <span className="critica-severidade">
                    {c.severidade === 'erro' ? 'Bloqueio' : c.severidade === 'aviso' ? 'Atenção' : 'Informativo'}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {vista.pendencias.length > 0 && (
          <div className="bloco-12">
            <FaixaPendencias
              itens={vista.pendencias.map((p) => ({
                nivel: p.bloqueante ? 'bloqueante' : 'aceitavel',
                codigoRn: p.codigoRn,
                texto: p.texto,
              }))}
            />
          </div>
        )}

        {/* T-0220: Tabela Modelo 1 de Itens do pedido com Qtd pedida, Qtd atendida e Corte */}
        {itensCortes.length > 0 && (
          <section className="bloco-pedido bloco-12" aria-labelledby="t-itens-cortes">
            <h2 id="t-itens-cortes">Itens do pedido ({itensCortes.length})</h2>
            <div className="tabela-modelo1-wrap">
              <table className="tabela-modelo1">
                <thead>
                  <tr>
                    <th scope="col">Código</th>
                    <th scope="col" className="col-num">Qtd pedida</th>
                    <th scope="col" className="col-num">Qtd atendida</th>
                    <th scope="col" className="col-num">Corte</th>
                    <th scope="col">Produto</th>
                    <th scope="col">UN</th>
                    <th scope="col" className="col-num">Unitário</th>
                    <th scope="col" className="col-num">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {itensCortes.map((it) => (
                    <tr key={it.sequencia} className={it.tem_corte ? 'linha-excecao' : undefined}>
                      <td className="cod-cell">{it.codigo}</td>
                      <td className="col-num">{qtdFmt(it.quantidade_pedida)}</td>
                      <td className="col-num">{qtdFmt(it.quantidade_atendida)}</td>
                      <td className="col-num">
                        {it.tem_corte ? (
                          <span className="selo-excecao selo-excecao-aviso" title={it.motivo_corte ?? undefined}>
                            {qtdFmt(it.quantidade_cortada)} · Corte parcial
                          </span>
                        ) : (
                          <span className="texto-sec">0</span>
                        )}
                      </td>
                      <td>{it.descricao}</td>
                      <td>{it.unidade}</td>
                      <td className="col-num">{reais(it.preco_unitario_centavos)}</td>
                      <td className="col-num texto-forte">{reais(it.subtotal_centavos)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {tabelasComplementares.map((t) => (
          <section key={t.titulo} className="bloco-pedido bloco-12" aria-labelledby="t-itens">
            <h2 id="t-itens">{t.titulo}</h2>
            <div className="cartao-tabela">
              <TabelaVista
                colunas={t.colunas}
                linhas={t.linhas.map((l, i) => ({ chave: String(i), celulas: l }))}
                vazio="Nada a mostrar."
              />
            </div>
          </section>
        ))}

        {/* T-0225 + T-0224: Bloco inferior 12 colunas — Frete CIF grátis (7) + Resumo fiscal por fora (5) */}
        <section className="bloco-pedido bloco-7" aria-labelledby="t-frete-cif">
          <h2 id="t-frete-cif">Frete CIF grátis</h2>
          <div className="cartao-pedido">
            <div className="cif-linha-topo">
              <span className="rotulo-micro">Gatilho da filial</span>
              {minimoCif > 0 ? (
                cif.atingido ? (
                  <span className="cif-destaque-ok">Frete CIF grátis atingido</span>
                ) : (
                  <span className="cif-destaque-falta">Faltam {reais(cif.faltam_cents)} para Frete CIF grátis</span>
                )
              ) : (
                <span className="cif-destaque-ok">Sem mínimo CIF configurado</span>
              )}
            </div>
            {minimoCif > 0 && (
              <div
                className="cif-barra-trilha"
                role="progressbar"
                aria-valuenow={pctCif}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Progresso para Frete CIF grátis"
              >
                <div className={`cif-barra-fill${cif.atingido ? '' : ' falta'}`} style={{ width: `${pctCif}%` }} />
              </div>
            )}
            <div className="regra-grid">
              <div className="regra-item">
                <span className="rotulo-micro">Mínimo CIF</span>
                <span className="regra-valor">{minimoCif > 0 ? reais(minimoCif) : '—'}</span>
              </div>
              <div className="regra-item">
                <span className="rotulo-micro">Valor do pedido</span>
                <span className="regra-valor">{reais(pedido.total_centavos)}</span>
              </div>
              <div className="regra-item">
                <span className="rotulo-micro">Modalidade</span>
                <span className="regra-valor">{modalidadeFrete}</span>
              </div>
            </div>
          </div>
        </section>

        <section className="bloco-pedido bloco-5" aria-labelledby="t-resumo-fiscal">
          <h2 id="t-resumo-fiscal">Resumo fiscal (impostos por fora)</h2>
          <div className="cartao-pedido">
            <div className="resumo-fiscal-lista">
              <div className="fiscal-linha">
                <span className="texto-sec">Subtotal mercadorias</span>
                <span className="num texto-forte">{reais(impostos.subtotal_cents)}</span>
              </div>
              <div className="fiscal-linha">
                <span className="texto-sec">ICMS-ST</span>
                <span className="num">{reais(impostos.icms_st_cents)}</span>
              </div>
              <div className="fiscal-linha">
                <span className="texto-sec">IPI</span>
                <span className="num">{reais(impostos.ipi_cents)}</span>
              </div>
              <div className="fiscal-linha">
                <span className="texto-sec">Desconto SUFRAMA (ZFM)</span>
                <span className="num">{impostos.desconto_suframa_cents > 0 ? `- ${reais(impostos.desconto_suframa_cents)}` : reais(0)}</span>
              </div>
              <div className="fiscal-linha total">
                <span>Total com impostos</span>
                <span className="num">{reais(impostos.total_com_impostos_cents)}</span>
              </div>
            </div>
          </div>
        </section>

        {vista.decisao && vista.decisao.length > 0 && (
          <section className="bloco-pedido bloco-12" aria-labelledby="t-decisao">
            <h2 id="t-decisao">Decisão</h2>
            <dl className="cartao-pedido dados-3">
              {vista.decisao.map((c) => (
                <div key={c.rotulo}>
                  <dt>{c.rotulo}</dt>
                  <dd>{c.valor || '—'}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        {vista.historico && vista.historico.length > 0 && (
          <section className="bloco-pedido bloco-12" aria-labelledby="t-historico">
            <h2 id="t-historico">Histórico</h2>
            <ol className="cartao-pedido historico-pedido">
              {vista.historico.map((e, i) => (
                <li key={i}>
                  <span className="num">{e.quando}</span> · {e.texto}
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
      <AvisoCadastroSalvo />
      <div className="pedido-rodape rodape-pagina" role="region" aria-label="Ações da página">
        <div className="barra-acoes barra-pagina">
          {acoes.filter((a) => a.id !== 'cancelar').length > 0 && (
            <AcoesDetalhe acoes={acoes.filter((a) => a.id !== 'cancelar')} rota={rota} rotaDaPagina={rotaDaPagina} compacta />
          )}
          <BotaoAtualizar />
          {acoes.filter((a) => a.id === 'cancelar').length > 0 && (
            <AcoesDetalhe acoes={acoes.filter((a) => a.id === 'cancelar')} rota={rota} rotaDaPagina={rotaDaPagina} compacta />
          )}
        </div>
      </div>
    </article>
  );
}
