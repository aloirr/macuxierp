/**
 * T-0168 Fase 2B (ADR 0027 §§2–6; RF-INF-06..11, RN-INF-15..25):
 * Rotas da API REST Central (`/v1/...`) para o módulo `cadastros`:
 * - 8 recursos de cadastros (`filiais`, `vendedores`, `formas-pagamento`, `prazos-pagamento`,
 *   `produtos` com Caixa Master e `arvore_catalogo` embutidas, `precos` por unidade, `estoque`, `clientes` com 3 endereços embutidos):
 *   - `GET /v1/<recurso>`: listagem/sincronização delta por cursor opaco `(updated_at, id)`;
 *   - `GET /v1/<recurso>/:id`: consulta determinística por UUID ou `ext:<external_id>` (`RN-INF-24`);
 *   - `POST /v1/<recurso>`: criação unitária síncrona (`201 Created` + `Location`, idempotente);
 *   - `PUT /v1/<recurso>/:id`: substituição / upsert (`ext:<external_id>` cria `201` ou atualiza/reativa `200`);
 *   - `PATCH /v1/<recurso>/:id`: atualização parcial síncrona (`200 OK`);
 *   - `DELETE /v1/<recurso>/:id`: inativação lógica exclusiva (`deleted_at = now()`, `RN-INF-18`, nunca física);
 *   - `POST /v1/<recurso>/lotes`: lotes assíncronos (`delta` e `completo` com trava de 30%, `RN-INF-22`).
 * - Rotas transversais sob `/v1/`:
 *   - `GET /v1/lotes/:id` (verifica escopo `<recurso>:lote` ou `<recurso>:ler`);
 *   - `POST /v1/lotes/:id/confirmar-inativacao` (verifica escopo `<recurso>:lote` e token de uso único, `412`);
 *   - `GET /v1/cursores/:entidade` (aceita nome REST ou entidade legada; verifica escopo `<recurso>:lote` ou `<recurso>:ler`);
 *   - `POST /v1/sinal` (heartbeat do conector com IP truncado, `RN-INF-21`).
 *
 * Não altera nem quebra `/v1/entrada/*` (`entrada-rotas.ts`), que segue operando em convivência (`RN-INF-25`).
 */
import { createHash, randomUUID } from 'node:crypto';
import type { PortaHierarquia } from '@macuxierp/core/contracts';
import {
  CABECALHOS_API_REST,
  ENTIDADES_ENVIO_FDV,
  METADADOS_RECURSOS_REST,
  PADRAO_RN,
  PREFIXO_API_REST,
  QueryListaDelta,
  RECURSOS_CADASTROS_REST,
  RequisicaoLoteRest,
  TAMANHO_MAXIMO_MULTIPART,
  TRABALHO_ENTRADA_LOTE,
  chaveDoPedido,
  definirRotaApiRest,
  envelopeExclusaoLogicaRest,
  envelopeItemRest,
  envelopeListaDeltaRest,
  erroApiRest,
  erroIdempotencia,
  erros,
  escopoPermitido,
  exigirIdentificadorRest,
  hashDoPedido,
  montarEscopoRest,
  resolverRecursoRest,
  type AcaoEscopoRest,
  type CodigoErroApiRest,
  type ContextoApiRest,
  type ContextoRota,
  type CredencialApiRestAutenticada,
  type IdentificadorRest,
  type LoteAceitoRest,
  type RecursoApiRest,
  type RotaApiRest,
  type Transacao,
} from '@macuxierp/platform-sdk';
import {
  CorpoSinal,
  ExternalId,
  LIMITE_ERROS_RESPOSTA_MAX,
  LIMITE_ERROS_RESPOSTA_PADRAO,
  type CorpoLote,
  type EntidadeHub,
  type RespostaSinal,
} from '@macuxierp/platform-sdk/hub-v1';
import { z } from 'zod';
import { Contato, NIVEL_MAXIMO_CATALOGO, ProdutoAtualizacao, type EntidadeCarga } from '../contracts';
import {
  CODIGO_UF,
  LIMITE_SEGMENTO_ARVORE_CATALOGO,
  SIGLA_DA_UF,
  TPAG_RECUSADO,
  adaptarLote,
  agruparClientes,
  bloqueiosDeInativacao,
  completarParcelasCartao,
  completarPrazoMedio,
  conferirFormasDoLote,
  idsVazios,
  normalizarUnidade,
  resolverMunicipio,
  resultadoDoLoteRest,
  validarCaixaMaster,
  validarCatalogoDoProduto,
  validarCondicaoPagamento,
  validarDocumentoCliente,
  validarFilial,
  validarFiscalLinhaProduto,
  validarIe,
  validarIndIeDest,
  validarRegrasComerciaisFilial,
  validarUnidadePreco,
  violacaoFracao,
  type ErroLinha,
  type FatosFilial,
  type FormaDoLote,
  type MunicipioOficial,
} from '../domain';
import {
  apiRestCadastrosSql,
  type FiltrosListaRest,
  type ItemRestBase,
  type RecursoCadastroRest,
  type RepositorioApiRestCadastros,
} from './api-rest-sql';
import { estadoVazio } from './carga-entidades';
import { gravarLinhas, type Linha } from './carga-gravar';
import {
  carregarFormasParaPrazo,
  mensagemConflitoCodigoForma,
  propagarIrmasDaForma,
  publicarEventosInativacaoEntidade,
  resolverFormaParaTpag,
  ufsDosRegistros,
} from './entrada-apoio';
import { entradaSql, type RepositorioEntrada } from './entrada-sql';
import {
  comExternalIdAnterior,
  eventoCliente,
  eventoDoVendedor,
  eventoEstoque,
  eventoFilial,
  eventoPreco,
  eventoProduto,
  eventoSimples,
  publicarPronto,
} from './eventos';
import type { Repositorios, TabelaChave } from './portas';
import { repositoriosSql } from './sql';
import { dataIso, erroDeViolacoes, exigir, violacaoExternalId } from './util';
import { agregadoEstoque } from './uuid';

export interface DependenciasRotasApiRest {
  repositorios?(tx: Transacao): Repositorios;
  entrada?(tx: Transacao): RepositorioEntrada;
  apiRest?(tx: Transacao): RepositorioApiRestCadastros;
  hierarquia?: PortaHierarquia;
}

const RECURSOS_CADASTROS_ATIVOS: readonly RecursoCadastroRest[] = RECURSOS_CADASTROS_REST.filter(
  (r): r is RecursoCadastroRest => (r as string) !== 'enderecos' && (r as string) !== 'catalogo',
);

const ROTULO_RECURSO: Readonly<Record<RecursoCadastroRest, string>> = Object.freeze({
  filiais: 'Filial',
  vendedores: 'Vendedor',
  'formas-pagamento': 'Forma de pagamento',
  'prazos-pagamento': 'Prazo de pagamento',
  produtos: 'Produto',
  precos: 'Preço',
  estoque: 'Estoque',
  clientes: 'Cliente',
});

const TABELA_CHAVE_POR_RECURSO: Readonly<Partial<Record<RecursoCadastroRest, TabelaChave>>> = Object.freeze({
  filiais: 'filial',
  vendedores: 'vendedor',
  'prazos-pagamento': 'condicao_pagamento',
  produtos: 'produto',
  precos: 'tabela_preco_item',
  clientes: 'cliente',
});

const entidadeLegadaDe = (recurso: RecursoCadastroRest): EntidadeHub =>
  METADADOS_RECURSOS_REST[recurso].entidadeLegada as EntidadeHub;

const UuidStr = z.string().uuid();

const QueryListaCadastrosRest = QueryListaDelta.extend({
  filial_id: UuidStr.optional(),
  vendedor_id: UuidStr.optional(),
  cliente_id: UuidStr.optional(),
  produto_id: UuidStr.optional(),
  tabela_preco_id: UuidStr.optional(),
});

const QueryLoteRest = z.object({
  limite_erros: z.coerce.number().int().min(0).max(LIMITE_ERROS_RESPOSTA_MAX).default(LIMITE_ERROS_RESPOSTA_PADRAO),
});

const CorpoObjeto = z.record(z.unknown());

type Dict = Record<string, unknown>;

/** Verifica escopo da chave para rotas transversais (`/v1/lotes/:id`, `/v1/cursores/:entidade`, `confirmar-inativacao`). */
function exigirEscopoTransversal(
  credencial: Pick<CredencialApiRestAutenticada, 'escopos'>,
  recurso: RecursoApiRest,
  acoesAceitas: readonly [AcaoEscopoRest, ...AcaoEscopoRest[]],
): void {
  for (const acao of acoesAceitas) {
    if (escopoPermitido(credencial.escopos, recurso, acao)) return;
  }
  const escopoRequerido = montarEscopoRest(recurso, acoesAceitas[0]);
  if (!escopoRequerido) {
    throw erroApiRest(405, 'METODO_NAO_PERMITIDO', 'Método não permitido para este recurso.', {
      detalhes: { recurso, acao: acoesAceitas[0] },
    });
  }
  throw erroApiRest(403, 'ESCOPO_INSUFICIENTE', 'Chave de API sem permissão para esta operação.', {
    detalhes: { recurso, escopo_requerido: escopoRequerido },
  });
}

function ehRecursoCadastro(recurso: RecursoApiRest | null): recurso is RecursoCadastroRest {
  return recurso !== null && (RECURSOS_CADASTROS_ATIVOS as readonly string[]).includes(recurso);
}

function contextoRotaDeApiRest(c: ContextoApiRest): ContextoRota {
  return {
    sessao: { usuario_id: '', tenant_id: c.credencial.tenant_id, perfil: 'administrador', filial_ids: [] },
    tx: c.tx,
    request_id: c.request_id,
    agora: c.agora,
    publicar: c.publicar,
    auditar: c.auditar,
    enfileirar: c.enfileirar,
  };
}

function lancarErrosDeLinha(lista: readonly ErroLinha[]): never {
  const primeiro = lista[0]!;
  const campos: Record<string, string> = {};
  for (const e of lista) {
    const chave = e.campo ?? 'registro';
    if (!(chave in campos)) campos[chave] = e.motivo;
  }
  const conflito = lista.find((e) => e.codigo === 'CARGA_CONFLITO');
  if (conflito) {
    throw erroApiRest(409, 'CONFLITO', conflito.motivo, { campos });
  }
  const rn = lista.find((e) => PADRAO_RN.test(e.codigo));
  if (rn) {
    throw erroApiRest(422, rn.codigo as CodigoErroApiRest, rn.motivo, {
      campos,
      detalhes: { regra: rn.codigo },
    });
  }
  throw erroApiRest(400, 'VALIDACAO', primeiro.motivo, { campos });
}

