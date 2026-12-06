import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PortalEntradaLeitura } from '@macuxierp/platform-sdk';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), redirect: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { situacoes } from '@/lib/config/cargas-fixtures';
import { AbaIntegracao } from './aba-integracao';

const ID = '11111111-1111-4111-8111-111111111111';
const entrada = PortalEntradaLeitura.parse({ credenciais: [{ conector_id: 'erp-cliente', prefixo: 'AbCdEfGh', criada_em: '2026-11-26T15:00:00.000Z', revogada_em: null }], ultimo_sinal: null, lotes: [] });
const render = () => renderToStaticMarkup(<AbaIntegracao empresaId={ID} fuso="America/Manaus" entrada={entrada} cargas={situacoes({ filial: { situacao: 'carregado', quantidade: 1 } })} />);

describe('T-0140: aba Integrações da ficha só com "Sistema do cliente → ERP"', () => {
  it('T-0161: dois blocos, "Chave da API e status" e "Cadastros"; sem a tabela de envios separada; nada do FDV', () => {
    const h = render();
    expect(h.match(/<section class="bloco ligacao"/g)).toHaveLength(1);
    expect(h).toContain('id="h-ligacao-entrada"');
    expect(h).toContain('>Chave da API e status</h2>');
    expect(h).toContain('id="h-cadastros-entrada"');
    expect(h.indexOf('id="h-ligacao-entrada"')).toBeLessThan(h.indexOf('id="h-cadastros-entrada"'));
    expect(h).toMatch(/<caption[^>]*>Cadastros recebidos<\/caption>/);
    for (const fora of ['Envios do sistema do cliente ao ERP', 'h-envios-recentes', 'h-ligacao-saida', 'Cadastros enviados', 'h-cadastros-fdv', 'Envios ao Macuxi FDV', 'Testar conexão', 'Zerar pedidos', 'Registros por lote']) expect(h).not.toContain(fora);
  });
  it('RD-2835 / IN1: uma barra só no rodapé do bloco da chave com link para Plataforma › Integração; sem Trocar chave, Copiar, Revogar nem Atualizar solto, e Atualizar apenas no rodapé fixo', () => {
    const h = render();
    const lig = h.slice(h.indexOf('id="h-ligacao-entrada"'), h.indexOf('id="h-cadastros-entrada"'));
    expect(lig.match(/class="barra-acoes barra-bloco"/g)).toHaveLength(1);
    expect(lig).toContain(`href="/plataforma/integracoes?empresa=${ID}"`);
    expect(lig).toContain('>Gerenciar em Integração</a>');
    for (const fora of ['Trocar chave', 'Revogar', 'Copiar', '👁', 'Atualizar']) expect(lig).not.toContain(fora);
    expect(h.match(/data-botao-atualizar=""/g)).toHaveLength(1);
    expect(h.indexOf('class="rodape-pagina"')).toBeGreaterThan(h.indexOf('id="h-cadastros-entrada"'));
  });
  it('a ficha mostra o começo da chave em texto comum, sem fonte de código', () => {
    const h = render();
    expect(h).toContain('Começa com AbCdEfGh');
    expect(h).not.toMatch(/<dd class="codigo/);
  });
});
