/**
 * Executores e rotinas montados no worker (T-0029). Desenho, ligações e adaptadores pendentes: `docs/desenho/T-0002.md`
 * (§2, "Integração de plataforma da F1", item "Worker").
 * - Rotina diária do alerta do A1 (RF-CORE-04, T-0035): adaptadores SQL do core.
 * - Exportação LGPD (RF-CORE-06, T-0040): registro SQL do core e um exportador por módulo (core e cadastros, T-0037;
 *   pedido, T-0016).
 *   O armazenamento vem do SDK.
 * - Carga inicial do cadastros (C-4, desenho T-0009 §4; ligada na T-0042): o consumidor de
 *   `integracao-fdv.carga_inicial.solicitada@1` enfileira um trabalho por entidade e o executor republica página a página.
 * - Agendas por tenant (contrato C-9, T-0009 §6.1; T-0016): `montarAgendas`: conector (`MACUXIERP_FDV_ENVIO`), pedidos e
 *   pré-cadastro de cliente (`MACUXIERP_FDV_RECEBIMENTO`); interruptor, ver envio-fdv.ts.
 * - Consumidores do `integracao-fdv` (T-0016): `integracao-fdv.publicar-cadastros` (espelho do que vai ao Hub, com a
 *   licença PG) e `integracao-fdv.retorno-pedido` (grava o retorno do status do pedido para a agenda de retorno).
 * - Pedidos do FDV (T-0016): as peças (recebedor, resolvedor, alerta) em pedidos-fdv.ts.
 * - Faturamento (T-0045 lote A, T-0021): consumidor de `pedido.pedido.aprovado@1` sempre; trabalhos da SEFAZ (só o simulador) e rotinas
 *   só com a `MACUXIERP_CHAVE_A1` (faturamento.ts). As notas autorizadas e canceladas chegam ao pedido (#194) e ao estoque (#192).
 * - Purga da memória do simulador: purga-simulador.ts (T-0045 §9).
 * - Expurgo diário do pré-cadastro recusado (T-0059, RN-INF-06): expurgo-pre-cadastro.ts.
 */
import { criarConsumidorCargaInicial, criarConsumidorCnpjEmpresa, criarConsumidorEmpresaAlterada, criarConsumidorEstoqueNota, criarExecutorCargaInicial, criarExecutorEntradaLote, criarExecutorExpurgoEntrada, entradaSql, exportadorCadastros, repositoriosSql } from '@macuxierp/cadastros/api';
import {
  criarConsumidorEmpresaDaFilial,
  criarPortaHierarquia,
  destinoAvisosSql,
  exportadorCore,
  fonteCertificadosSql,
  fonteTenantsSql,
  registroExportacoesSql,
  RepositorioCoreSql,
} from '@macuxierp/core/api';
import type { PortaHierarquia } from '@macuxierp/core/contracts';
import {
  criarAgendaConector,
  criarAgendasClientesFdv,
  criarAgendasPedidosFdv,
  criarConsumidorPublicarCadastros,
  criarConsumidorRetornoPedido,
} from '@macuxierp/integracao-fdv/api';
import {
  PADRAO_ID_AGENDA,
  PADRAO_TIPO_TRABALHO,
  type AgendaModulo,
  type Armazenamento,
  type Banco,
  type CatalogoArquivos,
  type ConsumidorEvento,
  type ExecutorTrabalho,
  type FilaDeTrabalhos,
  type FonteLicencas,
  type FonteTodosTenants,
  type Outbox,
  type Relogio,
} from '@macuxierp/platform-sdk';
import { consumidoresDoPedido, exportadorPedido } from '@macuxierp/pedido/api';
import { AuditoriaPg, FilaDeTrabalhosPg, LicencasPg, OutboxPg, TodosTenantsPg } from '@macuxierp/platform-sdk/pg';
import { naTransacao, noTenantCorrente } from '@macuxierp/platform-sdk/transacao-corrente';
import type { Logger } from 'pino';
import { criarRotinaAlertaA1 } from './alerta-a1';
import type { EstadoEnvioFdv } from './envio-fdv';
import { criarExecutorExportacao, type ExportadorModulo } from './exportacao-lgpd';
import { criarRotinaCompletarPrazoMedio } from './completar-prazo-medio';
import { criarRotinaExpurgoPreCadastro } from './expurgo-pre-cadastro';
import { consumidoresFaturamento, type MontagemFaturamentoWorker } from './faturamento';
import { criarAlertaMonitor, type MontagemPedidosFdv } from './pedidos-fdv';
import { criarRotinaPurgaSimulador } from './purga-simulador';
import type { AlertarWorker } from './portas';
import type { RotinaDiaria, RotinaPeriodica } from './rotinas';
import { criarRotinaExpurgoEntrada } from './expurgo-entrada';
import { criarConsumidorEnfileiradorWebhooks, criarRotinaDespachanteWebhooks, criarRotinaExpurgoPayloadWebhook } from './webhooks-api-rest';