function removerNulosParaEntrada(obj: Dict): Dict {
  const out: Dict = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * Converte um item lido da API REST (`ItemRestBase`) de volta para um registro compatível com `PAYLOADS_ENTRADA`
 * para suportar `PATCH` (mesclando os campos existentes com o delta parcial enviado pelo cliente).
 */
const DATA_CIVIL_RE = /^\d{4}-\d{2}-\d{2}$/;

function extrairRegrasFilialRest(corpo: Dict): {
  minimo_cif_cents?: number;
  minimo_faturamento_cents?: number;
  modalidade_frete_padrao?: string | null;
} | null {
  const tem =
    corpo.minimo_cif_cents !== undefined
    || corpo.minimo_faturamento_cents !== undefined
    || corpo.modalidade_frete_padrao !== undefined;
  if (!tem) return null;
  const dados: {
    minimo_cif_cents?: number;
    minimo_faturamento_cents?: number;
    modalidade_frete_padrao?: string | null;
  } = {};
  if (corpo.minimo_cif_cents !== undefined) {
    if (typeof corpo.minimo_cif_cents !== 'number') {
      throw erros.validacao({ minimo_cif_cents: 'O mínimo para Frete CIF grátis deve ser número inteiro em centavos.' });
    }
    dados.minimo_cif_cents = corpo.minimo_cif_cents;
  }
  if (corpo.minimo_faturamento_cents !== undefined) {
    if (typeof corpo.minimo_faturamento_cents !== 'number') {
      throw erros.validacao({ minimo_faturamento_cents: 'O mínimo de faturamento deve ser número inteiro em centavos.' });
    }
    dados.minimo_faturamento_cents = corpo.minimo_faturamento_cents;
  }
  if (corpo.modalidade_frete_padrao !== undefined) {
    if (corpo.modalidade_frete_padrao === null || corpo.modalidade_frete_padrao === '') {
      dados.modalidade_frete_padrao = null;
    } else if (typeof corpo.modalidade_frete_padrao === 'string') {
      dados.modalidade_frete_padrao = corpo.modalidade_frete_padrao.trim().toLowerCase();
    } else {
      throw erros.validacao({ modalidade_frete_padrao: 'Modalidade de frete inválida.' });
    }
  }
  const violacoes = validarRegrasComerciaisFilial(dados);
  if (violacoes.length > 0) throw erroDeViolacoes(violacoes);
  return dados;
}

function extrairPrevisaoEstoqueRest(corpo: Dict): {
  previsao_chegada_em?: string | null;
  oc_numero?: string | null;
  oc_quantidade_escala4?: number | null;
} | null {
  const tem =
    corpo.previsao_chegada_em !== undefined
    || corpo.oc_numero !== undefined
    || corpo.oc_quantidade !== undefined
    || corpo.oc_quantidade_escala4 !== undefined;
  if (!tem) return null;
  const dados: {
    previsao_chegada_em?: string | null;
    oc_numero?: string | null;
    oc_quantidade_escala4?: number | null;
  } = {};
  if (corpo.previsao_chegada_em !== undefined) {
    if (corpo.previsao_chegada_em === null || corpo.previsao_chegada_em === '') {
      dados.previsao_chegada_em = null;
    } else if (typeof corpo.previsao_chegada_em === 'string' && DATA_CIVIL_RE.test(corpo.previsao_chegada_em)) {
      dados.previsao_chegada_em = corpo.previsao_chegada_em;
    } else {
      throw erros.validacao({ previsao_chegada_em: 'Use data civil AAAA-MM-DD.' });
    }
  }
  if (corpo.oc_numero !== undefined) {
    if (corpo.oc_numero === null || corpo.oc_numero === '') {
      dados.oc_numero = null;
    } else if (typeof corpo.oc_numero === 'string' && corpo.oc_numero.trim().length <= 60) {
      dados.oc_numero = corpo.oc_numero.trim();
    } else {
      throw erros.validacao({ oc_numero: 'Número da OC deve ter até 60 caracteres.' });
    }
  }
  if (corpo.oc_quantidade_escala4 !== undefined) {
    if (corpo.oc_quantidade_escala4 === null) {
      dados.oc_quantidade_escala4 = null;
    } else if (typeof corpo.oc_quantidade_escala4 === 'number' && Number.isSafeInteger(corpo.oc_quantidade_escala4) && corpo.oc_quantidade_escala4 >= 0) {
      dados.oc_quantidade_escala4 = corpo.oc_quantidade_escala4;
    } else {
      throw erros.validacao({ oc_quantidade_escala4: 'Quantidade em escala 4 deve ser inteiro não negativo.' });
    }
  } else if (corpo.oc_quantidade !== undefined) {
    if (corpo.oc_quantidade === null) {
      dados.oc_quantidade_escala4 = null;
    } else if (typeof corpo.oc_quantidade === 'number' && Number.isFinite(corpo.oc_quantidade) && corpo.oc_quantidade >= 0) {
      dados.oc_quantidade_escala4 = Math.round(corpo.oc_quantidade * 10_000);
    } else {
      throw erros.validacao({ oc_quantidade: 'Quantidade prevista na OC deve ser número não negativo.' });
    }
  }
  return dados;
}

const CatalogoProdutoRest = ProdutoAtualizacao.pick({ marca_codigo: true, aplicacao: true }).extend({
  referencias: ProdutoAtualizacao.shape.referencias.nullable(),
});

/** RN-CAD-19: a escrita unitária recusa o excesso antes de passar pelo adaptador de lote, que corta com aviso. */
function extrairCatalogoRest(corpo: Dict) {
  const r = CatalogoProdutoRest.safeParse(corpo);
  if (!r.success) {
    throw erros.validacao(Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), 'Valor fora do formato do contrato.'])));
  }
  exigir(validarCatalogoDoProduto(r.data));
  const { referencias, ...campos } = r.data;
  return referencias === undefined ? campos : { ...campos, referencias: referencias ?? [] };
}

function extrairSimilaresRest(corpo: Dict): string[] | undefined {
  if (corpo.similares === undefined) return undefined;
  if (corpo.similares === null) return [];
  if (!Array.isArray(corpo.similares)) {
    throw erros.validacao({ similares: 'Informe uma lista de códigos/external_ids de produtos similares.' });
  }
  const lista: string[] = [];
  for (const item of corpo.similares) {
    if (typeof item !== 'string' || item.trim().length === 0 || item.trim().length > 200) {
      throw erros.validacao({ similares: 'Cada item em similares deve ser texto não vazio de até 200 caracteres.' });
    }
    lista.push(item.trim());
  }
  if (lista.length > 50) {
    throw erros.validacao({ similares: 'Máximo de 50 produtos similares por produto.' });
  }
  return lista;
}

function baseExistenteParaPatch(recurso: RecursoCadastroRest, ex: ItemRestBase): Dict {
  const base: Dict = { ativo: ex.ativo, ...(ex.external_id !== null ? { external_id: ex.external_id } : {}) };
  switch (recurso) {
    case 'filiais':
      return {
        ...base,
        ...(typeof ex.codigo === 'string' && ex.codigo.length > 0
          ? { codigo: ex.codigo }
          : ex.external_id
            ? { codigo: ex.external_id.slice(0, 20) }
            : {}),
        nome: ex.nome ?? ex.razao_social,
        ...removerNulosParaEntrada({
          cnpj: ex.cnpj,
          crt: ex.crt,
          regime_pis_cofins: ex.regime_pis_cofins,
          logradouro: ex.logradouro,
          numero: ex.numero,
          complemento: ex.complemento,
          bairro: ex.bairro,
          cidade: ex.cidade,
          uf: ex.uf,
          cep: ex.cep,
          minimo_cif_cents: ex.minimo_cif_cents,
          minimo_faturamento_cents: ex.minimo_faturamento_cents,
          modalidade_frete_padrao: ex.modalidade_frete_padrao,
        }),
      };
    case 'vendedores':
      return {
        ...base,
        nome: ex.nome,
        ...removerNulosParaEntrada({ filial_external_id: ex.filial_external_id }),
      };
    case 'formas-pagamento':
      return { ...base, codigo: ex.codigo, nome: ex.nome };
    case 'prazos-pagamento':
      return {
        ...base,
        codigo: ex.codigo,
        parcelas_dias: ex.parcelas_dias,
        ...removerNulosParaEntrada({
          forma_external_id: ex.forma_external_id,
          descricao: ex.descricao,
        }),
      };
    case 'produtos':
      return {
        ...base,
        sku: ex.sku ?? ex.codigo,
        nome: ex.nome ?? ex.descricao,
        unidade: ex.unidade,
        ...removerNulosParaEntrada({
          ean: ex.ean,
          caixa_master_unidade: ex.caixa_master_unidade,
          caixa_master_quantidade: ex.caixa_master_quantidade,
          caixa_master_ean: ex.caixa_master_ean,
          marca: ex.marca,
          ncm: ex.ncm,
          cest: ex.cest,
          desconto_maximo_pct: ex.desconto_maximo_pct,
        }),
        marca_codigo: ex.marca_codigo ?? null,
        aplicacao: ex.aplicacao ?? null,
        etiquetas: Array.isArray(ex.etiquetas) ? ex.etiquetas : undefined,
        referencias: Array.isArray(ex.referencias) ? ex.referencias : undefined,
        oferece_junto: Array.isArray(ex.oferece_junto) ? ex.oferece_junto : undefined,
        similares: Array.isArray(ex.similares) ? ex.similares : undefined,
      };
    case 'precos':
      return {
        ...base,
        tabela_external_id: ex.tabela_external_id,
        tabela_nome: ex.tabela_nome,
        vigencia_inicio: ex.vigencia_inicio,
        produto_external_id: ex.produto_external_id,
        unidade: ex.unidade,
        preco_cents: ex.preco_cents,
        ...removerNulosParaEntrada({
          vigencia_fim: ex.vigencia_fim,
          filial_external_id: ex.filial_external_id,
        }),
      };
    case 'estoque':
      return {
        ...base,
        deposito_external_id: 'PRINCIPAL',
        produto_external_id: ex.produto_external_id,
        filial_external_id: ex.filial_external_id,
        saldo: ex.saldo,
        ...removerNulosParaEntrada({
          previsao_chegada_em: ex.previsao_chegada_em,
          oc_numero: ex.oc_numero,
          oc_quantidade: ex.oc_quantidade,
        }),
      };
    case 'clientes': {
      const end = ex.endereco_principal && typeof ex.endereco_principal === 'object'
        ? removerNulosParaEntrada(ex.endereco_principal as Dict)
        : ex.endereco && typeof ex.endereco === 'object'
          ? removerNulosParaEntrada(ex.endereco as Dict)
          : undefined;
      return {
        ...base,
        razao_social: ex.razao_social,
        filial_external_id: ex.filial_external_id,
        limite_credito_cents: ex.limite_credito_cents ?? 0,
        ...removerNulosParaEntrada({
          nome_fantasia: ex.nome_fantasia,
          documento: ex.documento,
          inscricao_estadual: ex.inscricao_estadual,
          vendedor_external_id: ex.vendedor_external_id,
          tabela_preco_external_id: ex.tabela_preco_external_id,
          telefone: ex.telefone,
          email: ex.email,
          latitude: ex.latitude,
          longitude: ex.longitude,
          observacao: ex.observacao,
          credito_disponivel_cents: ex.credito_disponivel_cents,
          credito_devolucao_cents: ex.credito_devolucao_cents,
          prazo_medio_max_dias: ex.prazo_medio_max_dias,
        }),
        ...(end && Object.keys(end).length > 0 ? { endereco: end } : {}),
      };
    }
  }
}

/** Completa defaults ergonômicos aceitos na escrita unitária REST sem alterar o contrato canônico do SDK. */
function normalizarEntradaUnitaria(recurso: RecursoCadastroRest, bruto: Dict, externalIdForcado?: string): Dict {
  const out: Dict = { ...bruto };
  if (externalIdForcado !== undefined) out.external_id = externalIdForcado;
  if (out.ativo === undefined) out.ativo = true;

  if (recurso === 'filiais') {
    if (out.nome === undefined && typeof out.razao_social === 'string') out.nome = out.razao_social;
    if (out.codigo === undefined && typeof out.external_id === 'string') out.codigo = out.external_id.slice(0, 20);
  } else if (recurso === 'produtos') {
    Object.assign(out, extrairCatalogoRest(bruto));
    if (out.sku === undefined && typeof out.codigo === 'string') out.sku = out.codigo;
    if (out.nome === undefined && typeof out.descricao === 'string') out.nome = out.descricao;
  } else if (recurso === 'estoque') {
    if (out.deposito_external_id === undefined) out.deposito_external_id = 'PRINCIPAL';
  } else if (recurso === 'prazos-pagamento') {
    if (out.parcelas_dias === undefined && Array.isArray(out.prazos_dias)) {
      out.parcelas_dias = (out.prazos_dias as unknown[]).join('/');
    }
  } else if (recurso === 'clientes') {
    if (out.limite_credito_cents === undefined) out.limite_credito_cents = 0;
    if (out.endereco === undefined && out.endereco_principal && typeof out.endereco_principal === 'object') {
      const ep = out.endereco_principal as Dict;
      out.endereco = {
        ...ep,
        cidade: ep.cidade ?? ep.municipio,
      };
    }
  }
  return out;
}

/** Publica evento de alteração na outbox após exclusão lógica via `DELETE /v1/<recurso>/:id` (`RN-INF-18`). */
async function publicarEventoInativacao(
  c: ContextoApiRest,
  r: Repositorios,
  recurso: RecursoCadastroRest,
  existente: ItemRestBase,
  hierarquia?: PortaHierarquia,
): Promise<void> {
  await publicarEventosInativacaoEntidade(contextoRotaDeApiRest(c), r, entidadeLegadaDe(recurso), [existente.id], {
    tx: c.tx,
    hierarquia,
    snapshots: new Map([[existente.id, existente]]),
  });
}

/**
 * Sincroniza `contatos[]` do cliente de forma idempotente (🔴 #3):
 * valida todos os itens antes de gravar, mantém os já idênticos, inativa os removidos e insere os novos.
 */
async function sincronizarContatosCliente(
  r: Repositorios,
  clienteId: string,
  contatosBrutos: readonly unknown[],
): Promise<void> {
  const desejados: Contato[] = [];
  for (const bruto of contatosBrutos) {
    const obj = bruto && typeof bruto === 'object' ? (bruto as Dict) : {};
    const parsed = Contato.safeParse({
      nome: obj.nome,
      email: obj.email ?? null,
      telefone: obj.telefone ?? null,
      papel: obj.papel ?? obj.cargo ?? null,
    });
    if (!parsed.success) {
      throw erros.validacao({ contatos: 'Dados de contato inválidos.' });
    }
    desejados.push(parsed.data);
  }
  const assinatura = (c: Contato) => `${c.nome}\0${c.email ?? ''}\0${c.telefone ?? ''}\0${c.papel ?? ''}`;
  const existentes = await r.clientes.contatos.listar(clienteId);
  const restantesPorAssinatura = new Map<string, string[]>();
  for (const ex of existentes) {
    const k = assinatura(ex);
    const fila = restantesPorAssinatura.get(k);
    if (fila) fila.push(ex.id);
    else restantesPorAssinatura.set(k, [ex.id]);
  }
  const paraInserir: Contato[] = [];
  for (const novo of desejados) {
    const k = assinatura(novo);
    const fila = restantesPorAssinatura.get(k);
    if (fila && fila.length > 0) {
      fila.shift();
    } else {
      paraInserir.push(novo);
    }
  }
  for (const fila of restantesPorAssinatura.values()) {
    for (const idRemover of fila) {
      await r.clientes.contatos.inativar(clienteId, idRemover);
    }
  }
  for (const novo of paraInserir) {
    await r.clientes.contatos.inserir(clienteId, novo);
  }
}

