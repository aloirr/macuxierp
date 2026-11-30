/** Confirmação da própria senha e "Copiar chave" (ADR 0024, T-0143, RN-CORE-42). */
import { describe, expect, it } from 'vitest';
import {
  ACAO_AUDITORIA_SENHA_RECUSADA,
  acaoValidaSenhaRecusada,
  CABECALHOS_CONFIRMAR_SENHA,
  ConfirmarSenhaEntrada,
  erroSenhaNaoConfere,
  LIMITE_CONFIRMAR_SENHA,
  MENSAGEM_SENHA_NAO_CONFERE,
  MOTIVOS_SENHA_RECUSADA,
  parametrosSenhaRecusada,
  separarSenhaDoCorpo,
  type SenhaRecusada,
} from './confirmar-senha';
import { ChaveIntegracaoCopiada, erroChaveSemCopia, MENSAGEM_TROQUE_PARA_COPIAR, RN_COPIAR_CHAVE } from './copiar-chave';
import { ErroApi } from './erros';
import { ACOES_PLATAFORMA } from './plataforma-rotas';
import { SENHA_MAXIMA } from './senha';

const SENHA = 'Senha-de-teste-1!';

describe('separarSenhaDoCorpo (RN-CORE-42: a senha vai só no corpo e nunca chega ao executar)', () => {
  it('devolve a senha e o corpo sem ela, sem alterar o objeto recebido', () => {
    const corpo = { conector_id: 'erp-1', senha: SENHA };
    const r = separarSenhaDoCorpo(corpo);
    expect(r).toEqual({ senha: SENHA, corpo: { conector_id: 'erp-1' } });
    expect(corpo).toEqual({ conector_id: 'erp-1', senha: SENHA });
    expect(separarSenhaDoCorpo({ senha: SENHA }).corpo).toEqual({});
  });

  it('corpo ausente, não objeto, senha ausente, vazia, não texto ou longa demais: 400 VALIDACAO em campos.senha, sem ecoar o valor', () => {
    const longa = 'x'.repeat(SENHA_MAXIMA + 1);
    const invalidos: unknown[] = [undefined, null, 'texto', [SENHA], {}, { senha: '' }, { senha: 123 }, { senha: longa }];
    for (const c of invalidos) {
      let erro: unknown;
      try {
        separarSenhaDoCorpo(c);
      } catch (e) {
        erro = e;
      }
      expect(erro, JSON.stringify(c)).toBeInstanceOf(ErroApi);
      const e = erro as ErroApi;
      expect([e.status, e.codigo, e.campos]).toEqual([400, 'VALIDACAO', { senha: MENSAGEM_SENHA_NAO_CONFERE }]);
      expect(JSON.stringify(e)).not.toContain(longa);
    }
  });

  it('o contrato da tela é só { senha } com a regra de senha informada (1 a SENHA_MAXIMA)', () => {
    expect(ConfirmarSenhaEntrada.safeParse({ senha: SENHA }).success).toBe(true);
    expect(ConfirmarSenhaEntrada.safeParse({ senha: '' }).success).toBe(false);
    expect(erroSenhaNaoConfere().status).toBe(400);
  });
});

describe('limites e cabeçalhos (ADR 0024 §3)', () => {
  it('5 tentativas por superadmin a cada 15 min; resposta sempre no-store', () => {
    expect(LIMITE_CONFIRMAR_SENHA).toEqual({ maximo: 5, janela_s: 900 });
    expect(Object.isFrozen(LIMITE_CONFIRMAR_SENHA)).toBe(true);
    expect(CABECALHOS_CONFIRMAR_SENHA).toEqual({ 'cache-control': 'no-store' });
  });
});

describe('copiar chave (RN-CORE-42)', () => {
  it('chave criada antes da regra: 422 RN-CORE-42 com "Troque uma vez para poder copiar depois."', () => {
    const e = erroChaveSemCopia();
    expect([e.status, e.codigo, e.message]).toEqual([422, RN_COPIAR_CHAVE, MENSAGEM_TROQUE_PARA_COPIAR]);
    expect(RN_COPIAR_CHAVE).toBe('RN-CORE-42');
    expect(MENSAGEM_TROQUE_PARA_COPIAR).toBe('Troque uma vez para poder copiar depois.');
  });

  it('a resposta é só { chave }, sem campo a mais', () => {
    expect(ChaveIntegracaoCopiada.parse({ chave: 'abc' })).toEqual({ chave: 'abc' });
    expect(ChaveIntegracaoCopiada.safeParse({ chave: 'abc', prefixo: 'abc' }).success).toBe(false);
    expect(ChaveIntegracaoCopiada.safeParse({ chave: '' }).success).toBe(false);
  });
});

describe('confirmação recusada na auditoria (0105, ADR 0024 §3, adendo)', () => {
  it('motivos senha e limite, e a ação gravada é a da 0105', () => {
    expect(MOTIVOS_SENHA_RECUSADA).toEqual(['senha', 'limite']);
    expect(ACAO_AUDITORIA_SENHA_RECUSADA).toBe('plataforma.superadmin.confirmar_senha_recusada');
  });

  it('parâmetros: motivo senha e motivo limite, só [motivo, acao, request_id], e a senha nunca entra', () => {
    for (const motivo of MOTIVOS_SENHA_RECUSADA) {
      const comSenha = { motivo, acao: 'plataforma.cadastros.entrada', request_id: 'req-1', senha: SENHA, senha_hash: '$argon2id$x' };
      const recusa: SenhaRecusada = comSenha;
      const p = parametrosSenhaRecusada(recusa);
      expect(p).toEqual([motivo, 'plataforma.cadastros.entrada', 'req-1']);
      expect(JSON.stringify(p)).not.toContain(SENHA);
      expect(JSON.stringify(p)).not.toContain('argon2');
    }
  });

  it('toda ação de rota de plataforma cabe no formato do p_acao da 0105 (senão o banco devolve 23514)', () => {
    for (const a of ACOES_PLATAFORMA) expect(acaoValidaSenhaRecusada(a), a).toBe(true);
    for (const a of ['plataforma', 'Plataforma.x', 'a..b', 'a.b.', '1a.b', `a.${'b'.repeat(99)}`]) expect(acaoValidaSenhaRecusada(a), a).toBe(false);
  });
});
