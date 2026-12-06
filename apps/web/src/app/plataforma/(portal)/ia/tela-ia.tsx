'use client';
import {
  CATALOGO_PROVEDORES_IA,
  HOSTS_OFICIAIS_IA,
  type CatalogoProvedorIa,
  type ListarProvedoresIaResposta,
  type ProvedorIa,
  type ProvedorIaResumo,
} from '@macuxierp/platform-sdk';
import { CampoSenha, Chip, Dialogo, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useMemo, useState, useTransition } from 'react';
import { BotaoAtualizar } from '@/components/botao-atualizar';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import {
  definirAtivoProvedorIaAcao,
  recarregarProvedoresIaAcao,
  revogarProvedorIaAcao,
  salvarProvedorIaAcao,
  testarProvedorIaAcao,
} from './acoes';

export interface PropsTelaIaPlataforma {
  inicial: ListarProvedoresIaResposta;
}

const CATALOGO_POR_CODIGO: Readonly<Record<ProvedorIa, CatalogoProvedorIa>> = {
  claude: CATALOGO_PROVEDORES_IA.find((c) => c.codigo === 'claude')!,
  chatgpt: CATALOGO_PROVEDORES_IA.find((c) => c.codigo === 'chatgpt')!,
  gemini: CATALOGO_PROVEDORES_IA.find((c) => c.codigo === 'gemini')!,
};

function formatarDataManaus(iso: string | null): string {
  if (!iso) return 'Nunca testado';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Manaus',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(d)
    .replace(',', '');
}

/**
 * Plataforma › Assistente IA (paridade ADR 0090, migração 0140):
 * - MENOS É MAIS: 3 cartões de provedores lado a lado ocupando 100% da largura (`bd-grade-12` / `bd-col-4`)
 *   e formulário único horizontal de configuração abaixo.
 * - Botões sempre embaixo e juntos: barra única no rodapé (ações principais à esquerda, destrutivo à direita).
 * - Segurança: nunca exibe chave de API salva em claro (apenas `chave_prefixo` mascarado).
 */