type TipoEnderecoRest = 'principal' | 'cobranca' | 'entrega';
const TIPOS_ENDERECO_REST = new Set<TipoEnderecoRest>(['principal', 'cobranca', 'entrega']);

/**
 * Sincroniza os 3 endereços embutidos do cliente (`endereco_principal`, `endereco_cobranca`, `endereco_entrega`,
 * além de `endereco` e `enderecos[]` para compatibilidade) com `codigo_uf` e `codigo_municipio` (IBGE).
 */
async function sincronizarEnderecosRestCliente(
  r: Repositorios,
  hoje: string,
  clienteId: string,
  corpo: Dict,
): Promise<void> {
  const temCampo =
    corpo.endereco_principal !== undefined
    || corpo.endereco_cobranca !== undefined
    || corpo.endereco_entrega !== undefined
    || corpo.endereco !== undefined
    || Array.isArray(corpo.enderecos);
  if (!temCampo) return;

  const desejados = new Map<TipoEnderecoRest, Dict | null>();
  if (Array.isArray(corpo.enderecos)) {
    for (const item of corpo.enderecos) {
      if (!item || typeof item !== 'object') {
        throw erros.validacao({ enderecos: 'Cada item de enderecos deve ser um objeto.' });
      }
      const obj = item as Dict;
      const tipo = (typeof obj.tipo === 'string' ? obj.tipo.trim().toLowerCase() : '') as TipoEnderecoRest;
      if (!TIPOS_ENDERECO_REST.has(tipo)) {
        throw erros.validacao({ enderecos: 'Tipo de endereço inválido. Use principal, cobranca ou entrega.' });
      }
      if (desejados.has(tipo)) {
        throw erros.validacao({ enderecos: `Endereço duplicado para o tipo ${tipo}.` });
      }
      desejados.set(tipo, obj);
    }
  }
  if (corpo.endereco_principal !== undefined) {
    desejados.set('principal', corpo.endereco_principal === null ? null : (corpo.endereco_principal as Dict));
  } else if (corpo.endereco !== undefined && !desejados.has('principal')) {
    desejados.set('principal', corpo.endereco === null ? null : (corpo.endereco as Dict));
  }
  if (corpo.endereco_cobranca !== undefined) {
    desejados.set('cobranca', corpo.endereco_cobranca === null ? null : (corpo.endereco_cobranca as Dict));
  }
  if (corpo.endereco_entrega !== undefined) {
    desejados.set('entrega', corpo.endereco_entrega === null ? null : (corpo.endereco_entrega as Dict));
  }

  const existentes = await r.clientes.enderecos.listar(clienteId);
  const existentePorTipo = new Map<TipoEnderecoRest, (typeof existentes)[number]>();
  for (const ex of existentes) {
    const t = ex.tipo as TipoEnderecoRest;
    if (TIPOS_ENDERECO_REST.has(t) && !existentePorTipo.has(t)) {
      existentePorTipo.set(t, ex);
    }
  }

  for (const [tipo, bruto] of desejados.entries()) {
    const atual = existentePorTipo.get(tipo);
    if (bruto === null) {
      if (tipo === 'principal') {
        throw erros.validacao({ endereco_principal: 'O endereço principal não pode ser removido.' });
      }
      if (atual) await r.clientes.enderecos.inativar(clienteId, atual.id);
      continue;
    }
    if (typeof bruto !== 'object') {
      throw erros.validacao({ [`endereco_${tipo}`]: 'Endereço deve ser um objeto.' });
    }
    const codigoUfBruto = typeof bruto.codigo_uf === 'string' ? soDigitos(bruto.codigo_uf) : '';
    const ufInformada = typeof bruto.uf === 'string' ? bruto.uf.trim().toUpperCase() : '';
    const uf = ufInformada || (codigoUfBruto ? (SIGLA_DA_UF[codigoUfBruto] ?? '') : '') || atual?.uf || '';
    const codigoMunicipioBruto = bruto.codigo_municipio ?? bruto.municipio_ibge;
    const cidadeBruta = bruto.municipio ?? bruto.cidade;
    const municipioIbge =
      (await resolverMunicipioIbge(r, hoje, uf || undefined, cidadeBruta, codigoMunicipioBruto))
      ?? atual?.municipio_ibge;

    const codigoUfFinal =
      (codigoUfBruto && /^\d{2}$/.test(codigoUfBruto) ? codigoUfBruto : undefined)
      ?? (municipioIbge ? municipioIbge.slice(0, 2) : undefined)
      ?? (uf ? CODIGO_UF[uf] : undefined)
      ?? atual?.codigo_uf;

    const ufFinal = uf || (codigoUfFinal ? SIGLA_DA_UF[codigoUfFinal] : undefined) || atual?.uf;
    const logradouro = typeof bruto.logradouro === 'string' ? bruto.logradouro.trim() : atual?.logradouro;
    const numero = typeof bruto.numero === 'string' ? bruto.numero.trim() : atual?.numero;
    const bairro = typeof bruto.bairro === 'string' ? bruto.bairro.trim() : atual?.bairro;
    const cep = typeof bruto.cep === 'string' ? soDigitos(bruto.cep) : atual?.cep;
    const complemento =
      bruto.complemento === undefined
        ? (atual?.complemento ?? null)
        : bruto.complemento === null
          ? null
          : String(bruto.complemento).trim() || null;

    if (!logradouro || !numero || !bairro || !ufFinal || !cep || cep.length !== 8 || !municipioIbge) {
      throw erros.validacao({
        [`endereco_${tipo}`]: 'Informe logradouro, numero, bairro, uf, cep (8 dígitos) e codigo_municipio/municipio válidos.',
      });
    }
    if (codigoUfFinal && municipioIbge.slice(0, 2) !== codigoUfFinal) {
      throw erros.validacao({
        [`endereco_${tipo}`]: 'O codigo_municipio não pertence ao codigo_uf informado.',
      });
    }

    const dados = {
      tipo,
      logradouro,
      numero,
      complemento,
      bairro,
      municipio_ibge: municipioIbge,
      codigo_municipio: municipioIbge,
      uf: ufFinal,
      codigo_uf: codigoUfFinal ?? municipioIbge.slice(0, 2),
      cep,
    };
    if (atual) {
      await r.clientes.enderecos.atualizar(clienteId, atual.id, dados as never);
    } else {
      await r.clientes.enderecos.inserir(clienteId, dados as never);
    }
  }
}

/** Impede que `POST /v1/estoque` ou `PUT /v1/estoque/ext:...` novo sobrescreva o `external_id` de um `(filial_id, produto_id)` existente (🔴 #4). */
async function validarConflitoChaveEstoque(
  r: Repositorios,
  apiRest: RepositorioApiRestCadastros,
  payload: Dict,
  opcoes: { readonly modo: 'post' | 'upsert'; readonly externalIdSolicitado: string | null },
): Promise<void> {
  const produtoExt = typeof payload.produto_external_id === 'string' ? payload.produto_external_id : '';
  if (!produtoExt) return;
  const prod = await r.produtos.porExternalId(produtoExt);
  if (!prod) return;
  const filialExt = typeof payload.filial_external_id === 'string' && payload.filial_external_id.length > 0
    ? payload.filial_external_id
    : null;
  const fil = filialExt ? await r.filiais.porExternalId(filialExt) : await r.filiais.padrao();
  if (!fil) return;
  const existente = await apiRest.obterEstoquePorChave(fil.id, prod.id);
  if (!existente) return;
  if (existente.external_id !== null && existente.external_id !== opcoes.externalIdSolicitado) {
    throw erroApiRest(
      409,
      'CONFLITO',
      'Já existe saldo de estoque cadastrado para esta filial e produto com outro external_id.',
      { campos: { external_id: 'Saldo já vinculado a outro external_id para esta filial e produto.' } },
    );
  }
  if (opcoes.modo === 'post' && existente.deleted_at === null) {
    throw erroApiRest(
      409,
      'CONFLITO',
      'Já existe saldo de estoque cadastrado para esta filial e produto. Use PUT ou PATCH para atualizar.',
      { campos: { produto_external_id: 'Saldo já cadastrado para esta filial e produto.' } },
    );
  }
}

function paiSemExternalId(recurso: RecursoCadastroRest, ex: ItemRestBase): boolean {
  switch (recurso) {
    case 'precos':
      return ex.tabela_external_id === null || ex.produto_external_id === null || ex.filial_external_id === null;
    case 'estoque':
      return ex.filial_external_id === null || ex.produto_external_id === null;
    case 'clientes':
      return ex.filial_external_id === null;
    default:
      return false;
  }
}

type DecisaoEscritaIdent =
  | { readonly viaUuid: false; readonly externalId: string }
  | { readonly viaUuid: true; readonly novoExternalId?: string };

/**
 * Valida coerência de `external_id` em `PUT`/`PATCH` por UUID ou `ext:` (🔴 #2):
 * - Em `ext:<id>`, o corpo não pode informar outro `external_id` (`400 VALIDACAO`);
 * - Em `<uuid>`, se o registro já possui `external_id`, tentar alterá-lo ou removê-lo gera `409 CONFLITO`;
 * - Em `<uuid>` com `external_id IS NULL` (criado no BKO), valida formato, RD-0317 (`422 RN-CORE-05`) e unicidade (`409 CONFLITO`)
 *   caso o corpo informe `external_id`, e direciona para atualização direta por UUID sem criar duplicata.
 */
async function resolverEscritaIdentificador(
  recurso: RecursoCadastroRest,
  ident: IdentificadorRest,
  existente: ItemRestBase | null,
  corpo: Dict,
  r: Repositorios,
  apiRest: RepositorioApiRestCadastros,
): Promise<DecisaoEscritaIdent> {
  if (ident.tipo === 'external_id') {
    if (corpo.external_id !== undefined && corpo.external_id !== ident.externalId) {
      throw erros.validacao({ external_id: 'O external_id do corpo difere do prefixo ext: da URL.' });
    }
    return { viaUuid: false, externalId: ident.externalId };
  }
  if (!existente) {
    throw erros.naoEncontrado(ROTULO_RECURSO[recurso]);
  }
  if (existente.external_id !== null) {
    if (corpo.external_id !== undefined && corpo.external_id !== existente.external_id) {
      throw erroApiRest(
        409,
        'CONFLITO',
        'Não é permitido alterar o external_id já vinculado ao cadastro.',
        { campos: { external_id: 'O external_id informado difere do external_id atual do cadastro.' } },
      );
    }
    if (paiSemExternalId(recurso, existente)) {
      return { viaUuid: true };
    }
    return { viaUuid: false, externalId: existente.external_id };
  }
  let novoExternalId: string | undefined;
  if (corpo.external_id !== undefined && corpo.external_id !== null) {
    const parsed = ExternalId.safeParse(corpo.external_id);
    if (!parsed.success) {
      throw erros.validacao({ external_id: 'external_id inválido.' });
    }
    const tabela = TABELA_CHAVE_POR_RECURSO[recurso];
    if (tabela) {
      const v = await violacaoExternalId(r, tabela, parsed.data);
      if (v) throw erroDeViolacoes([v]);
    }
    const outro = await apiRest.obterPorIdentificador(recurso, { tipo: 'external_id', externalId: parsed.data });
    if (outro && outro.id !== existente.id) {
      throw erroApiRest(
        409,
        'CONFLITO',
        `${ROTULO_RECURSO[recurso]} já cadastrado com este external_id.`,
        { campos: { external_id: 'Já existe cadastro com este external_id.' } },
      );
    }
    novoExternalId = parsed.data;
  }
  return { viaUuid: true, ...(novoExternalId !== undefined ? { novoExternalId } : {}) };
}

async function aplicarEstadoAtivoRepo(
  repo: { inativar(id: string): Promise<unknown>; reativar(id: string): Promise<unknown> },
  id: string,
  ativo: unknown,
  inativoAntes: boolean,
): Promise<void> {
  if (ativo === false && !inativoAntes) await repo.inativar(id);
  else if (ativo === true && inativoAntes) await repo.reativar(id);
}

function parsearPrazosDias(valor: unknown): number[] | undefined {
  if (Array.isArray(valor)) {
    const nums = valor.map((x) => Number(x));
    if (nums.length > 0 && nums.every((n) => Number.isInteger(n) && n >= 0)) return nums;
    throw erros.validacao({ parcelas_dias: 'Informe inteiros não negativos para as parcelas.' });
  }
  if (typeof valor === 'string' && valor.trim().length > 0) {
    const nums = valor.split('/').map((x) => Number(x.trim()));
    if (nums.length > 0 && nums.every((n) => Number.isInteger(n) && n >= 0)) return nums;
    throw erros.validacao({ parcelas_dias: 'Formato inválido em parcelas_dias (ex.: "28/56").' });
  }
  return undefined;
}

const soDigitos = (v: string): string => v.replace(/\D/g, '');

async function resolverMunicipioIbge(
  r: Repositorios,
  hoje: string,
  uf: string | undefined,
  cidade: unknown,
  municipioIbge: unknown,
): Promise<string | undefined> {
  if (typeof municipioIbge === 'string' && /^\d{7}$/.test(municipioIbge)) return municipioIbge;
  if (typeof cidade === 'string' && cidade.trim().length > 0 && uf) {
    const lista = await r.oficiais.municipiosDaUf(uf, hoje);
    const res = resolverMunicipio(cidade, lista);
    if (!res.ok) throw erros.validacao({ cidade: res.motivo });
    return res.ibge;
  }
  return undefined;
}

