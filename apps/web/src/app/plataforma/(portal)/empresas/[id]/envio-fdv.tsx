'use client';
import { LIMITE_REGISTROS_LOTE_FDV, type EntidadeEnvioFdv, type IntegracaoFdvPlataforma, type ResumoCadastrosFdv } from '@macuxierp/platform-sdk';
import { DialogoMotivo, MenuAcoes, ResultadoAcao, TabelaDensa, useResultado, type ColunaTabela, type Resultado as ResultadoUi } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, useTransition, type ReactNode } from 'react';
import { LIMITE_INICIAL_FDV, habilitadasApos, validarLimiteLote, acoesDaLinhaFdv, menuDaLinha, linhasCadastros, avisoLigar, avisoCarga, cadastroDaEntidade, estadoCargaCompleta, nomeDoCadastroDaCarga, ROTULO_CONFIRMAR_REENVIO, tituloReenviarTudo, type LinhaCadastroFdv } from '@/lib/config/integracao-fdv';
import { ChavesIdempotencia } from '@/lib/config/chaves';
import { linhasDaTabelaCadastros, type LinhaTabelaCadastroFdv } from '@/lib/config/cadastros-fdv';
import { SeloTom } from '@/components/selo-tom';
import { textoZerado } from '@/lib/config/cargas';
import type { Resultado } from '@/lib/config/executar';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import { cargaCompletaFdvAcao, configurarFdvAcao, reprocessarFdvAcao, retomarFdvAcao } from '@/lib/acoes-cliente';
import { RETORNOS_FDV, ROTULOS_FDV, textoDaFalha, textoReprocessarOk } from '@/lib/config/operacao-fdv';
import { textoPedidosZerados } from '@/lib/config/pedidos-zerar';
import { LogCadastro } from './log-cadastro';
import { ZerarCadastro } from './zerar-cadastro';
import { ZerarPedidos } from './zerar-pedidos';

type Pedido = { tipo: 'ligar' | 'desligar' | 'retomar' | 'reenviar'; linha: LinhaCadastroFdv };

const LEGENDA_CADASTROS = 'Cadastros';
const TITULO_BLOCO = 'Cadastros';
const TEXTO_SEM_CHAVE_FDV = 'Salve a chave para enviar os cadastros ao Macuxi FDV.';

/**
 * Bloco "Cadastros" da Integração com o Macuxi FDV (T-0145a, RN-INF-14; era "ERP → Macuxi FDV" da aba Dados): Registros por lote (campo curto na barra do rodapé) e UMA
 * tabela por cadastro (Cadastro, Situação, Última carga, Registros, Com erro, Ações), no padrão do monitor do FDV. O histórico de envios vive no
 * "Visualizar log" do menu Ações. Uma barra só no pé (regra 12): Salvar e o que a página acrescentar (Atualizar) à esquerda e o
 * "Zerar pedidos…" à direita. Os retornos seguem a 36 A: cada um logo abaixo do seu botão.
 */
