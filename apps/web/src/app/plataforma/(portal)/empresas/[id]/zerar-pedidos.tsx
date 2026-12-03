'use client';
import type { ZeragemPedidosResposta } from '@macuxierp/pedido/contracts';
import { FRASE_ZERAR_DADOS } from '@macuxierp/platform-sdk';
import { ConfirmarComFrase } from '@/components/confirmar-com-frase';
import { linhaDeExcecaoPedidos, pedirPreviaZerarPedidos, pedirZerarPedidos, semPedidoParaApagar, textoApagarPedidos, type ResultadoZerarPedidos } from '@/lib/config/pedidos-zerar';
import { usePreviaZerar } from './previa-zerar';

/**
 * "Zerar pedidos" no mesmo padrão limpo do Zerar por cadastro (T-0093, RN-CAD-10; T-0166): título "Zerar pedidos", UMA frase do que apaga
 * (só os pedidos sem nota e sem título), no máximo UMA linha de exceção ("Mantidos: N" por nota ou título), o campo "Digite ZERAR para
 * confirmar" e o rodapé com Cancelar à esquerda e Zerar (vermelho) à direita. Sem faixa de aviso e sem ✕. Passa pelos route handlers de
 * `/plataforma/empresas/:id/pedidos/zerar`.
 */
export function ZerarPedidos({ empresaId, aoFechar, aoZerar, previaInicial = null }: {
  empresaId: string;
  aoFechar: () => void;
  aoZerar: (r: ResultadoZerarPedidos) => void;
  previaInicial?: ZeragemPedidosResposta | null;
}) {
  const { previa, carregando, erroPrevia, recontar } = usePreviaZerar((sinal) => pedirPreviaZerarPedidos(empresaId, fetch, sinal), [empresaId], previaInicial);

  const vazia = !!previa && !carregando && semPedidoParaApagar(previa);
  const excecao = previa ? linhaDeExcecaoPedidos(previa) : null;

  return (
    <ConfirmarComFrase
      titulo="Zerar pedidos"
      frase={FRASE_ZERAR_DADOS}
      rotulo="Zerar"
      rotuloEnviando="Zerando…"
      idEnvio="zerar:pedidos"
      semAcao={vazia}
      podeEnviar={!!previa && !carregando}
      enviar={(chave, frase) => pedirZerarPedidos(empresaId, frase, chave)}
      aoSucesso={aoZerar}
      aoFalha={(r) => { if (r.codigo === 'dados_mudaram') recontar(); return undefined; }}
      aoFechar={aoFechar}
    >
      {previa && <p className="sem-margem" data-testid="apagar-pedidos">{textoApagarPedidos(previa)}</p>}
      {erroPrevia && <p className="erro" role="alert">{erroPrevia}</p>}
      {excecao && <p className="apoio sem-margem" role="status" data-testid="excecao-zerar">{excecao}</p>}
    </ConfirmarComFrase>
  );
}
