/**
 * Testes unitários puros do domínio REST `/v1/pre-cadastros` (T-0168 Fase 3D, ADR 0027 §§2–7).
 * Cobre RN-CAD-01 (CPF, CNPJ numérico e alfanumérico 2026), RN-CAD-02 (IE), RN-CAD-03 (UF/CEP),
 * RN-INF-06 (expurgo LGPD), RN-INF-18 (exclusão lógica), RN-INF-20 (datas UTC), RN-INF-21 (sem PII em erro)
 * e máquina de estados do PATCH.
 */
import { describe, expect, it } from 'vitest';
import {
  CorpoAtualizarPreCadastroRest,
  CorpoCriarPreCadastroRest,
  PreCadastroRest,
  QueryPreCadastrosRest,
} from '../contracts';
import {
  paraPreCadastroRest,
  planejarAtualizacaoPreCadastroRest,
  prepararPreCadastroRest,
  situacoesDoFiltroStatus,
  statusRestDaSituacao,
  type LinhaPreCadastroRest,
} from './pre-cadastro-rest';

const TENANT = '0193c9a4-7b2e-7000-8000-000000000001';
const AGORA = new Date('2026-12-04T12:00:00.000Z');
const UUID_FIXO = '0193c9a4-7b2e-7000-8000-000000000099';
const CNPJ_VALIDO = '12.345.678/0001-95';
const CPF_VALIDO = '529.982.247-25';
const CNPJ_ALFA_VALIDO = '12.ABC.345/01DE-35';

const linhaBase = (extra: Partial<LinhaPreCadastroRest> = {}): LinhaPreCadastroRest => ({
  id: '0193c9a4-7b2e-7000-8000-000000000010',
  external_id: 'PRE-001',
  cliente_uuid: '0193c9a4-7b2e-7000-8000-000000000011',
  revisao: 1,
  hash: 'a'.repeat(64),
  codigo_fdv: '00042',
  razao_social: 'AUTOPEÇAS NORTE LTDA',
  documento_mascarado: '12.345.678/****-**',
  vendedor_external_id: 'V-01',
  situacao: 'recebido',
  motivo: null,
  erros: null,
  cliente_id: null,
  recebido_em: new Date('2026-12-04T11:00:00.000Z'),
  decidido_em: null,
  payload_expurgado_em: null,
  created_at: new Date('2026-12-04T11:00:00.000Z'),
  updated_at: new Date('2026-12-04T11:05:00.000Z'),
  deleted_at: null,
  ...extra,
});

