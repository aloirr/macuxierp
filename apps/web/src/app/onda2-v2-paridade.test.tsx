import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/app/(shell)/acesso/perfis/acoes', () => ({
  alterarSituacaoPerfilAcessoAcao: vi.fn(),
  criarPerfilAcessoAcao: vi.fn(),
  editarPerfilAcessoAcao: vi.fn(),
  excluirPerfilAcessoAcao: vi.fn(),
}));
vi.mock('@/app/(shell)/[modulo]/[...pagina]/acoes', () => ({ escrever: vi.fn(), ler: vi.fn() }));

import { CabecalhoCartao } from './cabecalho-cartao';
import { ListaPerfisAcesso, matrizVazia } from '@/components/core/lista-perfis-acesso';
import { Selo } from '@/components/descritor/ui-cliente';
import { TelaBoasVindasInicio } from '@/components/tela-boas-vindas-inicio';

const ler = (rel: string) => readFileSync(join(process.cwd(), 'src', rel), 'utf8');

describe('Onda 2 (V2): paridade ERP ↔ FDV e correções visuais (ACH-3B-11..19, RD-3C-03)', () => {
  it('ACH-3B-11: Login renderiza assinatura horizontal A (altura 32) sobre Azul noite', () => {
    const html = renderToStaticMarkup(<CabecalhoCartao titulo="Acesse sua conta" />);
    expect(html).toContain('<header class="mx-fundo-escuro">');
    expect(html).toContain('height="32"');
    expect(html).toContain('alt="Macuxi ERP"');
  });

  it('ACH-3B-12: popup Nova empresa agrupa Continuar e Cancelar juntos à esquerda (justify-content: flex-start)', () => {
    const css = ler('app/globals.css');
    expect(css).toMatch(/\.rodape-janela-wizard \{[^}]*justify-content: flex-start;/);
    expect(css).not.toMatch(/\.rodape-janela-wizard \{[^}]*justify-content: space-between;/);
  });

  it('ACH-3B-13: barra de ações ancorada no rodapé em listas curtas e + Novo alinhado à esquerda em Pedidos', () => {
    const globals = ler('app/globals.css');
    const pedidoCss = ler('components/pedido/pedido.css');
    expect(globals).toMatch(/\.conteudo \{[^}]*display: flex; flex-direction: column;/);
    expect(globals).toMatch(/\.barra-rodape-lista \{[^}]*margin: auto 0 0;/);
    expect(globals).toMatch(/\.rodape-pagina \{[^}]*margin: auto 0 0;/);
    expect(pedidoCss).not.toMatch(/\.botao-novo-pedido\s*\{\s*margin-left:\s*auto/);
  });

  it('ACH-3B-14: zero Sol laranja em texto sobre fundo claro e sublinhado Azul noite com espaçamento em Nova tabela de preço', () => {
    const globals = ler('app/globals.css');
    const gradeCss = ler('components/cadastros-outros/grade-itens-preco.css');
    expect(globals).not.toMatch(/(?<![-\w])color:\s*var\(--mx-cor-sol-laranja\)/);
    expect(globals).toMatch(/\.bd-atalho-2fa--destaque \{ color: var\(--mx-cor-aviso-texto\);/);
    expect(gradeCss).toContain('border-bottom: 3px solid var(--mx-cor-azul-noite);');
    expect(gradeCss).not.toContain('--mx-cor-sol-laranja');
    expect(gradeCss).toMatch(/\.grade-preco-abas-novo \{[^}]*gap: 16px;/);
    expect(gradeCss).toMatch(/@media \(max-width: 640px\) \{[\s\S]*?min-height: 44px;/);
  });

  it('ACH-3B-17: ListaPerfisAcesso abre popup com ?novo=1 (abrirNovoInicial) e marca perfil-nome como obrigatório (* + required)', () => {
    const html = renderToStaticMarkup(
      <ListaPerfisAcesso
        perfis={[
          {
            id: '00000000-0000-4000-8000-000000000001',
            codigo: 'leitura',
            nome: 'Leitura',
            origem: 'padrao',
            base_perfil: 'leitura',
            escopo: 'Consulta',
            permissoes: matrizVazia(),
            ativo: true,
            usuarios: 1,
            updated_at: '2026-12-03T12:00:00.000Z',
          },
        ]}
        podeGerir
        abrirNovoInicial
      />,
    );
    expect(html).toContain('Novo perfil');
    expect(html).toContain('data-campo-obrigatorio="true"');
    expect(html).toContain('mx-obrigatorio-ast');
    expect(html).toMatch(/<input[^>]*id="perfil-nome"[^>]*required=""/);
    expect(html).toContain('<span class="situacao-ativa-texto">Ativo</span>');
  });

  it('ACH-3B-18: tela Início exibe "Seja bem-vindo!" com hífen', () => {
    const html = renderToStaticMarkup(<TelaBoasVindasInicio />);
    expect(html).toContain('Seja bem-vindo!');
    expect(html).not.toContain('Seja bem vindo!');
  });

  it('ACH-3B-19: filtros curtos em 2 colunas entre 480 e 640 px e proteção da penúltima coluna sob sticky', () => {
    const globals = ler('app/globals.css');
    expect(globals).toMatch(/@media \(min-width: 480px\) and \(max-width: 640px\) \{[\s\S]*?\.filtros \.campo[^{]*\{ grid-column: span 12; \}/);
    expect(globals).toContain('.tabela-rolavel.com-acoes { scroll-padding-right: 6rem; }');
  });

  it('V2: Selo renderiza Ativo/Ativa em texto neutro sem pílula e preserva pílula em status operacional; Parâmetros suporta col-8/col-4', () => {
    expect(renderToStaticMarkup(<Selo selo={{ texto: 'Ativo', tom: 'ok' }} />)).toBe('<span class="situacao-ativa-texto">Ativo</span>');
    expect(renderToStaticMarkup(<Selo selo={{ texto: 'Ativa', tom: 'ok' }} />)).toBe('<span class="situacao-ativa-texto">Ativa</span>');
    expect(renderToStaticMarkup(<Selo selo={{ texto: 'Aprovado', tom: 'ok' }} />)).toBe('<span class="selo selo-ativo">Aprovado</span>');
    expect(renderToStaticMarkup(<Selo selo={{ texto: 'Inativo', tom: 'neutro' }} />)).toBe('<span class="selo selo-inativo">Inativo</span>');
    const globals = ler('app/globals.css');
    expect(globals).toContain('.painel-parametros.painel-col-8 { grid-column: span 8; }');
    expect(globals).toContain('.painel-parametros.painel-col-4 { grid-column: span 4; }');
  });

  it('RD-3C-03: sem "(opcional)" redundante nos rótulos de formulário corrigidos', () => {
    for (const arq of [
      'components/cadastros-outros/janela-tabela-preco.tsx',
      'lib/telas/cadastros.ts',
      'app/plataforma/(portal)/banco-dados/tela-banco-dados.tsx',
      'app/primeira-configuracao/tela-primeira-configuracao.tsx',
      'app/plataforma/(portal)/email/tela-email.tsx',
      'app/plataforma/(portal)/notificacoes/painel-publicacao.tsx',
      'components/descritor/dialogo-escrita.tsx',
    ]) {
      expect(ler(arq), arq).not.toContain('(opcional)');
    }
  });
});
