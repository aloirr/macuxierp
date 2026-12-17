import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CredencialApiRestComWebhooks, EntregaWebhookDlqResumo } from '@macuxierp/platform-sdk/portal-api-rest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), redirect: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { ModalChaveGerada } from './modal-chave-gerada';
import { ModalEndpointsRest } from './modal-endpoints-rest';
import { ModalNovaIntegracaoRest } from './modal-nova-integracao-rest';
import { ModalWebhooksDlq } from './modal-webhooks-dlq';
import { PainelIntegracoesRest } from './painel-integracoes-rest';

const EMPRESA = '11111111-1111-4111-8111-111111111111';
const FUSO = 'America/Manaus';
const ISO = '2026-12-04T09:52:00.000Z';

const credAtiva: CredencialApiRestComWebhooks = {
  id: '22222222-2222-4222-8222-222222222222',
  tenant_id: EMPRESA,
  conector_id: 'macuxi-fdv-prod',
  nome: 'Macuxi FDV',
  chave_prefixo: 'AbCd1234',
  escopos: ['produtos:ler', 'produtos:webhook', 'pedidos:ler', 'pedidos:escrever', 'pedidos:webhook'],
  ativo: true,
  pode_copiar: true,
  substituida_em: null,
  revogada_em: null,
  ultimo_uso_em: ISO,
  criada_em: ISO,
  atualizada_em: ISO,
  webhooks: [
    {
      id: '33333333-3333-4333-8333-333333333333',
      tenant_id: EMPRESA,
      credencial_id: '22222222-2222-4222-8222-222222222222',
      url: 'https://api.macuxifdv.com.br/integracao/v1/webhooks/macuxi-erp',
      eventos: ['cadastros.produto.alterado@v1', 'pedido.pedido.faturado@v1'],
      ativo: true,
      chave_mestra_versao: 1,
      rotacao_ativa: true,
      rotacao_ate: ISO,
      falhas_consecutivas: 0,
      pausado_em: null,
      ultimo_envio_em: ISO,
      ultimo_http: 200,
      ultima_latencia_ms: 142,
      criado_em: ISO,
      atualizado_em: ISO,
    },
  ],
};

const credRevogada: CredencialApiRestComWebhooks = {
  ...credAtiva,
  id: '44444444-4444-4444-8444-444444444444',
  conector_id: 'bi-comercial',
  nome: 'Portal BI Comercial',
  chave_prefixo: 'XyZw9876',
  escopos: ['produtos:ler'],
  ativo: false,
  pode_copiar: false,
  revogada_em: ISO,
  webhooks: [],
};

const entregaDlq: EntregaWebhookDlqResumo = {
  id: '55555555-5555-4555-8555-555555555555',
  tenant_id: EMPRESA,
  webhook_id: '33333333-3333-4333-8333-333333333333',
  evento_id: '66666666-6666-4666-8666-666666666666',
  evento_nome: 'faturamento.nota.autorizada@v1',
  estado: 'dlq',
  tentativas: 10,
  proxima_tentativa_em: ISO,
  ultimo_http: 502,
  ultimo_erro_codigo: 'HTTP_502',
  entregue_em: null,
  criado_em: ISO,
  atualizado_em: ISO,
};

