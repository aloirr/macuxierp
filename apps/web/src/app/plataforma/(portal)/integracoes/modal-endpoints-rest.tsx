'use client';
import type { EscopoApiRest, EventoWebhookAssinavel } from '@macuxierp/platform-sdk/api-v1';
import type { CredencialApiRestComWebhooks, WebhookApiRestComSegredo } from '@macuxierp/platform-sdk/portal-api-rest';
import { Dialogo, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useEffect, useState, useTransition } from 'react';
import {
  criarWebhookApiRestAcao,
  editarCredencialApiRestAcao,
  editarWebhookApiRestAcao,
  listarDlqWebhookApiRestAcao,
  rotacionarSegredoWebhookApiRestAcao,
  testarWebhookApiRestAcao,
} from '@/lib/acoes-cliente';
import {
  CAMINHO_GUIA_API_PDF,
  EVENTOS_WEBHOOK_DESTAQUE,
  PLACEHOLDER_NOME_SOFTWARE,
  URL_BASE_API_REST,
  formatarUltimoEnvioWebhook,
  mascararChaveApiRest,
  situacaoCredencialApiRest,
  validarEdicaoCredencialApiRest,
  validarWebhookModalEndpoints,
} from '@/lib/config/api-rest';
import { resultadoErro } from '@/lib/resultado-acao';
import { MatrizEscoposRest } from './matriz-escopos-rest';

/**
 * Modal único de gestão da integração existente "Recursos e permissões · <Software>" (960 px, `tamanho="grande"`):
 * - Topo unificado: campo editável `Nome do software` + Código + Chave ativa + Base REST com Copiar (sem modal Editar redundante);
 * - Grade horizontal 2 colunas (sem cartão aninhado): 8 Cadastros à esquerda, 4 Operacionais + bloco Webhook à direita;
 * - Rodapé único com `Salvar`, `Baixar Guia da API (PDF)`, ações auxiliares à esquerda e `Fechar` à direita.
 */
function filtrarEscoposVisiveis(lista: readonly EscopoApiRest[]): EscopoApiRest[] {
  return lista.filter((e) => !e.startsWith('catalogo:'));
}

function filtrarEventosVisiveis(lista: readonly EventoWebhookAssinavel[]): EventoWebhookAssinavel[] {
  return lista.filter((ev) => (ev as string) !== 'cadastros.catalogo_no.alterado@v1');
}

