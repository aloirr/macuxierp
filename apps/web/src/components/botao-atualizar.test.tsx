import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ListarProvedoresIaResposta, PainelEmailPlataformaResposta, StatusBancoResposta } from '@macuxierp/platform-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  redirect: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/app/(shell)/[modulo]/[...pagina]/acoes', () => ({ escrever: vi.fn(), ler: vi.fn() }));

import { BarraRodapeAtualizar, BotaoAtualizar } from './botao-atualizar';
import { TelaEmailPlataforma } from '@/app/plataforma/(portal)/email/tela-email';
import { TelaBancoDados } from '@/app/plataforma/(portal)/banco-dados/tela-banco-dados';
import { TelaIaPlataforma } from '@/app/plataforma/(portal)/ia/tela-ia';
import { PainelPublicacao } from '@/app/plataforma/(portal)/notificacoes/painel-publicacao';
import { BarraNotificacoes } from '@/app/(shell)/notificacoes/barra-notificacoes';

const PAINEL_EMAIL: PainelEmailPlataformaResposta = {
  contas: [
    {
      id: '11111111-1111-4111-8111-111111111111',
      nome: 'João Silva',
      email: 'joao@macuxifdv.com.br',
      totp_status: 'ativo',
      ativa: true,
      deve_trocar_senha: false,
      assinatura_texto: '',
      assinatura_html: '',
      ultimo_acesso_em: null,
      created_at: '2026-12-05T18:00:00.000Z',
    },
  ],
  caixas_compartilhadas: [],
  config: {
    dominio: 'macuxifdv.com.br',
    api_key_configurada: true,
    api_key_mascara: 're_••••8f2a',
    webhook_secret_configurado: true,
    webhook_secret_mascara: 'whsec_••••3c91',
    aviso_externo_email: null,
    assinatura_padrao_texto: 'Equipe Macuxi',
    assinatura_padrao_html: '',
    limite_diario: 100,
    limite_mensal: 3000,
    dominio_verificado: true,
    mx_ativo: true,
    ultimo_teste_em: null,
    ultimo_teste_ok: null,
    ultimo_teste_mensagem: null,
  },
  metricas: { envios_hoje: 10, envios_mes: 120, entregues_30d: 100, bounces_30d: 0 },
  ultimos_eventos: [],
};

const STATUS_BANCO: StatusBancoResposta = {
  conexao: { conectado: true, latencia_ms: 3, pool_app: 10, pool_worker: 5 },
  servidor: {
    origem: 'superadmin',
    host: '10.42.0.18',
    porta: 5432,
    banco: 'macuxierp',
    versao_pg: '16.4',
    tls_ativo: true,
    tls_modo: 'verify-full',
    tls_versao: 'TLSv1.3',
  },
  uso: {
    tamanho_bytes: 1_000_000_000,
    volume_gib: 20,
    percentual_uso: 5,
    conexoes_ativas: 2,
    conexoes_totais: 8,
    conexoes_maximas: 100,
  },
  migracoes: { ultima_migracao: '0141_ia.sql', aplicada_em_utc: '2026-12-06T10:00:00.000Z' },
  backup: { ultimo_em_utc: '2026-12-06T07:00:00.000Z', situacao: 'ok' },
  maiores_tabelas: [],
  papeis: [],
  pg_auth_members_ok: true,
  controlador_disponivel: true,
  reversao_disponivel: true,
  banco_anterior: { host: '10.42.0.10', porta: 5432, banco: 'macuxierp', salvo_em_utc: '2026-12-05T17:00:00.000Z' },
  atualizado_em_utc: '2026-12-06T12:00:00.000Z',
};

const DADOS_IA: ListarProvedoresIaResposta = {
  cofre_disponivel: true,
  provedores: [
    {
      id: '11111111-1111-4111-8111-111111111101',
      provedor: 'claude',
      modelo_padrao: 'claude-sonnet-4-5',
      ativo: true,
      tem_chave: true,
      chave_prefixo: 'sk-ant...9f1a',
      testado_em: null,
      ultimo_teste_ok: null,
      ultimo_teste_mensagem: null,
      updated_at: '2026-12-06T12:00:00.000Z',
    },
    {
      id: '11111111-1111-4111-8111-111111111102',
      provedor: 'chatgpt',
      modelo_padrao: 'gpt-4o-mini',
      ativo: false,
      tem_chave: false,
      chave_prefixo: null,
      testado_em: null,
      ultimo_teste_ok: null,
      ultimo_teste_mensagem: null,
      updated_at: '2026-12-06T12:00:00.000Z',
    },
    {
      id: '11111111-1111-4111-8111-111111111103',
      provedor: 'gemini',
      modelo_padrao: 'gemini-2.5-flash',
      ativo: false,
      tem_chave: false,
      chave_prefixo: null,
      testado_em: null,
      ultimo_teste_ok: null,
      ultimo_teste_mensagem: null,
      updated_at: '2026-12-06T12:00:00.000Z',
    },
  ],
};