export class RegistroExecutoresInvalido extends Error {
  override readonly name = 'RegistroExecutoresInvalido';
}

export function registrarExecutores(executores: readonly ExecutorTrabalho[]): readonly ExecutorTrabalho[] {
  const tipos = new Set<string>();
  for (const e of executores) {
    if (!PADRAO_TIPO_TRABALHO.test(e.tipo)) throw new RegistroExecutoresInvalido(`tipo de trabalho "${e.tipo}" fora de <modulo>.<tarefa>`);
    if (tipos.has(e.tipo)) throw new RegistroExecutoresInvalido(`dois executores para "${e.tipo}"`);
    tipos.add(e.tipo);
  }
  return Object.freeze([...executores]);
}

/** Id `<modulo>.<agenda>` do próprio módulo (`PADRAO_ID_AGENDA` do C-9) e sem duplicidade. */
export function registrarAgendas(agendas: readonly AgendaModulo[]): readonly AgendaModulo[] {
  const ids = new Set<string>();
  for (const a of agendas) {
    if (!PADRAO_ID_AGENDA.test(a.id) || !a.id.startsWith(`${a.modulo}.`)) {
      throw new RegistroExecutoresInvalido(`agenda "${a.id}" fora de <modulo>.<agenda> do módulo ${a.modulo}`);
    }
    if (ids.has(a.id)) throw new RegistroExecutoresInvalido(`duas agendas "${a.id}"`);
    ids.add(a.id);
  }
  return Object.freeze([...agendas]);
}

/** Um por módulo que guarda dado do tenant; cada módulo acrescenta o seu quando tiver o adaptador. */
export const EXPORTADORES: readonly ExportadorModulo[] = Object.freeze([exportadorCore, exportadorCadastros, exportadorPedido]);

export interface DependenciasModulosWorker {
  banco: Banco;
  log: Logger;
  armazenamento: Armazenamento;
  catalogo: CatalogoArquivos;
  agora: () => Date;
  /** Padrão: `plataforma.trabalho` (PG), na transação do tenant. */
  fila?: FilaDeTrabalhos;
  /** Padrão: `plataforma.evento` (PG), na transação do tenant. */
  outbox?: Outbox;
  /** `montarFaturamentoWorker` (faturamento.ts); ausente = worker sem a chave do A1, sem os trabalhos da SEFAZ. */
  faturamento?: MontagemFaturamentoWorker;
}

/**
 * O executor roda com a transação do trabalho como corrente (ADR 0025 §5): as portas sem `tx` (a `PortaHierarquia` do core)
 * gravam nela, com autor `sistema` e o id do trabalho como `request_id`. Nenhum ouvinte do core roda aqui (a projeção do
 * vendedor é só da apps/api): o `garantirVendedorSemAcesso` não chama ouvintes (RN-CORE-46).
 */
export function naTransacaoDoTrabalho(e: ExecutorTrabalho, o: { outbox: Outbox; agora: () => Date }): ExecutorTrabalho {
  return {
    ...e,
    executar: (trabalho, tx) =>
      naTransacao({ tx, tenant_id: trabalho.tenant_id, ator: 'sistema', request_id: trabalho.id, agora: o.agora(), outbox: o.outbox }, () => e.executar(trabalho, tx)),
  };
}

/** `PortaHierarquia` do core na transação corrente do trabalho (ADR 0025 §5.3): o vendedor da integração vira usuário sem acesso. */
export function hierarquiaDoWorker(): PortaHierarquia {
  return criarPortaHierarquia({ repo: new RepositorioCoreSql(), noTenant: noTenantCorrente });
}

/** Executores da fila de trabalhos, com os adaptadores reais. */
export function montarExecutores(d: DependenciasModulosWorker): readonly ExecutorTrabalho[] {
  const outbox = d.outbox ?? new OutboxPg();
  return registrarExecutores([
    criarExecutorExportacao({ registro: registroExportacoesSql, exportadores: EXPORTADORES, armazenamento: d.armazenamento, catalogo: d.catalogo, agora: d.agora }),
    criarExecutorCargaInicial({ repositorios: repositoriosSql, fila: d.fila ?? new FilaDeTrabalhosPg(), outbox: d.outbox ?? new OutboxPg(), agora: d.agora }),
    // Lote da /entrada/v1 (T-0057, C3): aplica o delta do conector do cliente nos cadastros.
    // RN-CORE-46 (ADR 0025 §5.3): o vendedor novo vira `plataforma.usuario` sem acesso, com o mesmo UUID, na transação do trabalho.
    naTransacaoDoTrabalho(
      criarExecutorEntradaLote({ repositorios: repositoriosSql, entrada: entradaSql, outbox, auditoria: new AuditoriaPg(), fila: d.fila ?? new FilaDeTrabalhosPg(), agora: d.agora, hierarquia: hierarquiaDoWorker() }),
      { outbox, agora: d.agora },
    ),
    // Expurgo de 24 h do corpo do lote da entrada (T-0057, LGPD; cadastros #775), agendado de hora em hora pelo montarPeriodicas.
    criarExecutorExpurgoEntrada({ entrada: entradaSql, agora: d.agora }),
    ...(d.faturamento?.executores ?? []),
  ]);
}