export function ModalEndpointsRest({
  empresaId,
  credencial,
  fuso,
  podeEditar,
  aoSalvar,
  aoGerarSegredoWebhook,
  aoAbrirWebhooksDlq,
  aoCopiarChave,
  aoFechar,
}: {
  empresaId: string;
  credencial: CredencialApiRestComWebhooks;
  fuso: string;
  podeEditar: boolean;
  aoSalvar: () => void;
  aoGerarSegredoWebhook: (criado: WebhookApiRestComSegredo) => void;
  aoAbrirWebhooksDlq: () => void;
  aoCopiarChave?: () => void;
  aoFechar: () => void;
}) {
  const situacao = situacaoCredencialApiRest(credencial);
  const somenteLeitura = !podeEditar || !credencial.ativo;
  const webhookPrincipal = credencial.webhooks[0] ?? null;

  const [nome, setNome] = useState(credencial.nome);
  const [escopos, setEscopos] = useState<EscopoApiRest[]>(() => filtrarEscoposVisiveis(credencial.escopos));
  const [urlWebhook, setUrlWebhook] = useState(webhookPrincipal?.url ?? '');
  const [eventosWebhook, setEventosWebhook] = useState<EventoWebhookAssinavel[]>(() =>
    webhookPrincipal ? filtrarEventosVisiveis(webhookPrincipal.eventos) : [],
  );
  const [falhasDlq, setFalhasDlq] = useState<number | null>(null);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [pendente, iniciar] = useTransition();
  const [statusRodape, setStatusRodape] = useState('');
  const [baseCopiada, setBaseCopiada] = useState(false);
  const [retorno, chaveRetorno, mostrarRetorno, limparRetorno] = useResultado();

  useEffect(() => {
    setNome(credencial.nome);
    setEscopos(filtrarEscoposVisiveis(credencial.escopos));
  }, [credencial.id, credencial.nome, credencial.escopos]);

  useEffect(() => {
    let ativo = true;
    if (!webhookPrincipal) {
      setFalhasDlq(0);
      return;
    }
    void listarDlqWebhookApiRestAcao(empresaId, { webhookId: webhookPrincipal.id, limite: 50 }).then((r) => {
      if (!ativo) return;
      if (r.ok) setFalhasDlq(r.valor.itens.length);
    });
    return () => {
      ativo = false;
    };
  }, [empresaId, webhookPrincipal]);

  const copiarBaseRest = async () => {
    try {
      await navigator.clipboard.writeText(URL_BASE_API_REST);
      setBaseCopiada(true);
      setStatusRodape('URL base copiada.');
    } catch {
      mostrarRetorno(resultadoErro('Não foi possível copiar automaticamente. Selecione a URL base manualmente.'));
    }
  };

  const alternarEvento = (evento: EventoWebhookAssinavel, marcado: boolean) => {
    if (somenteLeitura) return;
    setEventosWebhook((atuais) => {
      const conjunto = new Set(atuais);
      if (marcado) conjunto.add(evento);
      else conjunto.delete(evento);
      return Array.from(conjunto);
    });
  };

  const salvar = () => {
    if (somenteLeitura) return;
    setCampos({});
    setStatusRodape('');
    limparRetorno();

    const vEscopos = validarEdicaoCredencialApiRest({ nome, escopos });
    if (!vEscopos.ok) return setCampos(vEscopos.campos);

    const vWh = validarWebhookModalEndpoints({
      url: urlWebhook,
      eventos: eventosWebhook,
      possuiWebhook: webhookPrincipal !== null,
    });
    if (!vWh.ok) return setCampos((prev) => ({ ...prev, ...vWh.campos }));

    iniciar(async () => {
      const rCred = await editarCredencialApiRestAcao(empresaId, credencial.id, {
        nome: vEscopos.dados.nome,
        escopos: vEscopos.dados.escopos,
      });
      if (!rCred.ok) {
        if (Object.keys(rCred.campos).length > 0) setCampos(rCred.campos);
        mostrarRetorno(resultadoErro(rCred.erro || 'Não foi possível salvar a integração.'));
        return;
      }

      if (vWh.dados) {
        if (webhookPrincipal) {
          const rWh = await editarWebhookApiRestAcao(empresaId, webhookPrincipal.id, {
            credencial_id: credencial.id,
            url: vWh.dados.url,
            eventos: vWh.dados.eventos,
            ativo: webhookPrincipal.ativo,
          });
          if (!rWh.ok) {
            if (Object.keys(rWh.campos).length > 0) setCampos(rWh.campos);
            mostrarRetorno(resultadoErro(rWh.erro || 'Permissões salvas, mas não foi possível atualizar o webhook.'));
            aoSalvar();
            return;
          }
        } else {
          const rWh = await criarWebhookApiRestAcao(empresaId, {
            credencial_id: credencial.id,
            url: vWh.dados.url,
            eventos: vWh.dados.eventos,
            ativo: true,
          });
          if (!rWh.ok) {
            if (Object.keys(rWh.campos).length > 0) setCampos(rWh.campos);
            mostrarRetorno(resultadoErro(rWh.erro || 'Permissões salvas, mas não foi possível criar o webhook.'));
            aoSalvar();
            return;
          }
          aoSalvar();
          aoGerarSegredoWebhook(rWh.valor);
          return;
        }
      }

      setStatusRodape('Permissões salvas.');
      aoSalvar();
    });
  };

  const testarWebhook = () => {
    if (!webhookPrincipal || somenteLeitura) return;
    setStatusRodape('');
    limparRetorno();
    iniciar(async () => {
      const r = await testarWebhookApiRestAcao(empresaId, webhookPrincipal.id);
      if (!r.ok) {
        mostrarRetorno(resultadoErro(r.erro || 'Não foi possível enfileirar o teste do webhook.'));
        return;
      }
      setStatusRodape('Teste de webhook enfileirado (plataforma.webhook.teste@v1).');
    });
  };

  const rotacionarSegredo = () => {
    if (!webhookPrincipal || somenteLeitura) return;
    setStatusRodape('');
    limparRetorno();
    iniciar(async () => {
      const r = await rotacionarSegredoWebhookApiRestAcao(empresaId, webhookPrincipal.id);
      if (!r.ok) {
        mostrarRetorno(resultadoErro(r.erro || 'Não foi possível rotacionar o segredo do webhook.'));
        return;
      }
      aoSalvar();
      aoGerarSegredoWebhook(r.valor);
    });
  };

  const blocoWebhook = (
    <section className="bloco-webhook-rest" aria-labelledby="titulo-webhook-modal">
      <div className="matriz-cab">
        <h3 id="titulo-webhook-modal" className="matriz-titulo">
          Webhook
        </h3>
        <button type="button" className="link-atalho" onClick={aoAbrirWebhooksDlq}>
          Gerenciar webhooks e fila de falhas
        </button>
      </div>

      <div className="formulario">
        <label className="campo campo-col-12">
          <span>URL de destino (HTTPS)</span>
          <input
            type="url"
            name="webhook_url"
            className="mono-rest"
            value={urlWebhook}
            disabled={somenteLeitura}
            placeholder="https://api.seusistema.com.br/webhooks/macuxi-erp"
            aria-invalid={campos.url ? true : undefined}
            onChange={(ev) => setUrlWebhook(ev.target.value)}
          />
          {campos.url && (
            <small className="erro-campo" role="alert">
              {campos.url}
            </small>
          )}
        </label>

        <div className="campo campo-col-12">
          <span>Eventos assinados</span>
          <div className="lista-eventos-webhook">
            {EVENTOS_WEBHOOK_DESTAQUE.map((ev) => (
              <label key={ev} className="evento-check" title={ev}>
                <input
                  type="checkbox"
                  className="mx-checkbox"
                  checked={eventosWebhook.includes(ev)}
                  disabled={somenteLeitura}
                  onChange={(e) => alternarEvento(ev, e.target.checked)}
                />
                <span>{ev}</span>
              </label>
            ))}
          </div>
          {campos.eventos && (
            <small className="erro-campo" role="alert">
              {campos.eventos}
            </small>
          )}
        </div>
      </div>

      <dl className="ficha-webhook-rest">
        <div>
          <dt>Chave de assinatura</dt>
          <dd>
            <code className="mono-rest">{webhookPrincipal ? 'whsec_••••••••' : 'Gerada ao salvar'}</code>
            {webhookPrincipal && !somenteLeitura && (
              <button
                type="button"
                className="link-atalho"
                disabled={pendente}
                onClick={rotacionarSegredo}
              >
                Rotacionar
              </button>
            )}
          </dd>
        </div>
        <div>
          <dt>Fila de falhas</dt>
          <dd className="num-rest">
            <span>
              {falhasDlq === null
                ? 'Carregando…'
                : `${falhasDlq} ${falhasDlq === 1 ? 'pendente' : 'pendentes'}`}
            </span>
            <button type="button" className="link-atalho" onClick={aoAbrirWebhooksDlq}>
              Ver falhas
            </button>
          </dd>
        </div>
        <div className="col-larga">
          <dt>Assinatura e último envio</dt>
          <dd className="num-rest">{formatarUltimoEnvioWebhook(webhookPrincipal, fuso)}</dd>
        </div>
      </dl>
    </section>
  );

  return (
    <Dialogo
      titulo={`Recursos e permissões · ${credencial.nome}`}
      tamanho="grande"
      aoFechar={aoFechar}
      rodape={
        <div className="barra-acoes rodape-modal-endpoints">
          {!somenteLeitura && (
            <button type="button" className="mx-botao" disabled={pendente} onClick={salvar}>
              {pendente ? 'Salvando…' : 'Salvar'}
            </button>
          )}
          <a
            href={CAMINHO_GUIA_API_PDF}
            download="macuxi-erp-guia-api-v1.pdf"
            className="mx-botao-secundario"
          >
            Baixar Guia da API (PDF)
          </a>
          {webhookPrincipal && !somenteLeitura && (
            <button
              type="button"
              className="mx-botao-secundario"
              disabled={pendente}
              onClick={testarWebhook}
            >
              Testar webhook
            </button>
          )}
          {aoCopiarChave && !somenteLeitura && (
            <button
              type="button"
              className="mx-botao-secundario"
              disabled={pendente}
              onClick={aoCopiarChave}
            >
              Copiar chave
            </button>
          )}
          {statusRodape && (
            <span className="status-rodape-rest" role="status" aria-live="polite">
              {statusRodape}
            </span>
          )}
          <button type="button" className="mx-botao-secundario botao-direita" onClick={aoFechar}>
            Fechar
          </button>
        </div>
      }
    >
      <div className="faixa-resumo-modal-rest faixa-resumo-modal-rest--com-nome">
        <dl className="faixa-resumo-modal-rest-meta">
          <div>
            <dt>Código</dt>
            <dd className="mono-rest">{credencial.conector_id}</dd>
          </div>
          <div>
            <dt>Chave ativa</dt>
            <dd className="mono-rest">
              {mascararChaveApiRest(credencial.chave_prefixo)}{' '}
              {situacao.mostrarSelo && situacao.classeSelo && (
                <span className={`selo ${situacao.classeSelo}`}>{situacao.rotulo}</span>
              )}
            </dd>
          </div>
          <div>
            <dt>Base REST</dt>
            <dd className="base-rest-linha">
              <code className="mono-rest">{URL_BASE_API_REST}</code>
              <button type="button" className="link-atalho" onClick={() => void copiarBaseRest()}>
                {baseCopiada ? 'Copiada' : 'Copiar'}
              </button>
            </dd>
          </div>
        </dl>
        <label className="campo-nome-modal-rest">
          <span>Nome do software</span>
          <input
            type="text"
            name="nome"
            className="campo-inline-rest"
            value={nome}
            disabled={somenteLeitura || pendente}
            placeholder={PLACEHOLDER_NOME_SOFTWARE}
            maxLength={80}
            autoComplete="off"
            aria-invalid={campos.nome ? true : undefined}
            onChange={(ev) => setNome(ev.target.value)}
          />
          {campos.nome && (
            <small className="erro-campo" role="alert">
              {campos.nome}
            </small>
          )}
        </label>
      </div>

      <MatrizEscoposRest
        titulo="Matriz de escopos (12 recursos)"
        prefixo="ep"
        escopos={escopos}
        aoAlterar={setEscopos}
        desabilitado={somenteLeitura}
        layout="dividido"
        erro={campos.escopos}
        complementoDireita={blocoWebhook}
      />

      <ResultadoAcao resultado={retorno} chave={chaveRetorno} />
    </Dialogo>
  );
}
