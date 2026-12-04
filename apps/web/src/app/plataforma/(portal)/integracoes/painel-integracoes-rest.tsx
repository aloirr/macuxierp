'use client';
import './integracoes-rest.css';
import type { CredencialApiRestComWebhooks } from '@macuxierp/platform-sdk/portal-api-rest';
import { DialogoMotivo, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition, type ReactNode } from 'react';
import {
  copiarChaveApiRestAcao,
  lerCredenciaisApiRestAcao,
  revogarCredencialApiRestAcao,
  rotacionarCredencialApiRestAcao,
} from '@/lib/acoes-cliente';
import {
  CAMINHO_OPENAPI_API_REST,
  URL_BASE_API_REST,
  contarIntegracoesTexto,
  filtrarCredenciaisApiRest,
  formatarInstanteApiRest,
  mascararChaveApiRest,
  resumirEscoposApiRest,
  situacaoCredencialApiRest,
  type FiltroSituacaoRest,
} from '@/lib/config/api-rest';
import { resultadoSucesso } from '@/lib/resultado-acao';
import { DialogoSenha } from '../empresas/[id]/copiar-chave';
import { ModalChaveGerada, type DadosChaveUnica } from './modal-chave-gerada';
import { ModalEndpointsRest } from './modal-endpoints-rest';
import { ModalNovaIntegracaoRest } from './modal-nova-integracao-rest';
import { ModalWebhooksDlq } from './modal-webhooks-dlq';
import { RevogarIntegracao } from './revogar-integracao';

/**
 * Painel principal da tela `Plataforma › Integração` (T-0168 Fase 4 — API REST v1 e Webhooks).
 *
 * - Regra 11 (MENOS É MAIS): grade 2 colunas (última linha esticada se ímpar), zero campo "Sentido",
 *   zero duplicação de "Nome" (título do cartão é o Nome do software), selos só na exceção.
 * - Regra 12 (Botões sempre embaixo e juntos): barra única no rodapé de cada cartão (ações à esquerda,
 *   Revogar em `.mx-botao-destrutivo` à direita) e barra fixa no rodapé da página (`+ Nova integração`,
 *   `Documentação OpenAPI 3.1` e Base REST).
 * - Preserva a seção separada `Conexão legada (Hub FDV)` via `secaoLegada`.
 */
