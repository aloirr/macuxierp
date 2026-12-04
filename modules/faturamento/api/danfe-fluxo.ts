/**
 * Fluxo compartilhado de geração da resposta PDF do DANFE/EPEC entre BKO (`rotas.ts`) e API REST (`api-rest.ts`).
 * Valida elegibilidade (RN-FAT-03 / RN-FAT-08), carrega XML autorizado ou assinado (EPEC), monta o modelo e
 * renderiza o PDF garantindo sempre o ativo de marca do rodapé (503 se ausente).
 */
import { ErroApi, erros, type Transacao } from '@macuxierp/platform-sdk';
import type { StatusNota, TipoEmissao } from '../contracts';
import { montarDanfe, validarLeituraDanfeNotaRest } from '../domain';
import { lerAssinaturaDaMarca, MENSAGEM_ATIVO_AUSENTE, type ResultadoAtivosDanfe } from './ativos-marca';
import { renderizarDanfe } from './danfe-pdf';
import type { PortaDanfe } from './portas';
import { comoErroDaApi } from './util';

export interface NotaParaGeracaoDanfe {
  readonly id: string;
  readonly filial_id: string;
  readonly chaveNomeArquivo: string;
  readonly status: StatusNota;
  readonly tipo_emissao: TipoEmissao;
  readonly epec_protocolo?: string | null | undefined;
  readonly epec_autorizada_em?: string | null | undefined;
}

export interface FontesDanfe {
  readonly tx: Transacao;
  readonly agora: Date;
  readonly danfe?: PortaDanfe | undefined;
  readonly ativosDanfe?: ResultadoAtivosDanfe | undefined;
  readonly lerXmlAutorizado: (tx: Transacao, notaId: string) => Promise<{ readonly xml: string } | null>;
  readonly lerUltimoXmlAssinado: (tx: Transacao, notaId: string) => Promise<{ readonly xml: string } | null>;
}

export async function gerarRespostaDanfeNota(
  nota: NotaParaGeracaoDanfe,
  fontes: FontesDanfe,
): Promise<{
  readonly corpo: Buffer;
  readonly cabecalhos: Readonly<Record<string, string>>;
}> {
  const { emEpec } = comoErroDaApi(() => validarLeituraDanfeNotaRest(nota));
  const xml = emEpec
    ? await fontes.lerUltimoXmlAssinado(fontes.tx, nota.id)
    : await fontes.lerXmlAutorizado(fontes.tx, nota.id);
  if (!xml) throw erros.naoEncontrado(emEpec ? 'XML assinado' : 'XML autorizado');

  let modelo;
  try {
    modelo = montarDanfe({
      nfeProc: xml.xml,
      cancelada: nota.status === 'cancelada',
      ...(emEpec
        ? { epec: { protocolo: nota.epec_protocolo as string, dhRegistro: nota.epec_autorizada_em as string } }
        : {}),
    });
  } catch (err) {
    throw erros.regra('RN-FAT-03', 'O XML guardado não pôde ser lido para o DANFE.', {
      nota: err instanceof Error ? err.constructor.name : 'erro',
    });
  }

  const assinaturaMarca = await (fontes.danfe?.assinaturaMarca ?? lerAssinaturaDaMarca)();
  if ((fontes.ativosDanfe && !fontes.ativosDanfe.ok) || !assinaturaMarca) {
    throw new ErroApi(503, 'ATIVO_MARCA_AUSENTE', MENSAGEM_ATIVO_AUSENTE); // nunca um DANFE sem o rodapé
  }

  const pdf = await renderizarDanfe(modelo, {
    logoEmitente: (await fontes.danfe?.logoEmitente?.(fontes.tx, nota.filial_id)) ?? null,
    assinaturaMarca,
    agora: fontes.agora,
  });

  return {
    corpo: Buffer.from(pdf),
    cabecalhos: {
      'content-type': 'application/pdf',
      'content-disposition': `inline; filename="DANFE${nota.chaveNomeArquivo}.pdf"`,
      'cache-control': 'no-store',
    },
  };
}
