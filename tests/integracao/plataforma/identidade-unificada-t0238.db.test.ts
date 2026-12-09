/**
 * T-0238 — Suíte integrada ponta a ponta (Postgres real, sem Docker):
 * - Subdomínio da empresa (`slug_subdominio`) único + bloqueio de reservados + PATCH `/v1/plataforma/empresas/:id/subdominio`
 * - Provisionamento DNS idempotente com mocks HTTP (`sa-east-1`, `sending+receiving`, `proxied: false`, `verify`)
 * - Hub HMAC `/v1/identidades/consultar` e `/v1/identidades/sincronizar` (bloqueio sem assinatura, `liberar_acesso` aproveitando `senha_hash` Argon2id, sincronização de senha e inativação)
 * - Ativação pré-preenchida de e-mail com `senha_hash` aproveitada (`deve_trocar_senha = false`)
 * - Painel Unificado `GET /v1/plataforma/contas`, `PATCH /v1/plataforma/contas/:email`, `POST /v1/plataforma/contas/:email/inativar`
 * - Zero cruzamento direto de tabelas entre bancos (apenas Hub HMAC).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RepositorioCoreSql } from '../../../modules/core/api/index';
import {
  assinarRequisicaoIdentidadeHmac,
  comporEmailCorporativoEmpresa,
  emailPertenceAoSubdominio,
  normalizarSlugSubdominio,
  PainelContasUnificadasResposta,
  subdominioReservado,
} from '../../../packages/platform-sdk/src/index';
import { criarBancoEfemero, PG_DISPONIVEL, type BancoEfemero } from '../../../packages/platform-sdk/src/pg-testes';
import { appPgDeTeste, ARGON2_RAPIDO, EnvioEmailMemoria } from '../../../apps/api/src/apoio-teste';
import { gerarHashSenha } from '../../../apps/api/src/auth/senha';
import { provisionarSubdominioDnsHttp } from '../../../apps/api/src/plataforma/email-dns';
import { atalhosPortal, inserirSuperadmin, type AppPortal } from '../../apoio/portal-pg';

const EMAIL_SA = 'sa-t0238-integrado@exemplo.invalid';
const SEGREDO_HMAC = 'segredo-hmac-integrado-t0238-com-mais-de-32-chars';

describe.skipIf(!PG_DISPONIVEL)('T-0238 — Identidade única, subdomínio DNS, ativação e Painel Contas (Postgres real)', () => {
  const envio = new EnvioEmailMemoria();
  let b: BancoEfemero;
  let app: AppPortal;
  let p: ReturnType<typeof atalhosPortal>;
  let token = '';
  let empresaId = '';
  const segredoAnterior = process.env.MACUXIERP_CHAVE_IDENTIDADE;

  beforeAll(async () => {
    process.env.MACUXIERP_CHAVE_IDENTIDADE = SEGREDO_HMAC;
    b = await criarBancoEfemero();
    await inserirSuperadmin(b, EMAIL_SA);
    ({ app } = await appPgDeTeste({
      b,
      esqueci: { envio, repoCore: new RepositorioCoreSql() },
      modulos: 'producao',
    }));
    p = atalhosPortal(app);
    token = await p.sessao(EMAIL_SA);

    const criada = await p.pedir('POST', '/v1/plataforma/empresas', {
      token,
      corpo: { slug: 'am9101', nome: 'Thathyany Distribuidora' },
      chave: randomUUID(),
    });
    expect(criada.statusCode, criada.body).toBe(201);
    empresaId = criada.json<{ id: string }>().id;
  }, 180_000);

  afterAll(async () => {
    if (segredoAnterior === undefined) delete process.env.MACUXIERP_CHAVE_IDENTIDADE;
    else process.env.MACUXIERP_CHAVE_IDENTIDADE = segredoAnterior;
    await app?.close();
    await b?.remover();
  });

  it('valida regras puras de subdomínio e define slug_subdominio na empresa (bloqueando reservados)', async () => {
    expect(normalizarSlugSubdominio('Thathyany Distribuidora Ltda')).toBe('thathyany-distribuidora-ltda');
    expect(subdominioReservado('mail')).toBe(true);
    expect(subdominioReservado('erp')).toBe(true);
    expect(subdominioReservado('thathyany')).toBe(false);
    expect(comporEmailCorporativoEmpresa('alexandre.guerreiro', 'thathyany')).toBe(
      'alexandre.guerreiro@thathyany.macuxifdv.com.br',
    );
    expect(emailPertenceAoSubdominio('alexandre.guerreiro@thathyany.macuxifdv.com.br', 'thathyany')).toBe(true);
    expect(emailPertenceAoSubdominio('alexandre.guerreiro@outra.macuxifdv.com.br', 'thathyany')).toBe(false);

    // Reservado deve ser recusado com 400
    const reservado = await p.pedir('PATCH', `/v1/plataforma/empresas/${empresaId}/subdominio`, {
      token,
      corpo: { slug_subdominio: 'mail' },
    });
    expect(reservado.statusCode).toBe(400);

    // Válido deve ser aceito e persistido
    const ok = await p.pedir('PATCH', `/v1/plataforma/empresas/${empresaId}/subdominio`, {
      token,
      corpo: { slug_subdominio: 'thathyany' },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ slug_subdominio: 'thathyany' });
  });

  it('provisiona DNS de subdomínio de forma idempotente (sa-east-1, sending+receiving, proxied: false, verify)', async () => {
    const chamadas: Array<{ url: string; method: string; body: unknown }> = [];
    const dnsExistentes: Array<{ id: string; type: string; name: string; content: string; priority?: number; proxied?: boolean }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      chamadas.push({ url, method, body });

      if (url === 'https://api.resend.com/domains' && method === 'GET') {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      if (url === 'https://api.resend.com/domains' && method === 'POST') {
        expect(body).toMatchObject({
          name: 'thathyany.macuxifdv.com.br',
          region: 'sa-east-1',
          capabilities: { sending: 'enabled', receiving: 'enabled' },
        });
        return new Response(
          JSON.stringify({
            id: 'dom_thathyany_1',
            name: 'thathyany.macuxifdv.com.br',
            status: 'pending',
            region: 'sa-east-1',
            records: [
              { record: 'DKIM', type: 'TXT', name: 'resend._domainkey', value: 'p=MIGfMA0GCSqGSIb3DQEBA' },
              { record: 'SPF', type: 'MX', name: 'send', value: 'feedback-smtp.sa-east-1.amazonses.com', priority: 10 },
              { record: 'SPF', type: 'TXT', name: 'send', value: 'v=spf1 include:amazonses.com ~all' },
              { record: 'Receiving', type: 'MX', name: '@', value: 'inbound-smtp.sa-east-1.amazonaws.com', priority: 10 },
            ],
          }),
          { status: 201 },
        );
      }
      if (url.includes('/zones?name=macuxifdv.com.br') && method === 'GET') {
        return new Response(JSON.stringify({ success: true, result: [{ id: 'zone_123' }] }), { status: 200 });
      }
      if (url.includes('/zones/zone_123/dns_records') && method === 'GET') {
        return new Response(JSON.stringify({ success: true, result: dnsExistentes }), { status: 200 });
      }
      if (url.endsWith('/zones/zone_123/dns_records') && method === 'POST') {
        const rec = body as { type: string; name: string; content: string; priority?: number; proxied?: boolean };
        expect(rec.proxied).toBe(false);
        const novo = { id: `rec_${dnsExistentes.length + 1}`, ...rec };
        dnsExistentes.push(novo);
        return new Response(JSON.stringify({ success: true, result: novo }), { status: 200 });
      }
      if (url === 'https://api.resend.com/domains/dom_thathyany_1/verify' && method === 'POST') {
        return new Response(JSON.stringify({ id: 'dom_thathyany_1' }), { status: 200 });
      }
      if (url === 'https://api.resend.com/domains/dom_thathyany_1' && method === 'GET') {
        return new Response(
          JSON.stringify({
            id: 'dom_thathyany_1',
            name: 'thathyany.macuxifdv.com.br',
            status: 'verified',
            region: 'sa-east-1',
            records: [
              { record: 'DKIM', type: 'TXT', name: 'resend._domainkey', value: 'p=MIGfMA0GCSqGSIb3DQEBA', status: 'verified' },
              { record: 'Receiving', type: 'MX', name: '@', value: 'inbound-smtp.sa-east-1.amazonaws.com', priority: 10, status: 'verified' },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    };

    const primeira = await provisionarSubdominioDnsHttp(
      {
        dominio: 'thathyany.macuxifdv.com.br',
        apiKeyEmail: 're_test_key_sem_vazamento',
        dnsApiToken: 'cf_test_token_sem_vazamento',
      },
      mockFetch,
    );
    expect(primeira.situacao).toBe('verificado');
    expect(primeira.regiao).toBe('sa-east-1');
    expect(primeira.registros_criados).toBe(4);
    expect(primeira.registros_atualizados).toBe(0);
    expect(dnsExistentes.every((r) => r.proxied === false)).toBe(true);

    // 2ª chamada no mesmo domínio deve ser idempotente (0 criados, 0 duplicados)
    const segunda = await provisionarSubdominioDnsHttp(
      {
        dominio: 'thathyany.macuxifdv.com.br',
        apiKeyEmail: 're_test_key_sem_vazamento',
        dnsApiToken: 'cf_test_token_sem_vazamento',
        provedorDomainIdExistente: primeira.provedor_domain_id,
      },
      mockFetch,
    );
    expect(segunda.situacao).toBe('verificado');
    expect(segunda.registros_criados).toBe(0);
    expect(chamadas.some((c) => c.url.endsWith('/verify') && c.method === 'POST')).toBe(true);
  });

  it('Hub HMAC bloqueia sem assinatura, libera acesso aproveitando senha_hash Argon2id, ativa e-mail sem trocar senha e consolida em Plataforma › Contas', async () => {
    const emailUnico = 'alexandre.guerreiro@thathyany.macuxifdv.com.br';
    const senhaHash = await gerarHashSenha('Macuxi@2026', ARGON2_RAPIDO);

    // 1. Sem HMAC → 401
    const semAssinatura = await app.inject({
      method: 'POST',
      url: '/v1/identidades/consultar',
      payload: { email: emailUnico },
    });
    expect(semAssinatura.statusCode).toBe(401);

    // 2. Liberação de acesso vinda do FDV via Hub HMAC aproveitando senha_hash Argon2id
    const bodyLiberar = {
      acao: 'liberar_acesso',
      email: emailUnico,
      slug_subdominio: 'thathyany',
      nome: 'Alexandre Guerreiro',
      perfil: 'administrador',
      senha_hash_argon2id: senhaHash,
    };
    const assinadoLiberar = assinarRequisicaoIdentidadeHmac({ segredo: SEGREDO_HMAC, corpo: bodyLiberar });
    const resLiberar = await app.inject({
      method: 'POST',
      url: '/v1/identidades/sincronizar',
      headers: assinadoLiberar.cabecalhos,
      payload: bodyLiberar,
    });
    expect(resLiberar.statusCode, resLiberar.body).toBe(201);

    // 3. Consulta HMAC devolve a identidade criada com o mesmo senha_hash Argon2id
    const bodyConsultar = { email: emailUnico };
    const assinadoConsultar = assinarRequisicaoIdentidadeHmac({ segredo: SEGREDO_HMAC, corpo: bodyConsultar });
    const resConsultar = await app.inject({
      method: 'POST',
      url: '/v1/identidades/consultar',
      headers: assinadoConsultar.cabecalhos,
      payload: bodyConsultar,
    });
    expect(resConsultar.statusCode).toBe(200);
    expect(resConsultar.json()).toMatchObject({
      encontrada: true,
      sistema: 'erp',
      email: emailUnico,
      slug_subdominio: 'thathyany',
      senha_hash_argon2id: senhaHash,
      ativa: true,
    });

    // 3b. Listar contas via Hub HMAC sob RLS devolve a conta e empresa criadas
    const bodyListar = { acao: 'listar_contas' };
    const assinadoListar = assinarRequisicaoIdentidadeHmac({ segredo: SEGREDO_HMAC, corpo: bodyListar });
    const resListar = await app.inject({
      method: 'POST',
      url: '/v1/identidades/sincronizar',
      headers: assinadoListar.cabecalhos,
      payload: bodyListar,
    });
    expect(resListar.statusCode, resListar.body).toBe(200);
    const listado = resListar.json<{ contas: Array<{ email: string; slug_subdominio: string | null }>; empresas: Array<{ slug_subdominio: string | null }> }>();
    expect(listado.contas.some((c) => c.email === emailUnico && c.slug_subdominio === 'thathyany')).toBe(true);
    expect(listado.empresas.some((e) => e.slug_subdominio === 'thathyany')).toBe(true);

    // 4. Painel Unificado GET /v1/plataforma/contas consolida a conta com empresa_nome (sem código da empresa)
    const painelRes = await p.pedir('GET', '/v1/plataforma/contas', { token });
    expect(painelRes.statusCode).toBe(200);
    const painel = PainelContasUnificadasResposta.parse(painelRes.json());
    const conta = painel.contas.find((c) => c.email === emailUnico);
    expect(conta).toMatchObject({
      email: emailUnico,
      nome: 'Alexandre Guerreiro',
      empresa_nome: 'Thathyany Distribuidora',
      slug_subdominio: 'thathyany',
      erp_ativo: true,
      ativa: true,
    });

    // 5. Ativação de e-mail via PATCH /v1/plataforma/contas/:email aproveita senha_hash e grava deve_trocar_senha = false
    const ativarEmail = await p.pedir('PATCH', `/v1/plataforma/contas/${encodeURIComponent(emailUnico)}`, {
      token,
      corpo: {
        erp_ativo: true,
        email_corporativo_ativo: true,
        mail_cargo: 'Diretor Comercial',
      },
    });
    expect(ativarEmail.statusCode, ativarEmail.body).toBe(200);
    const contaMail = await b.admin.query<{ email: string; senha_hash: string; deve_trocar_senha: boolean; ativa: boolean }>(
      'SELECT email, senha_hash, deve_trocar_senha, ativa FROM mail.conta WHERE lower(email) = lower($1)',
      [emailUnico],
    );
    expect(contaMail.rows[0]).toMatchObject({
      email: emailUnico,
      senha_hash: senhaHash,
      deve_trocar_senha: false,
      ativa: true,
    });

    // 6. Inativação unificada propaga para ERP e E-mail
    const inativar = await p.pedir('POST', `/v1/plataforma/contas/${encodeURIComponent(emailUnico)}/inativar`, {
      token,
    });
    expect(inativar.statusCode, inativar.body).toBe(200);
    const aposInativar = await b.admin.query<{ ativo: boolean }>(
      'SELECT ativo FROM plataforma.usuario WHERE lower(email) = lower($1)',
      [emailUnico],
    );
    expect(aposInativar.rows[0]?.ativo).toBe(false);
    const mailAposInativar = await b.admin.query<{ ativa: boolean }>(
      'SELECT ativa FROM mail.conta WHERE lower(email) = lower($1)',
      [emailUnico],
    );
    expect(mailAposInativar.rows[0]?.ativa).toBe(false);
  });

  it('garante ausência de marcas de terceiros e de Código da empresa nas superfícies novas de UI (Contas e E-mail)', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const raiz = path.resolve(__dirname, '../../..');
    const arquivos = [
      'apps/web/src/app/plataforma/(portal)/contas/tela-contas.tsx',
      'apps/web/src/app/plataforma/(portal)/email/tela-email.tsx',
    ];
    for (const rel of arquivos) {
      const conteudo = fs.readFileSync(path.resolve(raiz, rel), 'utf8');
      const semComentarios = conteudo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(semComentarios, `${rel} não deve expor marca comercial Resend na UI`).not.toMatch(/\bResend\b/);
      expect(semComentarios, `${rel} não deve expor marca comercial Cloudflare na UI`).not.toMatch(/\bCloudflare\b/);
      expect(semComentarios, `${rel} não deve expor Código da empresa na UI`).not.toMatch(/C[óo]digo da empresa/i);
    }
  });
});
