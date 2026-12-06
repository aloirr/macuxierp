/**
 * Rotas da API REST Central do módulo faturamento (`/v1/titulos` e `/v1/notas-fiscais`, T-0168 Fase 3B, ADR 0027 §§2–6).
 *
 * - `/v1/titulos`: listagem delta por cursor `(updated_at, id)`, consulta por UUID ou `ext:<external_id>` com baixas,
 *   criação/upsert idempotente (`POST`), atualização/baixa controlada pelo domínio (`PATCH` e `POST /:id/baixas`) e
 *   cancelamento lógico (`DELETE`, nunca exclusão física).
 * - `/v1/notas-fiscais` (`RN-INF-19` — ESTRITAMENTE SOMENTE LEITURA + WEBHOOK): listagem delta, consulta individual com
 *   itens e eventos, download de XML autorizado e DANFE após guarda definitiva (`RN-FAT-03`). Todas as operações de
 *   escrita (`POST`, `PUT`, `PATCH`, `DELETE`, `POST /lotes`) devolvem explicitamente `405 METODO_NAO_PERMITIDO` com
 *   cabeçalho `Allow: GET, HEAD`.
 */
import {
  allowParaRecursoRest,
  decodificarCursorDelta,
  definirRotaApiRest,
  envelopeExclusaoLogicaRest,
  envelopeItemRest,
  envelopeListaDeltaRest,
  erroApiRest,
  erros,
  exigirIdentificadorRest,
  type AcaoEscopoRest,
  type ContextoApiRest,
  type MetodoHttp,
  type RecursoApiRest,
  type RotaApiRest,
} from '@macuxierp/platform-sdk';
import {
  AtualizarTituloRestEntrada,
  BaixaTituloRestEntrada,
  CriarTituloRestEntrada,
  QueryNotasFiscaisRest,
  QueryTitulosRest,
  TituloBaixadoPayload,
  TituloGeradoPayload,
  type BaixaTituloRest,
  type NotaFiscalRestDetalhe,
  type TituloRestDetalhe,
  type TituloRestItem,
} from '../contracts';
import {
  avaliarUpsertTituloExistente,
  baixar,
  payloadTituloBaixado,
  payloadTituloGerado,
  resolverInstanteBaixaRest,
  validarAlteracaoVencimentoTitulo,
  validarCancelamentoTitulo,
  validarCriacaoTituloRest,
  validarLeituraXmlNotaRest,
  type NotaParaTitulos,
  type Titulo,
} from '../domain';
import type { ResultadoAtivosDanfe } from './ativos-marca';
import { gerarRespostaDanfeNota } from './danfe-fluxo';
import type { PortaDanfe } from './portas';
import { traduzirErroBanco } from './sql';
import {
  repositorioApiRestFaturamentoSql,
  type NotaParaTituloRest,
  type RepositorioApiRestFaturamento,
} from './sql-api-rest';
import { EVENTO_TITULO_BAIXADO, EVENTO_TITULO_GERADO } from './titulos';
import { comoErroDaApi } from './util';

export interface DepsApiRestFaturamento {
  readonly repo?: RepositorioApiRestFaturamento;
  readonly danfe?: PortaDanfe;
  readonly ativosDanfe?: ResultadoAtivosDanfe;
}

type BaixaControladaPreparada =
  | { readonly repetida: true; readonly baixa: BaixaTituloRest }
  | {
      readonly repetida: false;
      readonly entrada: BaixaTituloRestEntrada;
      readonly dataCivil: string;
      readonly baixadoEm: Date;
    };

function traduzirErroBancoRest(e: unknown): never {
  const codigoPg = (e as { code?: unknown } | null)?.code;
  if (codigoPg === '23505') {
    throw erroApiRest(409, 'CONFLITO', 'Já existe registro cadastrado com a chave informada.');
  }
  traduzirErroBanco(e);
}

function tituloRestParaDominio(t: TituloRestItem): Titulo {
  return {
    id: t.id,
    nota_id: t.nota_id,
    ambiente: t.ambiente,
    parcela: t.parcela,
    total_parcelas: t.total_parcelas,
    vencimento: t.vencimento,
    valor_centavos: t.valor_cents,
    saldo_centavos: t.saldo_cents,
    status: t.status,
  };
}

