import { MENSAGEM_ENVIO_TESTE_ACEITO_SMTP, type StatusSmtp } from '@macuxierp/platform-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  criarFormularioSmtpInicial,
  diagnosticoDeEnvioTeste,
  diagnosticoDeTesteConexao,
  montarPayloadConfigSmtp,
  montarPayloadEnvioTesteSmtp,
  type AcoesTelaSmtp,
} from './smtp-logica';
import { TelaSmtp } from './tela-smtp';

const { redirecionar, lerEu, lerStatus } = vi.hoisted(() => ({
  redirecionar: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  lerEu: vi.fn(),
  lerStatus: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  redirect: redirecionar,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/config/sessao', () => ({
  exigirTokenConfig: async () => 'token-teste',
  ROTA_ENCERRAR: '/plataforma/sessao/encerrar',
}));
vi.mock('@/lib/config/api', () => ({
  euPlataforma: lerEu,
  lerStatusSmtp: lerStatus,
}));

import SmtpPlataformaPagina from '@/app/plataforma/(portal)/smtp/page';

const ACOES_VAZIAS: AcoesTelaSmtp = {
  testarConexao: vi.fn(),
  enviarTeste: vi.fn(),
  salvar: vi.fn(),
  deixarPendente: vi.fn(),
};

const STATUS_PENDENTE: StatusSmtp = {
  status: 'pendente',
  tem_senha: false,
  escopo: 'produto',
};

const STATUS_ATIVO: StatusSmtp = {
  status: 'ativo',
  host: 'smtp.cliente-exemplo.com',
  porta: 587,
  tls: 'starttls',
  usuario: 'postmaster@cliente-exemplo.com',
  tem_senha: true,
  remetente: 'Macuxi <nao-responda@cliente-exemplo.com>',
  escopo: 'ambos',
  atualizado_em: '2026-12-08T02:00:00.000Z',
  ultimo_teste: {
    tipo: 'envio',
    ok: true,
    categoria: 'ok',
    mensagem: MENSAGEM_ENVIO_TESTE_ACEITO_SMTP,
    em: '2026-12-08T02:10:00.000Z',
  },
};

beforeEach(() => {
  redirecionar.mockClear();
  lerEu.mockReset();
  lerStatus.mockReset();
});

