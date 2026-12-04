import { describe, expect, it } from 'vitest';
import {
  CAMINHOS_PROGRAMAS_PLATAFORMA,
  caminhoProgramaComId,
  CriarProgramaRepositorioEntrada,
  ProgramaRepositorio,
  ProgramasRepositorioResposta,
  UrlHttpsPrograma,
} from './portal-programas';

describe('REP (0119) — contratos de Plataforma › Repositórios de programas', () => {
  const URL_SIMULADOR = 'https://github.com/aloirr/macuxifdv-simulador/releases/latest/download/MacuxiSimulador-python.zip';

  it('aceita link HTTPS público válido e recusa HTTP, javascript, IPs/hosts locais, hosts malformados e credenciais', () => {
    expect(UrlHttpsPrograma.parse(URL_SIMULADOR)).toBe(URL_SIMULADOR);
    const ruins = [
      'http://github.com/a.zip',
      'javascript:alert(1)',
      'https://',
      'https://localhost/a.zip',
      'https://localhost.localdomain/a.zip',
      'https://servidor.local/a.zip',
      'https://127.0.0.1/a.zip',
      'https://0.0.0.0/a.zip',
      'https://10.0.0.1/a.zip',
      'https://172.16.0.1/a.zip',
      'https://192.168.1.1/a.zip',
      'https://169.254.169.254/latest/meta-data/',
      'https://.a/x',
      'https://a./x',
      'https://foo..bar/x',
      'https://user:pass@github.com/a.zip',
      'nao-e-url',
    ];
    for (const ruim of ruins) {
      expect(UrlHttpsPrograma.safeParse(ruim).success, ruim).toBe(false);
    }
  });

  it('valida entrada de criação (strict, limites) e resposta da listagem', () => {
    const entrada = CriarProgramaRepositorioEntrada.parse({
      nome: 'Simulador Macuxi (Thathyany)',
      descricao: 'Simulador em Python sem .exe',
      plataforma: 'Windows',
      versao: 'v1.0.7',
      url_download: URL_SIMULADOR,
    });
    expect(entrada.plataforma).toBe('Windows');

    // strict(): recusa campo desconhecido
    expect(
      CriarProgramaRepositorioEntrada.safeParse({
        nome: 'Teste',
        plataforma: 'Windows',
        url_download: URL_SIMULADOR,
        extra: true,
      }).success,
    ).toBe(false);

    // nome só espaços, plataforma inválida e ordem fora da faixa
    expect(CriarProgramaRepositorioEntrada.safeParse({ nome: '   ', plataforma: 'Windows', url_download: URL_SIMULADOR }).success).toBe(false);
    expect(CriarProgramaRepositorioEntrada.safeParse({ nome: 'Teste', plataforma: 'macOS', url_download: URL_SIMULADOR }).success).toBe(false);
    expect(CriarProgramaRepositorioEntrada.safeParse({ nome: 'Teste', plataforma: 'Windows', url_download: URL_SIMULADOR, ordem: -1 }).success).toBe(false);
    expect(CriarProgramaRepositorioEntrada.safeParse({ nome: 'Teste', plataforma: 'Windows', url_download: URL_SIMULADOR, ordem: 100000 }).success).toBe(false);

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
    expect(Object.values(CAMINHOS_PROGRAMAS_PLATAFORMA).every((v) => typeof v === 'string')).toBe(true);
    expect(caminhoProgramaComId(item.id)).toBe(`/programas/${item.id}`);
  });
});