export function PainelIntegracoesRest({
  empresaId,
  empresaNome,
  empresaCodigo,
  fuso,
  credenciaisIniciais,
  podeEditar,
  podeRevogar,
  erroInicial,
  secaoLegada,
}: {
  empresaId: string;
  empresaNome: string;
  empresaCodigo?: string | null;
  fuso: string;
  credenciaisIniciais: readonly CredencialApiRestComWebhooks[];
  podeEditar: boolean;
  podeRevogar: boolean;
  erroInicial?: string | null;
  secaoLegada?: ReactNode;
}) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [credenciais, setCredenciais] = useState<CredencialApiRestComWebhooks[]>([...credenciaisIniciais]);
  const [busca, setBusca] = useState('');
  const [situacaoFiltro, setSituacaoFiltro] = useState<FiltroSituacaoRest>('todos');
  const [retornosCartao, setRetornosCartao] = useState<Record<string, { ok: boolean; texto: string }>>({});
  const [rPagina, kPagina, mostrarPagina] = useResultado();

  const [novaAberta, setNovaAberta] = useState(false);
  const [editando, setEditando] = useState<CredencialApiRestComWebhooks | null>(null);
  const [endpointsAlvo, setEndpointsAlvo] = useState<CredencialApiRestComWebhooks | null>(null);
  const [webhooksAlvo, setWebhooksAlvo] = useState<CredencialApiRestComWebhooks | null>(null);
  const [chaveUnica, setChaveUnica] = useState<DadosChaveUnica | null>(null);
  const [rotacionarAlvo, setRotacionarAlvo] = useState<CredencialApiRestComWebhooks | null>(null);
  const [revogarAlvo, setRevogarAlvo] = useState<CredencialApiRestComWebhooks | null>(null);
  const [copiarAlvo, setCopiarAlvo] = useState<CredencialApiRestComWebhooks | null>(null);

  useEffect(() => {
    setCredenciais([...credenciaisIniciais]);
  }, [credenciaisIniciais]);

  const visiveis = filtrarCredenciaisApiRest(credenciais, busca, situacaoFiltro);

  const recarregarCredenciais = async () => {
    const r = await lerCredenciaisApiRestAcao(empresaId);
    if (r.ok) setCredenciais(r.valor.itens);
    router.refresh();
  };

  const testarCredencial = (cred: CredencialApiRestComWebhooks) => {
    iniciar(async () => {
      const r = await lerCredenciaisApiRestAcao(empresaId);
      if (!r.ok) {
        setRetornosCartao((prev) => ({
          ...prev,
          [cred.id]: { ok: false, texto: r.erro || 'Não foi possível validar a conexão agora.' },
        }));
        return;
      }
      setCredenciais(r.valor.itens);
      const atualizada = r.valor.itens.find((c) => c.id === cred.id);
      if (!atualizada || !atualizada.ativo) {
        setRetornosCartao((prev) => ({
          ...prev,
          [cred.id]: { ok: false, texto: 'Credencial revogada ou inativa.' },
        }));
        return;
      }
      const textoUso = atualizada.ultimo_uso_em
        ? `Conexão ativa · último contato em ${formatarInstanteApiRest(atualizada.ultimo_uso_em, fuso)}.`
        : 'Chave ativa e pronta para uso · nenhuma chamada recebida ainda.';
      setRetornosCartao((prev) => ({ ...prev, [cred.id]: { ok: true, texto: textoUso } }));
    });
  };

  const confirmarRotacao = (cred: CredencialApiRestComWebhooks) => {
    setRotacionarAlvo(null);
    iniciar(async () => {
      const r = await rotacionarCredencialApiRestAcao(empresaId, cred.id);
      if (!r.ok) {
        setRetornosCartao((prev) => ({
          ...prev,
          [cred.id]: { ok: false, texto: r.erro || 'Não foi possível trocar a chave agora.' },
        }));
        return;
      }
      setChaveUnica({
        tipo: 'credencial_rotacionada',
        software: r.valor.nome,
        codigo: r.valor.conector_id,
        chave: r.valor.chave,
        escopos: r.valor.escopos,
      });
      await recarregarCredenciais();
    });
  };

  const copiarChaveConfirmada = async (cred: CredencialApiRestComWebhooks, valorChave: string) => {
    try {
      await navigator.clipboard.writeText(valorChave);
      setRetornosCartao((prev) => ({ ...prev, [cred.id]: { ok: true, texto: 'Chave copiada.' } }));
    } catch {
      setChaveUnica({
        tipo: 'credencial_criada',
        software: cred.nome,
        codigo: cred.conector_id,
        chave: valorChave,
        escopos: cred.escopos,
      });
    }
  };

  return (
    <>
      <div className="cabecalho-integracao-rest">
        <h1>Integração</h1>
        <p className="contexto-empresa-mobile">
          {empresaNome}
          {empresaCodigo ? (
            <>
              {' '}
              · <span className="mono-rest">{empresaCodigo}</span>
            </>
          ) : null}
        </p>
      </div>

      {erroInicial && (
        <p className="erro" role="alert">
          {erroInicial}
        </p>
      )}

      <div className="barra-filtros-rest" role="search">
        <input
          type="search"
          className="campo-inline-rest"
          value={busca}
          placeholder="Buscar por nome do software ou código..."
          aria-label="Buscar integração"
          onChange={(ev) => setBusca(ev.target.value)}
        />
        <select
          className="campo-inline-rest"
          value={situacaoFiltro}
          aria-label="Filtrar por situação"
          onChange={(ev) => setSituacaoFiltro(ev.target.value as FiltroSituacaoRest)}
        >
          <option value="todos">Todas as situações</option>
          <option value="ativa">Somente ativas</option>
          <option value="inativa">Somente inativas</option>
        </select>
        <span className="contador-lista-rest">{contarIntegracoesTexto(visiveis)}</span>
      </div>

      {visiveis.length === 0 ? (
        <div className="vazio-integracoes-rest">
          <p>
            {credenciais.length === 0
              ? 'Nenhuma integração REST configurada ainda.'
              : 'Nenhuma integração encontrada com este filtro.'}
          </p>
        </div>
      ) : (
        <section className="grade-integracoes-rest" aria-label="Integrações REST configuradas">
          {visiveis.map((cred) => {
            const st = situacaoCredencialApiRest(cred);
            const retornoCartao = retornosCartao[cred.id];
            return (
              <article key={cred.id} className="cartao-integracao-rest" data-codigo={cred.conector_id}>
                <div className="cartao-integracao-cabeca">
                  <h2 className="cartao-integracao-titulo">{cred.nome}</h2>
                  {st.mostrarSelo && st.classeSelo && (
                    <span className={`selo ${st.classeSelo}`}>{st.rotulo}</span>
                  )}
                </div>

                <dl className="ficha-integracao-rest">
                  <div>
                    <dt>Código</dt>
                    <dd className="mono-rest">{cred.conector_id}</dd>
                  </div>
                  <div>
                    <dt>Último contato</dt>
                    <dd className="num-rest">{formatarInstanteApiRest(cred.ultimo_uso_em, fuso)}</dd>
                  </div>
                  <div className="campo-largo-mob">
                    <dt>Chave</dt>
                    <dd className="mono-rest">{mascararChaveApiRest(cred.chave_prefixo)}</dd>
                  </div>
                  <div className="campo-largo-mob">
                    <dt>Escopos</dt>
                    <dd>{resumirEscoposApiRest(cred.escopos)}</dd>
                  </div>
                </dl>

                {retornoCartao && (
                  <p className={retornoCartao.ok ? 'faixa-sucesso' : 'erro'} role="status">
                    {retornoCartao.texto}
                  </p>
                )}

                <div className="barra-acoes barra-bloco">
                  {cred.ativo ? (
                    <>
                      <button
                        type="button"
                        className="mx-botao"
                        onClick={() => setEndpointsAlvo(cred)}
                      >
                        Endpoints
                      </button>
                      {podeEditar && (
                        <button
                          type="button"
                          className="mx-botao-secundario"
                          disabled={pendente}
                          onClick={() => setEditando(cred)}
                        >
                          Editar
                        </button>
                      )}
                      <button
                        type="button"
                        className="mx-botao-secundario"
                        onClick={() => setWebhooksAlvo(cred)}
                      >
                        Webhooks
                      </button>
                      <button
                        type="button"
                        className="mx-botao-secundario"
                        disabled={pendente}
                        onClick={() => testarCredencial(cred)}
                      >
                        Testar
                      </button>
                      {podeEditar && (
                        <button
                          type="button"
                          className="mx-botao-secundario"
                          disabled={pendente}
                          onClick={() => setRotacionarAlvo(cred)}
                        >
                          Trocar chave
                        </button>
                      )}
                      {podeEditar && cred.pode_copiar && (
                        <button
                          type="button"
                          className="mx-botao-secundario"
                          disabled={pendente}
                          onClick={() => setCopiarAlvo(cred)}
                        >
                          Copiar chave
                        </button>
                      )}
                      {podeRevogar && (
                        <button
                          type="button"
                          className="mx-botao-destrutivo botao-direita"
                          disabled={pendente}
                          onClick={() => setRevogarAlvo(cred)}
                        >
                          Revogar
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="mx-botao-secundario"
                        onClick={() => setEndpointsAlvo(cred)}
                      >
                        Endpoints
                      </button>
                      {cred.webhooks.length > 0 && (
                        <button
                          type="button"
                          className="mx-botao-secundario"
                          onClick={() => setWebhooksAlvo(cred)}
                        >
                          Webhooks
                        </button>
                      )}
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {secaoLegada}

      <div className="rodape-pagina" role="region" aria-label="Ações da página">
        {podeEditar && (
          <button type="button" className="mx-botao" onClick={() => setNovaAberta(true)}>
            + Nova integração
          </button>
        )}
        <a
          href={CAMINHO_OPENAPI_API_REST}
          target="_blank"
          rel="noopener noreferrer"
          className="mx-botao-secundario"
        >
          Documentação OpenAPI 3.1
        </a>
        <ResultadoAcao resultado={rPagina} chave={kPagina} />
        <span className="rodape-pagina-nota">
          Base REST: <code className="mono-rest">{URL_BASE_API_REST}</code>
        </span>
      </div>

      {novaAberta && (
        <ModalNovaIntegracaoRest
          empresaId={empresaId}
          aoCriar={(criada) => {
            setNovaAberta(false);
            setChaveUnica({
              tipo: 'credencial_criada',
              software: criada.nome,
              codigo: criada.conector_id,
              chave: criada.chave,
              escopos: criada.escopos,
            });
            void recarregarCredenciais();
          }}
          aoFechar={() => setNovaAberta(false)}
        />
      )}

      {editando && (
        <ModalNovaIntegracaoRest
          empresaId={empresaId}
          credencialInicial={editando}
          aoEditar={() => {
            setEditando(null);
            mostrarPagina(resultadoSucesso('Integração atualizada.'));
            void recarregarCredenciais();
          }}
          aoFechar={() => setEditando(null)}
        />
      )}

      {endpointsAlvo && (
        <ModalEndpointsRest
          empresaId={empresaId}
          credencial={endpointsAlvo}
          fuso={fuso}
          podeEditar={podeEditar}
          aoSalvar={() => void recarregarCredenciais()}
          aoGerarSegredoWebhook={(wh) => {
            setEndpointsAlvo(null);
            setChaveUnica({
              tipo: 'webhook_segredo',
              software: endpointsAlvo.nome,
              codigo: endpointsAlvo.conector_id,
              chave: wh.segredo,
              urlWebhook: wh.url,
            });
          }}
          aoAbrirWebhooksDlq={() => {
            const alvo = endpointsAlvo;
            setEndpointsAlvo(null);
            setWebhooksAlvo(alvo);
          }}
          aoFechar={() => setEndpointsAlvo(null)}
        />
      )}

      {webhooksAlvo && (
        <ModalWebhooksDlq
          empresaId={empresaId}
          credencial={webhooksAlvo}
          fuso={fuso}
          podeEditar={podeEditar}
          aoAtualizar={() => void recarregarCredenciais()}
          aoGerarSegredo={(wh) => {
            setWebhooksAlvo(null);
            setChaveUnica({
              tipo: 'webhook_segredo',
              software: webhooksAlvo.nome,
              codigo: webhooksAlvo.conector_id,
              chave: wh.segredo,
              urlWebhook: wh.url,
            });
          }}
          aoFechar={() => setWebhooksAlvo(null)}
        />
      )}

      {chaveUnica && <ModalChaveGerada dados={chaveUnica} aoFechar={() => setChaveUnica(null)} />}

      {rotacionarAlvo && (
        <DialogoMotivo
          titulo={`Trocar chave · ${rotacionarAlvo.nome}`}
          aviso="Uma nova chave será gerada imediatamente. Atualize o software integrado com a nova chave."
          semTexto
          destrutivo
          rotuloConfirmar="Trocar chave"
          aoConfirmar={() => confirmarRotacao(rotacionarAlvo)}
          aoCancelar={() => setRotacionarAlvo(null)}
        />
      )}

      {revogarAlvo && (
        <RevogarIntegracao
          titulo={`Revogar integração · ${revogarAlvo.nome}`}
          texto="A chave atual deixará de funcionar imediatamente e todas as chamadas REST serão bloqueadas."
          idEnvio={`revogar-rest:${revogarAlvo.id}`}
          revogar={async () => {
            const r = await revogarCredencialApiRestAcao(empresaId, revogarAlvo.id);
            return r.ok ? { ok: true, valor: null } : r;
          }}
          aoSucesso={() => {
            setRevogarAlvo(null);
            mostrarPagina(resultadoSucesso('Integração revogada.'));
            void recarregarCredenciais();
          }}
          aoFechar={() => setRevogarAlvo(null)}
        />
      )}

      {copiarAlvo && (
        <DialogoSenha
          obter={(senha) => copiarChaveApiRestAcao(empresaId, copiarAlvo.id, senha)}
          aoConcluir={(chaveObtida, semCopia) => {
            const alvo = copiarAlvo;
            setCopiarAlvo(null);
            if (chaveObtida) void copiarChaveConfirmada(alvo, chaveObtida);
            else if (semCopia) {
              setRetornosCartao((prev) => ({
                ...prev,
                [alvo.id]: { ok: false, texto: 'Troque a chave uma vez para habilitar a cópia autenticada (RN-CORE-42).' },
              }));
            }
          }}
        />
      )}
    </>
  );
}
