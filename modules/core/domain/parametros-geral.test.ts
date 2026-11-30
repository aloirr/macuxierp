import { describe, expect, it } from 'vitest';
import { MENSAGEM_FUSO_INVALIDO, avaliarFusoDoTenant } from './parametros-geral';

describe('RN-CORE-48: fuso único do tenant (Parâmetros › Geral)', () => {
  it('RN-CORE-48: aceita fuso IANA no formato Área/Local e o UTC', () => {
    for (const f of ['America/Manaus', 'America/Sao_Paulo', 'America/Argentina/Buenos_Aires', 'America/Rio_Branco', 'UTC']) {
      expect(avaliarFusoDoTenant(f)).toEqual({ ok: true, fuso: f });
    }
  });

  it('RN-CORE-48: recusa abreviação, deslocamento, vazio e lixo, com a mesma mensagem', () => {
    for (const f of ['', ' ', 'BRT', 'GMT-4', '-04:00', 'America', 'America/Lugar_Nenhum', 'america/manaus', 'America/Manaus; DROP', 'a'.repeat(61)]) {
      expect(avaliarFusoDoTenant(f)).toEqual({ ok: false, mensagem: MENSAGEM_FUSO_INVALIDO });
    }
  });
});