export function SecaoEnvioFdv({ empresaId, dados, fuso, resumo = null, botoes, retorno }: { empresaId: string; dados: IntegracaoFdvPlataforma; fuso: string; /** Última carga, Situação e Linhas de cada cadastro; sem ele (leitura indisponível) só aparecem o nome, a situação da ficha e os traços. */ resumo?: ResumoCadastrosFdv | null; /** Botões da página que entram na barra do bloco, entre o Salvar e o Zerar pedidos (o Atualizar). */ botoes?: ReactNode; /** Retorno do que `botoes` fez, logo abaixo da barra. */ retorno?: ReactNode }) {
  const idLimite = useId();
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [rLimite, kLimite, mostrarLimite] = useResultado();
  const [rLinha, kLinha, mostrarLinha] = useResultado();
  const [rZerarPedidos, kZerarPedidos, mostrarZerarPedidos] = useResultado();
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [log, setLog] = useState<LinhaCadastroFdv | null>(null);
  const [zerar, setZerar] = useState<LinhaCadastroFdv | null>(null);
  const [zerarPedidos, setZerarPedidos] = useState(false);
  const chaves = useRef(new ChavesIdempotencia());
  const linhas = linhasDaTabelaCadastros(linhasCadastros(dados, fuso), resumo, fuso);
  const semCredencial = dados.credencial_id === null;
  const bloqueado = pendente || !dados.modulo_licenciado;

  /** Uma Idempotency-Key por ação e cadastro; só renova depois de resposta definitiva (repetição de rede reaproveita). */
  const chaveDe = (id: string) => chaves.current.de(id);
  const concluir = <T,>(id: string | null, r: Resultado<T>, textoOk: string, mostrar: (x: ResultadoUi) => void, formulario = false) => {
    chaves.current.aposResposta(id, r);
    setCampos(r.ok ? {} : r.campos);
    // Erro só de campo fica embaixo do campo; o ResultadoAcao é para o retorno ou a falha do servidor (RD-1109).
    if (r.ok) mostrar(resultadoSucesso(textoOk));
    else if (!formulario || Object.keys(r.campos).length === 0) mostrar(resultadoErro(textoDaFalha(r.erro, formulario)));
    if (r.ok) router.refresh();
  };

  const salvarLimite = (f: HTMLFormElement) => {
    const v = validarLimiteLote(String(new FormData(f).get('limite_registros_lote') ?? ''));
    if (!v.ok) return setCampos({ limite_registros_lote: v.erro });
    const chave = `lim:${dados.entidades_habilitadas.join(',')}:${v.valor}`;
    iniciar(async () => concluir(chave, await configurarFdvAcao(empresaId, { entidades_habilitadas: dados.entidades_habilitadas, limite_registros_lote: v.valor }, chaveDe(chave)), RETORNOS_FDV.limiteSalvo, mostrarLimite, true));
  };
  /** Reprocessar (só falhas e pendentes): sem confirmação, não apaga nada. 409 com lote em voo vira a mensagem da API. */
  const reprocessar = (l: LinhaCadastroFdv) => {
    const id = `reproc:${l.entidade}`;
    iniciar(async () => {
      const r = await reprocessarFdvAcao(empresaId, l.entidade, chaveDe(id));
      concluir(id, r, r.ok ? textoReprocessarOk(r.valor.falhas, r.valor.pendentes) : '', mostrarLinha);
    });
  };
  /**
   * "Reenviar tudo ao FDV" (T-0137; era a Carga completa da aba Dados): uma Idempotency-Key por entidade, que só renova depois de
   * resposta definitiva. Cliente e condição de pagamento mandam as duas entidades do cadastro, uma por vez; a primeira falha para.
   */
  const reenviarTudo = async (l: LinhaCadastroFdv) => {
    const cadastro = cadastroDaEntidade(l.entidade);
    for (const e of estadoCargaCompleta(cadastro, dados).entidades) {
      const id = `carga:${e}`;
      const r = await cargaCompletaFdvAcao(empresaId, e, chaveDe(id));
      chaves.current.aposResposta(id, r);
      if (!r.ok) return mostrarLinha(resultadoErro(r.erro || 'Não foi possível reenviar tudo ao FDV. Tente de novo.'));
    }
    mostrarLinha(resultadoSucesso(`Reenvio pedido: ${nomeDoCadastroDaCarga(cadastro)}.`));
    router.refresh();
  };
  const confirmar = (p: Pedido) => {
    setPedido(null);
    const e: EntidadeEnvioFdv = p.linha.entidade;
    iniciar(async () => {
      if (p.tipo === 'reenviar') return reenviarTudo(p.linha);
      if (p.tipo === 'retomar') {
        const r = await retomarFdvAcao(empresaId, e, chaveDe(`retomar:${e}`));
        return concluir(`retomar:${e}`, r, r.ok && !r.valor.retomada ? RETORNOS_FDV.naoEstavaParado : RETORNOS_FDV.envioLiberado, mostrarLinha);
      }
      const ligar = p.tipo === 'ligar';
      const nova = habilitadasApos(dados.entidades_habilitadas, e, ligar);
      return concluir(`cfg:${e}:${nova.join(',')}`, await configurarFdvAcao(empresaId, { entidades_habilitadas: nova, limite_registros_lote: dados.limite_registros_lote ?? LIMITE_INICIAL_FDV }, chaveDe(`cfg:${e}:${nova.join(',')}`)), ligar ? RETORNOS_FDV.ligado : RETORNOS_FDV.desligado, mostrarLinha);
    });
  };

  /** Botão "Ações" da linha (T-0099): "Visualizar log" é o primeiro item; Zerar (perigo) fica por último. */
  const acoesDaLinha = (l: LinhaTabelaCadastroFdv) => {
    const fazer: Record<string, () => void> = {
      ligar: () => setPedido({ tipo: l.ligada ? 'desligar' : 'ligar', linha: l }),
      retomar: () => setPedido({ tipo: 'retomar', linha: l }),
      'reenviar-tudo': () => setPedido({ tipo: 'reenviar', linha: l }),
      reprocessar: () => reprocessar(l),
      log: () => setLog(l),
      zerar: () => setZerar(l),
    };
    const a = acoesDaLinhaFdv(l, { bloqueado, semCredencial, licenciado: dados.modulo_licenciado, reenvio: estadoCargaCompleta(cadastroDaEntidade(l.entidade), dados) });
    return <MenuAcoes rotuloLinha={l.rotulo} {...menuDaLinha(a, fazer)} />;
  };

  /** Padrão do monitor do FDV: a falha atual continua com o motivo sob o nome; as mesmas colunas da entrada. */
  const colunas: ColunaTabela<LinhaTabelaCadastroFdv>[] = [
    {
      id: 'rotulo',
      titulo: 'Cadastro',
      celula: (l) => (
        <span>
          {l.rotulo}
          {/* Desligado manda: a falha só aparece com o cadastro ligado. */}
          {l.falha && l.ligada && <span className="falha-sob-nome">{`${l.falha.motivo} ${l.falha.acao}`.trim()}{l.proximaTentativa && <span className="apoio bloco-proxima">{l.proximaTentativa}</span>}</span>}
        </span>
      ),
    },
    { id: 'situacao', titulo: 'Situação', tipo: 'status', celula: (l) => <SeloTom tom={l.situacao.tom}>{l.situacao.texto}</SeloTom> },
    { id: 'ultimaCarga', titulo: 'Última carga', tipo: 'data', celula: (l) => l.ultimaCarga },
    { id: 'registros', titulo: 'Registros', tipo: 'numero', celula: (l) => l.linhas },
    { id: 'comErro', titulo: 'Com erro', tipo: 'numero', celula: (l) => l.comErro },
    { id: 'acoes', titulo: 'Ações', celula: acoesDaLinha },
  ];

  /** Uma barra só (regra 12): Salvar (e o que a página acrescentar) à esquerda; o Zerar pedidos, em vermelho, à direita. */
  const barraDoBloco = (
    <div className="barra-acoes barra-bloco">
      {/* Sem chave salva o único "Salvar" da tela é o "Salvar chave" (regra 12): este só aparece com a ligação pronta. */}
      {!semCredencial && (
        <form id={idLimite} className="campo-na-barra" noValidate aria-label="Registros por lote" onSubmit={(ev) => { ev.preventDefault(); salvarLimite(ev.currentTarget); }}>
          <label className="campo campo-2">
            <span>Registros por lote</span>
            <input name="limite_registros_lote" type="number" inputMode="numeric" min={1} max={LIMITE_REGISTROS_LOTE_FDV} step={1} defaultValue={dados.limite_registros_lote ?? LIMITE_INICIAL_FDV} aria-invalid={campos.limite_registros_lote ? true : undefined} aria-describedby={campos.limite_registros_lote ? 'erro-limite-lote' : undefined} />
          </label>
        </form>
      )}
      {!semCredencial && <button className="mx-botao" type="submit" form={idLimite} disabled={bloqueado}>Salvar</button>}
      {botoes}
      <button type="button" className="mx-botao-secundario botao-perigo-contorno botao-direita" disabled={bloqueado} onClick={() => setZerarPedidos(true)}>Zerar pedidos…</button>
    </div>
  );

  return (
    <section className="bloco cadastros-fdv" aria-labelledby="h-cadastros-fdv">
      <h2 id="h-cadastros-fdv">{TITULO_BLOCO}</h2>
      <div className="cartao-ligacao envio-fdv">
        <ResultadoAcao resultado={rLimite} chave={kLimite} />
        {/* RD-2423: sem chave salva nada é enviado; uma frase em vez de 10 linhas "Desligado". */}
        {semCredencial ? (
          <p className="apoio" role="status">{TEXTO_SEM_CHAVE_FDV}</p>
        ) : (
          <div className="tabela-rolavel com-sinal-rolagem tabela-cadastros-fdv tabela-dados legenda-so-leitor">
            <TabelaDensa colunas={colunas} linhas={linhas} chaveLinha={(l) => l.entidade} textoVazio="Nenhum cadastro." legenda={LEGENDA_CADASTROS} />
          </div>
        )}
        <ResultadoAcao resultado={rLinha} chave={kLinha} />
        {barraDoBloco}
        {campos.limite_registros_lote && <p id="erro-limite-lote" className="erro-campo" role="alert">{campos.limite_registros_lote}</p>}
        {retorno}
        <ResultadoAcao resultado={rZerarPedidos} chave={kZerarPedidos} />
      </div>
      {log && <LogCadastro empresaId={empresaId} entidade={log.entidade} rotulo={log.rotulo} fuso={fuso} aoFechar={() => setLog(null)} />}
      {zerar && (
        <ZerarCadastro
          empresaId={empresaId}
          entidade={zerar.entidade}
          rotulo={zerar.rotulo}
          aoFechar={() => setZerar(null)}
          aoZerar={(mantidos) => {
            setZerar(null);
            mostrarLinha(resultadoSucesso(textoZerado(zerar.rotulo, mantidos)));
            router.refresh();
          }}
        />
      )}
      {zerarPedidos && (
        <ZerarPedidos
          empresaId={empresaId}
          aoFechar={() => setZerarPedidos(false)}
          aoZerar={(r) => {
            setZerarPedidos(false);
            mostrarZerarPedidos(resultadoSucesso(textoPedidosZerados(r)));
            router.refresh();
          }}
        />
      )}
      {pedido && (
        <DialogoMotivo
          titulo={pedido.tipo === 'reenviar' ? tituloReenviarTudo(cadastroDaEntidade(pedido.linha.entidade)) : pedido.tipo === 'ligar' ? `Ligar ${pedido.linha.rotulo}?` : pedido.tipo === 'desligar' ? `Desligar ${pedido.linha.rotulo}?` : `${ROTULOS_FDV.tentarDeNovo} o envio de ${pedido.linha.rotulo}?`}
          aviso={pedido.tipo === 'retomar' ? undefined : pedido.tipo === 'reenviar' ? avisoCarga : avisoLigar(pedido.tipo === 'ligar')}
          semTexto
          rotuloConfirmar={pedido.tipo === 'reenviar' ? ROTULO_CONFIRMAR_REENVIO : pedido.tipo === 'ligar' ? 'Ligar' : pedido.tipo === 'desligar' ? 'Desligar' : ROTULOS_FDV.tentarDeNovo}
          destrutivo={pedido.tipo === 'desligar'}
          aoConfirmar={() => confirmar(pedido)}
          aoCancelar={() => setPedido(null)}
        />
      )}
    </section>
  );
}
