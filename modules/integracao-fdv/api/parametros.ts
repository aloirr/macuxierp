/**
 * Parâmetros do módulo por seção (ADR 0026; desenho T-0152, seções 3.1 e 3.2): `GET|PUT /v1/integracao-fdv/parametros/integracao` e `/fiscal`,
 * montados com `definirParametros` do SDK (perfil `integracao-fdv.parametro.gerir`, só administrador; tenant e licença do módulo pela API,
 * RN-CORE-02). Guarda só no schema do módulo:
 * - `limite_registros_lote` e `cadastros_enviados`: as colunas da credencial ativa (`entidades_habilitadas`, 0015), as mesmas que o superadmin
 *   edita no portal (`portal_configurar`); aqui, com a mesma validação (RN-INF-02), a mesma carga inicial das que ligam e a mesma antecipação;
 * - `frequencia_busca_s` e `envia_st_ipi`: `integracao_fdv.parametro` (0100), chave `<seção>.<campo>`; sem linha vale o padrão do contrato.
 * Quem consome lê na hora do uso (worker e API), sem cache entre pedidos e sem evento. Sem credencial do Hub o PUT da Integração dá 422
 * `INTEGRACAO_NAO_CONFIGURADA`. Sem dado pessoal em nada daqui.
 */
import {
  ErroApi,
  PADRAO_RN,
  definirParametros,
  erros,
  type ContextoRota,
  type RotaModulo,
  type Transacao,
} from '@macuxierp/platform-sdk';
import {
  CHAVE_ENVIA_ST_IPI,
  CHAVE_FREQUENCIA_BUSCA_PEDIDOS,
  CODIGO_INTEGRACAO_NAO_CONFIGURADA,
  ENTIDADES_HUB_F2,
  EVENTOS,
  EVENTO_CARGA_INICIAL,
  MENSAGEM_INTEGRACAO_NAO_CONFIGURADA,
  ParametrosFiscalIntegracao,
  ParametrosIntegracao,
  SECAO_PARAMETROS_FISCAL,
  SECAO_PARAMETROS_INTEGRACAO,
} from '../contracts';
import { decidirGravarIntegracao, enviaStIpiDoParametro, entidadesParaCargaInicial, frequenciaBuscaPedidosS, validarParametrosIntegracao } from '../domain';
import { anteciparEntidades } from './conector-comum';
import { lerCredencialResumo } from './monitor';

const ACAO = 'integracao-fdv.parametro.gerir' as const;

/** Valor gravado da chave (jsonb já interpretado) ou `undefined` sem linha viva. Só colunas nomeadas, sempre com o tenant. */
export async function lerParametroGravado(tx: Transacao, tenantId: string, chave: string): Promise<unknown> {
  const [l] = await tx.consultar<{ valor: unknown }>(
    `SELECT valor FROM integracao_fdv.parametro WHERE tenant_id = $1 AND chave = $2 AND deleted_at IS NULL`,
    [tenantId, chave],
  );
  return l?.valor;
}

/** Uma linha viva por (tenant, chave): grava ou troca o valor. */
export async function gravarParametro(tx: Transacao, tenantId: string, chave: string, valor: unknown): Promise<void> {
  await tx.consultar(
    `INSERT INTO integracao_fdv.parametro (tenant_id, chave, valor) VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (tenant_id, chave) WHERE deleted_at IS NULL DO UPDATE SET valor = EXCLUDED.valor, updated_at = now()`,
    [tenantId, chave, JSON.stringify(valor)],
  );
}

/** RN-FIS-05: o retorno ao FDV leva ST e IPI? Lido na hora do retorno (padrão: não). */
export async function lerEnviaStIpi(tx: Transacao, tenantId: string): Promise<boolean> {
  return enviaStIpiDoParametro(await lerParametroGravado(tx, tenantId, CHAVE_ENVIA_ST_IPI));
}

/** Frequência de busca de pedidos do FDV, em segundos: lida a cada reagendamento da busca (padrão: 60). */
export async function lerFrequenciaBuscaPedidosS(tx: Transacao, tenantId: string): Promise<number> {
  return frequenciaBuscaPedidosS(await lerParametroGravado(tx, tenantId, CHAVE_FREQUENCIA_BUSCA_PEDIDOS));
}

/** Credencial ativa ou 422 `INTEGRACAO_NAO_CONFIGURADA` (a decisão é do `domain`). */
function exigirCredencial<T>(credencial: T | null): T {
  if (!decidirGravarIntegracao({ credencial: credencial !== null }).ok || credencial === null) {
    throw new ErroApi(422, CODIGO_INTEGRACAO_NAO_CONFIGURADA, MENSAGEM_INTEGRACAO_NAO_CONFIGURADA);
  }
  return credencial;
}