/**
 * Atualização direta por UUID para cadastros sem `external_id` (criados no BKO) ou cujo pai não tem `external_id` (🔴 #2).
 * Atualiza o próprio registro `existente.id` (atribuindo `novoExternalId` quando informado), sem jamais duplicar
 * nem fabricar `external_id = existente.id` (respeitando RD-0317).
 */
async function atualizarExistentePorUuid(
  c: ContextoApiRest,
  r: Repositorios,
  entrada: RepositorioEntrada,
  apiRest: RepositorioApiRestCadastros,
  recurso: RecursoCadastroRest,
  existente: ItemRestBase,
  corpo: Dict,
  opcoes: { readonly novoExternalId?: string; readonly hierarquia?: PortaHierarquia },
): Promise<{ item: ItemRestBase; criado: false }> {
  const ctxRota = contextoRotaDeApiRest(c);
  const hoje = dataIso(c.agora);
  const extPatch = opcoes.novoExternalId !== undefined ? { external_id: opcoes.novoExternalId } : {};

  switch (recurso) {
    case 'filiais': {
      const atual = await r.filiais.obter(existente.id);
      if (!atual) throw erros.naoEncontrado('Filial');
      const endBruto = corpo.endereco && typeof corpo.endereco === 'object' ? (corpo.endereco as Dict) : corpo;
      const ufFinal = typeof endBruto.uf === 'string' ? endBruto.uf.toUpperCase() : atual.endereco.uf;
      const ibgeResolvido = await resolverMunicipioIbge(r, hoje, ufFinal, endBruto.cidade, endBruto.municipio_ibge);
      const enderecoNovo = {
        ...atual.endereco,
        ...(typeof endBruto.logradouro === 'string' ? { logradouro: endBruto.logradouro } : {}),
        ...(typeof endBruto.numero === 'string' ? { numero: endBruto.numero } : {}),
        ...(endBruto.complemento !== undefined ? { complemento: endBruto.complemento as string | null } : {}),
        ...(typeof endBruto.bairro === 'string' ? { bairro: endBruto.bairro } : {}),
        ...(typeof endBruto.uf === 'string' ? { uf: ufFinal } : {}),
        ...(typeof endBruto.cep === 'string' ? { cep: soDigitos(endBruto.cep) } : {}),
        ...(ibgeResolvido !== undefined ? { municipio_ibge: ibgeResolvido } : {}),
      };
      const razao = typeof corpo.razao_social === 'string'
        ? corpo.razao_social
        : typeof corpo.nome === 'string'
          ? corpo.nome
          : undefined;
      const parcial: Dict = {
        ...extPatch,
        ...(razao !== undefined ? { razao_social: razao } : {}),
        ...(corpo.nome_fantasia !== undefined ? { nome_fantasia: corpo.nome_fantasia } : {}),
        ...(typeof corpo.cnpj === 'string' ? { cnpj: soDigitos(corpo.cnpj) } : {}),
        ...(corpo.ie !== undefined ? { ie: corpo.ie } : {}),
        ...(typeof corpo.crt === 'string' ? { crt: corpo.crt } : {}),
        ...(corpo.regime_pis_cofins !== undefined ? { regime_pis_cofins: corpo.regime_pis_cofins } : {}),
        endereco: enderecoNovo,
      };
      const v = validarFilial({
        uf: enderecoNovo.uf,
        municipio_ibge: enderecoNovo.municipio_ibge,
        ie: (parcial.ie !== undefined ? parcial.ie : atual.ie) as string | null,
        emissora: atual.emissora,
        nfe_serie: atual.nfe_serie ?? null,
        nfe_numero_inicial: atual.nfe_numero_inicial ?? null,
        crt: (parcial.crt ?? atual.crt) as FatosFilial['crt'],
        regime_pis_cofins: (parcial.regime_pis_cofins !== undefined ? parcial.regime_pis_cofins : atual.regime_pis_cofins) as FatosFilial['regime_pis_cofins'],
      });
      if (corpo.ativo === false && !atual.inativo) v.push(...bloqueiosDeInativacao('filial', { padrao: atual.padrao }));
      const regrasFilial = extrairRegrasFilialRest(corpo);
      if (v.length > 0) throw erroDeViolacoes(v);
      await r.filiais.atualizar(atual.id, parcial as never);
      if (regrasFilial) await apiRest.atualizarRegrasFilial(atual.id, regrasFilial);
      await aplicarEstadoAtivoRepo(r.filiais, atual.id, corpo.ativo, atual.inativo);
      const depois = await r.filiais.obter(atual.id);
      if (depois) await publicarPronto(ctxRota, comExternalIdAnterior(await eventoFilial(r, depois), depois, atual));
      break;
    }

    case 'vendedores': {
      const atual = await r.vendedores.obter(existente.id);
      if (!atual) throw erros.naoEncontrado('Vendedor');
      let filialId: string | undefined;
      if (typeof corpo.filial_external_id === 'string' && corpo.filial_external_id.length > 0) {
        const fil = await r.filiais.porExternalId(corpo.filial_external_id);
        if (!fil) throw erros.validacao({ filial_external_id: 'Filial não encontrada.' });
        filialId = fil.id;
      } else if (typeof corpo.filial_id === 'string' && corpo.filial_id.length > 0) {
        filialId = corpo.filial_id;
      }
      const parcial: Dict = {
        ...extPatch,
        ...(typeof corpo.codigo === 'string' ? { codigo: corpo.codigo } : {}),
        ...(typeof corpo.nome === 'string' ? { nome: corpo.nome } : {}),
        ...(filialId !== undefined ? { filial_id: filialId } : {}),
      };
      if (Object.keys(parcial).length > 0) await r.vendedores.atualizar(atual.id, parcial as never);
      await aplicarEstadoAtivoRepo(r.vendedores, atual.id, corpo.ativo, atual.inativo);
      const depois = await r.vendedores.obter(atual.id);
      if (depois) await publicarPronto(ctxRota, comExternalIdAnterior(await eventoDoVendedor(opcoes.hierarquia, depois), depois, atual));
      break;
    }

    case 'formas-pagamento': {
      const extFinal = opcoes.novoExternalId ?? existente.external_id;
      if (!extFinal) {
        throw erros.validacao({ external_id: 'Informe external_id para atualizar a forma de pagamento.' });
      }
      const payloadForma = normalizarEntradaUnitaria('formas-pagamento', {
        codigo: existente.codigo,
        nome: existente.nome,
        ativo: existente.ativo,
        ...corpo,
      }, extFinal);
      const { item } = await gravarUnitario(c, r, entrada, apiRest, 'formas-pagamento', payloadForma, {
        existente,
        hierarquia: opcoes.hierarquia,
      });
      return { item, criado: false };
    }

    case 'prazos-pagamento': {
      const atual = await r.condicoesPagamento.obter(existente.id);
      if (!atual) throw erros.naoEncontrado('Prazo de pagamento');
      const prazosDias = corpo.prazos_dias !== undefined
        ? parsearPrazosDias(corpo.prazos_dias)
        : corpo.parcelas_dias !== undefined
          ? parsearPrazosDias(corpo.parcelas_dias)
          : undefined;
      const ajustePctBp = typeof corpo.ajuste_pct_bp === 'number'
        ? corpo.ajuste_pct_bp
        : typeof corpo.percentual_ajuste === 'number'
          ? Math.round(corpo.percentual_ajuste * 100)
          : undefined;
      const valorMinimoCents = corpo.valor_minimo_cents !== undefined
        ? (typeof corpo.valor_minimo_cents === 'number' ? corpo.valor_minimo_cents : Number.NaN)
        : undefined;
      const parcialBase: Dict = {
        ...extPatch,
        ...(typeof corpo.codigo === 'string' ? { codigo: corpo.codigo } : {}),
        ...(typeof corpo.descricao === 'string' ? { descricao: corpo.descricao } : {}),
        ...(prazosDias !== undefined ? { prazos_dias: prazosDias } : {}),
        ...(ajustePctBp !== undefined ? { ajuste_pct_bp: ajustePctBp } : {}),
        ...(valorMinimoCents !== undefined ? { valor_minimo_cents: valorMinimoCents } : {}),
      };
      // 2B-02: resolve/preserva `forma_external_id`, `forma_codigo`, `forma_nome` e `forma_tpag` a partir do payload ou forma vinculada.
      const formaExtSolicitado = typeof corpo.forma_external_id === 'string' && corpo.forma_external_id.trim().length > 0
        ? corpo.forma_external_id.trim()
        : null;
      if (formaExtSolicitado !== null) {
        const { formas, formaCanonica } = await carregarFormasParaPrazo(r, entrada, [formaExtSolicitado]);
        const formaResolvida = formas.get(formaExtSolicitado);
        if (!formaResolvida) {
          throw erroApiRest(422, 'VALIDACAO', 'Forma de pagamento não encontrada.', {
            campos: { forma_external_id: 'Forma de pagamento não encontrada.' },
          });
        }
        if (formaResolvida.tpag === null) {
          throw erroApiRest(422, 'VALIDACAO', 'A forma de pagamento ainda não tem o tPag.', {
            campos: { forma_tpag: 'A forma de pagamento ainda não tem o tPag.' },
          });
        }
        const formaExtFinal = formaCanonica.has(formaExtSolicitado)
          ? (formaCanonica.get(formaExtSolicitado) ?? formaExtSolicitado)
          : formaExtSolicitado;
        parcialBase.forma_external_id = formaExtFinal;
        parcialBase.forma_codigo = formaResolvida.codigo;
        parcialBase.forma_nome = formaResolvida.nome;
        parcialBase.forma_tpag = formaResolvida.tpag;
      } else {
        if (typeof corpo.forma_tpag === 'string') parcialBase.forma_tpag = corpo.forma_tpag;
        if (typeof corpo.forma_codigo === 'string') parcialBase.forma_codigo = corpo.forma_codigo;
        if (typeof corpo.forma_nome === 'string') parcialBase.forma_nome = corpo.forma_nome;
        const tpagEfetivo = (parcialBase.forma_tpag as string | undefined) ?? atual.forma_tpag;
        const tpagMudou = parcialBase.forma_tpag !== undefined && parcialBase.forma_tpag !== atual.forma_tpag;
        if (atual.forma_external_id === null || atual.forma_external_id === undefined || tpagMudou) {
          const resolvida = await resolverFormaParaTpag(r, tpagEfetivo);
          if (resolvida) {
            parcialBase.forma_external_id = resolvida.external_id;
            if (parcialBase.forma_codigo === undefined && (!atual.forma_codigo || tpagMudou)) {
              parcialBase.forma_codigo = resolvida.codigo;
            }
            if (parcialBase.forma_nome === undefined && (!atual.forma_nome || tpagMudou)) {
              parcialBase.forma_nome = resolvida.nome;
            }
          }
        }
      }
      const formaTpagFinal = (parcialBase.forma_tpag as string | undefined) ?? atual.forma_tpag;
      const comParcelas = completarParcelasCartao({ ...parcialBase, forma_tpag: formaTpagFinal }, atual);
      const comPrazo = (prazosDias === undefined
        ? comParcelas
        : completarPrazoMedio({ ...comParcelas, prazo_medio_dias: (corpo.prazo_medio_dias as number | null | undefined) ?? null }, atual)) as Dict;
      const vCond = validarCondicaoPagamento({
        forma_tpag: formaTpagFinal,
        prazos_dias: (comPrazo.prazos_dias ?? atual.prazos_dias) as number[],
        parcelas_cartao: (comPrazo.parcelas_cartao === undefined ? atual.parcelas_cartao : comPrazo.parcelas_cartao) as number | null,
        prazo_medio_dias: (comPrazo.prazo_medio_dias === undefined ? atual.prazo_medio_dias ?? null : comPrazo.prazo_medio_dias) as number | null,
        ajuste_pct_bp: ajustePctBp ?? atual.ajuste_pct_bp,
        valor_minimo_cents: valorMinimoCents ?? atual.valor_minimo_cents,
        inativa: corpo.ativo === false,
      });
      if (vCond.length > 0) throw erroDeViolacoes(vCond);
      if (Object.keys(comPrazo).length > 0) await r.condicoesPagamento.atualizar(atual.id, comPrazo as never);
      await aplicarEstadoAtivoRepo(r.condicoesPagamento, atual.id, corpo.ativo, atual.inativo);
      const depois = await r.condicoesPagamento.obter(atual.id);
      if (depois) await publicarPronto(ctxRota, comExternalIdAnterior(eventoSimples('cadastros.condicao_pagamento.alterada@1', depois), depois, atual));
      break;
    }

    case 'produtos': {
      const atual = await r.produtos.obter(existente.id);
      if (!atual) throw erros.naoEncontrado('Produto');
      const catalogo = extrairCatalogoRest(corpo);
      const codigo = typeof corpo.codigo === 'string' ? corpo.codigo : typeof corpo.sku === 'string' ? corpo.sku : undefined;
      const descricao = typeof corpo.descricao === 'string' ? corpo.descricao : typeof corpo.nome === 'string' ? corpo.nome : undefined;
      const unidade = typeof corpo.unidade_comercial === 'string'
        ? corpo.unidade_comercial
        : typeof corpo.unidade === 'string'
          ? corpo.unidade
          : undefined;
      const cmUnidade = corpo.caixa_master_unidade === null
        ? null
        : typeof corpo.caixa_master_unidade === 'string'
          ? normalizarUnidade(corpo.caixa_master_unidade) || null
          : undefined;
      const cmQtd = corpo.caixa_master_quantidade === null
        ? null
        : typeof corpo.caixa_master_quantidade === 'number'
          ? corpo.caixa_master_quantidade
          : undefined;
      const cmEan = corpo.caixa_master_ean === null
        ? null
        : typeof corpo.caixa_master_ean === 'string'
          ? corpo.caixa_master_ean.trim() || null
          : undefined;
      if (cmUnidade !== undefined || cmQtd !== undefined || cmEan !== undefined || unidade !== undefined) {
        const violacoesCm = validarCaixaMaster({
          unidade_comercial: unidade ?? atual.unidade_comercial,
          caixa_master_unidade: cmUnidade !== undefined ? cmUnidade : (atual.caixa_master_unidade ?? null),
          caixa_master_quantidade: cmQtd !== undefined ? cmQtd : (atual.caixa_master_quantidade ?? null),
          caixa_master_ean: cmEan !== undefined ? cmEan : (atual.caixa_master_ean ?? null),
        });
        if (violacoesCm.length > 0) throw erroDeViolacoes(violacoesCm);
      }
      const ncm = typeof corpo.ncm === 'string' ? soDigitos(corpo.ncm) : undefined;
      const cest = corpo.cest === null ? null : typeof corpo.cest === 'string' ? soDigitos(corpo.cest) : undefined;
      if (ncm !== undefined || cest !== undefined) {
        const ncmFinal = ncm ?? atual.ncm;
        const cestFinal = cest === undefined ? (atual.cest ?? null) : cest;
        const errosFiscais = validarFiscalLinhaProduto(2, {
          ncm: ncmFinal,
          cest: cestFinal,
          ncmVigente: await r.oficiais.ncmVigente(ncmFinal, hoje),
          ncmExigeCest: await r.oficiais.ncmExigeCest(ncmFinal, hoje),
          cestVigente: cestFinal === null ? true : await r.oficiais.cestVigente(cestFinal, hoje),
          cestCombinaComNcm: cestFinal === null ? true : await r.oficiais.cestCombinaComNcm(cestFinal, ncmFinal, hoje),
        });
        if (errosFiscais.length > 0) lancarErrosDeLinha(errosFiscais);
      }
      let catalogoNoId: string | null | undefined;
      if (corpo.arvore_catalogo !== undefined) {
        if (corpo.arvore_catalogo === null) {
          catalogoNoId = null;
        } else if (Array.isArray(corpo.arvore_catalogo)) {
          if (corpo.arvore_catalogo.length > NIVEL_MAXIMO_CATALOGO) {
            throw erros.validacao({ arvore_catalogo: `A árvore do catálogo tem no máximo ${NIVEL_MAXIMO_CATALOGO} níveis.` });
          }
          const segmentos: string[] = [];
          for (const item of corpo.arvore_catalogo) {
            if (typeof item !== 'string' || item.trim().length === 0 || item.trim().length > LIMITE_SEGMENTO_ARVORE_CATALOGO) {
              throw erros.validacao({
                arvore_catalogo: `Cada nível da árvore do catálogo deve ter de 1 a ${LIMITE_SEGMENTO_ARVORE_CATALOGO} caracteres.`,
              });
            }
            segmentos.push(item.trim());
          }
          catalogoNoId = segmentos.length === 0 ? null : await r.catalogo.garantirArvore(segmentos);
        } else {
          throw erros.validacao({ arvore_catalogo: 'Informe uma lista de até 8 níveis ou null.' });
        }
      } else if (corpo.catalogo_no_external_id === null || corpo.catalogo_no_id === null) {
        catalogoNoId = null;
      } else if (typeof corpo.catalogo_no_external_id === 'string' && corpo.catalogo_no_external_id.length > 0) {
        catalogoNoId = (await r.catalogo.porExternalId(corpo.catalogo_no_external_id))?.id;
      } else if (typeof corpo.catalogo_no_id === 'string') {
        catalogoNoId = corpo.catalogo_no_id;
      }
      const descMaxPct =
        corpo.desconto_maximo_pct === null
          ? null
          : typeof corpo.desconto_maximo_pct === 'number' && Number.isFinite(corpo.desconto_maximo_pct)
            ? corpo.desconto_maximo_pct
            : undefined;
      if (descMaxPct !== undefined && descMaxPct !== null && (descMaxPct < 0 || descMaxPct > 100)) {
        throw erros.validacao({ desconto_maximo_pct: 'O desconto máximo deve estar entre 0 e 100.' });
      }
      const etiquetas =
        corpo.etiquetas === null
          ? []
          : Array.isArray(corpo.etiquetas)
            ? corpo.etiquetas
                .filter((x): x is string => typeof x === 'string')
                .map((x) => x.trim())
                .filter((x) => x.length > 0 && x.length <= 40)
                .slice(0, 10)
            : undefined;
      const parcial: Dict = {
        ...extPatch,
        ...(codigo !== undefined ? { codigo } : {}),
        ...(descricao !== undefined ? { descricao } : {}),
        ...(unidade !== undefined ? { unidade_comercial: unidade } : {}),
        ...(corpo.ean !== undefined ? { ean: corpo.ean } : {}),
        ...(cmUnidade !== undefined ? { caixa_master_unidade: cmUnidade } : {}),
        ...(cmQtd !== undefined ? { caixa_master_quantidade: cmQtd } : {}),
        ...(cmEan !== undefined ? { caixa_master_ean: cmEan } : {}),
        ...(corpo.marca !== undefined ? { marca: corpo.marca } : {}),
        ...catalogo,
        ...(descMaxPct !== undefined ? { desconto_maximo_pct: descMaxPct } : {}),
        ...(etiquetas !== undefined ? { etiquetas } : {}),
        ...(ncm !== undefined ? { ncm } : {}),
        ...(cest !== undefined ? { cest } : {}),
        ...(catalogoNoId !== undefined ? { catalogo_no_id: catalogoNoId } : {}),
      };
      const similares = extrairSimilaresRest(corpo);
      const noAnterior = atual.catalogo_no_id ?? null;
      if (Object.keys(parcial).length > 0) await r.produtos.atualizar(atual.id, parcial as never);
      if (similares !== undefined) await apiRest.sincronizarSimilaresProduto(atual.id, similares);
      await aplicarEstadoAtivoRepo(r.produtos, atual.id, corpo.ativo, atual.inativo);
      if (noAnterior && ((catalogoNoId !== undefined && catalogoNoId !== noAnterior) || corpo.ativo === false)) {
        await r.catalogo.limparNosOrfaos(noAnterior);
      }
      const depois = await r.produtos.obter(atual.id);
      if (depois) await publicarPronto(ctxRota, comExternalIdAnterior(await eventoProduto(r, depois), depois, atual));
      break;
    }

    case 'precos': {
      const precoCents = typeof corpo.preco_cents === 'number'
        ? corpo.preco_cents
        : typeof corpo.preco_centavos === 'number'
          ? corpo.preco_centavos
          : undefined;
      if (precoCents !== undefined && (!Number.isInteger(precoCents) || precoCents <= 0)) {
        throw erros.validacao({ preco_cents: 'O preço em centavos deve ser um inteiro positivo.' });
      }
      const unidade = typeof corpo.unidade === 'string' ? normalizarUnidade(corpo.unidade) : undefined;
      if (unidade !== undefined && typeof existente.produto_id === 'string') {
        const prod = await r.produtos.obter(existente.produto_id);
        if (prod) {
          const vUn = validarUnidadePreco(unidade, prod, 'unidade');
          if (vUn) throw erroDeViolacoes([vUn]);
        }
      }
      const descBp = typeof corpo.desconto_maximo_bp === 'number' ? corpo.desconto_maximo_bp : undefined;
      await apiRest.atualizarPrecoPorUuid(existente.id, {
        ...(unidade !== undefined ? { unidade } : {}),
        ...(precoCents !== undefined ? { preco_centavos: precoCents } : {}),
        ...(descBp !== undefined ? { desconto_maximo_bp: descBp } : {}),
        ...extPatch,
        ...(typeof corpo.ativo === 'boolean' ? { ativo: corpo.ativo } : {}),
      });
      const itemAtual = (await r.substituicao.itensPreco([existente.id]))[0];
      if (itemAtual) {
        const tab = await r.tabelasPreco.obter(itemAtual.tabela_preco_id);
        if (tab) {
          const inativoFinal = corpo.ativo === false || (corpo.ativo === undefined && existente.deleted_at !== null) || tab.inativo;
          await publicarPronto(ctxRota, comExternalIdAnterior(eventoPreco(itemAtual, { ...tab, inativo: inativoFinal }), itemAtual, existente));
        }
      }
      break;
    }

    case 'estoque': {
      const filialId = String(existente.filial_id ?? '');
      const produtoId = String(existente.produto_id ?? '');
      const previsaoEstoque = extrairPrevisaoEstoqueRest(corpo);
      if (typeof corpo.saldo === 'number') {
        const saldoInt = Math.round(corpo.saldo * 10_000);
        if (saldoInt < 0) throw erroApiRest(422, 'RN-CAD-07', 'Saldo negativo não permitido.', { campos: { saldo: 'Não pode ser negativo.' } });
        const prod = await r.produtos.obter(produtoId);
        const fracao = prod ? violacaoFracao('saldo', prod.unidade_comercial, saldoInt) : null;
        if (fracao) throw erroDeViolacoes([fracao]);
        const atualQtd = await r.estoque.saldoParaAtualizar(filialId, produtoId);
        const delta = saldoInt - atualQtd;
        const reativando = corpo.ativo === true && existente.deleted_at !== null;
        if (delta !== 0) {
          const movExt = `api-rest:${createHash('sha1').update(`${c.request_id}|${filialId}|${produtoId}`).digest('hex')}`;
          await r.estoque.gravarMovimento(
            {
              filial_id: filialId,
              produto_id: produtoId,
              tipo: 'ajuste',
              quantidade: delta,
              motivo: 'API REST ajuste',
              external_id: movExt,
              usuario_id: null,
              external_id_saldo: opcoes.novoExternalId ?? undefined,
            },
            saldoInt,
          );
          await publicarPronto(ctxRota, eventoEstoque(agregadoEstoque(filialId, produtoId), { filial_id: filialId, produto_id: produtoId, quantidade: saldoInt }));
        } else if (reativando) {
          await r.estoque.ligarSaldo(filialId, produtoId, opcoes.novoExternalId ?? null);
          await publicarPronto(ctxRota, eventoEstoque(agregadoEstoque(filialId, produtoId), { filial_id: filialId, produto_id: produtoId, quantidade: saldoInt }));
        }
      }
      if (previsaoEstoque) {
        await apiRest.atualizarPrevisaoEstoque(filialId, produtoId, previsaoEstoque);
      }
      if (opcoes.novoExternalId !== undefined || (corpo.ativo === true && existente.deleted_at !== null)) {
        await apiRest.atualizarExternalIdEstoque(filialId, produtoId, opcoes.novoExternalId ?? null);
      }
      if (corpo.ativo === false) {
        await apiRest.inativarLogico('estoque', existente.id, c.agora);
      }
      break;
    }

    case 'clientes': {
      const atual = await r.clientes.obter(existente.id);
      if (!atual) throw erros.naoEncontrado('Cliente');
      const doc = typeof corpo.documento === 'string' ? soDigitos(corpo.documento) : undefined;
      const tipoPessoa = doc !== undefined ? (doc.length === 11 ? 'PF' : 'PJ') : atual.tipo_pessoa;
      if (doc !== undefined) {
        const dc = validarDocumentoCliente(tipoPessoa, doc);
        if (!dc.ok) throw erroDeViolacoes([dc.violacao]);
      }
      let filialId: string | undefined;
      if (typeof corpo.filial_external_id === 'string' && corpo.filial_external_id.length > 0) {
        const fil = await r.filiais.porExternalId(corpo.filial_external_id);
        if (!fil) throw erros.validacao({ filial_external_id: 'Filial não encontrada.' });
        filialId = fil.id;
      } else if (typeof corpo.filial_id === 'string') {
        filialId = corpo.filial_id;
      }
      let vendedorId: string | null | undefined;
      if (corpo.vendedor_external_id === null || corpo.vendedor_id === null) {
        vendedorId = null;
      } else if (typeof corpo.vendedor_external_id === 'string' && corpo.vendedor_external_id.length > 0) {
        const vend = await r.vendedores.porExternalId(corpo.vendedor_external_id);
        if (!vend) throw erros.validacao({ vendedor_external_id: 'Vendedor não encontrado.' });
        vendedorId = vend.id;
      } else if (typeof corpo.vendedor_id === 'string') {
        vendedorId = corpo.vendedor_id;
      }
      let tabelaPrecoId: string | null | undefined;
      if (corpo.tabela_preco_external_id === null || corpo.tabela_preco_id === null) {
        tabelaPrecoId = null;
      } else if (typeof corpo.tabela_preco_external_id === 'string' && corpo.tabela_preco_external_id.length > 0) {
        const tab = await r.tabelasPreco.porExternalId(corpo.tabela_preco_external_id);
        if (!tab) throw erros.validacao({ tabela_preco_external_id: 'Tabela de preço não encontrada.' });
        tabelaPrecoId = tab.id;
      } else if (typeof corpo.tabela_preco_id === 'string') {
        tabelaPrecoId = corpo.tabela_preco_id;
      }
      const endPrincipalBruto = (corpo.endereco_principal && typeof corpo.endereco_principal === 'object'
        ? (corpo.endereco_principal as Dict)
        : corpo.endereco && typeof corpo.endereco === 'object'
          ? (corpo.endereco as Dict)
          : null);
      const principalAtual = atual.enderecos.find((x) => (x as Dict).tipo === 'principal') as (Dict & { id: string; uf?: string }) | undefined;
      const ufRef = (typeof endPrincipalBruto?.uf === 'string' ? endPrincipalBruto.uf.toUpperCase() : undefined) ?? principalAtual?.uf ?? '';
      let ieFinal = corpo.inscricao_estadual !== undefined ? (corpo.inscricao_estadual as string | null) : (corpo.ie as string | null | undefined);
      if (typeof ieFinal === 'string' && ieFinal.trim().length > 0 && ufRef) {
        const vIe = validarIe(ufRef, ieFinal);
        if (!vIe.ok) throw erroDeViolacoes([vIe.violacao]);
        ieFinal = vIe.ie;
      }
      const indIe = (typeof corpo.ind_ie_dest === 'string' ? corpo.ind_ie_dest : atual.ind_ie_dest) as '1' | '2' | '9';
      if (ieFinal !== undefined || corpo.ind_ie_dest !== undefined) {
        const vInd = validarIndIeDest({ ind_ie_dest: indIe, ie: ieFinal === undefined ? atual.ie : ieFinal, uf: ufRef });
        if (!vInd.ok) throw erroDeViolacoes([vInd.violacao]);
      }
      const limiteCents = typeof corpo.limite_credito_cents === 'number'
        ? corpo.limite_credito_cents
        : typeof corpo.limite_credito_centavos === 'number'
          ? corpo.limite_credito_centavos
          : undefined;
      const creditoDispCents =
        corpo.credito_disponivel_cents === null
          ? null
          : typeof corpo.credito_disponivel_cents === 'number'
            ? corpo.credito_disponivel_cents
            : undefined;
      if (creditoDispCents !== undefined && creditoDispCents !== null && (!Number.isInteger(creditoDispCents) || creditoDispCents < 0)) {
        throw erros.validacao({ credito_disponivel_cents: 'O crédito disponível em centavos deve ser inteiro não negativo.' });
      }
      const creditoDevCents =
        corpo.credito_devolucao_cents === null
          ? null
          : typeof corpo.credito_devolucao_cents === 'number'
            ? corpo.credito_devolucao_cents
            : undefined;
      if (creditoDevCents !== undefined && creditoDevCents !== null && (!Number.isInteger(creditoDevCents) || creditoDevCents < 0)) {
        throw erros.validacao({ credito_devolucao_cents: 'O crédito de devolução em centavos deve ser inteiro não negativo.' });
      }
      const prazoMax = corpo.prazo_medio_max_dias !== undefined
        ? corpo.prazo_medio_max_dias
        : corpo.prazo_medio_dias;
      const parcial: Dict = {
        ...extPatch,
        ...(typeof corpo.razao_social === 'string' ? { razao_social: corpo.razao_social } : {}),
        ...(corpo.nome_fantasia !== undefined ? { nome_fantasia: corpo.nome_fantasia } : {}),
        ...(doc !== undefined ? { documento: doc, tipo_pessoa: tipoPessoa } : {}),
        ...(ieFinal !== undefined ? { ie: ieFinal } : {}),
        ...(typeof corpo.ind_ie_dest === 'string' ? { ind_ie_dest: corpo.ind_ie_dest } : {}),
        ...(corpo.porte !== undefined ? { porte: tipoPessoa === 'PF' ? null : corpo.porte } : {}),
        ...(corpo.email_nfe !== undefined ? { email_nfe: corpo.email_nfe } : {}),
        ...(corpo.telefone !== undefined ? { telefone: corpo.telefone } : {}),
        ...(corpo.email !== undefined ? { email: corpo.email } : {}),
        ...(corpo.latitude !== undefined ? { latitude: corpo.latitude } : {}),
        ...(corpo.longitude !== undefined ? { longitude: corpo.longitude } : {}),
        ...(corpo.observacao !== undefined ? { observacao: corpo.observacao } : {}),
        ...(limiteCents !== undefined ? { limite_credito_centavos: limiteCents } : {}),
        ...(creditoDispCents !== undefined ? { credito_disponivel_cents: creditoDispCents } : {}),
        ...(creditoDevCents !== undefined ? { credito_devolucao_cents: creditoDevCents } : {}),
        ...(prazoMax !== undefined ? { prazo_medio_dias: prazoMax } : {}),
        ...(tabelaPrecoId !== undefined ? { tabela_preco_id: tabelaPrecoId } : {}),
        ...(filialId !== undefined ? { filial_id: filialId } : {}),
        ...(vendedorId !== undefined ? { vendedor_id: vendedorId } : {}),
      };
      if (Object.keys(parcial).length > 0) await r.clientes.atualizar(atual.id, parcial as never);
      await sincronizarEnderecosRestCliente(r, hoje, atual.id, corpo);
      if (Array.isArray(corpo.contatos)) {
        await sincronizarContatosCliente(r, atual.id, corpo.contatos);
      }
      await aplicarEstadoAtivoRepo(r.clientes, atual.id, corpo.ativo, atual.inativo);
      const depois = await r.clientes.obter(atual.id);
      if (depois) await publicarPronto(ctxRota, comExternalIdAnterior(await eventoCliente(r, depois), depois, atual));
      break;
    }
  }

  const itemFinal = await apiRest.obterPorIdentificador(recurso, { tipo: 'uuid', id: existente.id });
  if (!itemFinal) {
    throw new Error(`Falha ao localizar ${ROTULO_RECURSO[recurso].toLowerCase()} após atualização por UUID.`);
  }
  return { item: itemFinal, criado: false };
}

