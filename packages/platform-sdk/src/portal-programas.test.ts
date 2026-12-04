import { describe, expect, it } from 'vitest';
import {
  CAMINHOS_PROGRAMAS_PLATAFORMA,
  CriarProgramaRepositorioEntrada,
  ProgramaRepositorio,
  ProgramasRepositorioResposta,
  UrlHttpsPrograma,
} from './portal-programas';

describe('REP (0119) — contratos de Plataforma › Repositórios de programas', () => {
  const URL_SIMULADOR = 'https://github.com/aloirr/macuxifdv-simulador/releases/latest/download/MacuxiSimulador-python.zip';

  it('aceita link HTTPS válido com host e recusa HTTP, javascript e https:// vazio', () => {
    expect(UrlHttpsPrograma.parse(URL_SIMULADOR)).toBe(URL_SIMULADOR);
    for (const ruim of ['http://github.com/a.zip', 'javascript:alert(1)', 'https://', 'https://localhost/a.zip', 'nao-e-url']) {
      expect(UrlHttpsPrograma.safeParse(ruim).success, ruim).toBe(false);
    }
  });

  it('valida entrada de criação (strict) e resposta da listagem', () => {
    const entrada = CriarProgramaRepositorioEntrada.parse({
      nome: 'Simulador Macuxi (Thathyany)',
      descricao: 'Simulador em Python sem .exe',
      plataforma: 'Windows',
      versao: 'v1.0.7',
      url_download: URL_SIMULADOR,
    });
    expect(entrada.plataforma).toBe('Windows');

    expect(
      CriarProgramaRepositorioEntrada.safeParse({
        nome: 'Teste',
        plataforma: 'macOS',
        url_download: URL_SIMULADOR,
      }).success,
    ).toBe(false);

    const item = ProgramaRepositorio.parse({
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'simulador-thathyany',
      nome: 'Simulador Macuxi (Thathyany)',
      descricao: 'Simulador em Python sem .exe',
      plataforma: 'Windows',
      versao: 'v1.0.7',
      url_download: URL_SIMULADOR,
      ordem: 10,
      created_at: '2026-12-04T00:00:00.000Z',
      updated_at: '2026-12-04T00:00:00.000Z',
    });
    expect(ProgramasRepositorioResposta.parse({ itens: [item] }).itens).toHaveLength(1);
    expect(CAMINHOS_PROGRAMAS_PLATAFORMA.deId(item.id)).toBe(`/programas/${item.id}`);
  });
});
