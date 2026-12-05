'use client';
import { CODIGO_ZERAGEM_BLOQUEADA, FRASE_ZERAR_DADOS, type CadastroZerarPortal, type EntidadeEnvioFdv, type ZeragemPlataformaResposta } from '@macuxierp/platform-sdk';
import { useState } from 'react';
import { ConfirmarComFrase } from '@/components/confirmar-com-frase';
import { ROTULO_ZERAR, bloqueiosDeTextos, pedirPreviaZerar, pedirZerar, textosBloqueios, textosMantidos } from '@/lib/config/cargas';
import { cadastroDoZerar } from '@/lib/config/operacao-fdv';
import { usePreviaZerar } from './previa-zerar';

/**
 * "Zerar" por cadastro (T-0086, RN-CAD-10; janela limpa da T-0166, padrão de confirmação destrutiva do ERP): título "Zerar <cadastro>",
 * UMA frase do que apaga, no máximo UMA linha de exceção (o que fica ou o bloqueio), o campo "Digite ZERAR para confirmar" e o rodapé
 * com Cancelar à esquerda e Zerar (vermelho) à direita. Sem ✕, sem caixas de aviso (o resto vai para o Log). Um cadastro só
 * (`CADASTRO_ZERAR_POR_ENTIDADE_FDV`); a Árvore do catálogo não tem Zerar. Só o lote em andamento bloqueia.
 */

/** "Apaga filiais, vendedores e clientes no ERP e inativa no Macuxi FDV." (o cadastro escolhido e o que a prévia leva junto). */
export function fraseDoZerar(rotulo: string, previa: Pick<ZeragemPlataformaResposta, 'efetivos'> | null): string {
  const nomes = previa && previa.efetivos.length > 0 ? previa.efetivos.map((c) => ROTULO_ZERAR[c].toLowerCase()) : [rotulo.toLowerCase()];
  const texto = nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}` : (nomes[0] ?? rotulo.toLowerCase());
  return `Apaga ${texto} no ERP e inativa nas integrações conectadas.`;
}

/** A única linha de exceção: o bloqueio (lote em andamento) ou o que fica ("Mantidos: 5. Produtos: 3 em pedidos."); nada, sem exceção. */
export function linhaDeExcecao(previa: ZeragemPlataformaResposta | null, bloqueios: readonly string[]): string | null {
  if (bloqueios.length > 0) return bloqueios[0]!;
  const m = previa ? textosMantidos(previa.mantidos) : null;
  return m ? `${m.total}. ${m.detalhes.join(' ')}` : null;
}

export function ZerarCadastro(p: { empresaId: string; entidade: EntidadeEnvioFdv; rotulo: string; aoFechar: () => void; aoZerar: (mantidos: number) => void; previaInicial?: ZeragemPlataformaResposta | null }) {
  const cadastro = cadastroDoZerar(p.entidade);
  return cadastro === null ? null : <ZerarCadastroPronto {...p} cadastro={cadastro} />;
}

function ZerarCadastroPronto({ empresaId, entidade, cadastro, rotulo, aoFechar, aoZerar, previaInicial = null }: {
  empresaId: string;
  entidade: EntidadeEnvioFdv;
  cadastro: CadastroZerarPortal;
  rotulo: string;
  aoFechar: () => void;
  aoZerar: (mantidos: number) => void;
  previaInicial?: ZeragemPlataformaResposta | null;
}) {
  const [bloqueiosApi, setBloqueiosApi] = useState<string[]>([]);
  const { previa, carregando, erroPrevia, recontar } = usePreviaZerar(
    (sinal) => pedirPreviaZerar(empresaId, [cadastro], fetch, sinal), [empresaId, cadastro], previaInicial, () => setBloqueiosApi([]),
  );

  const bloqueios = [...new Set([...(previa ? textosBloqueios(previa.bloqueios) : []), ...(bloqueiosApi.length > 0 ? textosBloqueios(bloqueiosDeTextos(bloqueiosApi)) : [])])];
  const excecao = linhaDeExcecao(previa, bloqueios);

  return (
    <ConfirmarComFrase
      titulo={`Zerar ${rotulo}`}
      frase={FRASE_ZERAR_DADOS}
      rotulo="Zerar"
      rotuloEnviando="Zerando…"
      idEnvio={`zerar:${entidade}`}
      podeEnviar={!!previa && !carregando && bloqueios.length === 0}
      enviar={(chave, frase) => pedirZerar(empresaId, [cadastro], frase, chave)}
      aoSucesso={aoZerar}
      aoFalha={(r) => {
        if (r.codigo === CODIGO_ZERAGEM_BLOQUEADA) { setBloqueiosApi(r.bloqueios ?? []); return r.erro; }
        if (r.codigo === 'dados_mudaram') recontar();
        return undefined;
      }}
      aoFechar={aoFechar}
    >
      <p className="sem-margem" data-testid="frase-zerar">{fraseDoZerar(rotulo, previa)}</p>
      {erroPrevia && <p className="erro" role="alert">{erroPrevia}</p>}
      {excecao && <p className="apoio sem-margem" role={bloqueios.length > 0 ? 'alert' : 'status'} data-testid="excecao-zerar">{excecao}</p>}
    </ConfirmarComFrase>
  );
}