describe('domínio REST /v1/pre-cadastros (T-0168 Fase 3D)', () => {
  it('mapeia situacao interna <-> status REST e filtros de consulta (ADR 0027 §2.2)', () => {
    expect(statusRestDaSituacao('recebido')).toBe('pendente');
    expect(statusRestDaSituacao('reenviado')).toBe('pendente');
    expect(statusRestDaSituacao('aceito')).toBe('vinculado');
    expect(statusRestDaSituacao('recusado')).toBe('recusado');

    expect(situacoesDoFiltroStatus('pendente')).toEqual(['recebido', 'reenviado']);
    expect(situacoesDoFiltroStatus('recebido')).toEqual(['recebido']);
    expect(situacoesDoFiltroStatus('reenviado')).toEqual(['reenviado']);
    expect(situacoesDoFiltroStatus('aprovado')).toEqual(['aceito']);
    expect(situacoesDoFiltroStatus('vinculado')).toEqual(['aceito']);
    expect(situacoesDoFiltroStatus('aceito')).toEqual(['aceito']);
    expect(situacoesDoFiltroStatus('recusado')).toEqual(['recusado']);
    expect(situacoesDoFiltroStatus('rejeitado')).toEqual(['recusado']);
    expect(situacoesDoFiltroStatus('rejeitado_erp')).toEqual(['recusado']);
  });

  it('RN-CAD-01 / RN-INF-21: prepara pré-cadastro válido (CPF, CNPJ numérico e alfanumérico) com máscara e hash determinístico', () => {
    const corpoCnpj = CorpoCriarPreCadastroRest.parse({
      external_id: 'ECOM-001',
      razao_social: '  Auto Peças Amazônia LTDA  ',
      documento: CNPJ_VALIDO,
      uf: 'am',
      cep: '69000-000',
      email: 'contato@autopecas.test',
      telefone: '92999990000',
      vendedor_external_id: 'V-10',
    });
    const r1 = prepararPreCadastroRest(corpoCnpj, { tenantId: TENANT, agora: AGORA, gerarUuid: () => UUID_FIXO });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(r1.external_id).toBe('ECOM-001');
    expect(r1.razao_social).toBe('Auto Peças Amazônia LTDA');
    expect(r1.documento_mascarado).toBe('12.345.678/****-**');
    expect(r1.payload.uf).toBe('AM');
    expect(r1.payload.cep).toBe('69000000');

    // Reenvio com relógio diferente mantém o mesmo hash (idempotência natural)
    const r2 = prepararPreCadastroRest(corpoCnpj, {
      tenantId: TENANT,
      agora: new Date('2026-12-04T13:30:00.000Z'),
      gerarUuid: () => UUID_FIXO,
    });
    expect(r2.ok).toBe(true);
    if (r2.ok) {
      expect(r2.hash).toBe(r1.hash);
      expect(r2.cliente_uuid).toBe(r1.cliente_uuid);
    }

    // CPF válido
    const rCpf = prepararPreCadastroRest(
      CorpoCriarPreCadastroRest.parse({ razao_social: 'Oficina do João', documento: CPF_VALIDO }),
      { tenantId: TENANT, agora: AGORA, gerarUuid: () => UUID_FIXO },
    );
    expect(rCpf.ok).toBe(true);
    if (rCpf.ok) {
      expect(rCpf.documento_mascarado).toBe('***.982.247-**');
      expect(rCpf.cliente_uuid).toBe(UUID_FIXO);
      expect(rCpf.external_id).toBeNull();
    }

    // CNPJ alfanumérico 2026 válido
    const rAlfa = prepararPreCadastroRest(
      CorpoCriarPreCadastroRest.parse({
        external_id: '550e8400-e29b-41d4-a716-446655440000',
        razao_social: 'Distribuidora Alfa LTDA',
        documento: CNPJ_ALFA_VALIDO,
      }),
      { tenantId: TENANT, agora: AGORA, gerarUuid: () => UUID_FIXO },
    );
    expect(rAlfa.ok).toBe(true);
    if (rAlfa.ok) {
      expect(rAlfa.cliente_uuid).toBe('550e8400-e29b-41d4-a716-446655440000');
      expect(rAlfa.documento_mascarado).toBe('12.ABC.345/****-**');
    }

    // Reenvio (revisao > 1) com cliente_uuid sem external_id não deriva external_id para evitar colisão com a revisão 1
    const cliUuid = '550e8400-e29b-41d4-a716-446655440099';
    const rRev1 = prepararPreCadastroRest(
      CorpoCriarPreCadastroRest.parse({ cliente_uuid: cliUuid, razao_social: 'Oficina Rev 1', documento: CNPJ_VALIDO }),
      { tenantId: TENANT, agora: AGORA, gerarUuid: () => UUID_FIXO },
    );
    expect(rRev1.ok).toBe(true);
    if (rRev1.ok) {
      expect(rRev1.external_id).toBe(cliUuid);
      expect(rRev1.revisao).toBe(1);
    }
    const rRev2 = prepararPreCadastroRest(
      CorpoCriarPreCadastroRest.parse({ cliente_uuid: cliUuid, revisao: 2, razao_social: 'Oficina Rev 2', documento: CNPJ_VALIDO }),
      { tenantId: TENANT, agora: AGORA, gerarUuid: () => UUID_FIXO },
    );
    expect(rRev2.ok).toBe(true);
    if (rRev2.ok) {
      expect(rRev2.external_id).toBeNull();
      expect(rRev2.cliente_uuid).toBe(cliUuid);
      expect(rRev2.revisao).toBe(2);
    }
  });

  it('RN-CAD-01 / RN-CAD-02 / RN-CAD-03 / RN-INF-21: recusa documento, UF, CEP, IE e e-mail inválidos sem ecoar PII', () => {
    const docInvalido = '12.345.678/0001-00';
    const rDoc = prepararPreCadastroRest(
      CorpoCriarPreCadastroRest.parse({ razao_social: 'Teste', documento: docInvalido }),
      { tenantId: TENANT, agora: AGORA, gerarUuid: () => UUID_FIXO },
    );
    expect(rDoc).toMatchObject({ ok: false, status: 422, codigo: 'RN-CAD-01', campos: { documento: expect.any(String) } });
    expect(JSON.stringify(rDoc)).not.toContain(docInvalido);
    expect(JSON.stringify(rDoc)).not.toContain('12345678000100');

    const rUf = prepararPreCadastroRest(
      CorpoCriarPreCadastroRest.parse({ razao_social: 'Teste', documento: CNPJ_VALIDO, uf: 'XX' }),
      { tenantId: TENANT, agora: AGORA, gerarUuid: () => UUID_FIXO },
    );
    expect(rUf).toMatchObject({ ok: false, status: 422, codigo: 'RN-CAD-03', campos: { uf: expect.any(String) } });

    const rCep = prepararPreCadastroRest(
      CorpoCriarPreCadastroRest.parse({ razao_social: 'Teste', documento: CNPJ_VALIDO, cep: '6900' }),
      { tenantId: TENANT, agora: AGORA, gerarUuid: () => UUID_FIXO },
    );
    expect(rCep).toMatchObject({ ok: false, status: 422, codigo: 'RN-CAD-03', campos: { cep: expect.any(String) } });

    const rIe = prepararPreCadastroRest(
      CorpoCriarPreCadastroRest.parse({
        razao_social: 'Teste',
        documento: CNPJ_VALIDO,
        uf: 'AM',
        inscricao_estadual: '123456780',
      }),
      { tenantId: TENANT, agora: AGORA, gerarUuid: () => UUID_FIXO },
    );
    expect(rIe).toMatchObject({ ok: false, status: 422, codigo: 'RN-CAD-02', campos: { inscricao_estadual: expect.any(String) } });

    const rEmail = prepararPreCadastroRest(
      CorpoCriarPreCadastroRest.parse({ razao_social: 'Teste', documento: CNPJ_VALIDO, email: 'invalido-sem-arroba' }),
      { tenantId: TENANT, agora: AGORA, gerarUuid: () => UUID_FIXO },
    );
    expect(rEmail).toMatchObject({ ok: false, status: 400, codigo: 'VALIDACAO', campos: { email: expect.any(String) } });
  });

  it('RN-INF-06 / RN-INF-18: planeja transições do PATCH e bloqueia alterações inválidas de estado', () => {
    const cliA = '0193c9a4-7b2e-7000-8000-000000000111';
    const cliB = '0193c9a4-7b2e-7000-8000-000000000222';

    // Aprovação de pendente limpa payload e define aceito + cliente_id
    const planoAprovar = planejarAtualizacaoPreCadastroRest(
      linhaBase(),
      CorpoAtualizarPreCadastroRest.parse({ status: 'aprovado', cliente_id: cliA }),
      AGORA,
    );
    expect(planoAprovar).toMatchObject({
      ok: true,
      decidiu: true,
      limparPayload: true,
      situacao: 'aceito',
      cliente_id: cliA,
      motivo: null,
      erros: null,
    });

    // Reaprovação idempotente com mesmo cliente_id
    const planoIdem = planejarAtualizacaoPreCadastroRest(
      linhaBase({ situacao: 'aceito', cliente_id: cliA, decidido_em: AGORA }),
      CorpoAtualizarPreCadastroRest.parse({ status: 'vinculado', cliente_id: cliA }),
      AGORA,
    );
    expect(planoIdem).toMatchObject({ ok: true, decidiu: false, limparPayload: false });

    // Aceito vinculado a outro cliente -> 409 CONFLITO
    const planoOutroCli = planejarAtualizacaoPreCadastroRest(
      linhaBase({ situacao: 'aceito', cliente_id: cliA, decidido_em: AGORA }),
      CorpoAtualizarPreCadastroRest.parse({ status: 'vinculado', cliente_id: cliB }),
      AGORA,
    );
    expect(planoOutroCli).toMatchObject({ ok: false, status: 409, codigo: 'CONFLITO' });

    // Aceito -> recusado -> 409 CONFLITO
    const planoRegressao = planejarAtualizacaoPreCadastroRest(
      linhaBase({ situacao: 'aceito', cliente_id: cliA, decidido_em: AGORA }),
      CorpoAtualizarPreCadastroRest.parse({ status: 'recusado', motivo: 'Tentativa tardia' }),
      AGORA,
    );
    expect(planoRegressao).toMatchObject({ ok: false, status: 409, codigo: 'CONFLITO' });

    // Recusa com motivo_codigo preserva payload (limparPayload = false) e monta erro sintético
    const planoRecusa = planejarAtualizacaoPreCadastroRest(
      linhaBase(),
      CorpoAtualizarPreCadastroRest.parse({ status: 'rejeitado', motivo: 'Vendedor inativo', motivo_codigo: 'vendedor_fdv_inativo' }),
      AGORA,
    );
    expect(planoRecusa).toMatchObject({
      ok: true,
      decidiu: true,
      limparPayload: false,
      situacao: 'recusado',
      motivo: 'Vendedor inativo',
      erros: [{ campo: 'geral', codigo: 'vendedor_fdv_inativo', mensagem: 'Vendedor inativo' }],
    });

    // Recusa repetida com o mesmo motivo e os mesmos erros é idempotente (decidiu: false)
    const planoRecusaIdem = planejarAtualizacaoPreCadastroRest(
      linhaBase({
        situacao: 'recusado',
        motivo: 'Vendedor inativo',
        erros: [{ campo: 'geral', codigo: 'vendedor_fdv_inativo', mensagem: 'Vendedor inativo' }],
        decidido_em: AGORA,
      }),
      CorpoAtualizarPreCadastroRest.parse({ status: 'recusado', motivo: 'Vendedor inativo', motivo_codigo: 'vendedor_fdv_inativo' }),
      AGORA,
    );
    expect(planoRecusaIdem).toMatchObject({ ok: true, decidiu: false, limparPayload: false });
    expect(planoRecusaIdem.ok && planoRecusaIdem.situacao).toBeUndefined();

    // Recusa com motivo diferente registra nova decisão (decidiu: true)
    const planoRecusaAlterada = planejarAtualizacaoPreCadastroRest(
      linhaBase({
        situacao: 'recusado',
        motivo: 'Vendedor inativo',
        erros: [{ campo: 'geral', codigo: 'vendedor_fdv_inativo', mensagem: 'Vendedor inativo' }],
        decidido_em: AGORA,
      }),
      CorpoAtualizarPreCadastroRest.parse({ status: 'recusado', motivo: 'Documento divergente' }),
      AGORA,
    );
    expect(planoRecusaAlterada).toMatchObject({ ok: true, decidiu: true, situacao: 'recusado', motivo: 'Documento divergente' });

    // Inativado ou expurgado -> 409 CONFLITO
    expect(
      planejarAtualizacaoPreCadastroRest(
        linhaBase({ deleted_at: AGORA }),
        CorpoAtualizarPreCadastroRest.parse({ vendedor_external_id: 'V-02' }),
        AGORA,
      ),
    ).toMatchObject({ ok: false, status: 409, codigo: 'CONFLITO' });

    expect(
      planejarAtualizacaoPreCadastroRest(
        linhaBase({ situacao: 'recusado', motivo: 'Antigo', payload_expurgado_em: AGORA, razao_social: null, documento_mascarado: null }),
        CorpoAtualizarPreCadastroRest.parse({ vendedor_external_id: 'V-02' }),
        AGORA,
      ),
    ).toMatchObject({ ok: false, status: 409, codigo: 'CONFLITO' });
  });

  it('RN-INF-06 / RN-INF-18 / RN-INF-20: projeta DTO REST seguro (mascarado, expurgado e inativo)', () => {
    const ativo = paraPreCadastroRest(linhaBase());
    expect(PreCadastroRest.parse(ativo)).toMatchObject({
      ativo: true,
      status: 'pendente',
      situacao: 'recebido',
      cliente_id: null,
      cliente_external_id: null,
      documento_mascarado: '12.345.678/****-**',
      expurgado: false,
      deleted_at: null,
    });

    const aprovadoComExternalId = paraPreCadastroRest(
      linhaBase({
        situacao: 'aceito',
        cliente_id: UUID_FIXO,
        cliente_external_id: '  CLI-2B-PRE-01  ',
        decidido_em: AGORA,
      }),
    );
    expect(PreCadastroRest.parse(aprovadoComExternalId)).toMatchObject({
      status: 'vinculado',
      situacao: 'aceito',
      cliente_id: UUID_FIXO,
      cliente_external_id: 'CLI-2B-PRE-01',
    });

    const aprovadoEspacos = paraPreCadastroRest(
      linhaBase({
        situacao: 'aceito',
        cliente_id: UUID_FIXO,
        cliente_external_id: '   ',
        decidido_em: AGORA,
      }),
    );
    expect(PreCadastroRest.parse(aprovadoEspacos)).toMatchObject({
      status: 'vinculado',
      cliente_id: UUID_FIXO,
      cliente_external_id: null,
    });

    const expurgado = paraPreCadastroRest(
      linhaBase({
        situacao: 'recusado',
        motivo: 'Inscrição estadual inválida',
        erros: [{ campo: 'inscricao_estadual', codigo: 'ie_invalida', mensagem: 'IE inválida' }],
        razao_social: null,
        documento_mascarado: null,
        payload_expurgado_em: AGORA,
        deleted_at: AGORA,
      }),
    );
    expect(PreCadastroRest.parse(expurgado)).toMatchObject({
      ativo: false,
      expurgado: true,
      razao_social: '—',
      documento_mascarado: null,
      status: 'recusado',
      cliente_id: null,
      cliente_external_id: null,
      motivo_codigo: 'ie_invalida',
      deleted_at: AGORA.toISOString(),
    });
  });

  it('contratos Zod rejeitam combinações inválidas no PATCH e query', () => {
    expect(CorpoAtualizarPreCadastroRest.safeParse({}).success).toBe(false);
    expect(CorpoAtualizarPreCadastroRest.safeParse({ status: 'aprovado' }).success).toBe(false);
    expect(CorpoAtualizarPreCadastroRest.safeParse({ status: 'recusado' }).success).toBe(false);
    expect(CorpoAtualizarPreCadastroRest.safeParse({ cliente_id: UUID_FIXO }).success).toBe(false);
    expect(QueryPreCadastrosRest.safeParse({ status: 'inexistente' }).success).toBe(false);
    expect(QueryPreCadastrosRest.safeParse({ status: 'pendente', limite: '50', incluir_inativos: 'true' }).success).toBe(true);
  });
});