export interface DependenciasConsumidoresWorker {
  log: Logger;
  relogio: Relogio;
  /** Padrão: `plataforma.trabalho` (PG), na transação do tenant. */
  fila?: FilaDeTrabalhos;
  /** Padrão: `plataforma.tenant_modulo` (PG). */
  licencas?: FonteLicencas;
  /** Padrão: `plataforma.evento` (PG), na transação do evento consumido. */
  outbox?: Outbox;
}

/**
 * Consumidores da outbox, com os adaptadores reais (o despachante já roda cada um na transação do tenant do evento):
 * carga inicial do cadastros, espelho do `integracao-fdv` (`publicar-cadastros`) e retorno do pedido. O consumidor do
 * retorno entra mesmo com o recebimento desligado: só grava a fila local (`retorno_enviado`) e nunca chama o Hub; sem
 * `pedido_recebido` do conector, ele só loga e ignora. O alerta do monitor (`criarAlertaMonitor`, T-0011) vai junto: o
 * retorno descartado sem chave do produto aparece no monitor.
 * Notas do faturamento (`nota.autorizada@1`, `nota.cancelada@1`): o pedido soma a nota e publica o `faturado@1` (#194, com o
 * mesmo alerta do monitor nas recusas) e o cadastros baixa ou devolve o estoque (#192, só produção ou `conta_como_real`).
 * Empresa e filial padrão (RN-CORE-14/16): a empresa nasce da filial (`filial.alterada@1`) e a troca de CNPJ da empresa
 * (`cnpj_alterado@1`) chega à filial.
 */
export function montarConsumidores(d: DependenciasConsumidoresWorker): readonly ConsumidorEvento[] {
  const outbox = d.outbox ?? new OutboxPg();
  const alertar = criarAlertaMonitor(d.log);
  return Object.freeze([
    criarConsumidorCargaInicial({ fila: d.fila ?? new FilaDeTrabalhosPg() }),
    criarConsumidorPublicarCadastros({ licencas: d.licencas ?? new LicencasPg(), agora: () => d.relogio.agora() }),
    criarConsumidorRetornoPedido({ log: d.log, relogio: d.relogio, alertar }),
    ...consumidoresFaturamento(),
    ...consumidoresDoPedido({ outbox, relogio: d.relogio, log: d.log, alertar }),
    criarConsumidorEstoqueNota({
      repositorios: repositoriosSql,
      outbox,
      agora: () => d.relogio.agora(),
      registrar: (msg) => d.log.warn({ modulo: 'cadastros', consumidor: 'cadastros.estoque-nota' }, msg),
    }),
    // T-0100 (RN-CORE-14): a core.empresa nasce da primeira filial padrão viva (cadastros.filial.alterada@1)
    criarConsumidorEmpresaDaFilial({ outbox, auditoria: new AuditoriaPg(), agora: () => d.relogio.agora() }),
    // v0.3.24 (RN-CORE-16): core.empresa.cnpj_alterado@1 leva o CNPJ novo à filial padrão. Sem laço: o filial.alterada@1
    // que sai daqui só cria a empresa quando ela não existe e nunca emite cnpj_alterado (cnpj-empresa.db.test.ts).
    criarConsumidorCnpjEmpresa({
      repositorios: repositoriosSql,
      outbox,
      auditoria: new AuditoriaPg(),
      agora: () => d.relogio.agora(),
      log: { warn: (o, msg) => d.log.warn({ ...o, modulo: 'cadastros', consumidor: 'cadastros.cnpj-empresa' }, msg) },
    }),
    // T-0113 [A] (RN-CORE-14): core.empresa.alterada@1 propaga razão social e IE para a filial padrão viva (idempotente).
    criarConsumidorEmpresaAlterada({
      repositorios: repositoriosSql,
      outbox,
      auditoria: new AuditoriaPg(),
      agora: () => d.relogio.agora(),
      log: { warn: (o, msg) => d.log.warn({ ...o, modulo: 'cadastros', consumidor: 'cadastros.empresa-alterada' }, msg) },
    }),
    // T-0168 Fase 3C (ADR 0027 §7.3, RN-INF-23): enfileira eventos públicos de domínio para assinaturas ativas de webhook.
    criarConsumidorEnfileiradorWebhooks({ agora: () => d.relogio.agora() }),
  ]);
}