describe('T-0168 Fase 4: PainelIntegracoesRest (Plataforma › Integração)', () => {
  const html = renderToStaticMarkup(
    <PainelIntegracoesRest
      empresaId={EMPRESA}
      empresaNome="Autopeças Norte Ltda"
      empresaCodigo="NORTE-AP"
      fuso={FUSO}
      credenciaisIniciais={[credAtiva, credRevogada]}
      podeEditar
      podeRevogar
      secaoLegada={
        <section className="secao-legada" aria-labelledby="titulo-legada">
          <div className="secao-legada-cab">
            <h2 id="titulo-legada" className="secao-legada-titulo">Conexão legada (Hub FDV)</h2>
            <span className="selo selo-aviso">Legado em transição</span>
          </div>
        </section>
      }
    />,
  );

  it('renderiza Tabela Padrão Modelo 1 com 7 colunas (1 dado por coluna) e selo apenas na exceção', () => {
    expect(html).not.toMatch(/\bSentido\b/i);
    expect([...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1])).toEqual([
      'Sistema',
      'Tipo',
      'Código',
      'Chave',
      'Último contato',
      'Situação da chave',
      'Ações',
    ]);
    expect(html).toContain('Macuxi FDV');
    expect(html).toContain('Portal BI Comercial');
    expect(html).toContain('REST + Webhook');
    expect(html).toContain('Somente leitura');
    // Linha ativa em texto limpo (sem badge verde decorativo); revogada com selo vermelho
    expect(html).toContain('<span class="situacao-ativa-texto">Ativa</span>');
    expect(html).toMatch(/class="tabela-rolavel [^"]*com-acoes [^"]*tabela-integracoes-rest"/);
    expect(html).not.toContain('selo-ativo');
    expect(html).toContain('<span class="selo selo-inativo">Revogada</span>');
    expect(html).toContain('mk_live_AbCd1234••••••••');
    expect(html).toContain('2 integrações · 1 ativa');
  });

  it('T-0159 A2: todas as ações da linha (inclusive Endpoints via principal) ficam no MenuAcoes Ações ▾, sem botão solto na célula e rodapé só com + Nova integração', () => {
    expect(html).toContain('aria-label="Ações de Macuxi FDV"');
    expect(html).not.toContain('botao-linha-rest');
    expect(html).not.toContain('class="mx-botao">Endpoints</button>');
    expect(html).not.toContain('>Revogar</button>');
    expect(html).not.toContain('>Webhooks</button>');
    expect(html).toContain('class="rodape-pagina"');
    // Único botão primário (.mx-botao) da página é "+ Nova integração"
    expect(html.match(/class="mx-botao"/g)).toHaveLength(1);
    expect(html).toContain('>+ Nova integração</button>');
    expect(html).not.toContain('Documentação OpenAPI 3.1');
    expect(html).not.toContain('href="/v1/openapi.json"');
    expect(html).not.toContain('Base REST:');
    expect(html).not.toContain('https://erp.macuxifdv.com.br/v1');
    expect(html).not.toContain('>Editar</button>');
    expect(html).not.toContain('Editar integração');
  });

  it('mantém a seção separada "Conexão legada (Hub FDV)" e respeita permissões de leitura', () => {
    expect(html).toContain('Conexão legada (Hub FDV)');
    expect(html).toContain('Legado em transição');

    const somenteLeitura = renderToStaticMarkup(
      <PainelIntegracoesRest
        empresaId={EMPRESA}
        empresaNome="Autopeças Norte Ltda"
        fuso={FUSO}
        credenciaisIniciais={[credAtiva]}
        podeEditar={false}
        podeRevogar={false}
      />,
    );
    expect(somenteLeitura).toContain('aria-label="Ações de Macuxi FDV"');
    for (const acao of ['>Editar</button>', '>Webhooks</button>', '>Trocar chave</button>', '>Copiar chave</button>', '>Revogar</button>', '>+ Nova integração</button>']) {
      expect(somenteLeitura).not.toContain(acao);
    }
  });
});

