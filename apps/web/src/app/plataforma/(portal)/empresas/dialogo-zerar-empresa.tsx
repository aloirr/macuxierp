'use client';
import type { ZeragemPedidosResposta } from '@macuxierp/pedido/contracts';
import {
  CADASTROS_ZERAR_PORTAL,
  CODIGO_ZERAGEM_BLOQUEADA,
  FRASE_ZERAR_DADOS,
  plural,
  type CadastroZerarPortal,
  type EmpresaPlataforma,
  type ZeragemPlataformaResposta,
} from '@macuxierp/platform-sdk';
import { useEffect, useId, useRef, useState } from 'react';
import { ConfirmarComFrase } from '@/components/confirmar-com-frase';
import {
  ROTULO_ZERAR,
  bloqueiosDeTextos,
  pedirPreviaZerar,
  pedirZerar,
  textosBloqueios,
  textosMantidos,
  type Enviar,
  type Retorno,
} from '@/lib/config/cargas';
import {
  linhaDeExcecaoPedidos,
  pedirPreviaZerarPedidos,
  pedirZerarPedidos,
  semPedidoParaApagar,
  textoApagarPedidos,
} from '@/lib/config/pedidos-zerar';

export type EscopoZerarEmpresa = 'tudo' | 'pedidos' | 'cadastros';

const MANTEM_FIXO = 'Mantém: empresa, plano, usuários, perfis e notas fiscais em produção.';
const formatarQtd = (n: number): string => n.toLocaleString('pt-BR');
const somaApagados = (itens: readonly { quantidade: number }[]): number =>
  itens.reduce((total, item) => total + item.quantidade, 0);