function notaParaEventoTitulo(nota: NotaParaTituloRest): NotaParaTitulos | null {
  if (!nota.pedido_id || nota.numero === null) return null;
  return {
    id: nota.id,
    pedido_id: nota.pedido_id,
    cliente_id: nota.cliente_id,
    ambiente: nota.ambiente,
    numero: nota.numero,
    serie: nota.serie,
    total_centavos: nota.total_centavos,
    emissao: new Date(nota.emitida_em),
    status: nota.status,
  };
}

/**
 * Rota bloqueada com `405 METODO_NAO_PERMITIDO` + `Allow` (ADR 0027 §3.1 e `RN-INF-19`).
 * No `montarApiRest`, o middleware já intercepta pela matriz fechada e anexa `Allow`; o `executar` mantém a mesma
 * trava em profundidade caso a rota seja chamada diretamente ou o recurso permita a ação em outros métodos.
 */
function rotaMetodoBloqueado(
  metodo: MetodoHttp,
  caminho: string,
  recurso: RecursoApiRest,
  acao: AcaoEscopoRest,
  mensagem: string,
  allowExplicito?: string,
): RotaApiRest {
  const allow = allowExplicito ?? allowParaRecursoRest(recurso, caminho.endsWith('/:id'));
  return definirRotaApiRest({
    metodo,
    caminho,
    recurso,
    acao,
    async executar() {
      throw erroApiRest(405, 'METODO_NAO_PERMITIDO', mensagem, {
        detalhes: { recurso, acao, allow },
      });
    },
  });
}

const MSG_NOTA_SOMENTE_LEITURA =
  'Notas fiscais são estritamente somente leitura na API REST (RN-INF-19 / Regra 7).';
const MSG_TITULO_LOTE_BLOQUEADO =
  'Operações em lote não são permitidas para títulos na API REST (ADR 0027 §3.1).';
const MSG_TITULO_PUT_BLOQUEADO =
  'Substituição total (PUT) não é permitida para títulos na API REST; utilize PATCH (ADR 0027 §3.1).';
const METODOS_ESCRITA_BLOQUEADOS: readonly MetodoHttp[] = ['POST', 'PUT', 'PATCH', 'DELETE'];

