/**
 * Contratos do portal `/config` da API REST Central, webhooks e helpers de chave/assinatura (T-0168 Fase 3C,
 * ADR 0027 §§6, 7 e 9.2, RF-INF-06..11, RN-INF-15..25).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ChaveApiRest,
  EVENTOS_WEBHOOK_API_REST,
  EVENTOS_WEBHOOK_ASSINAVEIS,
  PREFIXO_CHAVE_API_REST,
  PREFIXO_SEGREDO_WEBHOOK,
  prefixoChaveApiRest,
  SegredoWebhookApiRest,
} from './api-v1';
import { assinarWebhookApiRest, verificarAssinaturaWebhookHmac } from './api-v1-hmac';
import { ACOES_PLATAFORMA, ASSUNTO_DA_ACAO_PLATAFORMA } from './plataforma-rotas';
import {
  CAMINHOS_API_REST_PLATAFORMA,
  ConfirmarInativacaoLoteApiRestResposta,
  ConsultarDlqWebhookApiRest,
  CriarCredencialApiRestEntrada,
  CriarWebhookApiRestEntrada,
  EditarCredencialApiRestEntrada,
  EditarWebhookApiRestEntrada,
  UrlWebhookApiRest,
} from './portal-api-rest';

describe('api-v1 + portal-api-rest (T-0168 Fase 3C, RN-INF-15..25)', () => {
  it('RN-INF-15 / RN-INF-21: ChaveApiRest aceita mk_live_ (51 chars) e legada (43 chars) e extrai prefixo de 8 chars', () => {
    const corpo43 = randomBytes(32).toString('base64url');
    const nova = `${PREFIXO_CHAVE_API_REST}${corpo43}`;
    expect(ChaveApiRest.safeParse(nova).success).toBe(true);
    expect(ChaveApiRest.safeParse(corpo43).success).toBe(true);
    expect(ChaveApiRest.safeParse('mk_test_' + corpo43).success).toBe(false);
    expect(ChaveApiRest.safeParse('curta').success).toBe(false);
    expect(prefixoChaveApiRest(nova)).toBe(corpo43.slice(0, 8));
    expect(prefixoChaveApiRest(corpo43)).toBe(corpo43.slice(0, 8));
  });

  it('RN-INF-23: SegredoWebhookApiRest exige prefixo whsec_ + 43 base64url e assinarWebhookApiRest valida janela dupla de 24 h', () => {
    const sNovo = `${PREFIXO_SEGREDO_WEBHOOK}${randomBytes(32).toString('base64url')}`;
    const sAntigo = `${PREFIXO_SEGREDO_WEBHOOK}${randomBytes(32).toString('base64url')}`;
    expect(SegredoWebhookApiRest.safeParse(sNovo).success).toBe(true);
    expect(SegredoWebhookApiRest.safeParse('sem-prefixo').success).toBe(false);

    const id = randomUUID();
    const ts = 1_796_300_000;
    const assinado = assinarWebhookApiRest({
      id,
      evento: 'pedido.pedido.faturado@v1',
      tenantCodigo: 'empresa-demo',
      ocorridoEm: '2026-12-04T12:00:00.000Z',
      dados: { pedido_id: randomUUID(), status: 'faturado' },
      segredo: sNovo,
      segredoAnterior: sAntigo,
      timestampS: ts,
    });

    expect(assinado.cabecalhos['x-macuxi-webhook-id']).toBe(id);
    expect(assinado.cabecalhos['x-macuxi-webhook-event']).toBe('pedido.pedido.faturado@v1');
    expect(assinado.cabecalhos['x-macuxi-webhook-timestamp']).toBe(String(ts));
    const sig = assinado.cabecalhos['x-macuxi-webhook-signature']!;
    expect(sig.split(',').filter((p) => p.startsWith('v1='))).toHaveLength(2);

    expect(
      verificarAssinaturaWebhookHmac({ assinaturaCabecalho: sig, segredos: sNovo, corpoUtf8: assinado.corpoUtf8, agoraS: ts + 30 }),
    ).toEqual({ ok: true, timestampS: ts });
    expect(
      verificarAssinaturaWebhookHmac({ assinaturaCabecalho: sig, segredos: sAntigo, corpoUtf8: assinado.corpoUtf8, agoraS: ts + 30 }),
    ).toEqual({ ok: true, timestampS: ts });
    expect(
      verificarAssinaturaWebhookHmac({ assinaturaCabecalho: sig, segredos: 'whsec_' + 'a'.repeat(43), corpoUtf8: assinado.corpoUtf8, agoraS: ts + 30 }),
    ).toMatchObject({ ok: false, motivo: 'assinatura_invalida' });
  });

  it('RN-INF-23: EVENTOS_WEBHOOK_ASSINAVEIS tem os 18 eventos de domínio (exclui plataforma.webhook.teste@v1 e cadastros.catalogo_no.alterado@v1)', () => {
    expect(EVENTOS_WEBHOOK_ASSINAVEIS).toHaveLength(18);
    expect(EVENTOS_WEBHOOK_API_REST).toHaveLength(19);
    expect(EVENTOS_WEBHOOK_ASSINAVEIS).toContain('pedido.pedido.retorno_operacional@v1');
    expect(EVENTOS_WEBHOOK_ASSINAVEIS).not.toContain('plataforma.webhook.teste@v1');
    expect(EVENTOS_WEBHOOK_ASSINAVEIS).not.toContain('cadastros.catalogo_no.alterado@v1');
    expect(EVENTOS_WEBHOOK_API_REST).toContain('plataforma.webhook.teste@v1');
  });

  it('UrlWebhookApiRest rejeita esquema inválido, userinfo, espaços e caracteres de controle', () => {
    expect(UrlWebhookApiRest.safeParse('https://parceiro.exemplo.com/webhooks/erp').success).toBe(true);
    expect(UrlWebhookApiRest.safeParse('http://parceiro.exemplo.com:8080/hook').success).toBe(true);
    expect(UrlWebhookApiRest.safeParse('ftp://parceiro.exemplo.com/hook').success).toBe(false);
    expect(UrlWebhookApiRest.safeParse('https://user:pass@parceiro.exemplo.com/hook').success).toBe(false);
    expect(UrlWebhookApiRest.safeParse('https://parceiro.exemplo.com/hook com espaco').success).toBe(false);
    expect(UrlWebhookApiRest.safeParse('https://parceiro.exemplo.com/hook\r\nx').success).toBe(false);
    expect(UrlWebhookApiRest.safeParse('https://parceiro.exemplo.com/ho\u0000ok').success).toBe(false);
  });

  it('contratos de entrada de credencial, webhook, DLQ e confirmação de lote validam estritamente', () => {
    expect(
      CriarCredencialApiRestEntrada.parse({
        conector_id: 'erp-conector-01',
        nome: 'Integração FDV Principal',
        escopos: ['produtos:ler', 'pedidos:escrever', 'pedidos:webhook'],
      }),
    ).toMatchObject({ conector_id: 'erp-conector-01', escopos: ['produtos:ler', 'pedidos:escrever', 'pedidos:webhook'] });

    expect(CriarCredencialApiRestEntrada.safeParse({ conector_id: 'c1', nome: 'A', escopos: [] }).success).toBe(false);
    expect(EditarCredencialApiRestEntrada.safeParse({}).success).toBe(false);
    expect(EditarCredencialApiRestEntrada.safeParse({ nome: 'Novo nome' }).success).toBe(true);

    const credId = randomUUID();
    const criado = CriarWebhookApiRestEntrada.parse({
      credencial_id: credId,
      url: 'https://hooks.exemplo.com/erp',
      eventos: ['pedido.pedido.faturado@v1', 'pedido.pedido.faturado@v1'],
    });
    expect(criado.eventos).toEqual(['pedido.pedido.faturado@v1']);
    expect(
      CriarWebhookApiRestEntrada.safeParse({
        credencial_id: credId,
        url: 'https://hooks.exemplo.com/erp',
        eventos: ['plataforma.webhook.teste@v1'],
      }).success,
    ).toBe(false);

    expect(
      EditarWebhookApiRestEntrada.safeParse({
        url: 'https://hooks.exemplo.com/erp-v2',
        eventos: ['faturamento.nota.autorizada@v1'],
        ativo: true,
      }).success,
    ).toBe(true);

    expect(ConsultarDlqWebhookApiRest.parse({ limite: '25' })).toEqual({ limite: 25 });
    expect(ConsultarDlqWebhookApiRest.safeParse({ limite: '201' }).success).toBe(false);

    expect(
      ConfirmarInativacaoLoteApiRestResposta.safeParse({
        lote_id: randomUUID(),
        conector_id: 'conector-1',
        entidade: 'produto',
        estado: 'aguardando_confirmacao',
        confirmado_em: '2026-12-04T12:00:00.000Z',
        inativacao_resumo: { situacao: 'confirmada', confirmacao_requerida: false },
      }).success,
    ).toBe(true);
    expect(
      ConfirmarInativacaoLoteApiRestResposta.safeParse({
        lote_id: randomUUID(),
        conector_id: 'conector-1',
        entidade: 'produto',
        estado: 'estado_inexistente',
        confirmado_em: '2026-12-04T12:00:00.000Z',
        inativacao_resumo: {},
      }).success,
    ).toBe(false);
  });

  it('portal-api-rest.ts e api-v1.ts (e toda a árvore de imports não-type) não importam nenhum módulo node:* (seguro para apps/web)', () => {
    const visitados = new Set<string>();
    const fila = ['./portal-api-rest.ts', './api-v1.ts'];
    const importRegex = /^import\s+(?!type\b)[\s\S]*?\s+from\s+['"]([^'"]+)['"];?/gm;

    while (fila.length > 0) {
      const atual = fila.pop()!;
      if (visitados.has(atual)) continue;
      visitados.add(atual);
      const conteudo = readFileSync(new URL(atual, import.meta.url), 'utf8');
      for (const m of conteudo.matchAll(importRegex)) {
        const destino = m[1]!;
        expect(destino, `${atual} importa ${destino}`).not.toMatch(/^node:/);
        if (destino.startsWith('./')) {
          fila.push(destino.endsWith('.ts') ? destino : `${destino}.ts`);
        }
      }
    }
    expect(visitados.has('./portal-api-rest.ts')).toBe(true);
    expect(visitados.has('./api-v1.ts')).toBe(true);
  });

  it('todas as 12 ações da API REST no /config estão em ACOES_PLATAFORMA sob assunto integracao e os caminhos não colidem com FDV legado', () => {
    const acoes = [
      ['plataforma.api.integracao.ver', 'ver'],
      ['plataforma.api.credencial.criar', 'editar'],
      ['plataforma.api.credencial.editar', 'editar'],
      ['plataforma.api.credencial.rotacionar', 'editar'],
      ['plataforma.api.credencial.revogar', 'inativar'],
      ['plataforma.api.credencial.copiar', 'editar'],
      ['plataforma.api.webhook.criar', 'editar'],
      ['plataforma.api.webhook.editar', 'editar'],
      ['plataforma.api.webhook.rotacionar_segredo', 'editar'],
      ['plataforma.api.webhook.testar', 'editar'],
      ['plataforma.api.webhook.dlq_reprocessar', 'editar'],
      ['plataforma.api.lote.confirmar_inativacao', 'editar'],
    ] as const;

    for (const [acao, verbo] of acoes) {
      expect(ACOES_PLATAFORMA).toContain(acao);
      expect(ASSUNTO_DA_ACAO_PLATAFORMA[acao]).toEqual({ assunto: 'integracao', verbo });
    }
    for (const caminho of Object.values(CAMINHOS_API_REST_PLATAFORMA)) {
      expect(caminho.startsWith('/empresas/:id/integracoes/')).toBe(true);
      expect(caminho).not.toContain('integracao-fdv');
    }
  });
});
