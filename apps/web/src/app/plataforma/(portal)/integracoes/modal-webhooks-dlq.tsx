'use client';
import type { EventoWebhookAssinavel } from '@macuxierp/platform-sdk/api-v1';
import type {
  CredencialApiRestComWebhooks,
  EntregaWebhookDlqResumo,
  WebhookApiRestComSegredo,
  WebhookApiRestResumo,
} from '@macuxierp/platform-sdk/portal-api-rest';
import { Dialogo, MenuAcoes, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useCallback, useEffect, useId, useRef, useState, useTransition } from 'react';
import {
  criarWebhookApiRestAcao,
  editarWebhookApiRestAcao,
  listarDlqWebhookApiRestAcao,
  listarWebhooksApiRestAcao,
  reprocessarDlqWebhookApiRestAcao,
  rotacionarSegredoWebhookApiRestAcao,
  testarWebhookApiRestAcao,
} from '@/lib/acoes-cliente';
import {
  EVENTOS_WEBHOOK_DESTAQUE,
  GRUPOS_EVENTOS_WEBHOOK,
  formatarInstanteApiRest,
  formatarUltimoEnvioWebhook,
  situacaoWebhookApiRest,
  validarWebhookApiRest,
} from '@/lib/config/api-rest';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';

/**
 * Modal completo "Webhooks e fila de falhas · <Software>" (960 px, `tamanho="grande"`):
 * - Lista todos os webhooks vinculados à credencial, com ações de editar, pausar/ativar, testar e rotacionar segredo;
 * - Permite cadastrar ou editar um webhook selecionando qualquer evento oficial de `EVENTOS_WEBHOOK_ASSINAVEIS`;
 * - Exibe a Fila de falhas (DLQ) com ação "Reprocessar" (`POST .../webhooks/dlq/:entregaId/reprocessar`).
 */