/**
 * Rotinas diárias, com os adaptadores reais (`todosTenants`: padrão `TodosTenantsPg` do SDK). `completarPrazoMedio`:
 * interruptor da T-0108 (padrão ligada).
 */
export function montarRotinas(d: Pick<DependenciasModulosWorker, 'banco' | 'log' | 'faturamento'> & { todosTenants?: FonteTodosTenants; completarPrazoMedio?: boolean }): readonly RotinaDiaria[] {
  return Object.freeze([
    criarRotinaAlertaA1({ banco: d.banco, tenants: fonteTenantsSql, certificados: fonteCertificadosSql, avisos: destinoAvisosSql, log: d.log }),
    ...(d.faturamento?.rotinas ?? []),
    criarRotinaPurgaSimulador({ banco: d.banco, tenants: d.todosTenants ?? new TodosTenantsPg(), log: d.log }),
    criarRotinaExpurgoPreCadastro({ banco: d.banco, log: d.log }),
    ...(d.completarPrazoMedio === false ? [] : [criarRotinaCompletarPrazoMedio({ banco: d.banco, log: d.log })]),
    // T-0168 Fase 3C (ADR 0027 §9.1, LGPD): zera payload de entregas de webhook com mais de 7 dias.
    criarRotinaExpurgoPayloadWebhook({ banco: d.banco, log: d.log }),
  ]);
}

/**
 * Rotinas periódicas: varredura do faturamento, agendamento de hora em hora do expurgo de 24 h do corpo do lote da
 * `/entrada/v1` (T-0057, LGPD) e despachante HMAC-SHA256 de webhooks da API REST Central (T-0168 Fase 3C, ADR 0027 §7.3).
 */
export function montarPeriodicas(
  d: Pick<DependenciasModulosWorker, 'faturamento'> &
    Partial<Pick<DependenciasModulosWorker, 'banco' | 'log' | 'fila'>> & {
      chaveIntegracao?: Buffer | null;
      alertar?: AlertarWorker;
    },
): readonly RotinaPeriodica[] {
  return Object.freeze([
    ...(d.faturamento?.periodicas ?? []),
    ...(d.banco && d.log
      ? [criarRotinaExpurgoEntrada({ banco: d.banco, log: d.log, fila: d.fila ?? new FilaDeTrabalhosPg(), licencas: new LicencasPg(), tenantsAtivos: (tx) => fonteTenantsSql.ativos(tx) })]
      : []),
    ...(d.banco && d.log && d.chaveIntegracao
      ? [criarRotinaDespachanteWebhooks({ banco: d.banco, chaveIntegracao: d.chaveIntegracao, log: d.log, ...(d.alertar ? { alertar: d.alertar } : {}) })]
      : []),
  ]);
}

export interface DependenciasAgendasWorker {
  log: Logger;
  relogio: Relogio;
  /** As peças do `montarPedidosFdv`. */
  pedidosFdv: MontagemPedidosFdv;
  /** `MACUXIERP_FDV_ENVIO`: interruptor, ver envio-fdv.ts. */
  envio: EstadoEnvioFdv;
  /** Padrão: `plataforma.evento` (PG); a agenda do conector grava `lote.enviado@1`/`lote.falhou@1` na transação do lote. */
  outbox?: Outbox;
}

/**
 * Agendas por tenant (T-0009 §6.1), todas do `integracao-fdv`: o conector só com o envio ligado e a busca e o retorno de
 * pedidos e do pré-cadastro de cliente (T-0059 §5) só com o recebimento ligado (interruptor, ver envio-fdv.ts). A outbox vai pela fábrica
 * (`criarAgendaConector({ outbox })`).
 */
export function montarAgendas(d: DependenciasAgendasWorker): readonly AgendaModulo[] {
  const { recebedor, resolvedor, alertar, recebimento, clientes } = d.pedidosFdv;
  return registrarAgendas([
    ...(d.envio === 'ligado' ? [criarAgendaConector({ outbox: d.outbox ?? new OutboxPg() })] : []),
    ...(recebimento === 'ligado'
      ? [
          ...criarAgendasPedidosFdv({ recebedor, resolvedor, alertar, log: d.log, relogio: d.relogio }),
          ...criarAgendasClientesFdv({ ...clientes, alertar, log: d.log, relogio: d.relogio }),
        ]
      : []),
  ]);
}
