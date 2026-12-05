'use client';
import './integracoes-rest.css';
import type { CredencialApiRestComWebhooks } from '@macuxierp/platform-sdk/portal-api-rest';
import { DialogoMotivo, MenuAcoes, ResultadoAcao, TabelaDensa, useResultado, type AcaoMenu, type ColunaTabela } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition, type ReactNode } from 'react';
import {
  copiarChaveApiRestAcao,
  lerCredenciaisApiRestAcao,
  revogarCredencialApiRestAcao,
  rotacionarCredencialApiRestAcao,
} from '@/lib/acoes-cliente';
import {
  contarIntegracoesTexto,
  filtrarCredenciaisApiRest,
  formatarInstanteApiRest,
  mascararChaveApiRest,
  situacaoCredencialApiRest,
  tipoIntegracaoApiRest,
  type FiltroSituacaoRest,
} from '@/lib/config/api-rest';
import { ERRO_SEM_COPIA } from '@/lib/config/copiar-chave-textos';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import { DialogoSenha } from '../empresas/[id]/copiar-chave';
import { ModalChaveGerada, type DadosChaveUnica } from './modal-chave-gerada';
import { ModalEndpointsRest } from './modal-endpoints-rest';
import { ModalNovaIntegracaoRest } from './modal-nova-integracao-rest';
import { ModalWebhooksDlq } from './modal-webhooks-dlq';
import { RevogarIntegracao } from './revogar-integracao';