export function ModalWebhooksDlq({
  empresaId,
  credencial,
  fuso,
  podeEditar,
  dlqInicial,
  aoAtualizar,
  aoGerarSegredo,
  aoFechar,
}: {
  empresaId: string;
  credencial: CredencialApiRestComWebhooks;
  fuso: string;
  podeEditar: boolean;
  /** Opcional para renderização estática em testes sem efeito assíncrono. */
  dlqInicial?: readonly EntregaWebhookDlqResumo[];
  aoAtualizar: () => void;
  aoGerarSegredo: (criado: WebhookApiRestComSegredo) => void;
  aoFechar: () => void;
}) {
  const idForm = useId();
  const somenteLeitura = !podeEditar || !credencial.ativo;
  const [webhooks, setWebhooks] = useState<WebhookApiRestResumo[]>(credencial.webhooks);
  const webhooksRef = useRef<WebhookApiRestResumo[]>(credencial.webhooks);
  const [dlq, setDlq] = useState<EntregaWebhookDlqResumo[]>(dlqInicial ? [...dlqInicial] : []);
  const [carregandoDlq, setCarregandoDlq] = useState(dlqInicial === undefined);
  const [modoForm, setModoForm] = useState<'fechado' | 'novo' | 'editar'>('fechado');
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [eventos, setEventos] = useState<EventoWebhookAssinavel[]>([...EVENTOS_WEBHOOK_DESTAQUE]);
  const [ativoForm, setAtivoForm] = useState(true);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [pendente, iniciar] = useTransition();
  const [retorno, chaveRetorno, mostrarRetorno, limparRetorno] = useResultado();

  useEffect(() => {
    setWebhooks(credencial.webhooks);
    webhooksRef.current = credencial.webhooks;
  }, [credencial.webhooks]);

  const carregarDlqDaCredencial = useCallback(
    async (listaWh: readonly WebhookApiRestResumo[]) => {
      if (listaWh.length === 0) {
        return { ok: true as const, itens: [] as EntregaWebhookDlqResumo[] };
      }
      const respostas = await Promise.all(
        listaWh.map((wh) => listarDlqWebhookApiRestAcao(empresaId, { webhookId: wh.id, limite: 50 })),
      );
      const mapa = new Map<string, EntregaWebhookDlqResumo>();
      let erro: string | null = null;
      for (const r of respostas) {
        if (r.ok) {
          for (const item of r.valor.itens) mapa.set(item.id, item);
        } else if (!erro) {
          erro = r.erro || 'Não foi possível carregar a fila de falhas.';
        }
      }
      const itens = Array.from(mapa.values()).sort((a, b) => b.criado_em.localeCompare(a.criado_em));
      return erro ? { ok: false as const, erro, itens } : { ok: true as const, itens };
    },
    [empresaId],
  );

  const recarregar = useCallback(
    async (preservarRetorno = false) => {
      setCarregandoDlq(true);
      if (!preservarRetorno) limparRetorno();
      const rWh = await listarWebhooksApiRestAcao(empresaId, credencial.id);
      let listaWh = webhooksRef.current;
      if (rWh.ok) {
        listaWh = rWh.valor.itens;
        setWebhooks(rWh.valor.itens);
        webhooksRef.current = rWh.valor.itens;
      } else {
        mostrarRetorno(resultadoErro(rWh.erro || 'Não foi possível atualizar os webhooks.'));
      }
      const rDlq = await carregarDlqDaCredencial(listaWh);
      if (rDlq.ok) {
        setDlq(rDlq.itens);
      } else {
        if (rDlq.itens.length > 0) setDlq(rDlq.itens);
        if (rWh.ok) mostrarRetorno(resultadoErro(rDlq.erro));
      }
      setCarregandoDlq(false);
    },
    [empresaId, credencial.id, carregarDlqDaCredencial, limparRetorno, mostrarRetorno],
  );

  useEffect(() => {
    if (dlqInicial !== undefined) return;
    let ativo = true;
    setCarregandoDlq(true);
    void carregarDlqDaCredencial(credencial.webhooks).then((r) => {
      if (!ativo) return;
      if (r.ok) {
        setDlq(r.itens);
      } else {
        if (r.itens.length > 0) setDlq(r.itens);
        mostrarRetorno(resultadoErro(r.erro));
      }
      setCarregandoDlq(false);
    });
    return () => {
      ativo = false;
    };
  }, [credencial.webhooks, dlqInicial, carregarDlqDaCredencial, mostrarRetorno]);

  const abrirNovo = () => {
    limparRetorno();
    setCampos({});
    setEditandoId(null);
    setUrl('');
    setEventos([...EVENTOS_WEBHOOK_DESTAQUE]);
    setAtivoForm(true);
    setModoForm('novo');
  };

  const abrirEditar = (wh: WebhookApiRestResumo) => {
    limparRetorno();
    setCampos({});
    setEditandoId(wh.id);
    setUrl(wh.url);
    setEventos([...wh.eventos]);
    setAtivoForm(wh.ativo);
    setModoForm('editar');
  };

  const alternarEvento = (ev: EventoWebhookAssinavel, marcado: boolean) => {
    setEventos((atuais) => {
      const s = new Set(atuais);
      if (marcado) s.add(ev);
      else s.delete(ev);
      return Array.from(s);
    });
  };

  const salvarForm = () => {
    setCampos({});
    limparRetorno();
    const v = validarWebhookApiRest({ url, eventos });
    if (!v.ok) return setCampos(v.campos);

    iniciar(async () => {
      if (modoForm === 'editar' && editandoId) {
        const r = await editarWebhookApiRestAcao(empresaId, editandoId, {
          credencial_id: credencial.id,
          url: v.dados.url,
          eventos: v.dados.eventos,
          ativo: ativoForm,
        });
        if (!r.ok) {
          if (Object.keys(r.campos).length > 0) setCampos(r.campos);
          if (r.erro) mostrarRetorno(resultadoErro(r.erro));
          return;
        }
        setModoForm('fechado');
        mostrarRetorno(resultadoSucesso('Webhook atualizado.'));
        aoAtualizar();
        await recarregar(true);
        return;
      }

      const r = await criarWebhookApiRestAcao(empresaId, {
        credencial_id: credencial.id,
        url: v.dados.url,
        eventos: v.dados.eventos,
        ativo: ativoForm,
      });
      if (!r.ok) {
        if (Object.keys(r.campos).length > 0) setCampos(r.campos);
        if (r.erro) mostrarRetorno(resultadoErro(r.erro));
        return;
      }
      setModoForm('fechado');
      aoAtualizar();
      await recarregar(true);
      aoGerarSegredo(r.valor);
    });
  };

  const alternarAtivo = (wh: WebhookApiRestResumo) => {
    limparRetorno();
    iniciar(async () => {
      const r = await editarWebhookApiRestAcao(empresaId, wh.id, {
        credencial_id: credencial.id,
        url: wh.url,
        eventos: [...wh.eventos],
        ativo: !wh.ativo,
      });
      if (!r.ok) return mostrarRetorno(resultadoErro(r.erro || 'Não foi possível alterar a situação do webhook.'));
      mostrarRetorno(resultadoSucesso(wh.ativo ? 'Webhook pausado.' : 'Webhook ativado.'));
      aoAtualizar();
      await recarregar(true);
    });
  };

  const testar = (wh: WebhookApiRestResumo) => {
    limparRetorno();
    iniciar(async () => {
      const r = await testarWebhookApiRestAcao(empresaId, wh.id);
      if (!r.ok) return mostrarRetorno(resultadoErro(r.erro || 'Não foi possível enviar o teste do webhook.'));
      mostrarRetorno(resultadoSucesso('Evento de teste enfileirado (plataforma.webhook.teste@v1).'));
    });
  };

  const rotacionarSegredo = (wh: WebhookApiRestResumo) => {
    limparRetorno();
    iniciar(async () => {
      const r = await rotacionarSegredoWebhookApiRestAcao(empresaId, wh.id);
      if (!r.ok) return mostrarRetorno(resultadoErro(r.erro || 'Não foi possível rotacionar o segredo.'));
      aoAtualizar();
      await recarregar(true);
      aoGerarSegredo(r.valor);
    });
  };

  const reprocessarEntrega = (entregaId: string) => {
    limparRetorno();
    iniciar(async () => {
      const r = await reprocessarDlqWebhookApiRestAcao(empresaId, entregaId);
      if (!r.ok) return mostrarRetorno(resultadoErro(r.erro || 'Não foi possível reprocessar a entrega.'));
      mostrarRetorno(resultadoSucesso('Entrega recolocada na fila para reenvio.'));
      aoAtualizar();
      await recarregar(true);
    });
  };

  return (
    <Dialogo
      titulo={`Webhooks e fila de falhas · ${credencial.nome}`}
      tamanho="grande"
      aoFechar={aoFechar}
      rodape={
        <div className="barra-acoes">
          {modoForm !== 'fechado' ? (
            <>
              <button type="submit" form={idForm} className="mx-botao" disabled={pendente}>
                {pendente ? 'Salvando…' : modoForm === 'editar' ? 'Salvar webhook' : 'Criar webhook'}
              </button>
              <button type="button" className="mx-botao-secundario" onClick={() => setModoForm('fechado')}>
                Cancelar edição
              </button>
            </>
          ) : (
            <>
              {!somenteLeitura && (
                <button type="button" className="mx-botao" onClick={abrirNovo}>
                  + Novo webhook
                </button>
              )}
              <button
                type="button"
                className="mx-botao-secundario"
                disabled={pendente || carregandoDlq}
                onClick={() => void recarregar()}
              >
                ↻ Atualizar
              </button>
              <button type="button" className="mx-botao-secundario" onClick={aoFechar}>
                Fechar
              </button>
            </>
          )}
        </div>
      }
    >
      <ResultadoAcao resultado={retorno} chave={chaveRetorno} />

      {modoForm !== 'fechado' && (
        <form
          id={idForm}
          noValidate
          className="formulario"
          onSubmit={(ev) => {
            ev.preventDefault();
            salvarForm();
          }}
        >
          <label className="campo campo-col-8">
            <span>URL de destino (HTTPS) *</span>
            <input
              type="url"
              name="url"
              className="mono-rest"
              value={url}
              placeholder="https://api.seusistema.com.br/webhooks/macuxi-erp"
              aria-invalid={campos.url ? true : undefined}
              onChange={(ev) => setUrl(ev.target.value)}
            />
            {campos.url && (
              <small className="erro-campo" role="alert">
                {campos.url}
              </small>
            )}
          </label>

          <label className="campo campo-col-4">
            <span>Situação</span>
            <select
              name="ativo"
              value={ativoForm ? 'ativo' : 'inativo'}
              onChange={(ev) => setAtivoForm(ev.target.value === 'ativo')}
            >
              <option value="ativo">Ativo</option>
              <option value="inativo">Pausado</option>
            </select>
          </label>

          <div className="campo campo-col-12">
            <div className="matriz-cab">
              <span>Eventos assinados *</span>
              <div className="atalhos-selecao">
                <button
                  type="button"
                  className="link-atalho"
                  onClick={() => setEventos([...EVENTOS_WEBHOOK_DESTAQUE])}
                >
                  Principais (6)
                </button>
                <button
                  type="button"
                  className="link-atalho"
                  onClick={() => setEventos(GRUPOS_EVENTOS_WEBHOOK.flatMap((g) => [...g.eventos]))}
                >
                  Todos (19)
                </button>
                <button type="button" className="link-atalho" onClick={() => setEventos([])}>
                  Limpar
                </button>
              </div>
            </div>

            {GRUPOS_EVENTOS_WEBHOOK.map((grupo) => (
              <div key={grupo.id} className="secao-divisoria-rest">
                <h4 className="matriz-titulo">{grupo.titulo}</h4>
                <div className="lista-eventos-webhook">
                  {grupo.eventos.map((ev) => (
                    <label key={ev} className="evento-check" title={ev}>
                      <input
                        type="checkbox"
                        className="mx-checkbox"
                        checked={eventos.includes(ev)}
                        onChange={(e) => alternarEvento(ev, e.target.checked)}
                      />
                      <span>{ev}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}

            {campos.eventos && (
              <small className="erro-campo" role="alert">
                {campos.eventos}
              </small>
            )}
          </div>
        </form>
      )}

      {modoForm === 'fechado' && (
        <>
          <section aria-labelledby="titulo-lista-wh">
            <h3 id="titulo-lista-wh" className="matriz-titulo">
              Webhooks cadastrados ({webhooks.length})
            </h3>
            {webhooks.length === 0 ? (
              <p className="apoio">Nenhum webhook cadastrado para esta credencial.</p>
            ) : (
              <div className="lista-webhooks-dlq">
                {webhooks.map((wh) => {
                  const st = situacaoWebhookApiRest(wh);
                  return (
                    <div key={wh.id} className="item-webhook-dlq">
                      <div className="item-webhook-topo">
                        <span className="item-webhook-url">{wh.url}</span>
                        {st.classeSelo && <span className={`selo ${st.classeSelo}`}>{st.rotulo}</span>}
                        {wh.rotacao_ativa && <span className="selo selo-aviso">Rotação dupla 24 h</span>}
                      </div>
                      <dl className="ficha-webhook-rest">
                        <div>
                          <dt>Eventos</dt>
                          <dd className="num-rest">
                            {wh.eventos.length} {wh.eventos.length === 1 ? 'evento' : 'eventos'}
                          </dd>
                        </div>
                        <div>
                          <dt>Assinatura e último envio</dt>
                          <dd className="num-rest">{formatarUltimoEnvioWebhook(wh, fuso)}</dd>
                        </div>
                      </dl>
                      {!somenteLeitura && (
                        <div className="barra-acoes barra-bloco">
                          <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={() => abrirEditar(wh)}>
                            Editar
                          </button>
                          <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={() => testar(wh)}>
                            Testar
                          </button>
                          <button
                            type="button"
                            className="mx-botao-secundario"
                            disabled={pendente}
                            onClick={() => rotacionarSegredo(wh)}
                          >
                            Rotacionar segredo
                          </button>
                          <button
                            type="button"
                            className="mx-botao-secundario botao-direita"
                            disabled={pendente}
                            onClick={() => alternarAtivo(wh)}
                          >
                            {wh.ativo ? 'Pausar' : 'Ativar'}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="secao-divisoria-rest" aria-labelledby="titulo-dlq-wh">
            <h3 id="titulo-dlq-wh" className="matriz-titulo">
              Fila de falhas (DLQ)
            </h3>
            {carregandoDlq ? (
              <p className="apoio">Carregando entregas na fila de falhas…</p>
            ) : dlq.length === 0 ? (
              <p className="apoio">Nenhuma entrega na fila de falhas.</p>
            ) : (
              <div className="tabela-dlq-wrap">
                <table className="tabela-dlq">
                  <thead>
                    <tr>
                      <th>Evento</th>
                      <th>Tentativas</th>
                      <th>Último HTTP</th>
                      <th>Código do erro</th>
                      <th>Criado em</th>
                      {!somenteLeitura && <th>Ação</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {dlq.map((item) => (
                      <tr key={item.id}>
                        <td className="mono-rest">{item.evento_nome}</td>
                        <td className="num-rest">{item.tentativas}</td>
                        <td className="num-rest">{item.ultimo_http ?? '—'}</td>
                        <td className="mono-rest">{item.ultimo_erro_codigo ?? '—'}</td>
                        <td className="num-rest">{formatarInstanteApiRest(item.criado_em, fuso)}</td>
                        {!somenteLeitura && (
                          <td>
                            <MenuAcoes
                              rotuloLinha={`entrega ${item.evento_nome}`}
                              principal={{
                                rotulo: 'Reprocessar',
                                desabilitado: pendente ? 'Ação em andamento.' : false,
                                aoAcionar: () => reprocessarEntrega(item.id),
                              }}
                              acoes={[]}
                            />
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </Dialogo>
  );
}