/** Constrói todas as rotas REST v1 do módulo faturamento (`/v1/titulos` e `/v1/notas-fiscais`). */
export function criarRotasApiRest(deps: DepsApiRestFaturamento = {}): readonly RotaApiRest[] {
  const repo = deps.repo ?? repositorioApiRestFaturamentoSql;

  async function prepararBaixaControlada(
    c: ContextoApiRest,
    titulo: TituloRestItem,
    entrada: BaixaTituloRestEntrada,
  ): Promise<BaixaControladaPreparada> {
    if (entrada.external_id) {
      const jaExiste = await repo.obterBaixaPorExternalId(c.tx, entrada.external_id);
      if (jaExiste) {
        if (
          jaExiste.titulo_id === titulo.id
          && jaExiste.valor_cents === entrada.valor_cents
          && jaExiste.forma === entrada.forma
          && jaExiste.estornada_em === null
        ) {
          return { repetida: true, baixa: jaExiste };
        }
        throw erroApiRest(409, 'CONFLITO', 'Já existe baixa registrada com este external_id e dados divergentes.');
      }
    }

    const { dataCivil, baixadoEm } = comoErroDaApi(() => resolverInstanteBaixaRest(entrada, c.agora));
    comoErroDaApi(() => baixar(tituloRestParaDominio(titulo), entrada.valor_cents, dataCivil));

    return { repetida: false, entrada, dataCivil, baixadoEm };
  }

  async function persistirBaixaControlada(
    c: ContextoApiRest,
    titulo: TituloRestItem,
    preparada: BaixaControladaPreparada,
  ): Promise<{ baixa: BaixaTituloRest; titulo: TituloRestItem; repetida: boolean }> {
    if (preparada.repetida) {
      return { baixa: preparada.baixa, titulo, repetida: true };
    }

    const { entrada, dataCivil, baixadoEm } = preparada;
    const baixa = await repo
      .registrarBaixa(c.tx, titulo.id, {
        valor_centavos: entrada.valor_cents,
        forma: entrada.forma,
        baixado_em: baixadoEm,
        external_id: entrada.external_id ?? null,
      })
      .catch(traduzirErroBancoRest);

    const depois = await repo.obterTitulo(c.tx, { tipo: 'uuid', id: titulo.id });
    if (!depois) throw erros.naoEncontrado('Título');

    const nota = await repo.lerNotaParaTitulo(c.tx, depois.nota_id);
    const notaDom = nota ? notaParaEventoTitulo(nota) : null;
    if (notaDom) {
      const payload = TituloBaixadoPayload.parse(
        payloadTituloBaixado(notaDom, tituloRestParaDominio(depois), entrada.valor_cents, dataCivil, depois.conta_como_real),
      );
      await c.publicar({ nome: EVENTO_TITULO_BAIXADO, agregado_id: depois.id, payload });
    }

    await c.auditar({
      acao: 'faturamento.titulo.baixar',
      entidade: 'titulo',
      entidade_id: depois.id,
      depois: {
        baixa_id: baixa.id,
        valor_cents: baixa.valor_cents,
        forma: baixa.forma,
        saldo_cents: depois.saldo_cents,
        status: depois.status,
      },
    });

    return { baixa, titulo: depois, repetida: false };
  }

  return Object.freeze<RotaApiRest[]>([
    // =================================================================================================================
    // 1. Recurso REST `/v1/titulos`
    // =================================================================================================================
    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/titulos',
      recurso: 'titulos',
      acao: 'ler',
      consulta: QueryTitulosRest,
      async executar(c, e) {
        const cursor = e.consulta.cursor ? decodificarCursorDelta(e.consulta.cursor) : null;
        const itens = await repo.listarTitulosDelta(c.tx, e.consulta, cursor);
        return envelopeListaDeltaRest({ itens, limite: e.consulta.limite, servidorEm: c.agora });
      },
    }),

    definirRotaApiRest({
      metodo: 'POST',
      caminho: '/titulos',
      recurso: 'titulos',
      acao: 'escrever',
      idempotencia: 'obrigatoria',
      corpo: CriarTituloRestEntrada,
      async executar(c, e) {
        if (e.corpo.external_id) {
          const existente = await repo.obterTitulo(
            c.tx,
            { tipo: 'external_id', externalId: e.corpo.external_id },
            { travar: true },
          );
          if (existente) {
            const avaliacao = comoErroDaApi(() => avaliarUpsertTituloExistente(existente, e.corpo));
            if (!avaliacao.ok) {
              throw erroApiRest(
                409,
                'CONFLITO',
                'Já existe título cadastrado com este external_id e dados imutáveis divergentes.',
                { detalhes: { campo: avaliacao.campo } },
              );
            }
            if (avaliacao.alterarVencimento) {
              const atualizado = await repo
                .atualizarVencimentoTitulo(c.tx, existente.id, e.corpo.vencimento)
                .catch(traduzirErroBancoRest);
              await c.auditar({
                acao: 'faturamento.titulo.atualizar',
                entidade: 'titulo',
                entidade_id: atualizado.id,
                antes: { vencimento: existente.vencimento },
                depois: { vencimento: atualizado.vencimento },
              });
              return envelopeItemRest(atualizado, { status: 200 });
            }
            return envelopeItemRest(existente, { status: 200 });
          }
        }

        const nota = await repo.lerNotaParaTitulo(c.tx, e.corpo.nota_id);
        if (!nota) throw erros.naoEncontrado('Nota fiscal');

        const dados = comoErroDaApi(() => validarCriacaoTituloRest(nota, e.corpo));

        const existenteParcela = await repo.obterTituloPorNotaEParcela(c.tx, dados.nota_id, dados.parcela);
        if (existenteParcela) {
          throw erroApiRest(409, 'CONFLITO', 'Já existe título cadastrado para esta nota fiscal e parcela.', {
            detalhes: { parcela: dados.parcela },
          });
        }

        const criado = await repo.inserirTitulo(c.tx, dados).catch(traduzirErroBancoRest);

        const notaDom = notaParaEventoTitulo(nota);
        if (notaDom) {
          const payload = TituloGeradoPayload.parse(
            payloadTituloGerado(notaDom, tituloRestParaDominio(criado), criado.conta_como_real),
          );
          await c.publicar({ nome: EVENTO_TITULO_GERADO, agregado_id: criado.id, payload });
        }

        await c.auditar({
          acao: 'faturamento.titulo.criar',
          entidade: 'titulo',
          entidade_id: criado.id,
          depois: {
            nota_id: criado.nota_id,
            parcela: criado.parcela,
            total_parcelas: criado.total_parcelas,
            valor_cents: criado.valor_cents,
            vencimento: criado.vencimento,
          },
        });

        return envelopeItemRest(criado, { status: 201, location: `/v1/titulos/${criado.id}` });
      },
    }),

    rotaMetodoBloqueado('POST', '/titulos/lotes', 'titulos', 'lote', MSG_TITULO_LOTE_BLOQUEADO),

    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/titulos/:id',
      recurso: 'titulos',
      acao: 'ler',
      async executar(c, e) {
        const id = exigirIdentificadorRest(e.params.id ?? '');
        const titulo = await repo.obterTitulo(c.tx, id);
        if (!titulo) throw erros.naoEncontrado('Título');
        const baixas = await repo.baixasDoTitulo(c.tx, titulo.id);
        const detalhe: TituloRestDetalhe = { ...titulo, baixas };
        return envelopeItemRest(detalhe);
      },
    }),

    rotaMetodoBloqueado('PUT', '/titulos/:id', 'titulos', 'escrever', MSG_TITULO_PUT_BLOQUEADO, 'GET, HEAD, PATCH, DELETE'),

    definirRotaApiRest({
      metodo: 'PATCH',
      caminho: '/titulos/:id',
      recurso: 'titulos',
      acao: 'escrever',
      idempotencia: 'opcional',
      corpo: AtualizarTituloRestEntrada,
      async executar(c, e) {
        const id = exigirIdentificadorRest(e.params.id ?? '');
        let atual = await repo.obterTitulo(c.tx, id, { travar: true });
        if (!atual) throw erros.naoEncontrado('Título');

        if (e.corpo.status === 'cancelado') {
          const { jaCancelado } = comoErroDaApi(() => validarCancelamentoTitulo(atual!));
          if (!jaCancelado) {
            atual = await repo.cancelarTitulo(c.tx, atual.id).catch(traduzirErroBancoRest);
            await c.auditar({
              acao: 'faturamento.titulo.cancelar',
              entidade: 'titulo',
              entidade_id: atual.id,
              depois: { status: 'cancelado' },
            });
          }
          const baixas = await repo.baixasDoTitulo(c.tx, atual.id);
          const detalhe: TituloRestDetalhe = { ...atual, baixas };
          return envelopeItemRest(detalhe);
        }

        // Pré-validação única no domínio e no repositório antes de qualquer gravação/auditoria
        if (e.corpo.vencimento !== undefined) {
          comoErroDaApi(() => validarAlteracaoVencimentoTitulo(atual!, e.corpo.vencimento!));
        }
        const baixaPreparada =
          e.corpo.baixa !== undefined ? await prepararBaixaControlada(c, atual, e.corpo.baixa) : null;

        if (e.corpo.vencimento !== undefined && e.corpo.vencimento !== atual.vencimento) {
          const anterior = atual.vencimento;
          atual = await repo.atualizarVencimentoTitulo(c.tx, atual.id, e.corpo.vencimento).catch(traduzirErroBancoRest);
          await c.auditar({
            acao: 'faturamento.titulo.atualizar',
            entidade: 'titulo',
            entidade_id: atual.id,
            antes: { vencimento: anterior },
            depois: { vencimento: atual.vencimento },
          });
        }

        if (baixaPreparada) {
          const r = await persistirBaixaControlada(c, atual, baixaPreparada);
          atual = r.titulo;
        }

        const baixas = await repo.baixasDoTitulo(c.tx, atual.id);
        const detalhe: TituloRestDetalhe = { ...atual, baixas };
        return envelopeItemRest(detalhe);
      },
    }),

    definirRotaApiRest({
      metodo: 'POST',
      caminho: '/titulos/:id/baixas',
      recurso: 'titulos',
      acao: 'escrever',
      idempotencia: 'obrigatoria',
      corpo: BaixaTituloRestEntrada,
      async executar(c, e) {
        const id = exigirIdentificadorRest(e.params.id ?? '');
        const titulo = await repo.obterTitulo(c.tx, id, { travar: true });
        if (!titulo) throw erros.naoEncontrado('Título');
        const preparada = await prepararBaixaControlada(c, titulo, e.corpo);
        const r = await persistirBaixaControlada(c, titulo, preparada);
        return envelopeItemRest(
          { ...r.titulo, baixa: r.baixa },
          { status: r.repetida ? 200 : 201 },
        );
      },
    }),

    definirRotaApiRest({
      metodo: 'DELETE',
      caminho: '/titulos/:id',
      recurso: 'titulos',
      acao: 'escrever',
      async executar(c, e) {
        const id = exigirIdentificadorRest(e.params.id ?? '');
        let titulo = await repo.obterTitulo(c.tx, id, { travar: true });
        if (!titulo) throw erros.naoEncontrado('Título');
        const { jaCancelado } = comoErroDaApi(() => validarCancelamentoTitulo(titulo!));
        if (!jaCancelado) {
          titulo = await repo.cancelarTitulo(c.tx, titulo.id).catch(traduzirErroBancoRest);
          await c.auditar({
            acao: 'faturamento.titulo.cancelar',
            entidade: 'titulo',
            entidade_id: titulo.id,
            depois: { status: 'cancelado' },
          });
        }
        return envelopeExclusaoLogicaRest(
          {
            id: titulo.id,
            external_id: titulo.external_id,
            deleted_at: titulo.deleted_at ?? titulo.updated_at,
          },
          e.cabecalhos.prefer,
        );
      },
    }),

    // =================================================================================================================
    // 2. Recurso REST `/v1/notas-fiscais` — ESTRITAMENTE SOMENTE LEITURA + WEBHOOK (RN-INF-19 / Regra 7)
    // =================================================================================================================
    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/notas-fiscais',
      recurso: 'notas-fiscais',
      acao: 'ler',
      consulta: QueryNotasFiscaisRest,
      async executar(c, e) {
        const cursor = e.consulta.cursor ? decodificarCursorDelta(e.consulta.cursor) : null;
        const emitidaDesde =
          e.consulta.emitida_desde
          ?? (e.consulta.dias !== undefined
            ? new Date(c.agora.getTime() - e.consulta.dias * 86_400_000).toISOString()
            : undefined);
        const filtro = emitidaDesde ? { ...e.consulta, emitida_desde: emitidaDesde } : e.consulta;
        const notas = await repo.listarNotasDelta(c.tx, filtro, cursor);
        let itens = notas;
        if (e.consulta.incluir_itens && notas.length > 0) {
          const porNota = await repo.itensDasNotas(
            c.tx,
            notas.slice(0, e.consulta.limite).map((n) => n.id),
          );
          itens = notas.map((n, idx) => (idx < e.consulta.limite ? { ...n, itens: porNota.get(n.id) ?? [] } : n));
        }
        return envelopeListaDeltaRest({ itens, limite: e.consulta.limite, servidorEm: c.agora });
      },
    }),

    rotaMetodoBloqueado('POST', '/notas-fiscais', 'notas-fiscais', 'escrever', MSG_NOTA_SOMENTE_LEITURA),
    rotaMetodoBloqueado('POST', '/notas-fiscais/lotes', 'notas-fiscais', 'lote', MSG_NOTA_SOMENTE_LEITURA),

    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/notas-fiscais/:id',
      recurso: 'notas-fiscais',
      acao: 'ler',
      async executar(c, e) {
        const id = exigirIdentificadorRest(e.params.id ?? '');
        const nota = await repo.obterNota(c.tx, id);
        if (!nota) throw erros.naoEncontrado('Nota fiscal');
        const [itens, eventos] = await Promise.all([
          repo.itensDaNota(c.tx, nota.id),
          repo.eventosDaNota(c.tx, nota.id),
        ]);
        const detalhe: NotaFiscalRestDetalhe = { ...nota, itens, eventos };
        return envelopeItemRest(detalhe);
      },
    }),

    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/notas-fiscais/:id/eventos',
      recurso: 'notas-fiscais',
      acao: 'ler',
      async executar(c, e) {
        const id = exigirIdentificadorRest(e.params.id ?? '');
        const nota = await repo.obterNota(c.tx, id);
        if (!nota) throw erros.naoEncontrado('Nota fiscal');
        const itens = await repo.eventosDaNota(c.tx, nota.id);
        return envelopeItemRest({ itens });
      },
    }),

    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/notas-fiscais/:id/xml',
      recurso: 'notas-fiscais',
      acao: 'ler',
      async executar(c, e) {
        const id = exigirIdentificadorRest(e.params.id ?? '');
        const nota = await repo.obterNota(c.tx, id);
        if (!nota) throw erros.naoEncontrado('Nota fiscal');
        comoErroDaApi(() => validarLeituraXmlNotaRest(nota));
        const xml = await repo.lerXmlAutorizado(c.tx, nota.id);
        if (!xml) throw erros.naoEncontrado('XML autorizado');
        return {
          status: 200,
          corpo: xml.xml,
          cabecalhos: {
            'content-type': 'application/xml; charset=utf-8',
            'content-disposition': `attachment; filename="NFe${xml.chave_acesso}.xml"`,
            'cache-control': 'no-store',
          },
        };
      },
    }),

    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/notas-fiscais/:id/danfe',
      recurso: 'notas-fiscais',
      acao: 'ler',
      async executar(c, e) {
        const id = exigirIdentificadorRest(e.params.id ?? '');
        const nota = await repo.obterNotaParaDanfe(c.tx, id);
        if (!nota) throw erros.naoEncontrado('Nota fiscal');
        const resposta = await gerarRespostaDanfeNota(
          {
            id: nota.id,
            filial_id: nota.filial_id,
            chaveNomeArquivo: nota.chave ?? nota.id,
            status: nota.status,
            tipo_emissao: nota.tipo_emissao,
            epec_protocolo: nota.epec_protocolo,
            epec_autorizada_em: nota.epec_autorizada_em,
          },
          {
            tx: c.tx,
            agora: c.agora,
            danfe: deps.danfe,
            ativosDanfe: deps.ativosDanfe,
            lerXmlAutorizado: (tx, notaId) => repo.lerXmlAutorizado(tx, notaId),
            lerUltimoXmlAssinado: (tx, notaId) => repo.lerUltimoXmlAssinado(tx, notaId),
          },
        );
        return { status: 200, ...resposta };
      },
    }),

    rotaMetodoBloqueado('PUT', '/notas-fiscais/:id', 'notas-fiscais', 'escrever', MSG_NOTA_SOMENTE_LEITURA),
    rotaMetodoBloqueado('PATCH', '/notas-fiscais/:id', 'notas-fiscais', 'escrever', MSG_NOTA_SOMENTE_LEITURA),
    rotaMetodoBloqueado('DELETE', '/notas-fiscais/:id', 'notas-fiscais', 'escrever', MSG_NOTA_SOMENTE_LEITURA),
    ...['/notas-fiscais/:id/eventos', '/notas-fiscais/:id/xml', '/notas-fiscais/:id/danfe'].flatMap((caminho) =>
      METODOS_ESCRITA_BLOQUEADOS.map((metodo) =>
        rotaMetodoBloqueado(metodo, caminho, 'notas-fiscais', 'escrever', MSG_NOTA_SOMENTE_LEITURA),
      ),
    ),
  ]);
}

/** Rotas REST v1 prontas do módulo faturamento para montagem na `apps/api` (`montarApiRest`, ADR 0027). */
export const rotasApiRest: readonly RotaApiRest[] = criarRotasApiRest();
