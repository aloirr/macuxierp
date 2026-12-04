import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/lib/acoes-cliente', () => ({
  iniciarCadastroTotpAcao: vi.fn(),
  ativarTotpAcao: vi.fn(),
  confirmarSegundoFatorAcao: vi.fn(),
}));

import { FormularioSegundoFator, formatarChaveBase32 } from './formulario';

describe('T-0090: tela de segundo fator do /plataforma (ADR 0012 §7-A; Regras 11 e 12)', () => {
  it('modo cadastrar exibe chave Base32 formatada, link otpauth:// sem e-mail e única barra de botões no rodapé', () => {
    const html = renderToStaticMarkup(
      <FormularioSegundoFator
        modo="cadastrar"
        cadastroInicial={{
          segredo_base32: 'JBSWY3DPEHPK3PXP',
          otpauth_uri: 'otpauth://totp/Macuxi%20ERP:Operador?secret=JBSWY3DPEHPK3PXP&issuer=Macuxi%20ERP',
        }}
      />,
    );
    expect(formatarChaveBase32('JBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP');
    expect(html).toContain('JBSW Y3DP EHPK 3PXP');
    expect(html).toContain('otpauth://totp/Macuxi%20ERP:Operador');
    expect(html).not.toContain('@');
    expect(html.match(/class="barra-acoes barra-bloco"/g)).toHaveLength(1);
    expect(html).toContain('Ativar autenticador');
    expect(html).toContain('Copiar chave');
  });

  it('modo verificar exibe campo de 6 dígitos e botões juntos no rodapé', () => {
    const html = renderToStaticMarkup(<FormularioSegundoFator modo="verificar" />);
    expect(html).toContain('Código de 6 dígitos');
    expect(html).toContain('Usar código de recuperação');
    expect(html).toContain('Confirmar');
    expect(html.match(/class="barra-acoes barra-bloco"/g)).toHaveLength(1);
  });
});
