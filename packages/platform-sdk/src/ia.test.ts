import { describe, expect, it } from 'vitest';
import {
  CATALOGO_PROVEDORES_IA,
  chaveIaDoAmbiente,
  cifrarCampo,
  decifrarCampo,
  DefinirAtivoProvedorIaEntrada,
  derivarSubchave,
  ErroCifra,
  FINALIDADE_IA_PROVEDOR_CHAVE_API,
  HOSTS_OFICIAIS_IA,
  mascararChaveIa,
  montarAadProvedorIa,
  PROVEDORES_IA,
  SalvarProvedorIaEntrada,
} from './index';

describe('contratos e cofre HKDF do Assistente IA (paridade ADR 0090)', () => {
  it('lista exatamente os 3 provedores oficiais e seus hosts HTTPS na allowlist', () => {
    expect(PROVEDORES_IA).toEqual(['claude', 'chatgpt', 'gemini']);
    expect(CATALOGO_PROVEDORES_IA.map((p) => p.codigo)).toEqual(['claude', 'chatgpt', 'gemini']);
    expect(HOSTS_OFICIAIS_IA).toEqual({
      claude: 'api.anthropic.com',
      chatgpt: 'api.openai.com',
      gemini: 'generativelanguage.googleapis.com',
    });
    const gemini = CATALOGO_PROVEDORES_IA.find((p) => p.codigo === 'gemini')!;
    expect(gemini.modelosOficiais).toEqual(['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-argon', 'gemini-2.5-flash-lite']);
    expect(gemini.modeloPadraoSugerido).toBe('gemini-3.5-flash-lite');
    expect(gemini.modeloComplexoSugerido).toBe('gemini-3.8-flash');
  });

  it('mascara chave exibindo apenas prefixo e sufixo, nunca o miolo do segredo', () => {
    const segredo = 'sk-ant-api03-SUPERSECRETO-9988';
    const masc = mascararChaveIa(segredo);
    expect(masc).toBe('sk-ant...9988');
    expect(masc).not.toContain('SUPERSECRETO');
  });

  it('cifra e decifra chave de API com subchave HKDF dedicada e AAD por provedor+id', () => {
    const mestraHex = 'ab'.repeat(32);
    const mestra = chaveIaDoAmbiente({ MACUXIERP_CHAVE_IA: mestraHex });
    expect(mestra).not.toBeNull();
    const sub = derivarSubchave(mestra!, FINALIDADE_IA_PROVEDOR_CHAVE_API);
    const aad = montarAadProvedorIa('claude', '11111111-1111-4111-8111-111111111111');
    const cifrado = cifrarCampo({ chave: sub, tenantId: aad, claro: 'sk-ant-teste-123456' });
    expect(decifrarCampo({ chave: sub, tenantId: aad, cifrado }).toString('utf8')).toBe('sk-ant-teste-123456');
    expect(() =>
      decifrarCampo({ chave: sub, tenantId: montarAadProvedorIa('gemini', '11111111-1111-4111-8111-111111111111'), cifrado }),
    ).toThrow(ErroCifra);
  });

  it('chaveIaDoAmbiente: ausente → null; inválida → ErroCifra citando só o nome da variável', () => {
    expect(chaveIaDoAmbiente({})).toBeNull();
    expect(chaveIaDoAmbiente({ MACUXIERP_CHAVE_IA: '   ' })).toBeNull();
    expect(() => chaveIaDoAmbiente({ MACUXIERP_CHAVE_IA: 'segredo-curto' })).toThrow(/MACUXIERP_CHAVE_IA/);
  });

  it('valida entradas Zod de salvar e definir ativo em modo estrito', () => {
    expect(SalvarProvedorIaEntrada.parse({ modelo_padrao: ' gpt-4.1-mini ', chave_api: 'sk-proj-12345678', ativo: true })).toEqual({
      modelo_padrao: 'gpt-4.1-mini',
      chave_api: 'sk-proj-12345678',
      ativo: true,
    });
    expect(SalvarProvedorIaEntrada.safeParse({ modelo_padrao: 'x', extra: 1 }).success).toBe(false);
    expect(DefinirAtivoProvedorIaEntrada.parse({ ativo: false })).toEqual({ ativo: false });
  });
});
