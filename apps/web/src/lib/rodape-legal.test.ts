import { describe, expect, it, vi } from 'vitest';
import { anoNoFuso, dadosDoRodape, urlLegal } from './rodape-legal';

describe('T-0153 (RN-CORE-51): rodapé legal — dados', () => {
  it('o link só existe com endereço válido da configuração (https ou caminho interno); vazio ou fora do padrão some', () => {
    expect(urlLegal(undefined)).toBeUndefined();
    expect(urlLegal('')).toBeUndefined();
    expect(urlLegal('   ')).toBeUndefined();
    expect(urlLegal('http://inseguro.invalid/termos')).toBeUndefined();
    expect(urlLegal('javascript:alert(1)')).toBeUndefined();
    expect(urlLegal('//outro.invalid/x')).toBeUndefined();
    expect(urlLegal('/\\evil.com')).toBeUndefined();
    expect(urlLegal(' https://exemplo.invalid/termos ')).toBe('https://exemplo.invalid/termos');
    expect(urlLegal('/termos')).toBe('/termos');
  });

  it('lê as duas variáveis do servidor; sem elas (ou vazias/inválidas), o padrão são as páginas públicas /termos e /privacidade (T-0154)', () => {
    const agora = new Date('2026-11-30T18:00:00Z');
    expect(dadosDoRodape({}, agora)).toMatchObject({ urlTermos: '/termos', urlPrivacidade: '/privacidade', ano: 2026 });
    expect(dadosDoRodape({ MACUXI_URL_TERMOS_USO: '', MACUXI_URL_PRIVACIDADE: 'http://inseguro.invalid/p' }, agora)).toMatchObject({ urlTermos: '/termos', urlPrivacidade: '/privacidade' });
    const d = dadosDoRodape({ MACUXI_URL_TERMOS_USO: 'https://a.invalid/t', MACUXI_URL_PRIVACIDADE: 'https://a.invalid/p' }, agora);
    expect(d.urlTermos).toBe('https://a.invalid/t');
    expect(d.urlPrivacidade).toBe('https://a.invalid/p');
    expect(d.versao).toBe('');
    vi.stubEnv('NEXT_PUBLIC_VERSAO', 'v0.3.38');
    expect(dadosDoRodape({}, agora).versao).toBe('0.3.38');
    vi.stubEnv('NEXT_PUBLIC_VERSAO', 'dev');
    expect(dadosDoRodape({}, agora).versao).toBe('');
    vi.unstubAllEnvs();
  });

  it('o ano é o do fuso: na virada, Manaus ainda está no ano anterior e o fuso do tenant manda', () => {
    const virada = new Date('2027-01-01T02:00:00Z'); // 22h de 31/12 em Manaus; 23h em Brasília... 02h do dia 1º em UTC
    expect(anoNoFuso(virada)).toBe(2026); // fora da sessão: Manaus
    expect(anoNoFuso(virada, 'America/Manaus')).toBe(2026);
    expect(anoNoFuso(virada, 'UTC')).toBe(2027);
    expect(anoNoFuso(virada, 'fuso/inválido')).toBe(2026); // inválido cai em Manaus
  });
});
