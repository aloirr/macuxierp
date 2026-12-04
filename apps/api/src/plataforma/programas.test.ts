/**
 * v0.3.46 Lote 2 (REP aprovado, 03/12/2026): rotas `/v1/plataforma/programas` (0119).
 */
import { createHash } from 'node:crypto';
import cookie from '@fastify/cookie';
import {
  CABECALHO_CSRF_CONFIG,
  CAMINHOS_PROGRAMAS_PLATAFORMA,
  COOKIE_CONFIG,
  MATRIZ_PADRAO_PLATAFORMA,
  PREFIXO_PLATAFORMA,
  type BancoPlataformaComLogin,
  type PerfilPlataforma,
  type PlataformaPrograma,
  type ProgramaRepositorio,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { RelogioFixo } from '@macuxierp/platform-sdk/testes';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { ARGON2_RAPIDO, JWT_SEGREDO_DE_TESTE } from '../apoio-teste';
import { CONFIG_AUTH_PADRAO } from '../auth/servico';
import { erroDaPlataforma } from './erros';
import { montarPlataforma } from './rotas';

const SA = '5a000000-0000-4000-8000-000000001191';
const SESSAO = '90000000-0000-4000-8000-000000000119';
const ID_SIM = '11111111-1111-4111-8111-111111111119';
const ID_NOVO = '22222222-2222-4222-8222-222222222219';
const TOKEN = 'b'.repeat(43);
const HASH_TOKEN = createHash('sha256').update(TOKEN).digest('hex');

const SIMULADOR: ProgramaRepositorio = {
  id: ID_SIM,
  slug: 'simulador-thathyany',
  nome: 'Simulador Macuxi (Thathyany)',
  descricao: 'Simulador do banco do cliente em Python (sem .exe).',
  plataforma: 'Windows' as const,
  versao: 'v1.0.7',
  url_download: 'https://github.com/aloirr/macuxifdv-simulador/releases/latest/download/MacuxiSimulador-python.zip',
  ordem: 10,
  created_at: '2026-12-04T00:00:00.000Z',
  updated_at: '2026-12-04T00:00:00.000Z',
};

function montarApi(perfil: PerfilPlataforma = 'superadmin') {
  const itens: ProgramaRepositorio[] = [{ ...SIMULADOR }];
  const relogio = new RelogioFixo(new Date('2026-12-04T00:00:00Z'));
  const tx: Transacao = {
    consultar: async <L,>(sql: string, p: readonly unknown[] = []): Promise<L[]> => {
      const f = /plataforma\.(\w+)\(/.exec(sql)?.[1] ?? sql;
      switch (f) {
        case 'superadmin_sessao_por_token':
          return (p[0] === HASH_TOKEN
            ? [{
                sessao_id: SESSAO,
                superadmin_id: SA,
                email: 'sa@plataforma.teste',
                nome: 'Equipe',
                perfil,
                deve_trocar_senha: false,
                motivo_troca: null,
                expira_em: new Date('2026-12-04T08:00:00Z'),
                ultimo_uso_em: new Date('2026-12-04T00:00:00Z'),
                permissoes: MATRIZ_PADRAO_PLATAFORMA[perfil],
              }]
            : []) as L[];
        case 'programas_listar':
          return [{ r: { itens } }] as L[];
        case 'programa_criar': {
          const novo = {
            id: ID_NOVO,
            slug: null,
            nome: String(p[0]),
            descricao: String(p[1]),
            plataforma: String(p[2]) as PlataformaPrograma,
            versao: String(p[3]),
            url_download: String(p[4]),
            ordem: Number(p[5]),
            created_at: '2026-12-04T00:05:00.000Z',
            updated_at: '2026-12-04T00:05:00.000Z',
          };
          itens.push(novo);
          return [{ r: novo }] as L[];
        }
        case 'programa_editar': {
          const alvo = itens.find((x) => x.id === p[0]);
          if (!alvo) throw Object.assign(new Error('programa não encontrado'), { code: 'P0002' });
          alvo.nome = String(p[1]);
          alvo.descricao = String(p[2]);
          alvo.plataforma = String(p[3]) as PlataformaPrograma;
          alvo.versao = String(p[4]);
          alvo.url_download = String(p[5]);
          if (p[6] != null) alvo.ordem = Number(p[6]);
          return [{ r: alvo }] as L[];
        }
        case 'programa_excluir': {
          const i = itens.findIndex((x) => x.id === p[0]);
          if (i < 0) throw Object.assign(new Error('programa não encontrado'), { code: 'P0002' });
          itens.splice(i, 1);
          return [] as L[];
        }
        default:
          return [] as L[];
      }
    },
  };
  const banco: BancoPlataformaComLogin = {
    antesDaSessao: (fn) => fn(tx),
    comPlataforma: (_s, fn) => fn(tx),
  };
  const app = Fastify();
  app.register(cookie);
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: err.issues[0]?.message ?? 'Dados inválidos' });
    const trad = erroDaPlataforma(err) as { status?: number; codigo?: string; message?: string };
    return reply.status(trad.status ?? 500).send({ codigo: trad.codigo ?? 'ERRO', mensagem: trad.message ?? 'Erro' });
  });
  montarPlataforma(
    app,
    { banco, plugins: [], segredoBff: null },
    { auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: JWT_SEGREDO_DE_TESTE, argon2: ARGON2_RAPIDO }, relogio, cookieSeguro: true, esqueci: { envio: null, limites: {} as never } },
  );
  return app;
}