function fraseResumoZerar(
  escopo: EscopoZerarEmpresa,
  selecionados: readonly CadastroZerarPortal[],
  previaCadastros: ZeragemPlataformaResposta | null,
  previaPedidos: ZeragemPedidosResposta | null,
): string {
  if (escopo === 'pedidos') {
    return previaPedidos
      ? textoApagarPedidos(previaPedidos)
      : 'Apaga os pedidos não faturados no ERP.';
  }
  if (escopo === 'tudo') {
    if (previaPedidos && previaCadastros) {
      const qtdPedidos = previaPedidos.apagados.find((a) => a.tabela === 'pedido')?.quantidade ?? 0;
      const qtdCadastros = somaApagados(previaCadastros.apagados);
      const qtdTipos = previaCadastros.efetivos.length || CADASTROS_ZERAR_PORTAL.length;
      const partePedidos = `${formatarQtd(qtdPedidos)} ${qtdPedidos === 1 ? 'pedido não faturado' : 'pedidos não faturados'}`;
      const parteCadastros = `${formatarQtd(qtdCadastros)} ${qtdCadastros === 1 ? 'registro' : 'registros'} dos ${plural(qtdTipos, 'cadastro', 'cadastros')}`;
      return `Apaga ${partePedidos} e ${parteCadastros} no ERP e inativa nas integrações conectadas.`;
    }
    return 'Apaga todos os cadastros e pedidos não faturados no ERP e inativa nas integrações conectadas.';
  }
  const lista = previaCadastros && previaCadastros.efetivos.length > 0 ? previaCadastros.efetivos : selecionados;
  if (lista.length === 0) return 'Selecione ao menos um cadastro para zerar.';
  const nomes = lista.map((c) => ROTULO_ZERAR[c].toLowerCase());
  const texto = nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}` : nomes[0]!;
  if (previaCadastros) {
    const qtd = somaApagados(previaCadastros.apagados);
    return `Apaga ${formatarQtd(qtd)} ${qtd === 1 ? 'registro' : 'registros'} de ${texto} no ERP e inativa nas integrações conectadas.`;
  }
  return `Apaga ${texto} no ERP e inativa nas integrações conectadas.`;
}

function linhaExcecaoCombinada(
  escopo: EscopoZerarEmpresa,
  previaCadastros: ZeragemPlataformaResposta | null,
  previaPedidos: ZeragemPedidosResposta | null,
  bloqueios: readonly string[],
): string | null {
  if (bloqueios.length > 0) return bloqueios[0]!;
  if (escopo === 'pedidos') return previaPedidos ? linhaDeExcecaoPedidos(previaPedidos) : null;
  const partes: string[] = [];
  if (previaCadastros) {
    const m = textosMantidos(previaCadastros.mantidos);
    if (m) partes.push(`${m.total}. ${m.detalhes.join(' ')}`);
  }
  if (escopo === 'tudo' && previaPedidos) {
    const mp = linhaDeExcecaoPedidos(previaPedidos);
    if (mp) partes.push(`Pedidos — ${mp}`);
  }
  return partes.length > 0 ? partes.join(' ') : null;
}

export interface PropsDialogoZerarEmpresa {
  empresa: Pick<EmpresaPlataforma, 'id' | 'nome'>;
  aoFechar: () => void;
  aoConcluir: (mensagem: string) => void;
  /** Prévias iniciais opcionais (testes unitários sem rede). */
  previaCadastrosInicial?: ZeragemPlataformaResposta | null;
  previaPedidosInicial?: ZeragemPedidosResposta | null;
  /** Injeção opcional para testes unitários sem rede. */
  enviarHttp?: Enviar;
}

/**
 * Modal enxuto "Zerar dados" acionado pelo menu `Ações ▾` em `Plataforma › Empresas`.
 * Reaproveita 100% dos endpoints e helpers oficiais de `/plataforma/empresas/:id/cargas/zerar` e
 * `/plataforma/empresas/:id/pedidos/zerar` sem duplicar tela.
 */
export function DialogoZerarEmpresa({
  empresa,
  aoFechar,
  aoConcluir,
  previaCadastrosInicial = null,
  previaPedidosInicial = null,
  enviarHttp = fetch,
}: PropsDialogoZerarEmpresa) {
  const selectId = useId();
  const [escopo, setEscopo] = useState<EscopoZerarEmpresa>('tudo');
  const [selecionados, setSelecionados] = useState<CadastroZerarPortal[]>([...CADASTROS_ZERAR_PORTAL]);
  const [previaCadastros, setPreviaCadastros] = useState<ZeragemPlataformaResposta | null>(previaCadastrosInicial);
  const [previaPedidos, setPreviaPedidos] = useState<ZeragemPedidosResposta | null>(previaPedidosInicial);
  const [carregando, setCarregando] = useState(!(previaCadastrosInicial || previaPedidosInicial));
  const [erroPrevia, setErroPrevia] = useState('');
  const [bloqueiosApi, setBloqueiosApi] = useState<string[]>([]);
  const [recontagem, setRecontagem] = useState(0);
  const chavePedidosRef = useRef<string | null>(null);

  const cadastrosAtivos = escopo === 'tudo' ? CADASTROS_ZERAR_PORTAL : escopo === 'cadastros' ? selecionados : [];
  const chaveSelecao = cadastrosAtivos.join(',');

  useEffect(() => {
    if (recontagem === 0 && escopo === 'tudo' && previaCadastrosInicial && previaPedidosInicial) return;
    const ac = new AbortController();
    setErroPrevia('');
    setBloqueiosApi([]);
    setPreviaCadastros(null);
    setPreviaPedidos(null);

    if (escopo === 'cadastros' && cadastrosAtivos.length === 0) {
      setCarregando(false);
      return () => ac.abort();
    }

    setCarregando(true);
    void (async () => {
      const erros: string[] = [];
      const [resCad, resPed] = await Promise.all([
        escopo === 'pedidos'
          ? Promise.resolve<Retorno<ZeragemPlataformaResposta> | null>(null)
          : pedirPreviaZerar(empresa.id, cadastrosAtivos, enviarHttp, ac.signal),
        escopo === 'cadastros'
          ? Promise.resolve<Retorno<ZeragemPedidosResposta> | null>(null)
          : pedirPreviaZerarPedidos(empresa.id, enviarHttp, ac.signal),
      ]);
      if (ac.signal.aborted) return;

      if (resCad) {
        if (resCad.ok) setPreviaCadastros(resCad.valor);
        else {
          if (resCad.redirecionar) {
            window.location.assign(resCad.redirecionar);
            return;
          }
          erros.push(resCad.erro);
        }
      }
      if (resPed) {
        if (resPed.ok) setPreviaPedidos(resPed.valor);
        else {
          if (resPed.redirecionar) {
            window.location.assign(resPed.redirecionar);
            return;
          }
          erros.push(resPed.erro);
        }
      }
      if (erros.length > 0) setErroPrevia(erros[0]!);
      setCarregando(false);
    })();

    return () => ac.abort();
  }, [empresa.id, escopo, chaveSelecao, recontagem, enviarHttp, previaCadastrosInicial, previaPedidosInicial]);

  const alternarCadastro = (cadastro: CadastroZerarPortal) => {
    setSelecionados((atuais) =>
      atuais.includes(cadastro) ? atuais.filter((c) => c !== cadastro) : [...atuais, cadastro],
    );
  };

  const bloqueios = [
    ...new Set([
      ...(previaCadastros ? textosBloqueios(previaCadastros.bloqueios) : []),
      ...(bloqueiosApi.length > 0 ? textosBloqueios(bloqueiosDeTextos(bloqueiosApi)) : []),
    ]),
  ];

  const previaPronta =
    escopo === 'pedidos'
      ? !!previaPedidos
      : escopo === 'cadastros'
        ? cadastrosAtivos.length > 0 && !!previaCadastros
        : !!previaCadastros && !!previaPedidos;

  const soPedidosVazio = escopo === 'pedidos' && !!previaPedidos && !carregando && semPedidoParaApagar(previaPedidos);
  const excecao = linhaExcecaoCombinada(escopo, previaCadastros, previaPedidos, bloqueios);

  const executarZerar = async (chave: string, frase: string): Promise<Retorno<string>> => {
    if (escopo === 'pedidos') {
      const r = await pedirZerarPedidos(empresa.id, frase, chave, enviarHttp);
      if (!r.ok) return r;
      const mant = r.valor.mantidos > 0 ? ` Mantidos: ${r.valor.mantidos}.` : '';
      return { ok: true, valor: `Pedidos de ${empresa.nome} zerados: ${r.valor.apagados}.${mant}` };
    }

    let zerouPedidosAntes = false;
    if (escopo === 'tudo' && previaPedidos && !semPedidoParaApagar(previaPedidos)) {
      if (!chavePedidosRef.current) chavePedidosRef.current = crypto.randomUUID();
      const rp = await pedirZerarPedidos(empresa.id, frase, chavePedidosRef.current, enviarHttp);
      if (!rp.ok) {
        if (rp.chaveNova) chavePedidosRef.current = null;
        return rp;
      }
      chavePedidosRef.current = null;
      zerouPedidosAntes = true;
    }

    const rc = await pedirZerar(empresa.id, cadastrosAtivos, frase, chave, enviarHttp);
    if (!rc.ok) {
      if (zerouPedidosAntes) setRecontagem((n) => n + 1);
      return rc;
    }
    const mant = rc.valor > 0 ? ` Mantidos: ${rc.valor}.` : '';
    const rotuloEscopo = escopo === 'tudo' ? `Dados de ${empresa.nome}` : `Cadastros selecionados de ${empresa.nome}`;
    return { ok: true, valor: `${rotuloEscopo} zerados.${mant}` };
  };

  return (
    <ConfirmarComFrase
      titulo={`Zerar dados · ${empresa.nome}`}
      frase={FRASE_ZERAR_DADOS}
      rotulo="Zerar"
      rotuloEnviando="Zerando…"
      idEnvio={`zerar-empresa:${empresa.id}:${escopo}:${chaveSelecao}`}
      semAcao={soPedidosVazio}
      podeEnviar={previaPronta && !carregando && bloqueios.length === 0}
      enviar={executarZerar}
      aoSucesso={aoConcluir}
      aoFalha={(r) => {
        if (r.codigo === CODIGO_ZERAGEM_BLOQUEADA) {
          setBloqueiosApi(r.bloqueios ?? []);
          return r.erro;
        }
        if (r.codigo === 'dados_mudaram') setRecontagem((n) => n + 1);
        return undefined;
      }}
      aoFechar={aoFechar}
    >
      <label className="campo" htmlFor={selectId}>
        <span>O que zerar</span>
        <select
          id={selectId}
          value={escopo}
          onChange={(ev) => setEscopo(ev.target.value as EscopoZerarEmpresa)}
        >
          <option value="tudo">Tudo (cadastros e pedidos)</option>
          <option value="pedidos">Só pedidos não faturados</option>
          <option value="cadastros">Cadastros específicos</option>
        </select>
      </label>

      {escopo === 'cadastros' && (
        <fieldset className="escolha-zerar">
          <legend>Cadastros</legend>
          <div className="grade-zerar">
            {CADASTROS_ZERAR_PORTAL.map((cadastro) => (
              <label key={cadastro} className="opcao-zerar">
                <input
                  type="checkbox"
                  className="mx-checkbox"
                  checked={selecionados.includes(cadastro)}
                  onChange={() => alternarCadastro(cadastro)}
                />
                <span>{ROTULO_ZERAR[cadastro]}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <p className="sem-margem" data-testid="frase-zerar-empresa">
        {fraseResumoZerar(escopo, selecionados, previaCadastros, previaPedidos)}
      </p>
      <p className="apoio sem-margem">{MANTEM_FIXO}</p>
      {erroPrevia && <p className="erro sem-margem" role="alert">{erroPrevia}</p>}
      {excecao && (
        <p
          className="apoio sem-margem"
          role={bloqueios.length > 0 ? 'alert' : 'status'}
          data-testid="excecao-zerar"
        >
          {excecao}
        </p>
      )}
    </ConfirmarComFrase>
  );
}
