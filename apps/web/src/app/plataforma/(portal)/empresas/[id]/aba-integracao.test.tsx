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
  it('uma ligação, com a ficha, os cadastros recebidos e os envios do sistema do cliente; nada do FDV', () => {
    const h = render();
    expect(h.match(/<section class="bloco ligacao"/g)).toHaveLength(1);
    expect(h).toContain('id="h-ligacao-entrada"');
    for (const legenda of ['Cadastros recebidos', 'Envios do sistema do cliente ao ERP']) expect(h).toMatch(new RegExp(`<caption[^>]*>${legenda}</caption>`));
    for (const fora of ['h-ligacao-saida', 'Cadastros enviados', 'Chave da API e status', 'h-cadastros-fdv', 'Visualizar log', 'Envios ao Macuxi FDV', 'Testar conexão', 'Zerar pedidos', 'Registros por lote']) expect(h).not.toContain(fora);
  });
  it('uma barra no cartão (Trocar chave e, à direita, Revogar chave) e um Atualizar na barra do bloco de envios', () => {
    const h = render();
    const lig = h.slice(h.indexOf('id="h-ligacao-entrada"'), h.indexOf('id="h-envios-recentes"'));
    expect(lig.match(/class="barra-acoes barra-bloco"/g)).toHaveLength(1);
    expect(lig).toMatch(/>Trocar chave<\/button><button[^>]*botao-perigo-contorno botao-direita[^>]*>Revogar chave<\/button>/);
    expect(h.match(/>Atualizar<\/button>/g)).toHaveLength(1);
    expect(h.indexOf('>Atualizar</button>')).toBeGreaterThan(h.indexOf('id="h-envios-recentes"'));
  });
  it('a ficha mostra o começo da chave em texto comum, sem fonte de código', () => {
    const h = render();
    expect(h).toContain('Começa com AbCdEfGh');
    expect(h).not.toMatch(/<dd class="codigo/);
  });
});