const entidadesDaF2 = new Set<string>(ENTIDADES_HUB_F2);

/** Valores gravados da seção Integração. O campo sem valor (ou com valor fora do contrato) fica de fora e vale o padrão. */
async function lerIntegracao(c: ContextoRota): Promise<Record<string, unknown>> {
  const tenant = c.sessao.tenant_id;
  const gravados: Record<string, unknown> = {};
  const credencial = await lerCredencialResumo(c.tx, tenant);
  if (credencial) {
    gravados.limite_registros_lote = credencial.limite_registros_lote;
    gravados.cadastros_enviados = credencial.entidades_habilitadas.filter((e) => entidadesDaF2.has(e));
  }
  const frequencia = await lerParametroGravado(c.tx, tenant, CHAVE_FREQUENCIA_BUSCA_PEDIDOS);
  if (frequencia !== undefined && frequenciaBuscaPedidosS(frequencia) === frequencia) gravados.frequencia_busca_s = frequencia;
  return gravados;
}

export function criarRotasParametros(): RotaModulo[] {
  const integracao = definirParametros({
    secao: SECAO_PARAMETROS_INTEGRACAO,
    esquema: ParametrosIntegracao,
    acao: ACAO,
    ler: lerIntegracao,
    async validar(c, novos) {
      exigirCredencial(await lerCredencialResumo(c.tx, c.sessao.tenant_id));
      const violacoes = validarParametrosIntegracao(novos); // a API revalida o que o Zod já barrou
      const primeira = violacoes[0];
      if (!primeira) return;
      const campos = Object.fromEntries(violacoes.map((v) => [v.campo, v.mensagem]));
      throw PADRAO_RN.test(primeira.rn) ? erros.regra(primeira.rn, primeira.mensagem, campos) : erros.validacao(campos);
    },
    async gravar(c, mudados) {
      const tenant = c.sessao.tenant_id;
      if (mudados.limite_registros_lote !== undefined || mudados.cadastros_enviados !== undefined) {
        // Credencial travada: a lista de antes, a carga inicial e a antecipação saem do que está gravado agora, não do que a tela leu.
        const credencial = exigirCredencial(await lerCredencialResumo(c.tx, tenant, { bloquear: true }));
        const limite = mudados.limite_registros_lote ?? credencial.limite_registros_lote;
        const entidades = mudados.cadastros_enviados ?? credencial.entidades_habilitadas;
        await c.tx.consultar(
          `UPDATE integracao_fdv.credencial SET entidades_habilitadas = $3::text[]::integracao_fdv.entidade_hub[], limite_registros_lote = $4
            WHERE tenant_id = $1 AND id = $2`,
          [tenant, credencial.id, entidades, limite],
        );
        // Ligar um cadastro pede a carga inicial dele (RN-INF-02, emenda da ADR 0013) e antecipa o primeiro envio, como no portal.
        const ligadas = entidadesParaCargaInicial(credencial.entidades_habilitadas, entidades);
        if (ligadas) {
          await c.publicar({ nome: EVENTO_CARGA_INICIAL, agregado_id: credencial.id, payload: EVENTOS[EVENTO_CARGA_INICIAL].parse({ entidades: ligadas }) });
        }
        await anteciparEntidades(c.tx, tenant, entidades.filter((e) => !credencial.entidades_habilitadas.includes(e)), c.agora);
      }
      if (mudados.frequencia_busca_s !== undefined) await gravarParametro(c.tx, tenant, CHAVE_FREQUENCIA_BUSCA_PEDIDOS, mudados.frequencia_busca_s);
    },
  });

  const fiscal = definirParametros({
    secao: SECAO_PARAMETROS_FISCAL,
    esquema: ParametrosFiscalIntegracao,
    acao: ACAO,
    async ler(c) {
      const gravado = await lerParametroGravado(c.tx, c.sessao.tenant_id, CHAVE_ENVIA_ST_IPI);
      return typeof gravado === 'boolean' ? { envia_st_ipi: gravado } : {};
    },
    async gravar(c, mudados) {
      if (mudados.envia_st_ipi !== undefined) await gravarParametro(c.tx, c.sessao.tenant_id, CHAVE_ENVIA_ST_IPI, mudados.envia_st_ipi);
    },
  });

  return [...integracao, ...fiscal];
}
