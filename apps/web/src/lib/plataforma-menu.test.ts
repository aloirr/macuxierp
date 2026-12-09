import { describe, expect, it } from 'vitest';
import config from '../../next.config';
import { BASE_PLATAFORMA, CHAVES_DESTINO_PLATAFORMA, DESTINOS_PLATAFORMA, redirecionamentoPlataforma, rotaDoDestinoPlataforma } from './plataforma-menu';
import { PATH_CONFIG, PATH_CONFIG_LEGADO, ROTA_ACESSO_INDISPONIVEL, ROTA_ENCERRAR, ROTA_SENHA } from './config/constantes';

describe('T-0152 + Fase ERP-1C: Plataforma em /plataforma e cookie na raiz /', () => {
  it('o portal mora em /plataforma; PATH_CONFIG fica em "/" (com legado "/plataforma") e as rotas fixas seguem a base', () => {
    expect(BASE_PLATAFORMA).toBe('/plataforma');
    expect(PATH_CONFIG).toBe('/');
    expect(PATH_CONFIG_LEGADO).toBe(BASE_PLATAFORMA);
    for (const r of [ROTA_ENCERRAR, ROTA_SENHA, ROTA_ACESSO_INDISPONIVEL]) expect(r.startsWith(`${BASE_PLATAFORMA}/`), r).toBe(true);
  });

  it('destinos da lista fechada: todos dentro de /plataforma, sem query e sem URL externa', () => {
    expect(CHAVES_DESTINO_PLATAFORMA).toEqual(['auditoria', 'autenticador', 'bancoDados', 'contas', 'email', 'empresas', 'ia', 'notificacoes', 'perfis', 'programas', 'smtp', 'usuarios']);
    for (const d of Object.values(DESTINOS_PLATAFORMA)) expect(d.rota).toMatch(/^\/plataforma(\/[a-z-]+)*$/);
  });

  it('chave conhecida vai ao destino; qualquer outra coisa (URL, caminho, não-texto) cai em Empresas', () => {
    expect(rotaDoDestinoPlataforma('usuarios')).toBe('/plataforma/acesso');
    expect(rotaDoDestinoPlataforma('auditoria')).toBe('/plataforma/acesso/auditoria');
    expect(rotaDoDestinoPlataforma('autenticador')).toBe('/plataforma/autenticador');
    expect(rotaDoDestinoPlataforma('bancoDados')).toBe('/plataforma/banco-dados');
    expect(rotaDoDestinoPlataforma('contas')).toBe('/plataforma/contas');
    expect(rotaDoDestinoPlataforma('email')).toBe('/plataforma/email');
    expect(rotaDoDestinoPlataforma('ia')).toBe('/plataforma/ia');
    expect(rotaDoDestinoPlataforma('programas')).toBe('/plataforma/programas');
    expect(rotaDoDestinoPlataforma('smtp')).toBe('/plataforma/smtp');
    for (const ruim of ['https://evil.com', '//evil.com', '/plataforma/acesso', '__proto__', 'toString', '', null, undefined, 3, {}]) expect(rotaDoDestinoPlataforma(ruim), String(ruim)).toBe('/plataforma');
  });

  it('/config/:resto* -> /plataforma/:resto* em 308 (mantém método e `?`), depois do login antigo (/config/entrar vai a "/")', async () => {
    expect(redirecionamentoPlataforma()).toEqual({ source: '/config/:resto*', destination: '/plataforma/:resto*', permanent: true });
    const r = await config.redirects!();
    const i = r.findIndex((x) => x.source === '/config/:resto*');
    const j = r.findIndex((x) => x.source === '/config/entrar');
    expect(j).toBeGreaterThanOrEqual(0);
    expect(i).toBeGreaterThan(j); // o primeiro `source` que casa vale: /config/entrar não pode cair na regra geral
    expect(r[i]?.permanent).toBe(true);
  });
});
