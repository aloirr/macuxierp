import { describe, expect, it, vi } from 'vitest';
import { gerarGuiaApiRestPdf } from './guia-api-pdf';

const mocks = vi.hoisted(() => ({
  tokenConfig: vi.fn(),
  temSessaoBko: vi.fn(),
}));

vi.mock('@/lib/config/sessao', () => ({ tokenConfig: mocks.tokenConfig }));
vi.mock('@/lib/sessao', () => ({ temSessaoBko: mocks.temSessaoBko }));

import { GET } from '@/app/plataforma/integracoes/guia.pdf/route';

describe('Guia da API REST v1 em PDF (Simulação Enxuta v4)', () => {
  it('gera PDF 1.4 válido com cabeçalho, URL base, 12 recursos (sem /v1/enderecos nem /v1/catalogo), arvore_catalogo em produtos e eventos de webhook', () => {
    const bytes = gerarGuiaApiRestPdf();
    const texto = Buffer.from(bytes).toString('latin1');
    expect(texto.startsWith('%PDF-1.4\n')).toBe(true);
    expect(texto.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(texto).toContain('Macuxi ERP - Guia da API REST v1');
    expect(texto).toContain('https://erp.macuxifdv.com.br/v1');
    expect(texto).toContain('4. Endpoints disponiveis \\(12 recursos\\)');
    expect(texto).toContain('Grupo A - Cadastros \\(8 recursos\\)');
    expect(texto).toContain('/v1/produtos');
    expect(texto).toContain('arvore_catalogo');
    expect(texto).toContain('/v1/notas-fiscais');
    expect(texto).not.toContain('/v1/enderecos');
    expect(texto).not.toContain('/v1/catalogo');
    expect(texto).not.toContain('cadastros.cliente_endereco.alterado@v1');
    expect(texto).not.toContain('cadastros.catalogo_no.alterado@v1');
    expect(texto).toContain('faturamento.nota.autorizada@v1');
    expect(texto).toContain('Integracao Minima \\(Dia 1\\)');
    expect(texto).toContain('x-macuxi-obrigatorio-mvp');
    expect(texto).toContain('POST /v1/pedidos/{id}/retorno');
    expect(texto).toContain('chave natural limpa do ERP de origem');
    expect(texto).toContain('8 MiB');
    expect(texto).toContain('Pagina 1 de ');
  });

  it('GET /plataforma/integracoes/guia.pdf exige sessão (401 sem sessão; 200 application/pdf autenticado)', async () => {
    mocks.tokenConfig.mockResolvedValueOnce(null);
    mocks.temSessaoBko.mockResolvedValueOnce(false);
    const semSessao = await GET();
    expect(semSessao.status).toBe(401);

    mocks.tokenConfig.mockResolvedValueOnce('tok-portal');
    mocks.temSessaoBko.mockResolvedValueOnce(false);
    const ok = await GET();
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('application/pdf');
    expect(ok.headers.get('content-disposition')).toContain('macuxi-erp-guia-api-v1.pdf');
    const corpo = Buffer.from(await ok.arrayBuffer()).toString('latin1');
    expect(corpo.startsWith('%PDF-1.4')).toBe(true);
  });
});
