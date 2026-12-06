/**
 * T-0113 [A] (RN-CORE-14): `core.empresa.alterada@1` propaga Razão Social e Inscrição Estadual da empresa
 * (`core.empresa`) para a filial padrão viva (`cadastros.filial`) do tenant e publica `cadastros.filial.alterada@1`
 * na outbox para sincronização com o FDV/webhooks.
 * - Idempotente: só grava e publica quando `razao_social` ou `ie` realmente mudam em relação à filial padrão.
 * - Sem filial padrão viva: registra `warn` apenas com `tenant_id` (sem dados pessoais).
 */
import { EVENTO_EMPRESA, EventoEmpresaAlterada } from '@macuxierp/core/contracts';
import { auditar, type ConsumidorEvento, type DestinoAuditoria, type Outbox, type Transacao } from '@macuxierp/platform-sdk';
import { eventoFilial, gravarProntoNaOutbox } from './eventos';
import type { Repositorios } from './portas';

export interface DependenciasConsumidorEmpresaAlterada {
  repositorios(tx: Transacao): Repositorios;
  outbox: Outbox;
  auditoria: DestinoAuditoria;
  agora?: () => Date;
  log?: { warn: (o: Record<string, unknown>, msg: string) => void };
}

export function criarConsumidorEmpresaAlterada(d: DependenciasConsumidorEmpresaAlterada): ConsumidorEvento {
  return {
    id: 'cadastros.empresa-alterada',
    eventos: [EVENTO_EMPRESA],
    async tratar(evento, tx) {
      const lido = EventoEmpresaAlterada.safeParse(evento.payload);
      if (!lido.success) {
        d.log?.warn({ tenant_id: evento.tenant_id, motivo: 'payload_invalido' }, 'cadastros.empresa-alterada: payload inválido ignorado');
        return;
      }
      const tenant = evento.tenant_id;
      const r = d.repositorios(tx);
      const filial = await r.filiais.padrao();
      if (!filial || filial.inativo) {
        d.log?.warn({ tenant_id: tenant }, 'cadastros.empresa-alterada: tenant sem filial padrão, razão social e IE não propagadas');
        return;
      }
      const mudancas: { razao_social?: string; ie?: string | null } = {};
      const campos: string[] = [];
      if (filial.razao_social !== lido.data.razao_social) {
        mudancas.razao_social = lido.data.razao_social;
        campos.push('razao_social');
      }
      const ieNova = lido.data.ie ?? null;
      if ((filial.ie ?? null) !== ieNova) {
        mudancas.ie = ieNova;
        campos.push('ie');
      }
      if (campos.length === 0) return;

      const gravada = await r.filiais.atualizar(filial.id, mudancas);
      if (!gravada) return;
      const agora = (d.agora ?? (() => new Date()))();
      await auditar(
        d.auditoria,
        tx,
        { tenant_id: tenant, usuario_id: null, request_id: evento.request_id },
        {
          acao: 'filial.atualizar',
          entidade: 'filial',
          entidade_id: gravada.id,
          depois: { origem: 'alteracao_empresa', campos },
        },
        agora,
      );
      const ev = await eventoFilial(r, gravada);
      await gravarProntoNaOutbox(d.outbox, tx, evento, ev, agora);
    },
  };
}