/**
 * Painel principal da tela `Plataforma › Integração` (Simulação Enxuta v4 — API REST v1 e Webhooks).
 *
 * - Tabela Padrão Modelo 1 (Corporativo Denso): 7 colunas (Sistema, Tipo, Código, Chave, Último contato,
 *   Situação, Ações), 1 dado por coluna, selo apenas na exceção (linha ativa em texto limpo "Ativa").
 * - Coluna Ações (manual `botao-acoes.md`): 1 botão secundário à vista (`Endpoints`) + `Ações ▾`
 *   (Editar, Testar, Trocar chave e Revogar em vermelho por último depois do separador).
 * - Barra única no rodapé da página: apenas `+ Nova integração` (único botão primário da tela).
 *   URL base + Copiar e `Baixar Guia da API (PDF)` ficam exclusivamente dentro do modal `Endpoints`.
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
  const [rPagina, kPagina, mostrarPagina] = useResultado();

  const [novaAberta, setNovaAberta] = useState(false);
  const [editando, setEditando] = useState<CredencialApiRestComWebhooks | null>(null);
  const [endpointsAlvoId, setEndpointsAlvoId] = useState<string | null>(null);
  const [webhooksAlvoId, setWebhooksAlvoId] = useState<string | null>(null);
  const [chaveUnica, setChaveUnica] = useState<DadosChaveUnica | null>(null);
  const [rotacionarAlvo, setRotacionarAlvo] = useState<CredencialApiRestComWebhooks | null>(null);
  const [revogarAlvo, setRevogarAlvo] = useState<CredencialApiRestComWebhooks | null>(null);
  const [copiarAlvo, setCopiarAlvo] = useState<CredencialApiRestComWebhooks | null>(null);

  useEffect(() => {
    setCredenciais([...credenciaisIniciais]);
  }, [credenciaisIniciais]);

  const visiveis = filtrarCredenciaisApiRest(credenciais, busca, situacaoFiltro);
  const endpointsAlvo = endpointsAlvoId ? (credenciais.find((c) => c.id === endpointsAlvoId) ?? null) : null;
  const webhooksAlvo = webhooksAlvoId ? (credenciais.find((c) => c.id === webhooksAlvoId) ?? null) : null;

  const recarregarCredenciais = async () => {
    const r = await lerCredenciaisApiRestAcao(empresaId);
    if (r.ok) setCredenciais(r.valor.itens);
    router.refresh();
  };

  const testarCredencial = (cred: CredencialApiRestComWebhooks) => {
    iniciar(async () => {
      const r = await lerCredenciaisApiRestAcao(empresaId);
      if (!r.ok) {
        mostrarPagina(resultadoErro(r.erro || 'Não foi possível validar a conexão agora.'));
        return;
      }
      setCredenciais(r.valor.itens);
      const atualizada = r.valor.itens.find((c) => c.id === cred.id);
      if (!atualizada || !atualizada.ativo) {
        mostrarPagina(resultadoErro(`${cred.nome}: credencial revogada ou inativa.`));
        return;
      }
      const textoUso = atualizada.ultimo_uso_em
        ? `${cred.nome}: conexão ativa · último contato em ${formatarInstanteApiRest(atualizada.ultimo_uso_em, fuso)}.`
        : `${cred.nome}: chave ativa e pronta para uso · nenhuma chamada recebida ainda.`;
      mostrarPagina(resultadoSucesso(textoUso));
    });
  };

  const confirmarRotacao = (cred: CredencialApiRestComWebhooks) => {
    setRotacionarAlvo(null);
    iniciar(async () => {
      const r = await rotacionarCredencialApiRestAcao(empresaId, cred.id);
      if (!r.ok) {
        mostrarPagina(resultadoErro(r.erro || 'Não foi possível trocar a chave agora.'));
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
      mostrarPagina(resultadoSucesso(`${cred.nome}: chave copiada.`));
    } catch {
      setChaveUnica({
        tipo: 'credencial_copiada',
        software: cred.nome,
        codigo: cred.conector_id,
        chave: valorChave,
        escopos: cred.escopos,
      });
    }
  };

  const acoesDaLinha = (cred: CredencialApiRestComWebhooks): AcaoMenu[] => {
    if (!cred.ativo) return [];
    const itens: AcaoMenu[] = [];
    if (podeEditar) {
      itens.push({
        chave: 'editar',
        rotulo: 'Editar',
        desabilitado: pendente,
        aoAcionar: () => setEditando(cred),
      });
    }
    itens.push({
      chave: 'testar',
      rotulo: 'Testar',
      desabilitado: pendente,
      aoAcionar: () => testarCredencial(cred),
    });
    if (podeEditar) {
      itens.push({
        chave: 'trocar-chave',
        rotulo: 'Trocar chave',
        desabilitado: pendente,
        aoAcionar: () => setRotacionarAlvo(cred),
      });
    }
    if (podeRevogar) {
      itens.push({
        chave: 'revogar',
        rotulo: 'Revogar',
        perigo: true,
        desabilitado: pendente,
        aoAcionar: () => setRevogarAlvo(cred),
      });
    }
    return itens;
  };

  const colunas: ColunaTabela<CredencialApiRestComWebhooks>[] = [
    {
      id: 'sistema',
      titulo: 'Sistema',
      celula: (c) => <span className="sistema-nome-rest">{c.nome}</span>,
    },
    {
      id: 'tipo',
      titulo: 'Tipo',
      celula: (c) => <span className="sem-quebra">{tipoIntegracaoApiRest(c)}</span>,
    },
    {
      id: 'codigo',
      titulo: 'Código',
      celula: (c) => <span className="mono-rest">{c.conector_id}</span>,
    },
    {
      id: 'chave',
      titulo: 'Chave',
      celula: (c) => <span className="mono-rest sem-quebra">{mascararChaveApiRest(c.chave_prefixo)}</span>,
    },
    {
      id: 'ultimo_contato',
      titulo: 'Último contato',
      celula: (c) => <span className="num-rest sem-quebra">{formatarInstanteApiRest(c.ultimo_uso_em, fuso)}</span>,
    },
    {
      id: 'situacao',
      titulo: 'Situação',
      celula: (c) => {
        const st = situacaoCredencialApiRest(c);
        return st.mostrarSelo && st.classeSelo ? (
          <span className={`selo ${st.classeSelo}`}>{st.rotulo}</span>
        ) : (
          <span className="situacao-ativa-texto">{st.rotulo}</span>
        );
      },
    },
    {
      id: 'acoes',
      titulo: 'Ações',
      celula: (c) => (
        <span className="acoes-linha-rest">
          <button
            type="button"
            className="mx-botao-secundario botao-linha-rest"
            onClick={() => setEndpointsAlvoId(c.id)}
          >
            Endpoints
          </button>
          <MenuAcoes rotuloLinha={c.nome} acoes={acoesDaLinha(c)} />
        </span>
      ),
    },
  ];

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

      <div className="cartao-tabela">
        <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor cabeca-acoes-so-leitor tabela-integracoes-rest">
          <TabelaDensa
            colunas={colunas}
            linhas={visiveis}
            chaveLinha={(c) => c.id}
            textoVazio={
              credenciais.length === 0
                ? 'Nenhuma integração REST configurada ainda.'
                : 'Nenhuma integração encontrada com este filtro.'
            }
            legenda="Integrações REST configuradas"
          />
        </div>
      </div>

      {secaoLegada}

      <div className="rodape-pagina" role="region" aria-label="Ações da página">
        {podeEditar && (
          <button type="button" className="mx-botao" onClick={() => setNovaAberta(true)}>
            + Nova integração
          </button>
        )}
        <ResultadoAcao resultado={rPagina} chave={kPagina} />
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
            setEndpointsAlvoId(null);
            setChaveUnica({
              tipo: 'webhook_segredo',
              software: endpointsAlvo.nome,
              codigo: endpointsAlvo.conector_id,
              chave: wh.segredo,
              urlWebhook: wh.url,
            });
          }}
          aoAbrirWebhooksDlq={() => {
            const alvoId = endpointsAlvo.id;
            setEndpointsAlvoId(null);
            setWebhooksAlvoId(alvoId);
          }}
          aoCopiarChave={
            podeEditar && endpointsAlvo.ativo && endpointsAlvo.pode_copiar
              ? () => {
                  const alvo = endpointsAlvo;
                  setEndpointsAlvoId(null);
                  setCopiarAlvo(alvo);
                }
              : undefined
          }
          aoFechar={() => setEndpointsAlvoId(null)}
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
            setWebhooksAlvoId(null);
            setChaveUnica({
              tipo: 'webhook_segredo',
              software: webhooksAlvo.nome,
              codigo: webhooksAlvo.conector_id,
              chave: wh.segredo,
              urlWebhook: wh.url,
            });
          }}
          aoFechar={() => setWebhooksAlvoId(null)}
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
              mostrarPagina(resultadoErro(`${alvo.nome}: ${ERRO_SEM_COPIA}`));
            }
          }}
        />
      )}
    </>
  );
}
