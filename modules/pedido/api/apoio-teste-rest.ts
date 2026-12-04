/**
 * Harness compartilhado dos testes da API REST Central `/v1/pedidos` (memória e PostgreSQL):
 * reproduz o pipeline do `montarApiRest` (casamento de rota, `autorizarAcessoApiRest`, validação Zod,
 * `Idempotency-Key` e tradução de `ErroApi`), parametrizado apenas pelo adaptador de transação e efeitos.
 */
import {
  autorizarAcessoApiRest,
  chaveDoPedido,
  corpoErroApi,
  ErroApi,
  executarIdempotente,
  hashDoPedido,
  type ContextoApiRest,
  type DadosAuditoria,
  type EnvelopeEvento,
  type EscopoApiRest,
  type MetodoHttp,
  type ModuloId,
  type RepositorioIdempotencia,
  type RotaApiRest,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { IdempotenciaMemoria } from '@macuxierp/platform-sdk/testes';
import { TENANT_MEMORIA } from './memoria';

const CREDENCIAL_MEMORIA = '33333333-3333-4333-8333-333333333333';
const ESCOPOS_PADRAO: readonly EscopoApiRest[] = ['pedidos:ler', 'pedidos:escrever', 'pedidos:webhook'];
const MODULOS_PADRAO: readonly ModuloId[] = ['core', 'cadastros', 'pedido'];

export interface RespostaRestTeste {
  status: number;
  corpo: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  cabecalhos?: Record<string, string>;
  repetida?: boolean;
}

export interface OpcoesChamadaRest {
  escopos?: readonly EscopoApiRest[];
  modulosLicenciados?: readonly ModuloId[];
  situacaoEmpresa?: string;
  credencialId?: string;
  corpo?: unknown;
  consulta?: Record<string, unknown>;
  cabecalhos?: Record<string, string>;
}

export interface AdaptadorRestTeste {
  readonly rotas: readonly RotaApiRest[];
  readonly idempotencia: RepositorioIdempotencia;
  readonly conectorId: string;
  readonly requestId: string;
  agora(): Date;
  credencialPadrao(tenantId: string): string;
  executarNaTransacao<T>(tenantId: string, fn: (tx: Transacao) => Promise<T>): Promise<T>;
  resolverLicencas(tx: Transacao, tenantId: string, o: OpcoesChamadaRest): Promise<readonly ModuloId[]>;
  montarEfeitos(
    tx: Transacao,
    info: { readonly tenantId: string; readonly credencialId: string; readonly agora: Date; readonly requestId: string },
  ): Pick<ContextoApiRest, 'publicar' | 'auditar'>;
}

function resolverRota(
  rotas: readonly RotaApiRest[],
  metodo: MetodoHttp,
  caminho: string,
): { rota: RotaApiRest; params: Record<string, string> } | null {
  const partes = caminho.split('/').filter(Boolean);
  for (const rota of rotas) {
    if (rota.metodo !== metodo) continue;
    const modelo = rota.caminho.split('/').filter(Boolean);
    if (modelo.length !== partes.length) continue;
    const params: Record<string, string> = {};
    if (!modelo.every((m, i) => (m.startsWith(':') ? ((params[m.slice(1)] = decodeURIComponent(partes[i] as string)), true) : m === partes[i]))) {
      continue;
    }
    if (Object.keys(params).length > 0 && rotas.some((r) => r.metodo === metodo && r.caminho === caminho)) {
      continue;
    }
    return { rota, params };
  }
  return null;
}

export function criarExecutorRest(adaptador: AdaptadorRestTeste) {
  return async function chamar(
    tenantId: string,
    metodo: MetodoHttp,
    caminho: string,
    o: OpcoesChamadaRest = {},
  ): Promise<RespostaRestTeste> {
    const achada = resolverRota(adaptador.rotas, metodo, caminho);
    if (!achada) return { status: 404, corpo: { codigo: 'NAO_ENCONTRADO' } };

    const { rota, params } = achada;
    const escopos = o.escopos ?? ESCOPOS_PADRAO;
    const credencialId = o.credencialId ?? adaptador.credencialPadrao(tenantId);
    const cabecalhos = Object.fromEntries(Object.entries(o.cabecalhos ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const agora = adaptador.agora();

    try {
      return await adaptador.executarNaTransacao(tenantId, async (tx) => {
        if (rota.recurso && rota.acao) {
          const auth = autorizarAcessoApiRest({
            situacaoEmpresa: o.situacaoEmpresa ?? 'ativo',
            modulosLicenciados: await adaptador.resolverLicencas(tx, tenantId, o),
            escopos,
            recurso: rota.recurso,
            acao: rota.acao,
          });
          if (!auth.ok) {
            return {
              status: auth.status,
              corpo: {
                codigo: auth.codigo,
                mensagem: auth.codigo,
                ...('escopoRequerido' in auth ? { detalhes: { recurso: rota.recurso, escopo_requerido: auth.escopoRequerido } } : {}),
              },
            };
          }
        }

        const corpoParsed = rota.corpo ? rota.corpo.safeParse(o.corpo) : null;
        if (corpoParsed && !corpoParsed.success) {
          return { status: 400, corpo: { codigo: 'VALIDACAO', campos: corpoParsed.error.flatten().fieldErrors } };
        }
        const consultaParsed = rota.consulta ? rota.consulta.safeParse(o.consulta ?? {}) : null;
        if (consultaParsed && !consultaParsed.success) {
          return { status: 400, corpo: { codigo: 'VALIDACAO', campos: consultaParsed.error.flatten().fieldErrors } };
        }

        const efeitos = adaptador.montarEfeitos(tx, {
          tenantId,
          credencialId,
          agora,
          requestId: adaptador.requestId,
        });
        const ctx: ContextoApiRest = {
          credencial: { tenant_id: tenantId, credencial_id: credencialId, conector_id: adaptador.conectorId, escopos },
          tx,
          request_id: adaptador.requestId,
          agora,
          fuso: 'America/Manaus',
          ip_origem: '198.51.100.0/24',
          ...efeitos,
          enfileirar: async () => ({ id: crypto.randomUUID() }),
        };

        const entrada = {
          corpo: corpoParsed?.data,
          consulta: consultaParsed?.data,
          params,
          cabecalhos,
          arquivos: {},
          todosArquivos: {},
        };
        const chave = rota.idempotencia ? chaveDoPedido(cabecalhos, rota.idempotencia) : null;
        if (!chave) {
          const r = await rota.executar(ctx, entrada);
          return { status: r.status ?? 200, corpo: r.corpo, cabecalhos: r.cabecalhos };
        }
        const r = await executarIdempotente(
          adaptador.idempotencia,
          tx,
          { tenant_id: tenantId, chave, rota: `${rota.metodo} /v1${rota.caminho}`, hash_corpo: hashDoPedido(entrada), agora },
          () => rota.executar(ctx, entrada),
        );
        return { status: r.resposta.status ?? 200, corpo: r.resposta.corpo, cabecalhos: r.resposta.cabecalhos, repetida: r.repetida };
      });
    } catch (err) {
      if (err instanceof ErroApi) return { status: err.status, corpo: corpoErroApi(err) };
      throw err;
    }
  };
}

export function criarAmbienteRestMemoria(
  rotas: readonly RotaApiRest[],
  agora = new Date('2026-12-04T12:00:00.000Z'),
  tx: Transacao = { consultar: async () => [] },
) {
  const eventos: { nome: string; agregado_id: string; payload: Record<string, unknown> }[] = [];
  const auditoria: DadosAuditoria[] = [];
  const relogio = { agora };

  const executar = criarExecutorRest({
    rotas,
    idempotencia: new IdempotenciaMemoria(),
    conectorId: 'sim-rest-1',
    requestId: 'req-rest-teste',
    agora: () => relogio.agora,
    credencialPadrao: () => CREDENCIAL_MEMORIA,
    executarNaTransacao: (_tenantId, fn) => fn(tx),
    resolverLicencas: async (_tx, _tenantId, o) => o.modulosLicenciados ?? MODULOS_PADRAO,
    montarEfeitos: (_tx, info) => ({
      publicar: async (e) => {
        eventos.push(e);
        return {
          ...e,
          id: crypto.randomUUID(),
          tenant_id: info.tenantId,
          versao: 1,
          ocorrido_em: info.agora.toISOString(),
          ator: info.credencialId,
          request_id: info.requestId,
        } as EnvelopeEvento;
      },
      auditar: async (d) => void auditoria.push(d),
    }),
  });

  const chamar = (metodo: MetodoHttp, caminho: string, o?: OpcoesChamadaRest) => executar(TENANT_MEMORIA, metodo, caminho, o);
  return { chamar, eventos, auditoria, relogio };
}