describe('T-0168 Fase 4: Modais Nova integração, Chave gerada, Endpoints e Webhooks/DLQ', () => {
  it('ModalNovaIntegracaoRest: exclusivo de criação, Nome do software obrigatório, sem "Sentido", sem presets/atalhos sugeridos, 12 recursos e imutabilidade de notas-fiscais', () => {
    const h = renderToStaticMarkup(
      <ModalNovaIntegracaoRest empresaId={EMPRESA} aoFechar={() => undefined} />,
    );
    expect(h).not.toMatch(/\bSentido\b/i);
    expect(h).toContain('Nova integração');
    expect(h).toMatch(/Nome do software<span class="mx-obrigatorio-ast" aria-hidden="true">\*?<\/span>/);
    expect(h).toContain('Ex.: WinThor, Totvs, Simulador, FDV externo');
    expect(h).toMatch(/Código identificador<span class="mx-obrigatorio-ast" aria-hidden="true">\*?<\/span>/);
    expect(h).toContain('Recursos e permissões (12 recursos)');
    expect(h).toContain('Cadastros (1 a 6)');
    expect(h).toContain('Cadastros (7 a 8)');
    expect(h).not.toContain('/v1/enderecos');
    expect(h).not.toContain('/v1/catalogo');
    for (const proibido of [
      'atalhos-selecao',
      'BI somente leitura',
      'Força de vendas / App externo',
      'Banco do cliente / Simulador',
      'Conector / ERP local',
      'ERP Nuvem',
      'Marcar tudo',
    ]) {
      expect(h, proibido).not.toContain(proibido);
    }
    expect(h).not.toContain('checked=""');
    expect(h).toContain('Imutável (RN-INF-19)');
    expect(h).toContain('aria-label="Ler em /v1/notas-fiscais"');
    expect(h).not.toContain('aria-label="Escrever em /v1/notas-fiscais"');
    expect(h).not.toContain('aria-label="Lote em /v1/pedidos"');
    expect(h).toContain('>Gerar chave</button>');
    expect(h).not.toContain('Editar integração');
  });

  it('ModalChaveGerada: exibe chave criada, fallback credencial_copiada (🔵1) e segredo de webhook', () => {
    const chave = `mk_live_${'z'.repeat(43)}`;
    const h = renderToStaticMarkup(
      <ModalChaveGerada
        dados={{
          tipo: 'credencial_criada',
          software: 'Macuxi FDV',
          codigo: 'macuxi-fdv-prod',
          chave,
          escopos: credAtiva.escopos,
        }}
        aoFechar={() => undefined}
      />,
    );
    expect(h).toContain('Chave gerada');
    expect(h).toContain(chave);
    expect(h).toContain('RN-CORE-42');
    expect(h).toContain('Authorization: Bearer &lt;sua-chave-copiada&gt;');
    expect(h).toContain('X-Macuxi-Conector-Id: macuxi-fdv-prod');
    expect(h).toContain('>Copiar chave</button>');

    const hCopiada = renderToStaticMarkup(
      <ModalChaveGerada
        dados={{
          tipo: 'credencial_copiada',
          software: 'Macuxi FDV',
          codigo: 'macuxi-fdv-prod',
          chave,
          escopos: credAtiva.escopos,
        }}
        aoFechar={() => undefined}
      />,
    );
    expect(hCopiada).toContain('Chave de acesso');
    expect(hCopiada).toContain('cópia automática');
    expect(hCopiada).toContain('RN-CORE-42');
    expect(hCopiada).not.toContain('Chave gerada');

    const hWh = renderToStaticMarkup(
      <ModalChaveGerada
        dados={{
          tipo: 'webhook_segredo',
          software: 'Macuxi FDV',
          codigo: 'macuxi-fdv-prod',
          chave: `whsec_${'w'.repeat(43)}`,
          urlWebhook: 'https://api.macuxifdv.com.br/webhooks',
        }}
        aoFechar={() => undefined}
      />,
    );
    expect(hWh).toContain('Segredo do webhook gerado');
    expect(hWh).toContain('24 h');
    expect(hWh).toContain('>Copiar segredo</button>');
  });

  it('ModalEndpointsRest: modal único de gestão com Nome do software editável, matriz 8+4, URL base com Copiar (sem OpenAPI), Baixar Guia da API (PDF), Copiar chave, Fechar à direita e bloco Webhook com eventos @v1', () => {
    const h = renderToStaticMarkup(
      <ModalEndpointsRest
        empresaId={EMPRESA}
        credencial={credAtiva}
        fuso={FUSO}
        podeEditar
        aoSalvar={() => undefined}
        aoGerarSegredoWebhook={() => undefined}
        aoAbrirWebhooksDlq={() => undefined}
        aoCopiarChave={() => undefined}
        aoFechar={() => undefined}
      />,
    );
    expect(h).toContain('Recursos e permissões · Macuxi FDV');
    expect(h).toContain('Matriz de escopos (12 recursos)');
    expect(h).toContain('Nome do software');
    expect(h).toMatch(/<input[^>]*name="nome"[^>]*value="Macuxi FDV"|<input[^>]*value="Macuxi FDV"[^>]*name="nome"/);
    expect(h).toContain('Cadastros (8 recursos)');
    expect(h).toContain('Operacionais (4 recursos)');
    expect(h).not.toContain('/v1/enderecos');
    expect(h).not.toContain('/v1/catalogo');
    expect(h).toContain('https://erp.macuxifdv.com.br/v1');
    expect(h).toContain('>Copiar</button>');
    expect(h).not.toContain('href="/v1/openapi.json"');
    expect(h).toContain('href="/plataforma/integracoes/guia.pdf"');
    expect(h).toContain('>Baixar Guia da API (PDF)</a>');
    expect(h).toContain('Gerenciar webhooks e fila de falhas');
    expect(h).toContain('cadastros.produto.alterado@v1');
    expect(h).toContain('faturamento.nota.autorizada@v1');
    expect(h).toContain('>Testar webhook</button>');
    expect(h).toContain('>Copiar chave</button>');
    expect(h).toContain('>Salvar</button>');
    expect(h).toContain('class="mx-botao-secundario botao-direita">Fechar</button>');
    expect(h).not.toContain('atalhos-selecao');
    expect(h).not.toContain('BI somente leitura');
    expect(h).not.toContain('Força de vendas / App externo');
    expect(h).not.toContain('Banco do cliente / Simulador');
  });

  it('ModalWebhooksDlq: lista webhooks da credencial e entregas na fila de falhas (DLQ) com ação Reprocessar', () => {
    const h = renderToStaticMarkup(
      <ModalWebhooksDlq
        empresaId={EMPRESA}
        credencial={credAtiva}
        fuso={FUSO}
        podeEditar
        dlqInicial={[entregaDlq]}
        aoAtualizar={() => undefined}
        aoGerarSegredo={() => undefined}
        aoFechar={() => undefined}
      />,
    );
    expect(h).toContain('Webhooks e fila de falhas · Macuxi FDV');
    expect(h).toContain('https://api.macuxifdv.com.br/integracao/v1/webhooks/macuxi-erp');
    expect(h).toContain('Rotação dupla 24 h');
    expect(h).toContain('>Rotacionar segredo</button>');
    expect(h).toContain('>Pausar</button>');
    expect(h).toContain('Fila de falhas (DLQ)');
    expect(h).toContain('faturamento.nota.autorizada@v1');
    expect(h).toContain('HTTP_502');
    expect(h).toContain('aria-haspopup="menu"');
    expect(h).not.toContain('>Reprocessar</button>');
    expect(h).not.toContain('atalhos-selecao');
    expect(h).not.toContain('Principais (6)');

    const hCarregando = renderToStaticMarkup(
      <ModalWebhooksDlq
        empresaId={EMPRESA}
        credencial={credAtiva}
        fuso={FUSO}
        podeEditar
        aoAtualizar={() => undefined}
        aoGerarSegredo={() => undefined}
        aoFechar={() => undefined}
      />,
    );
    expect(hCarregando).toMatch(/<button[^>]*disabled=""[^>]*>↻ Atualizar<\/button>/);
  });

  it('integracoes-rest.css segue tokens @macuxierp/ui e Simulação Enxuta v4 (tabela Modelo 1, sem cor literal, alvo 44px no mobile e campos HTTPS amplos/legíveis)', () => {
    const css = readFileSync(join(__dirname, 'integracoes-rest.css'), 'utf8');
    const globalsCss = readFileSync(join(__dirname, '../../../globals.css'), 'utf8');
    expect(css).not.toMatch(/rgba?\(/);
    expect(css).not.toMatch(/outline:\s*none/);
    expect(css).not.toContain('ui-monospace');
    expect(css).not.toContain('.atalhos-selecao');
    expect(css).toContain('.tabela-integracoes-rest');
    expect(css).toContain('.acoes-linha-rest');
    expect(css).toContain('.rodape-modal-endpoints');
    expect(css).toContain('var(--mx-cor-ativo-fundo)');
    expect(css).toContain('var(--mx-cor-ativo-texto)');
    expect(css).toMatch(/\.campo input\.mono-rest\s*\{[^}]*font-family:\s*var\(--mx-fonte-codigo\);[^}]*font-size:\s*var\(--mx-tamanho-pequeno\);/s);
    expect(css).toMatch(/\.evento-check input\.mx-checkbox\s*\{[^}]*width:\s*16px;/s);
    expect(globalsCss).toContain('.formulario > .campo.campo-col-9 { grid-column: span 9; }');
    expect(css).toMatch(/@media \(max-width: 640px\)\s*\{\s*\.formulario > \.campo\.campo-col-7\s*\{\s*grid-column: 1 \/ -1;/);
    expect(css).toContain('min-height: 44px');
    expect(css).toContain('flex: 1 1 100%');
    expect(css).toContain('grid-column: 1 / -1');
    expect(css).toMatch(/\.cartao-tabela > \.tabela-rolavel\.tabela-integracoes-rest\s*\{\s*scroll-snap-type: none;/);
    expect(css).toMatch(/\.cartao-tabela > \.tabela-rolavel\.tabela-integracoes-rest th:first-child,\s*\.cartao-tabela > \.tabela-rolavel\.tabela-integracoes-rest td:first-child\s*\{[^}]*position: static;/s);
  });

  it('selecionar todos da linha e selecionar todos os endpoints respeitam RN-INF-19 e exibem controles na matriz', async () => {
    const {
      TODOS_ESCOPOS_MATRIZ,
      alternarLinhaMatriz,
      alternarTodosEscoposMatriz,
      escoposDoRecursoMatriz,
      estadoSelecaoEscopos,
    } = await import('@/lib/config/api-rest');

    const linhaFiliais = alternarLinhaMatriz([], 'filiais', true);
    expect(linhaFiliais).toEqual(['filiais:ler', 'filiais:escrever', 'filiais:lote', 'filiais:webhook']);
    expect(alternarLinhaMatriz(linhaFiliais, 'filiais', false)).toEqual([]);

    // RN-INF-19: notas-fiscais nunca ganha escrever nem lote ao marcar toda a linha
    const linhaNotas = alternarLinhaMatriz([], 'notas-fiscais', true);
    expect(linhaNotas).toEqual(['notas-fiscais:ler', 'notas-fiscais:webhook']);

    const todos = alternarTodosEscoposMatriz(true);
    expect(todos).toEqual([...TODOS_ESCOPOS_MATRIZ]);
    expect(todos).not.toContain('notas-fiscais:escrever');
    expect(todos).not.toContain('notas-fiscais:lote');
    expect(alternarTodosEscoposMatriz(false)).toEqual([]);

    expect(estadoSelecaoEscopos(new Set(todos), TODOS_ESCOPOS_MATRIZ)).toEqual({ todos: true, parcial: false });
    expect(estadoSelecaoEscopos(new Set(['filiais:ler']), escoposDoRecursoMatriz('filiais'))).toEqual({
      todos: false,
      parcial: true,
    });

    const html = renderToStaticMarkup(
      <ModalEndpointsRest
        empresaId={EMPRESA}
        credencial={credAtiva}
        fuso={FUSO}
        podeEditar
        aoSalvar={() => undefined}
        aoGerarSegredoWebhook={() => undefined}
        aoAbrirWebhooksDlq={() => undefined}
        aoFechar={() => undefined}
      />,
    );
    expect(html).toContain('Selecionar todos os endpoints');
    expect(html).toContain('data-testid="integracao.matriz-selecionar-todos"');
    expect(html).toContain('aria-label="Selecionar todos em /v1/filiais"');
    expect(html).toContain('aria-label="Selecionar todos em /v1/notas-fiscais"');
  });
});