/** Gravação unitária síncrona (POST / PUT / PATCH) reutilizando integralmente `adaptarLote` + `gravarLinhas`. */
async function gravarUnitario(
  c: ContextoApiRest,
  r: Repositorios,
  entrada: RepositorioEntrada,
  apiRest: RepositorioApiRestCadastros,
  recurso: RecursoCadastroRest,
  payloadBruto: Dict,
  opcoes: {
    readonly existente: ItemRestBase | null;
    readonly hierarquia?: PortaHierarquia;
  },
): Promise<{ item: ItemRestBase; criado: boolean }> {
  const entidade = entidadeLegadaDe(recurso);
  const ctxRota = contextoRotaDeApiRest(c);
  const hoje = dataIso(c.agora);

  // Caso 1: `formas-pagamento` grava em `cadastros.entrada_forma` + propaga para irmãs (`RN-CAD-09`)
  if (recurso === 'formas-pagamento') {
    const adaptado = adaptarLote(
      { entidade: 'forma_pagamento', modo: 'delta', registros: [payloadBruto] },
      { municipiosDaUf: () => [], formas: new Map() },
    );
    if (!adaptado.ok) throw erroApiRest(422, 'VALIDACAO', adaptado.motivo);
    if (adaptado.resultados[0] && !adaptado.resultados[0].ok) {
      lancarErrosDeLinha(adaptado.resultados[0].erros);
    }
    const forma = adaptado.formas[0];
    if (!forma) throw erroApiRest(400, 'VALIDACAO', 'Dados da forma de pagamento inválidos.');
    if (forma.tpag === TPAG_RECUSADO) {
      throw erroApiRest(422, 'RN-CAD-09', 'Forma de pagamento não permitida pela RN-CAD-09.', {
        campos: { codigo: 'Use DINHEIRO, PIX, CARTAO_DEBITO, CARTAO_CREDITO ou BOLETO.' },
        detalhes: { regra: 'RN-CAD-09' },
      });
    }
    // 1D-03: impede segunda forma de pagamento ativa no mesmo tenant com o mesmo código enum (travaria o cursor do FDV).
    if (forma.ativo) {
      const conflitoForma = await entrada.formaAtivaPorCodigoOutroExternalId(forma.codigo, forma.external_id);
      if (conflitoForma && conflitoForma.id !== opcoes.existente?.id) {
        const msg = mensagemConflitoCodigoForma(forma.external_id, forma.codigo, conflitoForma.external_id);
        throw erroApiRest(409, 'CONFLITO', msg, {
          campos: { codigo: msg },
          detalhes: { regra: 'RN-CAD-09', forma_existente_external_id: conflitoForma.external_id },
        });
      }
    }
    const st = estadoVazio({
      c: ctxRota, r, gravar: true, hoje, loteId: randomUUID(), conhecidos: idsVazios(),
      podeCredito: true, podeNegativo: false, hierarquia: opcoes.hierarquia,
    });
    const { tpag, erros: errosIrmas } = await propagarIrmasDaForma(entrada, st, { ...forma, linha: 2 });
    if (errosIrmas.length > 0) lancarErrosDeLinha(errosIrmas);
    const gravada = await apiRest.gravarFormaUnitaria({
      ...(opcoes.existente ? { id: opcoes.existente.id } : {}),
      conector_id: c.credencial.conector_id,
      external_id: forma.external_id,
      codigo: forma.codigo,
      nome: forma.nome,
      tpag,
      ativo: forma.ativo,
    });
    const item = await apiRest.obterPorIdentificador('formas-pagamento', { tipo: 'uuid', id: gravada.id });
    if (!item) throw new Error('Falha ao ler forma de pagamento gravada.');
    await c.auditar({
      acao: gravada.criada ? 'api_rest.formas-pagamento.criar' : 'api_rest.formas-pagamento.atualizar',
      entidade: 'entrada_forma',
      entidade_id: item.id,
      depois: { codigo: forma.codigo, ativo: forma.ativo },
    });
    return { item, criado: gravada.criada };
  }

  // Municípios das UFs e formas (para prazos-pagamento)
  const municipios = new Map<string, MunicipioOficial[]>();
  for (const uf of ufsDosRegistros([payloadBruto])) {
    municipios.set(uf, await r.oficiais.municipiosDaUf(uf, hoje));
  }
  const { formas, formaCanonica } =
    recurso === 'prazos-pagamento'
      ? await carregarFormasParaPrazo(r, entrada, [payloadBruto.forma_external_id])
      : { formas: new Map(), formaCanonica: new Map() };

  // Validação antecipada de `percentual_ajuste` / `ajuste_pct_bp` em `prazos-pagamento` (ADR 0027 §2.1, RN-VEN-45 / RN-CAD-23)
  let ajustePctBpSolicitado: number | undefined;
  if (recurso === 'prazos-pagamento') {
    if (typeof payloadBruto.ajuste_pct_bp === 'number') {
      ajustePctBpSolicitado = payloadBruto.ajuste_pct_bp;
    } else if (typeof payloadBruto.percentual_ajuste === 'number') {
      ajustePctBpSolicitado = Math.round(payloadBruto.percentual_ajuste * 100);
    }
    if (ajustePctBpSolicitado !== undefined) {
      const vAj = validarCondicaoPagamento({ forma_tpag: '15', prazos_dias: [0], ajuste_pct_bp: ajustePctBpSolicitado });
      if (vAj.length > 0) {
        const v0 = vAj[0]!;
        throw erroApiRest(422, v0.rn as CodigoErroApiRest, v0.mensagem, {
          campos: { [v0.campo]: v0.mensagem },
          detalhes: { regra: v0.rn },
        });
      }
    }
  }

  if (recurso === 'produtos') {
    const temCm =
      payloadBruto.caixa_master_unidade !== undefined
      || payloadBruto.caixa_master_quantidade !== undefined
      || payloadBruto.caixa_master_ean !== undefined;
    if (temCm) {
      const unidadeBase = typeof payloadBruto.unidade === 'string'
        ? payloadBruto.unidade
        : typeof payloadBruto.unidade_comercial === 'string'
          ? payloadBruto.unidade_comercial
          : 'UN';
      const vCm = validarCaixaMaster({
        unidade_comercial: unidadeBase,
        caixa_master_unidade: typeof payloadBruto.caixa_master_unidade === 'string' ? payloadBruto.caixa_master_unidade : null,
        caixa_master_quantidade: typeof payloadBruto.caixa_master_quantidade === 'number' ? payloadBruto.caixa_master_quantidade : null,
        caixa_master_ean: typeof payloadBruto.caixa_master_ean === 'string' ? payloadBruto.caixa_master_ean : null,
      });
      if (vCm.length > 0) throw erroDeViolacoes(vCm);
    }
  }

  const adaptado = adaptarLote(
    { entidade, modo: 'delta', registros: [payloadBruto] },
    { municipiosDaUf: (uf) => municipios.get(uf) ?? [], formas, formaCanonica },
  );
  if (!adaptado.ok) throw erroApiRest(422, 'VALIDACAO', adaptado.motivo);
  const resAdapt = adaptado.resultados[0];
  if (!resAdapt) throw erroApiRest(400, 'VALIDACAO', 'Corpo da requisição inválido.');
  if (!resAdapt.ok) lancarErrosDeLinha(resAdapt.erros);

  const errosCarga: ErroLinha[] = [];
  const rel = { erroLinha: (_arq: string, e: ErroLinha) => void errosCarga.push(e) };
  const entidadeCarga = adaptado.entidade as EntidadeCarga;
  let linhas: Linha[] = [resAdapt.linha as Linha];
  let formasDoLote: FormaDoLote[] = [];
  if (recurso === 'clientes') {
    const g = agruparClientes(linhas as never[]);
    errosCarga.push(...g.erros);
    linhas = g.clientes as Linha[];
  } else if (entidadeCarga === 'condicao_pagamento') {
    const f = conferirFormasDoLote(linhas as never[]);
    errosCarga.push(...f.erros);
    linhas = f.linhas as Linha[];
    formasDoLote = f.formas;
  }
  if (errosCarga.length > 0) lancarErrosDeLinha(errosCarga);

  const resultado = {
    entidade: entidadeCarga,
    arquivo: 'api-rest',
    situacao: 'processado' as const,
    lidas: linhas.length,
    inseridas: 0,
    atualizadas: 0,
    sem_mudanca: 0,
    recusadas: 0,
    colunas_ignoradas: [] as string[],
    avisos: [] as string[],
  };
  const st = estadoVazio({
    c: ctxRota,
    r,
    gravar: true,
    hoje,
    loteId: randomUUID(),
    conhecidos: idsVazios(),
    podeCredito: true,
    podeNegativo: false,
    hierarquia: opcoes.hierarquia,
    origemCarteira: 'integracao',
  });
  await gravarLinhas(st, [{ entidade: entidadeCarga, nome: 'api-rest', linhas, formas: formasDoLote, resultado }], rel);
  if (errosCarga.length > 0) lancarErrosDeLinha(errosCarga);

  const externalId = String(payloadBruto.external_id);

  // Pós-tratamentos específicos por recurso (preservando 100% da ADR 0027 §2.1 e RN-INF-18)
  if (recurso === 'filiais') {
    const regrasFilial = extrairRegrasFilialRest(payloadBruto);
    if (regrasFilial) {
      const fil = await apiRest.obterPorIdentificador('filiais', { tipo: 'external_id', externalId });
      if (fil) {
        await apiRest.atualizarRegrasFilial(fil.id, regrasFilial);
      }
    }
  } else if (recurso === 'estoque') {
    const previsaoEstoque = extrairPrevisaoEstoqueRest(payloadBruto);
    const filialExt = String(payloadBruto.filial_external_id);
    const produtoExt = String(payloadBruto.produto_external_id);
    const filialId = st.ids.filial.get(filialExt) ?? (await r.filiais.porExternalId(filialExt))?.id;
    const produtoId = st.ids.produto.get(produtoExt) ?? (await r.produtos.porExternalId(produtoExt))?.id;
    if (filialId && produtoId) {
      let saldoId = await apiRest.atualizarExternalIdEstoque(filialId, produtoId, externalId);
      // Caso saldo = 0 ou linha ausente na criação inicial: garante linha em `cadastros.estoque_saldo` com external_id sem movimento zero
      if (!saldoId) {
        const saldoNum = Math.round(Number(payloadBruto.saldo ?? 0) * 10_000);
        if (saldoNum !== 0) {
          const movExt = `api-rest:${createHash('sha1').update(`${c.request_id}|${filialId}|${produtoId}`).digest('hex')}`;
          await r.estoque.gravarMovimento(
            { filial_id: filialId, produto_id: produtoId, tipo: 'ajuste', quantidade: saldoNum, motivo: 'API REST inicial', external_id: movExt, usuario_id: null },
            saldoNum,
          );
        } else {
          await r.estoque.saldoParaAtualizar(filialId, produtoId);
          await r.estoque.ligarSaldo(filialId, produtoId, externalId);
          await publicarPronto(ctxRota, eventoEstoque(agregadoEstoque(filialId, produtoId), { filial_id: filialId, produto_id: produtoId, quantidade: 0 }));
        }
        saldoId = await apiRest.atualizarExternalIdEstoque(filialId, produtoId, externalId);
      }
      if (previsaoEstoque) {
        await apiRest.atualizarPrevisaoEstoque(filialId, produtoId, previsaoEstoque);
      }
      if (payloadBruto.ativo === false && saldoId) {
        await apiRest.inativarLogico('estoque', saldoId, c.agora);
      }
    }
  } else if (recurso === 'prazos-pagamento' && ajustePctBpSolicitado !== undefined) {
    const gravado = await apiRest.obterPorIdentificador('prazos-pagamento', { tipo: 'external_id', externalId });
    if (gravado) {
      await r.condicoesPagamento.atualizar(gravado.id, { ajuste_pct_bp: ajustePctBpSolicitado } as never);
      const atualizado = await r.condicoesPagamento.obter(gravado.id);
      if (atualizado) await publicarPronto(ctxRota, eventoSimples('cadastros.condicao_pagamento.alterada@1', atualizado));
    }
  } else if (recurso === 'produtos') {
    const temCm =
      payloadBruto.caixa_master_unidade !== undefined
      || payloadBruto.caixa_master_quantidade !== undefined
      || payloadBruto.caixa_master_ean !== undefined;
    const similares = extrairSimilaresRest(payloadBruto);
    if (temCm || similares !== undefined) {
      const prod = await apiRest.obterPorIdentificador('produtos', { tipo: 'external_id', externalId });
      if (prod) {
        if (temCm) {
          const cmPatch: Dict = {};
          if (payloadBruto.caixa_master_unidade !== undefined) {
            cmPatch.caixa_master_unidade =
              payloadBruto.caixa_master_unidade === null
                ? null
                : normalizarUnidade(String(payloadBruto.caixa_master_unidade)) || null;
          }
          if (payloadBruto.caixa_master_quantidade !== undefined) {
            cmPatch.caixa_master_quantidade =
              payloadBruto.caixa_master_quantidade === null ? null : Number(payloadBruto.caixa_master_quantidade);
          }
          if (payloadBruto.caixa_master_ean !== undefined) {
            cmPatch.caixa_master_ean =
              payloadBruto.caixa_master_ean === null ? null : String(payloadBruto.caixa_master_ean).trim() || null;
          }
          await r.produtos.atualizar(prod.id, cmPatch as never);
          const atualizado = await r.produtos.obter(prod.id);
          if (atualizado) await publicarPronto(ctxRota, await eventoProduto(r, atualizado));
        }
        if (similares !== undefined) {
          await apiRest.sincronizarSimilaresProduto(prod.id, similares);
        }
      }
    }
  } else if (recurso === 'clientes') {
    const cli = await apiRest.obterPorIdentificador('clientes', { tipo: 'external_id', externalId });
    if (cli) {
      await sincronizarEnderecosRestCliente(r, hoje, cli.id, payloadBruto);
      if (Array.isArray(payloadBruto.contatos)) {
        await sincronizarContatosCliente(r, cli.id, payloadBruto.contatos);
      }
    }
  }

  const itemFinal =
    (await apiRest.obterPorIdentificador(recurso, { tipo: 'external_id', externalId }))
    ?? (opcoes.existente ? await apiRest.obterPorIdentificador(recurso, { tipo: 'uuid', id: opcoes.existente.id }) : null);
  if (!itemFinal) {
    throw new Error(`Falha ao localizar ${ROTULO_RECURSO[recurso].toLowerCase()} após gravação.`);
  }
  const criado = opcoes.existente === null;
  return { item: itemFinal, criado };
}