export function TelaIaPlataforma({ inicial }: PropsTelaIaPlataforma) {
  const [dados, setDados] = useState<ListarProvedoresIaResposta>(inicial);
  const ativoInicial = inicial.provedores.find((p) => p.ativo)?.provedor ?? inicial.provedores[0]?.provedor ?? 'claude';
  const [selecionado, setSelecionado] = useState<ProvedorIa>(ativoInicial);
  const atual = useMemo(
    () => dados.provedores.find((p) => p.provedor === selecionado) ?? dados.provedores[0],
    [dados.provedores, selecionado],
  );

  const [modelos, setModelos] = useState<Record<ProvedorIa, string>>(() => ({
    claude: inicial.provedores.find((p) => p.provedor === 'claude')?.modelo_padrao ?? CATALOGO_POR_CODIGO.claude.modeloPadraoSugerido,
    chatgpt: inicial.provedores.find((p) => p.provedor === 'chatgpt')?.modelo_padrao ?? CATALOGO_POR_CODIGO.chatgpt.modeloPadraoSugerido,
    gemini: inicial.provedores.find((p) => p.provedor === 'gemini')?.modelo_padrao ?? CATALOGO_POR_CODIGO.gemini.modeloPadraoSugerido,
  }));
  const [chaveApi, setChaveApi] = useState('');
  const [chaveVisivel, setChaveVisivel] = useState(false);
  const [modalRevogar, setModalRevogar] = useState(false);
  const [pendente, iniciar] = useTransition();
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();

  const catalogo = CATALOGO_POR_CODIGO[selecionado];
  const hostAtual = HOSTS_OFICIAIS_IA[selecionado];
  const modeloAtual = modelos[selecionado];

  const atualizarLista = (item: ProvedorIaResumo) => {
    setDados((prev) => ({
      ...prev,
      provedores: prev.provedores.map((p) => {
        if (p.provedor === item.provedor) return item;
        return item.ativo ? { ...p, ativo: false } : p;
      }),
    }));
  };

  const selecionarProvedor = (provedor: ProvedorIa) => {
    setSelecionado(provedor);
    setChaveApi('');
    setChaveVisivel(false);
    limpar();
  };

  const salvar = () => {
    limpar();
    iniciar(async () => {
      const modelo = modeloAtual.trim();
      if (!modelo) {
        mostrar(resultadoErro('Informe o modelo padrão do provedor.'));
        return;
      }
      const corpo: { modelo_padrao: string; chave_api?: string } = { modelo_padrao: modelo };
      if (chaveApi.trim().length > 0) corpo.chave_api = chaveApi.trim();
      const r = await salvarProvedorIaAcao(selecionado, corpo);
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      atualizarLista(r.valor);
      setChaveApi('');
      setChaveVisivel(false);
      mostrar(resultadoSucesso(`Configuração do ${catalogo.nome} salva.`));
    });
  };

  const alternarAtivo = () => {
    if (!atual) return;
    limpar();
    const proximo = !atual.ativo;
    iniciar(async () => {
      const r = await definirAtivoProvedorIaAcao(selecionado, { ativo: proximo });
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      atualizarLista(r.valor);
      const rec = await recarregarProvedoresIaAcao();
      if (rec.ok) setDados(rec.valor);
      mostrar(resultadoSucesso(proximo ? `${catalogo.nome} definido como provedor ativo.` : `${catalogo.nome} desativado.`));
    });
  };

  const testar = () => {
    limpar();
    iniciar(async () => {
      const r = await testarProvedorIaAcao(selecionado);
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      atualizarLista(r.valor.provedor);
      mostrar(r.valor.ok ? resultadoSucesso(r.valor.mensagem) : resultadoErro(r.valor.mensagem));
    });
  };

  const revogar = () => {
    setModalRevogar(false);
    limpar();
    iniciar(async () => {
      const r = await revogarProvedorIaAcao(selecionado);
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      atualizarLista(r.valor);
      setChaveApi('');
      mostrar(resultadoSucesso(`Chave do ${catalogo.nome} revogada e removida do cofre.`));
    });
  };

  const atualizarProvedores = async () => {
    limpar();
    const r = await recarregarProvedoresIaAcao();
    if (!r.ok) {
      mostrar(resultadoErro(r.erro));
      return;
    }
    setDados(r.valor);
    setModelos((atuais) => ({
      claude: r.valor.provedores.find((p) => p.provedor === 'claude')?.modelo_padrao ?? atuais.claude,
      chatgpt: r.valor.provedores.find((p) => p.provedor === 'chatgpt')?.modelo_padrao ?? atuais.chatgpt,
      gemini: r.valor.provedores.find((p) => p.provedor === 'gemini')?.modelo_padrao ?? atuais.gemini,
    }));
    mostrar(resultadoSucesso('Provedores de IA atualizados.'));
  };

  return (
    <div className="bd-pagina">
      <header className="bd-cabecalho">
        <h1>Assistente IA</h1>
        <p className="apoio">
          Chaves corporativas cifradas no cofre do servidor (AES-256-GCM + HKDF). Apenas um provedor permanece ativo por vez.
        </p>
      </header>

      {!dados.cofre_disponivel ? (
        <p className="faixa-aviso" role="status">
          Cofre de IA indisponível: configure a variável <code>MACUXIERP_CHAVE_IA</code> no servidor para salvar ou testar chaves.
        </p>
      ) : null}

      <section aria-label="Provedores corporativos de IA">
        <div className="bd-grade-12">
          {dados.provedores.map((p) => {
            const meta = CATALOGO_POR_CODIGO[p.provedor];
            const host = HOSTS_OFICIAIS_IA[p.provedor];
            const estaSelecionado = p.provedor === selecionado;
            return (
              <div key={p.provedor} className="bd-col-4">
                <section
                  className="bd-cartao"
                  style={estaSelecionado ? { borderColor: 'var(--mx-primaria)' } : undefined}
                >
                  <div className="bd-cartao-topo">
                    <h2>{meta.nome}</h2>
                    {p.ativo ? (
                      <Chip tom="sucesso">Ativo</Chip>
                    ) : p.tem_chave ? (
                      <Chip tom="neutro">Configurado</Chip>
                    ) : (
                      <Chip tom="aviso">Sem chave</Chip>
                    )}
                  </div>
                  <p className="bd-cartao-meta">{meta.empresa} · {host}</p>
                  <p className="bd-cartao-meta">
                    Modelo: <span className="bd-codigo">{p.modelo_padrao}</span>
                  </p>
                  <p className="bd-cartao-meta">
                    Chave: {p.tem_chave && p.chave_prefixo ? <span className="bd-codigo">{p.chave_prefixo}</span> : 'Não cadastrada'}
                  </p>
                  <p className="bd-cartao-meta">
                    Último teste: {formatarDataManaus(p.testado_em)}
                    {p.ultimo_teste_ok === false ? ' (falhou)' : p.ultimo_teste_ok === true ? ' (OK)' : ''}
                  </p>
                  <div style={{ marginTop: 12 }}>
                    <button
                      type="button"
                      className={estaSelecionado ? 'botao' : 'botao-secundario'}
                      disabled={pendente}
                      aria-pressed={estaSelecionado}
                      onClick={() => selecionarProvedor(p.provedor)}
                    >
                      {estaSelecionado ? 'Em edição' : 'Configurar'}
                    </button>
                  </div>
                </section>
              </div>
            );
          })}
        </div>
      </section>

      {atual ? (
        <section className="bd-cartao" aria-label={`Configuração de ${catalogo.nome}`}>
          <div className="bd-cartao-topo">
            <h2>Configurar {catalogo.nome} ({catalogo.empresa})</h2>
            <span className="bd-cartao-meta bd-codigo">{hostAtual}</span>
          </div>

          <div className="bd-grade-12">
            <div className="bd-col-4">
              <div className="campo">
                <label htmlFor="ia-modelo-sugerido">Modelo sugerido</label>
                <select
                  id="ia-modelo-sugerido"
                  value={catalogo.modelosOficiais.includes(modeloAtual) ? modeloAtual : ''}
                  disabled={pendente}
                  onChange={(e) => {
                    if (e.target.value) setModelos((m) => ({ ...m, [selecionado]: e.target.value }));
                  }}
                >
                  <option value="">Personalizado…</option>
                  {catalogo.modelosOficiais.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="bd-col-4">
              <div className="campo">
                <label htmlFor="ia-modelo-padrao">Modelo padrão *</label>
                <input
                  id="ia-modelo-padrao"
                  type="text"
                  value={modeloAtual}
                  maxLength={120}
                  disabled={pendente}
                  onChange={(e) => setModelos((m) => ({ ...m, [selecionado]: e.target.value }))}
                />
              </div>
            </div>

            <div className="bd-col-4">
              <CampoSenha
                id="ia-chave-api"
                rotulo={atual.tem_chave ? 'Nova chave de API (opcional para manter a atual)' : 'Chave de API *'}
                valor={chaveApi}
                aoMudar={setChaveApi}
                visivel={chaveVisivel}
                aoAlternar={() => setChaveVisivel((v) => !v)}
                obrigatorio={!atual.tem_chave}
                finalidade="entrada"
              />
              {atual.tem_chave && atual.chave_prefixo && !chaveApi ? (
                <small className="bd-cartao-meta bd-codigo">Chave atual: {atual.chave_prefixo}</small>
              ) : null}
            </div>
          </div>

          {atual.ultimo_teste_mensagem ? (
            <p className="bd-cartao-meta" style={{ marginTop: 12 }}>
              Resultado do último teste ({formatarDataManaus(atual.testado_em)}): {atual.ultimo_teste_mensagem}
            </p>
          ) : null}
        </section>
      ) : null}

      <div className="rodape-pagina bd-rodape" role="region" aria-label="Ações da página">
        <button
          type="button"
          className="botao"
          disabled={pendente || (!dados.cofre_disponivel && chaveApi.trim().length > 0)}
          onClick={salvar}
        >
          {pendente ? 'Salvando…' : 'Salvar'}
        </button>
        <button
          type="button"
          className="botao-secundario"
          disabled={pendente || !atual || (!atual.ativo && !atual.tem_chave)}
          onClick={alternarAtivo}
        >
          {atual?.ativo ? 'Desativar' : 'Ativar provedor'}
        </button>
        <button
          type="button"
          className="botao-secundario"
          disabled={pendente || !dados.cofre_disponivel || !atual?.tem_chave}
          onClick={testar}
        >
          Testar conexão
        </button>
        <BotaoAtualizar
          className="botao-secundario"
          desabilitado={pendente}
          aoAtualizar={atualizarProvedores}
        />
        <ResultadoAcao resultado={resultado} chave={chaveResultado} />
        <button
          type="button"
          className="botao-destrutivo rodape-destrutivo"
          disabled={pendente || !atual?.tem_chave}
          onClick={() => setModalRevogar(true)}
        >
          Revogar chave
        </button>
      </div>

      {modalRevogar ? (
        <Dialogo
          titulo={`Revogar chave do ${catalogo.nome}?`}
          aoFechar={() => setModalRevogar(false)}
          rodape={
            <>
              <button type="button" className="botao-secundario" onClick={() => setModalRevogar(false)}>
                Cancelar
              </button>
              <button type="button" className="botao-destrutivo" disabled={pendente} onClick={revogar}>
                Confirmar revogação
              </button>
            </>
          }
        >
          <p>
            A chave cifrada será removida permanentemente do cofre e o provedor será desativado imediatamente.
          </p>
        </Dialogo>
      ) : null}
    </div>
  );
}
