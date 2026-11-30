import { PortalEntradaLeitura } from '@macuxierp/platform-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), redirect: vi.fn() }));
vi.mock('../acoes-entrada', () => ({ gerarChaveEntradaAcao: vi.fn(), revogarChaveEntradaAcao: vi.fn() }));
vi.mock('../acoes-copiar-chave', () => ({ copiarChaveEntradaAcao: vi.fn(), copiarChaveFdvAcao: vi.fn() }));

import { CopiarChave, DialogoSenha } from './copiar-chave';
import { LigacaoEntrada } from './ligacao-entrada';

const EMP = '11111111-1111-4111-8111-111111111111';
const leitura = PortalEntradaLeitura.parse({
  credenciais: [{ conector_id: 'erp-cliente', prefixo: 'AbCdEfGh', criada_em: '2026-11-26T15:00:00.000Z', revogada_em: null }],
  ultimo_sinal: null,
  lotes: [],
});
const bloco = (podeCopiar?: boolean) => renderToStaticMarkup(<LigacaoEntrada empresaId={EMP} dados={leitura} fuso="America/Manaus" podeCopiar={podeCopiar} />);

describe('Copiar chave nas telas do /config (T-0143)', () => {
  it('sem ser Administração: nada de campo, olho nem "Copiar"; a ficha segue com a Chave', () => {
    const h = bloco(false);
    expect(h).not.toContain('Chave de integração');
    expect(h).not.toContain('>Copiar</button>');
    expect(h).toContain('<dt>Chave</dt>');
  });
  it('Administração: campo mascarado com olho e Copiar juntos; a Chave sai da ficha e o começo vai no rótulo; nada em claro', () => {
    const h = bloco(true);
    expect(h).toContain('Chave de integração (começa com AbCdEfGh)');
    expect(h).toContain('••••••••••••');
    expect(h).toContain('>Copiar</button>');
    expect(h).not.toContain('<dt>Chave</dt>');
    expect(h).not.toContain('role="dialog"');
    // uma barra de botões só no rodapé do bloco (Trocar e Revogar), regra 12
    expect(h.match(/barra-bloco/g)).toHaveLength(1);
    expect(h).toContain('>Trocar chave</button>');
  });
  it('o campo isolado nasce mascarado e sem diálogo', () => {
    const h = renderToStaticMarkup(<CopiarChave obter={vi.fn()} />);
    expect(h).toContain('role="status"');
    expect(h).not.toContain('role="dialog"');
  });
  it('diálogo da senha: campo password sem valor, aviso de que não é guardada, Confirmar e Cancelar juntos no rodapé', () => {
    const h = renderToStaticMarkup(<DialogoSenha obter={vi.fn()} aoConcluir={vi.fn()} />);
    expect(h).toContain('type="password"');
    expect(h).not.toMatch(/value="[^"]+"/);
    expect(h).toContain('Ela não é guardada.');
    expect(h).toContain('>Confirmar</button>');
    expect(h).toContain('>Cancelar</button>');
    expect(h.match(/barra-acoes/g)).toHaveLength(1);
  });
});