describe('BotaoAtualizar e BarraRodapeAtualizar (MENOS É MAIS + Botões sempre embaixo e juntos)', () => {
  it('renderiza botão secundário padrão com type="button", data-botao-atualizar e rótulo Atualizar', () => {
    const h = renderToStaticMarkup(<BotaoAtualizar />);
    expect(h).toContain('type="button"');
    expect(h).toContain('class="mx-botao-secundario"');
    expect(h).toContain('data-botao-atualizar=""');
    expect(h).toContain('>Atualizar</button>');

    const barra = renderToStaticMarkup(<BarraRodapeAtualizar />);
    expect(barra).toContain('class="rodape-pagina"');
    expect(barra).toContain('role="region"');
    expect(barra).toContain('aria-label="Ações da página"');
    expect(barra).toContain('>Atualizar</button>');
  });

  it('globals.css fixa tanto .rodape-pagina quanto .barra-rodape-lista acima do rodapé legal', () => {
    const css = readFileSync(join(__dirname, '../app/globals.css'), 'utf8');
    expect(css).toContain('.rodape-pagina { position: sticky; bottom: var(--mx-altura-rodape-legal, 44px); z-index: 25;');
    expect(css).toContain('.barra-rodape-lista { position: sticky; bottom: var(--mx-altura-rodape-legal, 44px); z-index: 25;');
  });

  it('TelaEmailPlataforma consolida "Atualizar entregas" no rodapé fixo das 3 abas, sem duplicação nem botão solto', () => {
    const h = renderToStaticMarkup(<TelaEmailPlataforma painelInicial={PAINEL_EMAIL} />);
    expect(h).not.toContain('Atualizar entregas');
    expect(h).not.toContain('rodape-acoes');
    expect(h.match(/class="rodape-pagina bd-rodape"/g)).toHaveLength(3);
    expect(h.match(/data-botao-atualizar=""/g)).toHaveLength(3);
  });

  it('TelaBancoDados (tela única sem abas) exibe exatamente 1 botão Atualizar no rodapé fixo entre Alterar servidor e Reverter', () => {
    const h = renderToStaticMarkup(<TelaBancoDados statusInicial={STATUS_BANCO} />);
    expect(h.match(/class="rodape-pagina bd-rodape"/g)).toHaveLength(1);
    expect(h.match(/data-botao-atualizar=""/g)).toHaveLength(1);
    const barra = h.slice(h.indexOf('class="rodape-pagina bd-rodape"'));
    expect(barra.indexOf('>Alterar servidor</button>')).toBeLessThan(barra.indexOf('data-botao-atualizar=""'));
    expect(barra.indexOf('data-botao-atualizar=""')).toBeLessThan(barra.indexOf('>Reverter</button>'));
  });

  it('TelaIaPlataforma usa rodapé fixo rodape-pagina com Atualizar antes do destrutivo à direita', () => {
    const h = renderToStaticMarkup(<TelaIaPlataforma inicial={DADOS_IA} />);
    const rodape = h.slice(h.indexOf('class="rodape-pagina bd-rodape"'));
    expect(rodape.indexOf('>Salvar</button>')).toBeLessThan(rodape.indexOf('data-botao-atualizar=""'));
    expect(rodape.indexOf('data-botao-atualizar=""')).toBeLessThan(rodape.indexOf('Revogar chave'));
  });

  it('PainelPublicacao (/plataforma/notificacoes) e BarraNotificacoes (/(shell)/notificacoes) exibem Atualizar no rodapé fixo', () => {
    const hPlat = renderToStaticMarkup(<PainelPublicacao publicacoes={[]} empresas={[]} proximoCursor="c2" />);
    expect(hPlat).toContain('class="rodape-pagina"');
    expect(hPlat.match(/data-botao-atualizar=""/g)).toHaveLength(1);
    expect(hPlat.indexOf('Publicar')).toBeLessThan(hPlat.indexOf('data-botao-atualizar=""'));

    const hBko = renderToStaticMarkup(<BarraNotificacoes naoLidas={2} proximoCursor="c2" />);
    expect(hBko).toContain('barra-rodape-lista');
    expect(hBko.match(/data-botao-atualizar=""/g)).toHaveLength(1);
    expect(hBko.indexOf('Marcar todas como lidas')).toBeLessThan(hBko.indexOf('data-botao-atualizar=""'));
  });
});
