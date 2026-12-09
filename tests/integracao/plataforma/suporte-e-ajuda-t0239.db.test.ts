/**
 * T-0239 — Suíte integrada ponta a ponta de Suporte Técnico + Botão (?) Ajuda/Biblioteca no Macuxi ERP (Postgres real, sem Docker).
 * Paridade 1:1 com T-0251 no Macuxi FDV.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RepositorioCoreSql } from '../../../modules/core/api/index';
import {
  COOKIE_CONFIG,
  EMAIL_SUPORTE_TECNICO,
  URL_BIBLIOTECA_OFICIAL,
} from '../../../packages/platform-sdk/src/index';
import { criarBancoEfemero, PG_DISPONIVEL, type BancoEfemero } from '../../../packages/platform-sdk/src/pg-testes';
import { appPgDeTeste, EnvioEmailMemoria } from '../../../apps/api/src/apoio-teste';
import { atalhosPortal, inserirSuperadmin, type AppPortal } from '../../apoio/portal-pg';

const EMAIL_SA = 'sa-t0239-suporte@macuxifdv.com.br';

describe.skipIf(!PG_DISPONIVEL)('T-0239 — Suporte Técnico (POST /v1/suporte/chamados -> suporte@macuxifdv.com.br) no Postgres real', () => {
  const envio = new EnvioEmailMemoria();
  let b: BancoEfemero;
  let app: AppPortal;
  let p: ReturnType<typeof atalhosPortal>;
  let tokenSa = '';

  beforeAll(async () => {
    b = await criarBancoEfemero();
    await inserirSuperadmin(b, EMAIL_SA);
    ({ app } = await appPgDeTeste({
      b,
      esqueci: { envio, repoCore: new RepositorioCoreSql() },
      modulos: 'producao',
    }));
    p = atalhosPortal(app);
    tokenSa = await p.sessao(EMAIL_SA);

    const emp = await p.pedir('POST', '/v1/plataforma/empresas', {
      token: tokenSa,
      corpo: { slug: 'am9201', nome: 'Empresa Suporte Teste Ltda' },
      chave: randomUUID(),
    });
    expect(emp.statusCode, emp.body).toBe(201);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  it('recusa POST /v1/suporte/chamados sem autenticação (401)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/v1/suporte/chamados',
      payload: {
        sistema: 'ERP',
        categoria: 'Dúvida operacional',
        urgencia: 'normal',
        assunto: 'Sem sessão',
        descricao: 'Tentativa sem autenticação deve ser recusada com 401.',
      },
    });
    expect(r.statusCode).toBe(401);
  });

  it('registra chamado autenticado, garante caixa suporte@macuxifdv.com.br e dispara e-mail interno com dados do solicitante e empresa', async () => {
    const antes = envio.enviados.length;
    const r = await app.inject({
      method: 'POST',
      url: '/v1/suporte/chamados',
      headers: {
        cookie: `${COOKIE_CONFIG}=${tokenSa}`,
      },
      payload: {
        sistema: 'ERP',
        categoria: 'Erro ou lentidão',
        urgencia: 'alta',
        assunto: 'Erro ao consultar NF-e de saída',
        descricao: 'Ao abrir a listagem de notas fiscais da filial matriz, o filtro de período não retornou o lote.',
        empresa_nome: 'Empresa Suporte Teste Ltda',
      },
    });

    expect(r.statusCode, r.body).toBe(201);
    const corpo = r.json<{
      id: string;
      protocolo: string;
      email_destino: string;
      status_envio: string;
    }>();
    expect(corpo.protocolo).toMatch(/^SUP-/);
    expect(corpo.email_destino).toBe(EMAIL_SUPORTE_TECNICO);
    expect(corpo.status_envio).toBe('enviado');

    // E-mail realmente enviado à caixa suporte@macuxifdv.com.br com os dados cadastrais
    expect(envio.enviados.length).toBe(antes + 1);
    const email = envio.enviados[envio.enviados.length - 1]!;
    expect(email.para).toBe(EMAIL_SUPORTE_TECNICO);
    expect(email.assunto).toContain(corpo.protocolo);
    expect(email.texto).toContain(EMAIL_SA);
    expect(email.texto).toContain('Empresa Suporte Teste Ltda');
    expect(email.texto).toContain('Erro ao consultar NF-e de saída');

    // Caixa interna suporte@macuxifdv.com.br existe ativa em mail.caixa_compartilhada e o chamado foi persistido
    const verif = await b.admin.query<{ total_caixa: string; total_chamado: string }>(
      `SELECT
         (SELECT count(*)::text FROM mail.caixa_compartilhada WHERE lower(email) = $1 AND ativa = true AND deleted_at IS NULL) AS total_caixa,
         (SELECT count(*)::text FROM plataforma.suporte_chamado WHERE protocolo = $2 AND deleted_at IS NULL) AS total_chamado`,
      [EMAIL_SUPORTE_TECNICO, corpo.protocolo],
    );
    expect(Number(verif.rows[0]?.total_caixa)).toBe(1);
    expect(Number(verif.rows[0]?.total_chamado)).toBe(1);
  });

  it('valida campos obrigatórios no payload de suporte (400)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/v1/suporte/chamados',
      headers: {
        cookie: `${COOKIE_CONFIG}=${tokenSa}`,
      },
      payload: {
        sistema: 'ERP',
        categoria: 'Outro',
        urgencia: 'normal',
        assunto: 'Oi',
        descricao: 'Curta',
      },
    });
    expect(r.statusCode).toBe(400);
  });
});

describe('T-0239 — Regressão estática de Paridade 1:1 (Botão (?) e /suporte no ERP)', () => {
  const raiz = join(__dirname, '..', '..', '..');

  it('BotaoAjuda está acoplado na Casca única ao lado de MenuUsuario com Biblioteca e Suporte, sem marcas de terceiros', () => {
    const casca = readFileSync(join(raiz, 'apps/web/src/app/(shell)/casca.tsx'), 'utf8');
    const botao = readFileSync(join(raiz, 'apps/web/src/components/botao-ajuda.tsx'), 'utf8');
    const tela = readFileSync(join(raiz, 'apps/web/src/components/suporte/tela-suporte.tsx'), 'utf8');

    expect(casca).toContain('<BotaoAjuda />');
    expect(botao).toContain('Biblioteca de Conhecimento');
    expect(botao).toContain('Acionar suporte técnico');
    expect(URL_BIBLIOTECA_OFICIAL).toBe('https://biblioteca.macuxifdv.com.br');
    expect(tela).toContain('>Solicitante<');
    expect(tela).not.toContain('preenchido automaticamente');
    expect(tela).toContain('suporte-grade-solicitante');
    expect(tela).not.toContain('aviso-erro');
    expect(tela).toContain('rodape-pagina');
    expect(tela).not.toContain('Código da empresa');
    expect(botao).not.toMatch(/Resend|Cloudflare|Lightsail|GitHub|AWS/i);
    expect(tela).not.toMatch(/Resend|Cloudflare|Lightsail|GitHub|AWS/i);
  });
});
