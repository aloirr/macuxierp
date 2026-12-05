import {
  CABECALHO_CSRF_CONFIG,
  CAMINHO_FOTO_PERFIL_BKO,
  CAMINHO_FOTO_PERFIL_PLATAFORMA,
  COOKIE_CONFIG,
  FotoPerfilEntrada,
  PREFIXO_PLATAFORMA,
  type BancoPlataformaComLogin,
  type SessaoPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { CONFIG_AUTH_PADRAO } from './auth/servico';
import { LimitePorChave } from './plataforma/limite-ip';
import { montarPlataforma } from './plataforma/rotas';

const FOTO_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0sQAAAAASUVORK5CYII=';

describe('T-0171: contrato e rotas de foto de perfil (BKO e /plataforma)', () => {
  it('FotoPerfilEntrada aceita PNG/JPEG/WebP base64 ou null e recusa SVG e texto arbitrário', () => {
    expect(FotoPerfilEntrada.parse({ foto_data_url: FOTO_PNG }).foto_data_url).toBe(FOTO_PNG);
    expect(FotoPerfilEntrada.parse({ foto_data_url: null }).foto_data_url).toBeNull();
    expect(FotoPerfilEntrada.safeParse({ foto_data_url: 'data:image/svg+xml;base64,abc' }).success).toBe(false);
    expect(FotoPerfilEntrada.safeParse({ foto_data_url: 'https://externo.exemplo/foto.png' }).success).toBe(false);
    expect(CAMINHO_FOTO_PERFIL_BKO).toBe('/v1/auth/perfil/foto');
  });

  it('PUT /v1/plataforma/auth/perfil/foto grava, expõe em /auth/eu e remove com null', async () => {
    const agora = new Date('2026-12-04T20:00:00Z');
    const token = 'B'.repeat(43);
    let fotoSalva: string | null = null;

    const txFalsa: Transacao = {
      async consultar<L>(sql: string, params: readonly unknown[] = []): Promise<L[]> {
        if (sql.includes('superadmin_sessao_por_token')) {
          return [
            {
              sessao_id: '6b000000-0000-4000-8000-000000000171',
              superadmin_id: '5a000000-0000-4000-8000-000000000171',
              nome: 'Superadmin Perfil',
              deve_trocar_senha: false,
              expira_em: new Date(agora.getTime() + 3600_000),
              perfil: 'superadmin',
              permissoes: {},
              segundo_fator_pendente: false,
              totp_ativo: false,
            } as L,
          ];
        }
        if (sql.includes('superadmin_email_da_sessao')) return [{ email: 'perfil@exemplo.invalid' } as L];
        if (sql.includes('superadmin_foto_perfil_ler')) return [{ foto: fotoSalva } as L];
        if (sql.includes('superadmin_foto_perfil_gravar')) {
          fotoSalva = (params[0] as string | null) ?? null;
          return [];
        }
        return [];
      },
    };

    const bancoFalso: BancoPlataformaComLogin = {
      comPlataforma: <R>(_s: SessaoPlataforma, fn: (tx: Transacao) => Promise<R>) => fn(txFalsa),
      antesDaSessao: <R>(fn: (tx: Transacao) => Promise<R>) => fn(txFalsa),
    };

    const app = Fastify({ logger: false });
    await app.register(cookie);
    app.setErrorHandler((err, _req, reply) => {
      const e = err as { status?: number; codigo?: string; message?: string };
      return reply.status(e.status ?? 400).send({ codigo: e.codigo ?? 'VALIDACAO', mensagem: e.message });
    });

    montarPlataforma(
      app,
      { banco: bancoFalso, plugins: [], segredoBff: null, limiteLogin: new LimitePorChave() },
      {
        auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: 'x'.repeat(40) },
        relogio: { agora: () => agora },
        cookieSeguro: false,
        esqueci: { envio: null, limites: { ip: new LimitePorChave() } },
      },
    );

    const headers = { cookie: `${COOKIE_CONFIG}=${token}`, [CABECALHO_CSRF_CONFIG]: '1' };
    const gravar = await app.inject({
      method: 'PUT',
      url: `${PREFIXO_PLATAFORMA}${CAMINHO_FOTO_PERFIL_PLATAFORMA}`,
      headers,
      payload: { foto_data_url: FOTO_PNG },
    });
    expect(gravar.statusCode).toBe(204);
    expect(gravar.headers['cache-control']).toBe('no-store');

    const eu1 = await app.inject({ method: 'GET', url: `${PREFIXO_PLATAFORMA}/auth/eu`, headers });
    expect(eu1.statusCode).toBe(200);
    expect(eu1.json().superadmin.foto_data_url).toBe(FOTO_PNG);

    const remover = await app.inject({
      method: 'PUT',
      url: `${PREFIXO_PLATAFORMA}${CAMINHO_FOTO_PERFIL_PLATAFORMA}`,
      headers,
      payload: { foto_data_url: null },
    });
    expect(remover.statusCode).toBe(204);

    const eu2 = await app.inject({ method: 'GET', url: `${PREFIXO_PLATAFORMA}/auth/eu`, headers });
    expect(eu2.json().superadmin.foto_data_url).toBeUndefined();

    await app.close();
  });
});
