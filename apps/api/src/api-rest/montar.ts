/**
 * Plugin da API REST Central (`/v1/...`, T-0168 Fase 1D, ADR 0027 §§1–9):
 * - Serve `GET /v1/openapi.json` da memória (`Cache-Control: public, max-age=300`, `ETag` SHA-256);
 * - Monta cada `RotaApiRest` declarada pelos módulos (Fases 2 e 3) garantindo em toda requisição:
 *   1. Autenticação de máquina (`Bearer` + `X-Macuxi-Conector-Id`, `RN-INF-15`, sem JWT de sessão);
 *   2. Transação com RLS (`banco.comTenant(credencial.tenant_id)`);
 *   3. Ordem estrita `RN-INF-16`/`RN-INF-19`: empresa ativa → licença do módulo → ação permitida → escopo;
 *   4. Atualização leve de `ultimo_uso_em` (throttle 60 s + `SKIP LOCKED`);
 *   5. Validação Zod de corpo/consulta e idempotência HTTP via `plataforma.idempotencia` (`RN-INF-17`);
 *   6. Contexto com outbox, auditoria, enfileiramento, fuso do tenant e IP truncado (`/24` ou `/48`, `RN-INF-21`).
 */
import {
  auditar,
  criarEvento,
  eventoDoModulo,
  fusoDaRota,
  METADADOS_RECURSOS_REST,
  PREFIXO_API_REST,
  TAMANHO_MAXIMO_ARQUIVO,
  temFuso,
  transacaoComPrazo,
  truncarIpEntrada,
  type Banco,
  type ContextoApiRest,
  type DestinoAuditoria,
  type FilaDeTrabalhos,
  type FonteLicencas,
  type ModuloId,
  type Outbox,
  type Relogio,
  type RepositorioIdempotencia,
  type RotaApiRest,
} from '@macuxierp/platform-sdk';
import { naTransacao } from '@macuxierp/platform-sdk/transacao-corrente';
import type { FastifyInstance } from 'fastify';
import type { RepositorioAuth } from '../auth/portas';
import { enfileirarDoModulo, entradaDaChamada, responder } from '../execucao-rota';
import { ipDoCliente } from '../plataforma/ip-cliente';
import type { AutenticadorApiRest } from './autenticacao';
import { autorizarRequisicaoApiRest, executarComIdempotenciaRest } from './autorizacao';
import { montarOpenApiRest } from './openapi';

/** Prefixos sob `/v1` reservados ao BKO, autenticação, portal `/config`, saúde, legado `/v1/entrada` e OpenAPI (ADR 0027 §1). */
const PREFIXOS_RESERVADOS_V1 = [
  '/saude',
  '/openapi.json',
  '/auth',
  '/plataforma',
  '/entrada',
  '/core',
  '/cadastros',
  '/pedido',
  '/faturamento',
  '/fiscal',
  '/integracao-fdv',
] as const;

export interface DependenciasApiRest {
  readonly rotas: readonly RotaApiRest[];
  readonly autenticador: AutenticadorApiRest;
  /** Versão publicada no `info.version` do OpenAPI 3.1 (padrão `'1.0.0'`). */
  readonly versaoOpenApi?: string;
  /** URL base publicada em `servers[0].url` do OpenAPI 3.1 (padrão produção). */
  readonly servidorOpenApiUrl?: string;
}

export interface InfraestruturaApiRest {
  readonly banco: Banco;
  readonly licencas: FonteLicencas;
  readonly outbox: Outbox;
  readonly auditoria: DestinoAuditoria;
  readonly trabalhos: FilaDeTrabalhos;
  readonly idempotencia?: RepositorioIdempotencia;
  readonly relogio: Relogio;
  readonly segredoBff: string | null;
  readonly repoAuth: Pick<RepositorioAuth, 'tenantPorId'>;
  readonly cronometro?: () => number;
}

function validarCaminhoRest(rota: RotaApiRest): void {
  if (!rota.caminho.startsWith('/')) {
    throw new Error(`API REST: caminho inválido "${rota.caminho}" (deve começar com "/")`);
  }
  for (const reservado of PREFIXOS_RESERVADOS_V1) {
    if (rota.caminho === reservado || rota.caminho.startsWith(`${reservado}/`)) {
      throw new Error(`API REST: caminho "${rota.caminho}" colide com o prefixo reservado "${reservado}"`);
    }
  }
}

function validarEscopoDeclaradoRest(rota: RotaApiRest): void {
  if (Boolean(rota.recurso) !== Boolean(rota.acao)) {
    throw new Error(
      `API REST: rota ${rota.metodo} ${rota.caminho} deve declarar "recurso" e "acao" juntos (ou nenhum dos dois)`,
    );
  }
}

function moduloDaRotaRest(rota: RotaApiRest): ModuloId {
  if (rota.recurso) return METADADOS_RECURSOS_REST[rota.recurso].modulo;
  if (rota.modulo) return rota.modulo;
  throw new Error(`API REST: rota ${rota.metodo} ${rota.caminho} precisa declarar "recurso" ou "modulo"`);
}

function ehRotaDeItem(caminho: string): boolean {
  return /\/:[^/]+$/.test(caminho);
}

