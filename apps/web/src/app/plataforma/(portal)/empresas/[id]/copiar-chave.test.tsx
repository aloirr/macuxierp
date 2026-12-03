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
const bloco = () => renderToStaticMarkup(<LigacaoEntrada empresaId={EMP} dados={leitura} fuso="America/Manaus" />);

describe('Copiar chave nas telas do /config (T-0143 / IN1 na T-0166)', () => {
  it('IN1 (RD-2835): LigacaoEntrada nunca renderiza CopiarChave, olho nem Copiar; mantém apenas o prefixo', () => {
    const h = bloco();
    expect(h).not.toContain('Chave de integração');
    expect(h).not.toContain('>Copiar</button>');
    expect(h).toContain('<dt>Chave</dt>');
    expect(h).toContain('Começa com AbCdEfGh');
  });
  it('o campo isolado nasce mascarado e sem diálogo', () => {
    const h = renderToStaticMarkup(<CopiarChave rotulo="Chave de integração (começa com AbCdEfGh)" obter={vi.fn()} />);
    expect(h).toContain('Chave de integração (começa com AbCdEfGh)');
    expect(h).toContain('••••••••••••');
    expect(h).toContain('>Copiar</button>');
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
