/**
 * T-0168 Fase 2B (ADR 0027 §§2–6; RF-INF-06..11, RN-INF-15..25):
 * Rotas da API REST Central (`/v1/...`) para o módulo `cadastros`:
 * - 10 recursos de cadastros (`filiais`, `vendedores`, `catalogo`, `formas-pagamento`, `prazos-pagamento`,
 *   `produtos` + sub-recurso `unidades`, `precos`, `estoque`, `clientes`, `enderecos`):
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
import { Contato, UnidadeDados, type EntidadeCarga } from '../contracts';
import {
  PADRAO_UF,
  TPAG_RECUSADO,
  adaptarLote,
  agruparClientes,
  bloqueiosDeInativacao,
  conferirFormasDoLote,
  decidirChaveDaForma,
  idsVazios,
  resultadoDoLoteRest,
  tpagGuardadoDaForma,
  validarCondicaoPagamento,
  type ErroLinha,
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
import { aplicarIrmasDaForma, gravarLinhas, type Linha } from './carga-gravar';
import { entradaSql, type FormaGuardada, type RepositorioEntrada } from './entrada-sql';
import {
  eventoCatalogoNo,
  eventoCliente,
  eventoDoVendedor,
  eventoEstoque,
  eventoFilial,
  eventoPreco,
  eventoProduto,
  eventoSimples,
  publicarPronto,
} from './eventos';
import type { Repositorios } from './portas';
import { repositoriosSql } from './sql';
import { dataIso } from './util';
import { agregadoEstoque } from './uuid';

export interface DependenciasRotasApiRest {
  repositorios?(tx: Transacao): Repositorios;
  entrada?(tx: Transacao): RepositorioEntrada;
  apiRest?(tx: Transacao): RepositorioApiRestCadastros;
  hierarquia?: PortaHierarquia;
}

const ROTULO_RECURSO: Readonly<Record<RecursoCadastroRest, string>> = Object.freeze({
  filiais: 'Filial',
  vendedores: 'Vendedor',
  catalogo: 'Nó do catálogo',
  'formas-pagamento': 'Forma de pagamento',
  'prazos-pagamento': 'Prazo de pagamento',
  produtos: 'Produto',
  precos: 'Preço',
  estoque: 'Estoque',
  clientes: 'Cliente',
  enderecos: 'Endereço',
});

const ENTIDADE_LEGADA_POR_RECURSO: Readonly<Record<RecursoCadastroRest, (typeof ENTIDADES_ENVIO_FDV)[number]>> = Object.freeze({
  filiais: 'filial',
  vendedores: 'vendedor',
  catalogo: 'catalogo_no',
  'formas-pagamento': 'forma_pagamento',
  'prazos-pagamento': 'prazo_pagamento',
  produtos: 'produto',
  precos: 'preco',
  estoque: 'estoque',
  clientes: 'cliente',
  enderecos: 'cliente_endereco',
});

const UuidStr = z.string().uuid();

const QueryListaCadastrosRest = QueryListaDelta.extend({
  filial_id: UuidStr.optional(),
  vendedor_id: UuidStr.optional(),
  cliente_id: UuidStr.optional(),
  produto_id: UuidStr.optional(),
  tabela_preco_id: UuidStr.optional(),
});

const QueryUnidadesProduto = z.object({
  incluir_inativos: z
    .union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')])
    .default(false),
});

const QueryLoteRest = z.object({
  limite_erros: z.coerce.number().int().min(0).max(LIMITE_ERROS_RESPOSTA_MAX).default(LIMITE_ERROS_RESPOSTA_PADRAO),
});

const CorpoObjeto = z.record(z.unknown());

const CorpoUnidadeProdutoRest = z.object({
  external_id: ExternalId,
  unidade: z.string().regex(/^[A-Z]{1,4}$/),
  fator: z.number().finite().positive(),
  ean: z.string().nullish(),
  ativo: z.boolean().default(true),
  padrao: z.boolean().default(false),
});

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
  return recurso !== null && (RECURSOS_CADASTROS_REST as readonly string[]).includes(recurso);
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
function baseExistenteParaPatch(recurso: RecursoCadastroRest, ex: ItemRestBase): Dict {
  const ext = ex.external_id ?? ex.id;
  const base: Dict = { external_id: ext, ativo: ex.ativo };
  switch (recurso) {
    case 'filiais':
      return {
        ...base,
        codigo: (ex.external_id ?? ex.id).slice(0, 20),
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
        }),
      };
    case 'vendedores':
      return {
        ...base,
        nome: ex.nome,
        ...removerNulosParaEntrada({ filial_external_id: ex.filial_external_id }),
      };
    case 'catalogo':
      return {
        ...base,
        codigo: ex.codigo,
        nome: ex.nome,
        pai_external_id: ex.pai_external_id ?? null,
        nivel: ex.nivel,
        ordem: ex.ordem ?? 0,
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
          marca: ex.marca,
          ncm: ex.ncm,
          cest: ex.cest,
        }),
        marca_codigo: ex.marca_codigo ?? null,
        catalogo_no_external_id: ex.catalogo_no_external_id ?? null,
        aplicacao: ex.aplicacao ?? null,
        referencias: Array.isArray(ex.referencias) ? ex.referencias : undefined,
        oferece_junto: Array.isArray(ex.oferece_junto) ? ex.oferece_junto : undefined,
      };
    case 'precos':
      return {
        ...base,
        tabela_external_id: ex.tabela_external_id,
        tabela_nome: ex.tabela_nome,
        vigencia_inicio: ex.vigencia_inicio,
        produto_external_id: ex.produto_external_id,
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
      };
    case 'clientes': {
      const end = ex.endereco && typeof ex.endereco === 'object' ? removerNulosParaEntrada(ex.endereco as Dict) : undefined;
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
          prazo_medio_max_dias: ex.prazo_medio_max_dias,
        }),
        ...(end && Object.keys(end).length > 0 ? { endereco: end } : {}),
      };
    }
    case 'enderecos':
      return {
        ...base,
        cliente_external_id: ex.cliente_external_id,
        logradouro: ex.logradouro,
        cidade: ex.cidade,
        uf: ex.uf,
        tipo: ex.tipo,
        principal: ex.principal === true,
        ...removerNulosParaEntrada({
          numero: ex.numero,
          complemento: ex.complemento,
          bairro: ex.bairro,
          cep: ex.cep,
        }),
      };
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
    if (out.sku === undefined && typeof out.codigo === 'string') out.sku = out.codigo;
    if (out.nome === undefined && typeof out.descricao === 'string') out.nome = out.descricao;
  } else if (recurso === 'catalogo') {
    if (out.nivel === undefined) out.nivel = 1;
    if (out.ordem === undefined) out.ordem = 0;
  } else if (recurso === 'estoque') {
    if (out.deposito_external_id === undefined) out.deposito_external_id = 'PRINCIPAL';
  } else if (recurso === 'enderecos') {
    if (out.principal === undefined) out.principal = out.tipo === 'principal';
  } else if (recurso === 'clientes') {
    if (out.limite_credito_cents === undefined) out.limite_credito_cents = 0;
  }
  return out;
}

function ufsDoRegistro(reg: Dict): Set<string> {
  const ufs = new Set<string>();
  const ver = (v: unknown) => {
    if (typeof v === 'string' && PADRAO_UF.test(v)) ufs.add(v);
  };
  ver(reg.uf);
  if (reg.endereco && typeof reg.endereco === 'object') {
    ver((reg.endereco as Dict).uf);
  }
  return ufs;
}

async function carregarFormasParaPrazo(
  r: Repositorios,
  entrada: RepositorioEntrada,
  formaExternalId: unknown,
): Promise<{ formas: Map<string, FormaGuardada>; formaCanonica: Map<string, string | null> }> {
  const formas = new Map<string, FormaGuardada>();
  const formaCanonica = new Map<string, string | null>();
  if (typeof formaExternalId !== 'string' || formaExternalId.length === 0) return { formas, formaCanonica };
  const c = (await r.carga.condicoesDaForma(formaExternalId))[0];
  if (c?.forma_codigo && c.forma_nome) {
    formas.set(formaExternalId, { codigo: c.forma_codigo, nome: c.forma_nome, tpag: c.forma_tpag });
  } else {
    const f = await entrada.lerForma(formaExternalId);
    if (f) formas.set(formaExternalId, f);
  }
  const f = formas.get(formaExternalId);
  if (f) {
    const dec = decidirChaveDaForma(formaExternalId, await entrada.formaPorCodigo(f.codigo, f.tpag));
    if (dec.alias) formaCanonica.set(formaExternalId, dec.external_id);
  }
  return { formas, formaCanonica };
}

/** Publica evento de alteração na outbox após exclusão lógica via `DELETE /v1/<recurso>/:id` (`RN-INF-18`). */
async function publicarEventoInativacao(
  c: ContextoApiRest,
  r: Repositorios,
  recurso: RecursoCadastroRest,
  existente: ItemRestBase,
  hierarquia?: PortaHierarquia,
): Promise<void> {
  const ctxRota = contextoRotaDeApiRest(c);
  switch (recurso) {
    case 'filiais': {
      const f = await r.filiais.obter(existente.id);
      if (f) await publicarPronto(ctxRota, await eventoFilial(r, f));
      return;
    }
    case 'vendedores': {
      const v = await r.vendedores.obter(existente.id);
      if (v) await publicarPronto(ctxRota, await eventoDoVendedor(hierarquia, v));
      return;
    }
    case 'catalogo': {
      const no = {
        id: existente.id,
        codigo: String(existente.codigo ?? ''),
        nome: String(existente.nome ?? ''),
        pai_id: (existente.pai_id as string | null) ?? null,
        nivel: Number(existente.nivel ?? 1),
        ordem: Number(existente.ordem ?? 0),
        external_id: existente.external_id,
        inativo: true,
      };
      await publicarPronto(ctxRota, await eventoCatalogoNo(r, no));
      return;
    }
    case 'formas-pagamento':
      return;
    case 'prazos-pagamento': {
      const cond = await r.condicoesPagamento.obter(existente.id);
      if (cond) await publicarPronto(ctxRota, eventoSimples('cadastros.condicao_pagamento.alterada@1', cond));
      return;
    }
    case 'produtos': {
      const p = await r.produtos.obter(existente.id);
      if (p) await publicarPronto(ctxRota, await eventoProduto(r, p));
      return;
    }
    case 'precos': {
      const item = (await r.substituicao.itensPreco([existente.id]))[0];
      if (!item) return;
      const tab = await r.tabelasPreco.obter(item.tabela_preco_id);
      if (tab) await publicarPronto(ctxRota, eventoPreco(item, { ...tab, inativo: true }));
      return;
    }
    case 'estoque': {
      const filialId = String(existente.filial_id ?? '');
      const produtoId = String(existente.produto_id ?? '');
      if (filialId && produtoId) {
        await publicarPronto(
          ctxRota,
          eventoEstoque(agregadoEstoque(filialId, produtoId), { filial_id: filialId, produto_id: produtoId, quantidade: 0 }),
        );
      }
      return;
    }
    case 'clientes': {
      const cli = await r.clientes.obter(existente.id);
      if (cli) await publicarPronto(ctxRota, await eventoCliente(r, cli));
      return;
    }
    case 'enderecos': {
      const cliId = String(existente.cliente_id ?? '');
      if (!cliId) return;
      const cli = await r.clientes.obter(cliId);
      if (cli) await publicarPronto(ctxRota, await eventoCliente(r, cli));
      return;
    }
  }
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
  const entidade = ENTIDADE_LEGADA_POR_RECURSO[recurso];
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
    const tpag = tpagGuardadoDaForma(forma);
    const chaveForma = decidirChaveDaForma(forma.external_id, await entrada.formaPorCodigo(forma.codigo, tpag));
    const st = estadoVazio({
      c: ctxRota, r, gravar: true, hoje, loteId: randomUUID(), conhecidos: idsVazios(),
      podeCredito: true, podeNegativo: false, hierarquia: opcoes.hierarquia,
    });
    if (chaveForma.external_id !== null) {
      const o = await aplicarIrmasDaForma(
        {
          chave: chaveForma.external_id,
          external_id: chaveForma.external_id,
          codigo: forma.codigo,
          nome: forma.nome,
          ...(tpag === null ? {} : { tpag }),
          linha: 2,
          condicoes: [],
        },
        st,
      );
      if (o.erros.length > 0) lancarErrosDeLinha(o.erros);
    }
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

  // Reativação prévia de nó de catálogo excluído logicamente (RN-INF-18: `r.catalogo.porExternalId` filtra `deleted_at IS NULL`)
  if (recurso === 'catalogo' && opcoes.existente && opcoes.existente.deleted_at !== null && payloadBruto.ativo === true) {
    await apiRest.reativarCatalogoNo(opcoes.existente.id);
  }

  // Municípios das UFs e formas (para prazos-pagamento)
  const municipios = new Map<string, MunicipioOficial[]>();
  for (const uf of ufsDoRegistro(payloadBruto)) {
    municipios.set(uf, await r.oficiais.municipiosDaUf(uf, hoje));
  }
  const { formas, formaCanonica } =
    recurso === 'prazos-pagamento'
      ? await carregarFormasParaPrazo(r, entrada, payloadBruto.forma_external_id)
      : { formas: new Map<string, FormaGuardada>(), formaCanonica: new Map<string, string | null>() };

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

  if (recurso === 'enderecos') {
    const cliExt = typeof payloadBruto.cliente_external_id === 'string' ? payloadBruto.cliente_external_id : '';
    const cliPai = cliExt ? await r.clientes.porExternalId(cliExt) : null;
    if (!cliPai) {
      throw erroApiRest(400, 'VALIDACAO', 'Cliente informado em cliente_external_id não foi encontrado.', {
        campos: { cliente_external_id: 'Cliente não encontrado.' },
      });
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
  if (recurso === 'estoque') {
    const filialExt = String(payloadBruto.filial_external_id);
    const produtoExt = String(payloadBruto.produto_external_id);
    const filialId = st.ids.filial.get(filialExt) ?? (await r.filiais.porExternalId(filialExt))?.id;
    const produtoId = st.ids.produto.get(produtoExt) ?? (await r.produtos.porExternalId(produtoExt))?.id;
    if (filialId && produtoId) {
      let saldoId = await apiRest.atualizarExternalIdEstoque(filialId, produtoId, externalId);
      // Caso saldo = 0 na criação inicial: garante linha em `cadastros.estoque_saldo` com external_id
      if (!saldoId) {
        const saldoNum = Math.round(Number(payloadBruto.saldo ?? 0) * 10_000);
        const movExt = `api-rest:${createHash('sha1').update(`${c.request_id}|${filialId}|${produtoId}`).digest('hex')}`;
        await r.estoque.gravarMovimento(
          { filial_id: filialId, produto_id: produtoId, tipo: 'ajuste', quantidade: 0, motivo: 'API REST inicial', external_id: movExt, usuario_id: null },
          saldoNum,
        );
        saldoId = await apiRest.atualizarExternalIdEstoque(filialId, produtoId, externalId);
      }
      if (payloadBruto.ativo === false && saldoId) {
        await apiRest.inativarLogico('estoque', saldoId);
      }
    }
  } else if (recurso === 'enderecos' && payloadBruto.ativo === false) {
    const gravado = await apiRest.obterPorIdentificador('enderecos', { tipo: 'external_id', externalId });
    if (gravado && gravado.deleted_at === null) {
      await apiRest.inativarLogico('enderecos', gravado.id);
      await publicarEventoInativacao(c, r, 'enderecos', gravado, opcoes.hierarquia);
    }
  } else if (recurso === 'prazos-pagamento' && ajustePctBpSolicitado !== undefined) {
    const gravado = await apiRest.obterPorIdentificador('prazos-pagamento', { tipo: 'external_id', externalId });
    if (gravado) {
      await r.condicoesPagamento.atualizar(gravado.id, { ajuste_pct_bp: ajustePctBpSolicitado } as never);
      const atualizado = await r.condicoesPagamento.obter(gravado.id);
      if (atualizado) await publicarPronto(ctxRota, eventoSimples('cadastros.condicao_pagamento.alterada@1', atualizado));
    }
  } else if (recurso === 'produtos' && Array.isArray(payloadBruto.unidades) && payloadBruto.unidades.length > 0) {
    const unidadesNormalizadas = (payloadBruto.unidades as Dict[]).map((u) => ({
      ativo: true,
      padrao: false,
      ...u,
      produto_external_id: typeof u.produto_external_id === 'string' ? u.produto_external_id : externalId,
    }));
    const adaptUn = adaptarLote(
      { entidade: 'produto_unidade', modo: 'delta', registros: unidadesNormalizadas },
      { municipiosDaUf: () => [], formas: new Map() },
    );
    if (adaptUn.ok) {
      const errosUn: ErroLinha[] = [];
      const linhasUn: Linha[] = [];
      for (const x of adaptUn.resultados) {
        if (x.ok) linhasUn.push(x.linha as Linha);
        else errosUn.push(...x.erros);
      }
      if (errosUn.length > 0) lancarErrosDeLinha(errosUn);
      const resUn = {
        entidade: 'produto_unidade' as const,
        arquivo: 'api-rest',
        situacao: 'processado' as const,
        lidas: linhasUn.length,
        inseridas: 0,
        atualizadas: 0,
        sem_mudanca: 0,
        recusadas: 0,
        colunas_ignoradas: [] as string[],
        avisos: [] as string[],
      };
      await gravarLinhas(
        st,
        [{ entidade: 'produto_unidade', nome: 'api-rest', linhas: linhasUn, formas: [], resultado: resUn }],
        { erroLinha: (_a, e) => void errosUn.push(e) },
      );
      if (errosUn.length > 0) lancarErrosDeLinha(errosUn);
    }
  } else if (recurso === 'clientes' && Array.isArray(payloadBruto.contatos) && payloadBruto.contatos.length > 0) {
    const cli = await apiRest.obterPorIdentificador('clientes', { tipo: 'external_id', externalId });
    if (cli) {
      for (const brutoContato of payloadBruto.contatos as Dict[]) {
        const parsed = Contato.safeParse({
          nome: brutoContato.nome,
          email: brutoContato.email ?? null,
          telefone: brutoContato.telefone ?? null,
          papel: brutoContato.papel ?? null,
        });
        if (!parsed.success) {
          throw erros.validacao({ contatos: 'Dados de contato inválidos.' });
        }
        await r.clientes.contatos.inserir(cli.id, parsed.data);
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

/** Constrói todas as rotas REST v1 do módulo `cadastros` (10 recursos + sub-recurso `produtos/:id/unidades` + lotes/cursores/sinal). */
export function criarRotasApiRest(d: DependenciasRotasApiRest = {}): RotaApiRest[] {
  const obterRepos = d.repositorios ?? repositoriosSql;
  const obterEntrada = d.entrada ?? entradaSql;
  const obterApiRest = d.apiRest ?? apiRestCadastrosSql;

  const rotas: RotaApiRest[] = [];

  for (const recurso of RECURSOS_CADASTROS_REST) {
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
          const payload = normalizarEntradaUnitaria(recurso, e.corpo);
          if (typeof payload.external_id === 'string' && payload.external_id.length > 0) {
            const existente = await apiRest.obterPorIdentificador(recurso, { tipo: 'external_id', externalId: payload.external_id });
            if (existente) {
              throw erroApiRest(
                409,
                'CONFLITO',
                `${ROTULO_RECURSO[recurso]} já cadastrado com este external_id. Use PUT ${PREFIXO_API_REST}/${recurso}/ext:... para atualizar.`,
                { campos: { external_id: 'Já existe cadastro com este external_id.' } },
              );
            }
          }
          const { item } = await gravarUnitario(c, obterRepos(c.tx), obterEntrada(c.tx), apiRest, recurso, payload, {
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
          const existente = await apiRest.obterPorIdentificador(recurso, ident);
          if (ident.tipo === 'uuid' && !existente) {
            throw erros.naoEncontrado(ROTULO_RECURSO[recurso]);
          }
          if (
            ident.tipo === 'external_id'
            && e.corpo.external_id !== undefined
            && e.corpo.external_id !== ident.externalId
          ) {
            throw erros.validacao({ external_id: 'O external_id do corpo difere do prefixo ext: da URL.' });
          }
          const extForcado =
            ident.tipo === 'external_id'
              ? ident.externalId
              : typeof e.corpo.external_id === 'string'
                ? e.corpo.external_id
                : (existente?.external_id ?? undefined);
          const payload = normalizarEntradaUnitaria(recurso, e.corpo, extForcado);
          const { item, criado } = await gravarUnitario(c, obterRepos(c.tx), obterEntrada(c.tx), apiRest, recurso, payload, {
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
          const existente = await apiRest.obterPorIdentificador(recurso, ident);
          if (!existente) throw erros.naoEncontrado(ROTULO_RECURSO[recurso]);
          if (
            ident.tipo === 'external_id'
            && e.corpo.external_id !== undefined
            && e.corpo.external_id !== ident.externalId
          ) {
            throw erros.validacao({ external_id: 'O external_id do corpo difere do prefixo ext: da URL.' });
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
          const extForcado = ident.tipo === 'external_id' ? ident.externalId : (existente.external_id ?? (mesclado.external_id as string));
          const payload = normalizarEntradaUnitaria(recurso, mesclado, extForcado);
          const { item } = await gravarUnitario(c, obterRepos(c.tx), obterEntrada(c.tx), apiRest, recurso, payload, {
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
          const res = await apiRest.inativarLogico(recurso, existente.id);
          if (!res) throw erros.naoEncontrado(ROTULO_RECURSO[recurso]);
          if (!res.jaInativado) {
            await publicarEventoInativacao(c, obterRepos(c.tx), recurso, existente, d.hierarquia);
            await c.auditar({
              acao: `api_rest.${recurso}.inativar`,
              entidade: ENTIDADE_LEGADA_POR_RECURSO[recurso],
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
          let entidadeResolvida: EntidadeHub = ENTIDADE_LEGADA_POR_RECURSO[recurso];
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
              throw erroApiRest(409, 'CONFLITO', 'Idempotency-Key já usada com outro corpo.', {
                detalhes: { codigo: 'idempotencia_outro_pedido' },
              });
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

  // Sub-recurso `/v1/produtos/:id/unidades` (ADR 0027 §2.1 e §3.1)
  rotas.push(
    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/produtos/:id/unidades',
      recurso: 'produtos',
      acao: 'ler',
      consulta: QueryUnidadesProduto,
      async executar(c, e) {
        const ident = exigirIdentificadorRest(e.params.id ?? '');
        const apiRest = obterApiRest(c.tx);
        const produto = await apiRest.obterPorIdentificador('produtos', ident);
        if (!produto) throw erros.naoEncontrado('Produto');
        const itens = await apiRest.listarUnidadesProduto(produto.id, e.consulta.incluir_inativos);
        return { status: 200, corpo: { itens } };
      },
    }),

    definirRotaApiRest({
      metodo: 'POST',
      caminho: '/produtos/:id/unidades',
      recurso: 'produtos',
      acao: 'escrever',
      corpo: CorpoUnidadeProdutoRest,
      idempotencia: 'obrigatoria',
      async executar(c, e) {
        const ident = exigirIdentificadorRest(e.params.id ?? '');
        const apiRest = obterApiRest(c.tx);
        const r = obterRepos(c.tx);
        const produto = await apiRest.obterPorIdentificador('produtos', ident);
        if (!produto) throw erros.naoEncontrado('Produto');
        const jaExiste = await apiRest.obterUnidadeProduto(produto.id, { tipo: 'external_id', externalId: e.corpo.external_id });
        if (jaExiste) {
          throw erroApiRest(409, 'CONFLITO', 'Unidade já cadastrada com este external_id para o produto.', {
            campos: { external_id: 'Já existe unidade com este external_id.' },
          });
        }
        const dadosUn = UnidadeDados.safeParse({
          unidade: e.corpo.unidade,
          fator: Math.round(e.corpo.fator * 10_000),
          ean: e.corpo.ean ?? null,
        });
        if (!dadosUn.success) throw erros.validacao({ fator: 'Dados da unidade inválidos.' });
        const criada = await r.produtos.unidades.inserir(produto.id, {
          ...dadosUn.data,
          external_id: e.corpo.external_id,
        } as never);
        if (!e.corpo.ativo) {
          await r.produtos.unidades.inativar(produto.id, criada.id);
        }
        const prodAtual = await r.produtos.obter(produto.id);
        if (prodAtual) await publicarPronto(contextoRotaDeApiRest(c), await eventoProduto(r, prodAtual));
        const item = await apiRest.obterUnidadeProduto(produto.id, { tipo: 'uuid', id: criada.id });
        if (!item) throw new Error('Falha ao ler unidade criada.');
        return envelopeItemRest(item, {
          status: 201,
          location: `${PREFIXO_API_REST}/produtos/${produto.id}/unidades/${item.id}`,
        });
      },
    }),

    definirRotaApiRest({
      metodo: 'DELETE',
      caminho: '/produtos/:id/unidades/:unidade_id',
      recurso: 'produtos',
      acao: 'escrever',
      async executar(c, e) {
        const identProd = exigirIdentificadorRest(e.params.id ?? '');
        const identUn = exigirIdentificadorRest(e.params.unidade_id ?? '', { campo: 'unidade_id' });
        const apiRest = obterApiRest(c.tx);
        const r = obterRepos(c.tx);
        const produto = await apiRest.obterPorIdentificador('produtos', identProd);
        if (!produto) throw erros.naoEncontrado('Produto');
        const un = await apiRest.obterUnidadeProduto(produto.id, identUn);
        if (!un) throw erros.naoEncontrado('Unidade do produto');
        const res = await apiRest.inativarUnidadeProduto(produto.id, un.id);
        if (!res) throw erros.naoEncontrado('Unidade do produto');
        if (!res.jaInativado) {
          const prodAtual = await r.produtos.obter(produto.id);
          if (prodAtual) await publicarPronto(contextoRotaDeApiRest(c), await eventoProduto(r, prodAtual));
        }
        return envelopeExclusaoLogicaRest(res, e.cabecalhos.prefer);
      },
    }),
  );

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
          : (METADADOS_RECURSOS_REST[recurso].entidadeLegada ?? ENTIDADE_LEGADA_POR_RECURSO[recurso]);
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