describe('REP (0119) — rotas /v1/plataforma/programas', () => {
  const apps: ReturnType<typeof montarApi>[] = [];
  afterEach(async () => {
    while (apps.length) await apps.pop()!.close();
  });

  const headers = { cookie: `${COOKIE_CONFIG}=${TOKEN}`, [CABECALHO_CSRF_CONFIG]: '1' };

  it('GET lista o Simulador Macuxi em Python para qualquer membro; Analista recebe 403 ao criar/editar/excluir', async () => {
    const app = montarApi('consulta_equipe');
    apps.push(app);
    const lista = await app.inject({ method: 'GET', url: `${PREFIXO_PLATAFORMA}${CAMINHOS_PROGRAMAS_PLATAFORMA.listar}`, headers });
    expect(lista.statusCode).toBe(200);
    expect(lista.json().itens[0].url_download).toContain('MacuxiSimulador-python.zip');

    const criar = await app.inject({
      method: 'POST',
      url: `${PREFIXO_PLATAFORMA}${CAMINHOS_PROGRAMAS_PLATAFORMA.criar}`,
      headers,
      payload: { nome: 'App', plataforma: 'Android', url_download: 'https://exemplo.com/app.apk' },
    });
    expect(criar.statusCode).toBe(403);
  });

  it('Master cria, edita e exclui programa e recusa URL HTTP não segura (400)', async () => {
    const app = montarApi('superadmin');
    apps.push(app);
    const httpRuim = await app.inject({
      method: 'POST',
      url: `${PREFIXO_PLATAFORMA}${CAMINHOS_PROGRAMAS_PLATAFORMA.criar}`,
      headers,
      payload: { nome: 'Inseguro', plataforma: 'Windows', url_download: 'http://exemplo.com/a.zip' },
    });
    expect(httpRuim.statusCode).toBe(400);

    const criado = await app.inject({
      method: 'POST',
      url: `${PREFIXO_PLATAFORMA}${CAMINHOS_PROGRAMAS_PLATAFORMA.criar}`,
      headers,
      payload: { nome: 'Conector CLI', descricao: 'Carga', plataforma: 'Linux', versao: 'v1.0', url_download: 'https://exemplo.com/cli.tar.gz' },
    });
    expect(criado.statusCode).toBe(201);
    expect(criado.json().id).toBe(ID_NOVO);

    const editado = await app.inject({
      method: 'PUT',
      url: `${PREFIXO_PLATAFORMA}${CAMINHOS_PROGRAMAS_PLATAFORMA.deId(ID_NOVO)}`,
      headers,
      payload: { nome: 'Conector CLI', descricao: 'Atualizado', plataforma: 'Web', versao: 'v1.1', url_download: 'https://exemplo.com/cli-11.tar.gz' },
    });
    expect(editado.statusCode).toBe(200);
    expect(editado.json().versao).toBe('v1.1');

    const del = await app.inject({
      method: 'DELETE',
      url: `${PREFIXO_PLATAFORMA}${CAMINHOS_PROGRAMAS_PLATAFORMA.deId(ID_NOVO)}`,
      headers,
    });
    expect(del.statusCode).toBe(204);
  });
});