export function montarApiRest(app: FastifyInstance, apiRest: DependenciasApiRest, d: InfraestruturaApiRest): void {
  montarOpenApiRest(app, {
    ...(apiRest.versaoOpenApi ? { versaoApi: apiRest.versaoOpenApi } : {}),
    ...(apiRest.servidorOpenApiUrl ? { servidorUrl: apiRest.servidorOpenApiUrl } : {}),
  });

  const cronometro = d.cronometro ?? (() => performance.now());
  const registradas = new Set<string>();

  for (const rota of apiRest.rotas) {
    validarCaminhoRest(rota);
    validarEscopoDeclaradoRest(rota);
    const modulo = moduloDaRotaRest(rota);
    if (rota.idempotencia && !d.idempotencia) {
      throw new Error(`API REST: ${rota.metodo} ${rota.caminho} declara idempotencia sem RepositorioIdempotencia na API`);
    }
    const urlCompleta = `${PREFIXO_API_REST}${rota.caminho}`;
    const rotaIdempotencia = `${rota.metodo} ${urlCompleta}`;
    if (registradas.has(rotaIdempotencia)) {
      throw new Error(`API REST: rota duplicada "${rotaIdempotencia}"`);
    }
    registradas.add(rotaIdempotencia);
    const rotaDeItem = ehRotaDeItem(rota.caminho);

    app.route({
      method: rota.metodo,
      url: urlCompleta,
      bodyLimit: rota.limiteCorpoBytes ?? TAMANHO_MAXIMO_ARQUIVO,
      config: { apiRest: true },
      handler: async (req, reply) => {
        const inicio = cronometro();
        req.log = reply.log = req.log.child({
          modulo,
          api_rest: true,
          ...(rota.recurso ? { recurso: rota.recurso } : {}),
        });
        const agora = d.relogio.agora();
        const ip = ipDoCliente(req, d.segredoBff);
        const credencial = await apiRest.autenticador.autenticar(req.headers, ip, agora.getTime());
        req.log = reply.log = req.log.child({
          tenant_id: credencial.tenant_id,
          credencial_id: credencial.credencial_id,
        });

        const resultado = await d.banco.comTenant(credencial.tenant_id, async (txTenant) => {
          const tx =
            rota.tempoMaximoMs === undefined
              ? txTenant
              : transacaoComPrazo(
                  txTenant,
                  { restanteMs: rota.tempoMaximoMs - (cronometro() - inicio), limiteRotaMs: rota.tempoMaximoMs },
                  cronometro,
                );

          const tenant = await d.repoAuth.tenantPorId(tx, credencial.tenant_id);
          const lidoLicencas = temFuso(d.licencas)
            ? await d.licencas.lerComFuso(tx, credencial.tenant_id)
            : { licencas: await d.licencas.ler(tx, credencial.tenant_id), fuso: tenant?.fuso ?? null };

          autorizarRequisicaoApiRest({
            situacaoEmpresa: tenant?.situacao,
            licencas: lidoLicencas.licencas,
            agora,
            credencial,
            modulo,
            ...(rota.recurso ? { recurso: rota.recurso } : {}),
            ...(rota.acao ? { acao: rota.acao } : {}),
            rotaDeItem,
          });

          const fuso = fusoDaRota({ fuso: lidoLicencas.fuso ?? tenant?.fuso ?? undefined });
          const entrada = entradaDaChamada(req, rota);
          const ctx: ContextoApiRest = {
            credencial,
            tx,
            request_id: req.id,
            agora,
            fuso,
            ip_origem: truncarIpEntrada(ip),
            publicar: async (e) => {
              if (!eventoDoModulo(modulo, e.nome)) {
                throw new Error(`${modulo} publicando evento de outro módulo: ${e.nome}`);
              }
              const { versao: _ignorada, ...dados } = e;
              const evento = criarEvento(
                { ...dados, tenant_id: credencial.tenant_id, ator: credencial.credencial_id, request_id: req.id },
                agora,
              );
              return { ...evento, versao: await d.outbox.gravar(tx, evento) };
            },
            auditar: async (dados) => {
              await auditar(
                d.auditoria,
                tx,
                { tenant_id: credencial.tenant_id, usuario_id: credencial.credencial_id, request_id: req.id },
                dados,
                agora,
              );
            },
            enfileirar: enfileirarDoModulo(modulo, d.trabalhos, tx, credencial.tenant_id),
          };

          const corrente = {
            tx,
            tenant_id: credencial.tenant_id,
            ator: credencial.credencial_id,
            request_id: req.id,
            agora,
            outbox: d.outbox,
          };
          const executar = () => naTransacao(corrente, () => rota.executar(ctx, entrada));

          const saida = rota.idempotencia
            ? await executarComIdempotenciaRest(
                d.idempotencia!,
                tx,
                {
                  tenantId: credencial.tenant_id,
                  rota: rotaIdempotencia,
                  modo: rota.idempotencia,
                  chamada: entrada,
                  agora,
                },
                executar,
              )
            : { resposta: await executar(), repetida: false };

          const usoRegistrado = await apiRest.autenticador.registrarUso(tx, credencial, agora);
          return { ...saida, usoRegistrado };
        });

        if (resultado.usoRegistrado) {
          apiRest.autenticador.confirmarUso(credencial, agora);
        }

        return responder(reply, resultado.resposta, resultado.repetida);
      },
    });
  }
}