describe('TelaSmtp — MENOS É MAIS, Regra F12, zero presets e segurança', () => {
  it('renderiza 4 KPIs horizontais, grade de 12 colunas e botões F12 juntos na ordem oficial (sem vão gigante)', () => {
    const html = renderToStaticMarkup(
      <TelaSmtp modo="plataforma" statusInicial={STATUS_ATIVO} acoes={ACOES_VAZIAS} />,
    );

    // 4 KPIs horizontais
    expect(html).toContain('bd-grade-kpi');
    expect(html).toContain('Status do envio');
    expect(html).toContain('Servidor atual');
    expect(html).toContain('Escopo');
    expect(html).toContain('Último teste');
    expect(html).toContain('smtp.cliente-exemplo.com:587');
    expect(html).toContain('Macuxi ERP e Macuxi FDV');

    // Grade de 12 colunas completa
    expect(html).toContain('bd-grade-12');
    expect(html).toContain('bd-col-6');
    expect(html).toContain('bd-col-2');
    expect(html).toContain('bd-col-4');
    expect(html).toContain('STARTTLS (porta 587)');
    expect(html).toContain('TLS implícito (porta 465)');
    expect(html).toContain('Aplicar somente neste produto');
    expect(html).toContain('Compartilhar entre Macuxi ERP e Macuxi FDV');

    // Ordem dos botões F12 dentro da barra única no rodapé — juntos, SEM rodape-destrutivo (margin-left: auto)
    const idxRodape = html.indexOf('rodape-pagina setup-barra-botoes');
    expect(idxRodape).toBeGreaterThan(-1);
    const rodapeHtml = html.slice(idxRodape);
    const idxSalvar = rodapeHtml.indexOf('>Salvar e ativar SMTP</button>');
    const idxTestar = rodapeHtml.indexOf('>Testar conexão e autenticação</button>');
    const idxEnviar = rodapeHtml.indexOf('>Enviar e-mail de teste</button>');
    const idxPendente = rodapeHtml.indexOf('>Deixar pendente</button>');
    expect(idxSalvar).toBeGreaterThan(-1);
    expect(idxTestar).toBeGreaterThan(idxSalvar);
    expect(idxEnviar).toBeGreaterThan(idxTestar);
    expect(idxPendente).toBeGreaterThan(idxEnviar);
    expect(rodapeHtml).not.toContain('rodape-destrutivo');
  });

  it('zero presets não autorizados: no estado pendente todos os campos de servidor iniciam vazios com placeholders neutros', () => {
    const form = criarFormularioSmtpInicial(STATUS_PENDENTE);
    expect(form.host).toBe('');
    expect(form.porta).toBe('');
    expect(form.usuario).toBe('');
    expect(form.senha).toBe('');
    expect(form.remetente).toBe('');
    expect(form.destinatario).toBe('');

    const html = renderToStaticMarkup(
      <TelaSmtp modo="setup" statusInicial={STATUS_PENDENTE} acoes={ACOES_VAZIAS} />,
    );
    expect(html).toContain('SMTP pendente');
    expect(html).toContain('Não configurado');
    expect(html).toContain('Ex.: smtp.provedor.com');
    expect(html).toContain('587 ou 465');
    expect(html).not.toContain('smtp.gmail.com');
    expect(html).not.toContain('smtp.resend.com');
  });

  it('preservação de senha mascarada: quando tem_senha=true exibe placeholder próprio, input vazio e omite senha no payload', () => {
    const html = renderToStaticMarkup(
      <TelaSmtp modo="plataforma" statusInicial={STATUS_ATIVO} acoes={ACOES_VAZIAS} />,
    );
    expect(html).toContain('Deixe vazio para manter a senha atual');
    expect(html).toContain('type="password"');
    // Valor do input senha deve estar sempre vazio (zero vazamento)
    expect(html).toMatch(/name="senha"[^>]*value=""/);

    const form = criarFormularioSmtpInicial(STATUS_ATIVO);
    const payloadComSenhaSalva = montarPayloadConfigSmtp(form, true);
    expect(payloadComSenhaSalva.ok).toBe(true);
    if (payloadComSenhaSalva.ok) {
      expect(payloadComSenhaSalva.dados.senha).toBeUndefined();
      expect(payloadComSenhaSalva.dados.host).toBe('smtp.cliente-exemplo.com');
    }

    // Sem senha salva (tem_senha=false): exige senha preenchida
    const payloadSemSenhaSalva = montarPayloadConfigSmtp(form, false);
    expect(payloadSemSenhaSalva.ok).toBe(false);
    if (!payloadSemSenhaSalva.ok) {
      expect(payloadSemSenhaSalva.campos.senha).toBeDefined();
    }
  });

  it('separa Testar conexão e autenticação (sem destinatário) de Enviar e-mail de teste (exige destinatário)', () => {
    const form = criarFormularioSmtpInicial(STATUS_ATIVO);
    // Testar conexão passa sem destinatário
    const resConexao = montarPayloadConfigSmtp(form, true);
    expect(resConexao.ok).toBe(true);

    // Enviar e-mail de teste bloqueia sem destinatário
    const resSemDest = montarPayloadEnvioTesteSmtp(form, true);
    expect(resSemDest.ok).toBe(false);
    if (!resSemDest.ok) {
      expect(resSemDest.erro).toContain('Destinatário obrigatório');
      expect(resSemDest.campos.destinatario).toBeDefined();
    }

    // Com destinatário válido, passa e preserva senha quando tem_senha=true
    const resComDest = montarPayloadEnvioTesteSmtp({ ...form, destinatario: 'ti@cliente-exemplo.com' }, true);
    expect(resComDest.ok).toBe(true);
    if (resComDest.ok) {
      expect(resComDest.dados.destinatario).toBe('ti@cliente-exemplo.com');
      expect(resComDest.dados.senha).toBeUndefined();
    }
  });

  it('diagnóstico claro diferencia falhas de conexão/auth/TLS/DNS/rede, remetente rejeitado e aceitação pelo servidor SMTP', () => {
    const dOk = diagnosticoDeTesteConexao({ ok: true, categoria: 'ok', mensagem: 'Handshake e login OK.', latencia_ms: 142 });
    expect(dOk.tom).toBe('ok');
    expect(dOk.titulo).toContain('142 ms');

    const dAuth = diagnosticoDeTesteConexao({ ok: false, categoria: 'autenticacao', mensagem: '535 Credenciais recusadas.', latencia_ms: 210 });
    expect(dAuth.tom).toBe('erro');
    expect(dAuth.titulo).toContain('Falha de autenticação SMTP');

    const dTls = diagnosticoDeTesteConexao({ ok: false, categoria: 'tls', mensagem: 'Certificado inválido.', latencia_ms: 95 });
    expect(dTls.titulo).toContain('Falha de TLS / STARTTLS');

    const dRemetente = diagnosticoDeEnvioTeste(
      { ok: false, categoria: 'remetente_rejeitado', mensagem: '550 Remetente não autorizado.', aceita_pelo_servidor: false, latencia_ms: 180 },
      'destino@exemplo.com',
    );
    expect(dRemetente.tom).toBe('erro');
    expect(dRemetente.titulo).toContain('Remetente (From) rejeitado');

    const dAceito = diagnosticoDeEnvioTeste(
      { ok: true, categoria: 'ok', mensagem: MENSAGEM_ENVIO_TESTE_ACEITO_SMTP, aceita_pelo_servidor: true, latencia_ms: 230 },
      'destino@exemplo.com',
    );
    expect(dAceito.tom).toBe('ok');
    expect(dAceito.titulo).toContain('Mensagem aceita pelo servidor SMTP');
    expect(dAceito.detalhe).toContain('Mensagem aceita pelo servidor SMTP');

    // Renderização do diagnóstico na tela
    const htmlDiag = renderToStaticMarkup(
      <TelaSmtp modo="plataforma" statusInicial={STATUS_ATIVO} acoes={ACOES_VAZIAS} diagnosticoInicial={dAceito} />,
    );
    expect(htmlDiag).toContain('setup-diag--ok');
    expect(htmlDiag).toContain('Mensagem aceita pelo servidor SMTP');
  });
});

