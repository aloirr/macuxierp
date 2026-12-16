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
import { BotaoAtualizar } from '@/components/botao-atualizar';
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
 * Situação se refere à chave. A consulta atualiza o cadastro sem sondar o sistema externo.
 * As ações da linha ficam em um único menu, com Revogar por último.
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
  embutido = false,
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
  embutido?: boolean;
}) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [credenciais, setCredenciais] = useState<CredencialApiRestComWebhooks[]>([...credenciaisIniciais]);
  const [busca, setBusca] = useState('');
  const [situacaoFiltro, setSituacaoFiltro] = useState<FiltroSituacaoRest>('todos');
  const [rPagina, kPagina, mostrarPagina] = useResultado();

  const [novaAberta, setNovaAberta] = useState(false);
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

  const atualizarManualmente = async () => {
    const r = await lerCredenciaisApiRestAcao(empresaId);
    if (!r.ok) {
      mostrarPagina(resultadoErro(r.erro || 'Não foi possível atualizar as integrações agora.'));
      return;
    }
    setCredenciais(r.valor.itens);
    router.refresh();
  };

  const consultarSituacao = (cred: CredencialApiRestComWebhooks) => {
    iniciar(async () => {
      const r = await lerCredenciaisApiRestAcao(empresaId);
      if (!r.ok) {
        mostrarPagina(resultadoErro(r.erro || 'Não foi possível consultar a chave agora.'));
        return;
      }
      setCredenciais(r.valor.itens);
      const atualizada = r.valor.itens.find((c) => c.id === cred.id);
      if (!atualizada) {
        mostrarPagina(resultadoErro(`${cred.nome} · Integração não encontrada.`));
        return;
      }
      const contato = atualizada.ultimo_uso_em
        ? `Último contato em ${formatarInstanteApiRest(atualizada.ultimo_uso_em, fuso)}.`
        : 'Nenhum contato registrado.';
      const situacao = situacaoCredencialApiRest(atualizada);
      mostrarPagina({
        tom: 'aviso',
        texto: `${atualizada.nome} · Chave ${situacao.rotulo.toLowerCase()}. ${contato} A conexão atual não foi testada.`,
      });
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

  const acaoCopiarChave = (cred: CredencialApiRestComWebhooks) => {
    if (!podeEditar || !cred.ativo || cred.revogada_em || !cred.pode_copiar) return undefined;
    return () => {
      setEndpointsAlvoId(null);
      setCopiarAlvo(cred);
    };
  };

  const acoesDaLinha = (cred: CredencialApiRestComWebhooks): AcaoMenu[] => {
    if (!cred.ativo) return [];
    const itens: AcaoMenu[] = [];
    const copiar = acaoCopiarChave(cred);
    if (copiar) {
      itens.push({ chave: 'copiar-chave', rotulo: 'Copiar chave', desabilitado: pendente, aoAcionar: copiar });
    }
    itens.push({
      chave: 'consultar-situacao',
      rotulo: 'Consultar situação',
      desabilitado: pendente,
      aoAcionar: () => consultarSituacao(cred),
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
      celula: (c) => <span className="tipo-integracao-rest">{tipoIntegracaoApiRest(c)}</span>,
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
      titulo: 'Situação da chave',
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
        <MenuAcoes
          rotuloLinha={c.nome}
          principal={{ rotulo: 'Endpoints', aoAcionar: () => setEndpointsAlvoId(c.id) }}
          acoes={acoesDaLinha(c)}
        />
      ),
    },
  ];

  return (
    <>
      {!embutido && (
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
      )}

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
        <div className="tabela-rolavel com-acoes com-sinal-rolagem legenda-so-leitor cabeca-acoes-so-leitor tabela-integracoes-rest">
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
        <BotaoAtualizar desabilitado={pendente} aoAtualizar={atualizarManualmente} />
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
          aoCopiarChave={acaoCopiarChave(endpointsAlvo)}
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