/** Constrói todas as rotas REST v1 do módulo `cadastros` (9 recursos + lotes/cursores/sinal). */
export function criarRotasApiRest(d: DependenciasRotasApiRest = {}): RotaApiRest[] {
  const obterRepos = d.repositorios ?? repositoriosSql;
  const obterEntrada = d.entrada ?? entradaSql;
  const obterApiRest = d.apiRest ?? apiRestCadastrosSql;

  const rotas: RotaApiRest[] = [];

  for (const recurso of RECURSOS_CADASTROS_ATIVOS) {
    const caminhoBase = `/${recurso}`;
    const caminhoItem = `/${recurso}/:id`;
    const caminhoLotes = `/${recurso}/lotes`;

    // 1. GET /v1/<recurso> — paginação delta determinística por cursor opaco (updated_at, id)
    rotas.push(
      definirRotaApiRest({
        metodo: 'GET',
        caminho: caminhoBase,
        recurso,
        acao: 'ler',
        consulta: QueryListaCadastrosRest,
        async executar(c, e) {
          const filtros: FiltrosListaRest = e.consulta;
          const itens = await obterApiRest(c.tx).listarDelta(recurso, filtros);
          return envelopeListaDeltaRest({ itens, limite: filtros.limite, servidorEm: c.agora });
        },
      }),
    );

    // 2. GET /v1/<recurso>/:id — busca determinística UUID vs ext:<external_id> (RN-INF-24)
    rotas.push(
      definirRotaApiRest({
        metodo: 'GET',
        caminho: caminhoItem,
        recurso,
        acao: 'ler',
        async executar(c, e) {
          const ident = exigirIdentificadorRest(e.params.id ?? '');
          const item = await obterApiRest(c.tx).obterPorIdentificador(recurso, ident);
          if (!item) throw erros.naoEncontrado(ROTULO_RECURSO[recurso]);
          return envelopeItemRest(item);
        },
      }),
    );

    // 3. POST /v1/<recurso> — criação unitária síncrona (201 Created + Location, idempotente)
    rotas.push(
      definirRotaApiRest({
        metodo: 'POST',
        caminho: caminhoBase,
        recurso,
        acao: 'escrever',
        corpo: CorpoObjeto,
        idempotencia: 'obrigatoria',
        async executar(c, e) {
          const apiRest = obterApiRest(c.tx);
          const r = obterRepos(c.tx);
          const payload = normalizarEntradaUnitaria(recurso, e.corpo);
          const extSolicitado = typeof payload.external_id === 'string' && payload.external_id.length > 0 ? payload.external_id : null;
          if (extSolicitado) {
            const existente = await apiRest.obterPorIdentificador(recurso, { tipo: 'external_id', externalId: extSolicitado });
            if (existente) {
              throw erroApiRest(
                409,
                'CONFLITO',
                `${ROTULO_RECURSO[recurso]} já cadastrado com este external_id. Use PUT ${PREFIXO_API_REST}/${recurso}/ext:... para atualizar.`,
                { campos: { external_id: 'Já existe cadastro com este external_id.' } },
              );
            }
          }
          if (recurso === 'estoque') {
            await validarConflitoChaveEstoque(r, apiRest, payload, { modo: 'post', externalIdSolicitado: extSolicitado });
          }
          const { item } = await gravarUnitario(c, r, obterEntrada(c.tx), apiRest, recurso, payload, {
            existente: null,
            hierarquia: d.hierarquia,
          });
          return envelopeItemRest(item, { status: 201, location: `${PREFIXO_API_REST}/${recurso}/${item.id}` });
        },
      }),
    );

    // 4. PUT /v1/<recurso>/:id — substituição (UUID) ou upsert/reativação (ext:<external_id>, RN-INF-18/24)
    rotas.push(
      definirRotaApiRest({
        metodo: 'PUT',
        caminho: caminhoItem,
        recurso,
        acao: 'escrever',
        corpo: CorpoObjeto,
        idempotencia: 'opcional',
        async executar(c, e) {
          const ident = exigirIdentificadorRest(e.params.id ?? '');
          const apiRest = obterApiRest(c.tx);
          const r = obterRepos(c.tx);
          const entrada = obterEntrada(c.tx);
          const existente = await apiRest.obterPorIdentificador(recurso, ident);
          const decisao = await resolverEscritaIdentificador(recurso, ident, existente, e.corpo, r, apiRest);
          if (decisao.viaUuid) {
            const { item } = await atualizarExistentePorUuid(c, r, entrada, apiRest, recurso, existente!, e.corpo, {
              novoExternalId: decisao.novoExternalId,
              hierarquia: d.hierarquia,
            });
            return envelopeItemRest(item, { status: 200 });
          }
          const payload = normalizarEntradaUnitaria(recurso, e.corpo, decisao.externalId);
          if (recurso === 'estoque' && !existente) {
            await validarConflitoChaveEstoque(r, apiRest, payload, { modo: 'upsert', externalIdSolicitado: decisao.externalId });
          }
          const { item, criado } = await gravarUnitario(c, r, entrada, apiRest, recurso, payload, {
            existente,
            hierarquia: d.hierarquia,
          });
          return envelopeItemRest(item, {
            status: criado ? 201 : 200,
            ...(criado ? { location: `${PREFIXO_API_REST}/${recurso}/${item.id}` } : {}),
          });
        },
      }),
    );

    // 5. PATCH /v1/<recurso>/:id — atualização parcial síncrona (200 OK)
    rotas.push(
      definirRotaApiRest({
        metodo: 'PATCH',
        caminho: caminhoItem,
        recurso,
        acao: 'escrever',
        corpo: CorpoObjeto,
        idempotencia: 'opcional',
        async executar(c, e) {
          const ident = exigirIdentificadorRest(e.params.id ?? '');
          const apiRest = obterApiRest(c.tx);
          const r = obterRepos(c.tx);
          const entrada = obterEntrada(c.tx);
          const existente = await apiRest.obterPorIdentificador(recurso, ident);
          if (!existente) throw erros.naoEncontrado(ROTULO_RECURSO[recurso]);
          const decisao = await resolverEscritaIdentificador(recurso, ident, existente, e.corpo, r, apiRest);
          if (decisao.viaUuid) {
            const { item } = await atualizarExistentePorUuid(c, r, entrada, apiRest, recurso, existente, e.corpo, {
              novoExternalId: decisao.novoExternalId,
              hierarquia: d.hierarquia,
            });
            return envelopeItemRest(item, { status: 200 });
          }
          const base = baseExistenteParaPatch(recurso, existente);
          const mesclado: Dict = { ...base, ...e.corpo };
          if (
            recurso === 'clientes'
            && base.endereco && typeof base.endereco === 'object'
            && e.corpo.endereco && typeof e.corpo.endereco === 'object'
          ) {
            mesclado.endereco = { ...(base.endereco as Dict), ...removerNulosParaEntrada(e.corpo.endereco as Dict) };
          }
          const payload = normalizarEntradaUnitaria(recurso, mesclado, decisao.externalId);
          const { item } = await gravarUnitario(c, r, entrada, apiRest, recurso, payload, {
            existente,
            hierarquia: d.hierarquia,
          });
          return envelopeItemRest(item, { status: 200 });
        },
      }),
    );

    // 6. DELETE /v1/<recurso>/:id — exclusão lógica exclusiva (`deleted_at = now()`, RN-INF-18)
    rotas.push(
      definirRotaApiRest({
        metodo: 'DELETE',
        caminho: caminhoItem,
        recurso,
        acao: 'escrever',
        async executar(c, e) {
          const ident = exigirIdentificadorRest(e.params.id ?? '');
          const apiRest = obterApiRest(c.tx);
          const existente = await apiRest.obterPorIdentificador(recurso, ident);
          if (!existente) throw erros.naoEncontrado(ROTULO_RECURSO[recurso]);
          if (recurso === 'filiais' && existente.padrao === true && existente.deleted_at === null) {
            const v = bloqueiosDeInativacao('filial', { padrao: true })[0]!;
            throw erroApiRest(422, v.rn as CodigoErroApiRest, v.mensagem, { detalhes: { regra: v.rn } });
          }
          const res = await apiRest.inativarLogico(recurso, existente.id, c.agora);
          if (!res) throw erros.naoEncontrado(ROTULO_RECURSO[recurso]);
          if (!res.jaInativado) {
            const r = obterRepos(c.tx);
            await publicarEventoInativacao(c, r, recurso, existente, d.hierarquia);
            if (recurso === 'produtos' && typeof existente.catalogo_no_id === 'string') {
              await r.catalogo.limparNosOrfaos(existente.catalogo_no_id);
            }
            await c.auditar({
              acao: `api_rest.${recurso}.inativar`,
              entidade: entidadeLegadaDe(recurso),
              entidade_id: res.id,
              depois: { deleted_at: res.deleted_at },
            });
          }
          return envelopeExclusaoLogicaRest(res, e.cabecalhos.prefer);
        },
      }),
    );

    // 7. POST /v1/<recurso>/lotes — lotes assíncronos delta + completo com trava 30% (RN-INF-22)
    rotas.push(
      definirRotaApiRest({
        metodo: 'POST',
        caminho: caminhoLotes,
        recurso,
        acao: 'lote',
        corpo: RequisicaoLoteRest,
        limiteCorpoBytes: TAMANHO_MAXIMO_MULTIPART,
        async executar(c, e) {
          const chave = chaveDoPedido(e.cabecalhos, 'obrigatoria') as string;
          const corpo = e.corpo;
          let entidadeResolvida: EntidadeHub = entidadeLegadaDe(recurso);
          if (corpo.entidade !== undefined) {
            const recursoInformado = resolverRecursoRest(corpo.entidade);
            if (recursoInformado !== recurso) {
              throw erros.validacao({ entidade: 'Entidade do corpo não corresponde ao recurso da URL.' });
            }
            if ((ENTIDADES_ENVIO_FDV as readonly string[]).includes(corpo.entidade)) {
              entidadeResolvida = corpo.entidade as EntidadeHub;
            }
          }
          const recebidos = corpo.registros.length + corpo.linhas_invalidas.length + corpo.linhas_invalidas_omitidas;
          if (corpo.modo === 'delta' && recebidos < 1) {
            throw erros.validacao({ registros: 'O lote delta precisa de ao menos um registro ou linha inválida.' });
          }
          if (corpo.modo === 'completo' && !corpo.sessao?.ultimo && recebidos < 1) {
            throw erros.validacao({ registros: 'Parte intermediária de carga completa precisa de ao menos um registro.' });
          }
          const corpoLote: CorpoLote = {
            versao_contrato: corpo.versao_contrato,
            entidade: entidadeResolvida,
            modo: corpo.modo,
            enviado_em: corpo.enviado_em,
            cursor: corpo.cursor ?? null,
            ...(corpo.sessao ? { sessao: corpo.sessao } : {}),
            registros: corpo.registros,
            linhas_invalidas: corpo.linhas_invalidas,
            linhas_invalidas_omitidas: corpo.linhas_invalidas_omitidas,
          };
          const hash = hashDoPedido({ corpo: corpoLote, consulta: null, params: { recurso }, todosArquivos: {} });
          const { lote, criado } = await obterEntrada(c.tx).criarLote({
            credencial_id: c.credencial.credencial_id,
            conector_id: c.credencial.conector_id,
            entidade: entidadeResolvida,
            modo: corpo.modo,
            idempotency_key: chave,
            hash_corpo: hash,
            corpo: corpoLote,
            recebidos,
            ...(corpo.sessao ? { sessao: corpo.sessao } : {}),
          });
          if (!criado) {
            if (lote.hash_corpo !== hash) {
              throw erroIdempotencia('outroPedido');
            }
            const repetido: LoteAceitoRest = {
              lote_id: lote.id,
              status: 'recebido',
              recurso,
              modo: lote.modo,
              recebidos: lote.recebidos,
              repetido: true,
              consulta: `${PREFIXO_API_REST}/lotes/${lote.id}`,
            };
            return {
              status: 202,
              corpo: repetido,
              cabecalhos: { [CABECALHOS_API_REST.idempotenciaReplayed]: 'true' },
            };
          }
          await c.enfileirar({ tipo: TRABALHO_ENTRADA_LOTE, payload: { lote_id: lote.id }, external_id: lote.id });
          const aceito: LoteAceitoRest = {
            lote_id: lote.id,
            status: 'recebido',
            recurso,
            modo: lote.modo,
            recebidos: lote.recebidos,
            consulta: `${PREFIXO_API_REST}/lotes/${lote.id}`,
          };
          return { status: 202, corpo: aceito };
        },
      }),
    );
  }

  // Rotas transversais sob `/v1/` (ADR 0027 §3.1 e §5.1–§5.2)
  rotas.push(
    // GET /v1/lotes/:id — consulta resultado e erros por linha do lote (verifica escopo do recurso)
    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/lotes/:id',
      modulo: 'cadastros',
      consulta: QueryLoteRest,
      async executar(c, e) {
        const id = UuidStr.safeParse(e.params.id);
        if (!id.success) throw erros.validacao({ id: 'Informe um UUID válido de lote.' });
        const lote = await obterEntrada(c.tx).lerLote(c.credencial.conector_id, id.data);
        if (!lote) throw erros.naoEncontrado('Lote');
        const recurso = resolverRecursoRest(lote.entidade);
        if (!ehRecursoCadastro(recurso)) throw erros.naoEncontrado('Lote');
        exigirEscopoTransversal(c.credencial, recurso, ['lote', 'ler']);
        return { status: 200, corpo: resultadoDoLoteRest(lote, e.consulta.limite_erros) };
      },
    }),

    // POST /v1/lotes/:id/confirmar-inativacao — confirma carga completa acima de 30% (RN-INF-22)
    definirRotaApiRest({
      metodo: 'POST',
      caminho: '/lotes/:id/confirmar-inativacao',
      modulo: 'cadastros',
      idempotencia: 'obrigatoria',
      async executar(c, e) {
        const id = UuidStr.safeParse(e.params.id);
        if (!id.success) throw erros.validacao({ id: 'Informe um UUID válido de lote.' });
        const token = e.cabecalhos[CABECALHOS_API_REST.confirmarInativacao]?.trim() ?? '';
        if (token.length === 0) {
          throw erros.validacao({
            [CABECALHOS_API_REST.confirmarInativacao]: 'Informe o token de confirmação de inativação.',
          });
        }
        const entrada = obterEntrada(c.tx);
        const lote = await entrada.lerLote(c.credencial.conector_id, id.data);
        if (!lote) throw erros.naoEncontrado('Lote');
        const recurso = resolverRecursoRest(lote.entidade);
        if (!ehRecursoCadastro(recurso)) throw erros.naoEncontrado('Lote');
        exigirEscopoTransversal(c.credencial, recurso, ['lote']);
        if (!entrada.confirmarInativacaoApi) {
          throw erroApiRest(503, 'INDISPONIVEL', 'Confirmação de inativação indisponível no momento.');
        }
        const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
        const confirmacao = await entrada.confirmarInativacaoApi(c.credencial.conector_id, id.data, tokenHash, c.agora);
        if (confirmacao.status === 'nao_encontrado') throw erros.naoEncontrado('Lote');
        if (confirmacao.status === 'estado_invalido') {
          throw erroApiRest(412, 'PRECONDICAO_FALHOU', 'O lote não está aguardando confirmação de inativação.', {
            detalhes: { motivo: 'estado_invalido', status: confirmacao.lote.estado },
          });
        }
        if (confirmacao.status === 'expirado') {
          throw erroApiRest(412, 'PRECONDICAO_FALHOU', 'Prazo de confirmação de inativação expirado.', {
            detalhes: { motivo: 'confirmacao_expirada' },
          });
        }
        if (confirmacao.status === 'token_invalido') {
          throw erroApiRest(412, 'PRECONDICAO_FALHOU', 'Token de confirmação de inativação inválido.', {
            detalhes: { motivo: 'token_invalido' },
          });
        }
        await c.enfileirar({
          tipo: TRABALHO_ENTRADA_LOTE,
          payload: { lote_id: id.data },
          external_id: `${id.data}:confirmar`,
        });
        await c.auditar({
          acao: 'cadastros.entrada_lote.confirmar_inativacao',
          entidade: 'entrada_lote',
          entidade_id: id.data,
          depois: { recurso, entidade: confirmacao.lote.entidade, via: 'api' },
        });
        return { status: 200, corpo: resultadoDoLoteRest(confirmacao.lote, 0) };
      },
    }),

    // GET /v1/cursores/:entidade — aceita nome REST ou entidade legada e checa escopo
    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/cursores/:entidade',
      modulo: 'cadastros',
      async executar(c, e) {
        const nomeBruto = e.params.entidade ?? '';
        const recurso = resolverRecursoRest(nomeBruto);
        if (!ehRecursoCadastro(recurso)) throw erros.naoEncontrado('Entidade');
        exigirEscopoTransversal(c.credencial, recurso, ['lote', 'ler']);
        const entidadeCanonica = (ENTIDADES_ENVIO_FDV as readonly string[]).includes(nomeBruto)
          ? nomeBruto
          : entidadeLegadaDe(recurso);
        const entrada = obterEntrada(c.tx);
        const lido = await entrada.lerCursor(c.credencial.conector_id, entidadeCanonica);
        const estatisticas = entrada.estatisticasCursor
          ? await entrada.estatisticasCursor(c.credencial.conector_id, entidadeCanonica)
          : undefined;
        return {
          status: 200,
          corpo: {
            entidade: entidadeCanonica,
            recurso,
            cursor: lido?.cursor ?? null,
            atualizado_em: lido?.atualizado_em ?? null,
            ...(estatisticas ? { estatisticas } : {}),
          },
        };
      },
    }),

    // POST /v1/sinal — heartbeat opcional do conector/integrador com IP truncado (RN-INF-21)
    definirRotaApiRest({
      metodo: 'POST',
      caminho: '/sinal',
      modulo: 'cadastros',
      corpo: CorpoSinal,
      async executar(c, e) {
        if (e.corpo.conector_id !== c.credencial.conector_id) {
          throw erros.validacao({ conector_id: 'Diferente do conector autenticado na credencial.' });
        }
        await obterEntrada(c.tx).gravarSinal(
          c.credencial.conector_id,
          {
            versao_conector: e.corpo.versao_conector,
            parado_por_versao: e.corpo.parado_por_versao ?? false,
            ip_origem: c.ip_origem,
          },
          c.agora,
        );
        const corpo: RespostaSinal = {
          conector_id: c.credencial.conector_id,
          recebido_em: c.agora.toISOString(),
        };
        return { status: 200, corpo };
      },
    }),
  );

  return rotas;
}

/** Rotas REST v1 de produção do módulo `cadastros` prontas para montagem em `apps/api` (`montarApiRest`). */
export const rotasApiRest: readonly RotaApiRest[] = criarRotasApiRest();