describe('Página /plataforma/smtp — guarda de permissão Master / plataforma.smtp.ver', () => {
  it('redireciona perfis sem permissão para /plataforma/acesso sem ler o status SMTP', async () => {
    lerEu.mockResolvedValue({ superadmin: { perfil: 'administrador' }, permissoes: ['plataforma.acesso'] });
    await expect(SmtpPlataformaPagina()).rejects.toThrow('REDIRECT:/plataforma/acesso');
    expect(lerStatus).not.toHaveBeenCalled();
  });

  it('carrega o painel SMTP para superadmin e para quem tem plataforma.smtp.ver', async () => {
    lerEu.mockResolvedValue({ superadmin: { perfil: 'superadmin' }, permissoes: [] });
    lerStatus.mockResolvedValue(STATUS_ATIVO);
    const el = await SmtpPlataformaPagina();
    const html = renderToStaticMarkup(el);
    expect(html).toContain('E-mail transacional (SMTP)');
    expect(html).toContain('smtp.cliente-exemplo.com:587');

    lerEu.mockResolvedValue({ superadmin: { perfil: 'administrador' }, permissoes: ['plataforma.smtp.ver'] });
    const elPerm = await SmtpPlataformaPagina();
    expect(renderToStaticMarkup(elPerm)).toContain('E-mail transacional (SMTP)');
  });
});
