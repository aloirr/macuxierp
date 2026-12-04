import type { FichaAssinatura, Plano } from '@macuxierp/platform-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/lib/acoes-cliente', () => ({
  trocarPlanoAcao: vi.fn(),
}));

import { BlocoPlano, formatarReais } from './bloco-plano';

const PLANO_ESSENCIAL: Plano = {
  id: '00000000-0000-4000-8000-000000000101',
  codigo: 'essencial',
  versao: 1,
  nome: 'Essencial',
  ordem: 1,
  ativo: true,
  modalidade: 'por_usuario',
  preco_mensal_centavos: 19900,
  preco_por_vendedor_centavos: 0,
  minimo_mensal_centavos: 0,
  limite_usuarios: 2,
  limite_filiais_emissoras: 1,
  modulos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal'],
  adicionais: [{ codigo: 'usuario_extra', preco_unitario_centavos: 4900, incluidos: 0 }],
  meses_gratis_anual: 2,
  dias_teste: 14,
  cobranca: true,
};

const FICHA: FichaAssinatura = {
  id: '00000000-0000-4000-8000-000000000201',
  tenant_id: '00000000-0000-4000-8000-0000000000e1',
  plano: PLANO_ESSENCIAL,
  ciclo: 'mensal',
  adicionais: {},
  teste_ate: null,
  teste_vencido: false,
  paga: true,
  vendedores_fdv: null,
  vendedores_fdv_em: null,
  usuarios: { contratado: 2, em_uso: 1 },
  filiais_emissoras: { contratado: 1, em_uso: 1 },
  modulos_do_plano: PLANO_ESSENCIAL.modulos,
  valor_mensal_centavos: 19900,
  valor_anual_centavos: 199000,
};

describe('T-0054: BlocoPlano da aba Empresa (ADR 0022; Regras 11 e 12)', () => {
  it('renderiza nome do plano, medidores de Usuários e Filiais emissoras e única barra de botões no rodapé', () => {
    const html = renderToStaticMarkup(
      <BlocoPlano empresaId={FICHA.tenant_id} assinatura={FICHA} planos={[PLANO_ESSENCIAL]} />,
    );
    expect(html).toContain('Plano e licenças');
    expect(html).toContain('Essencial');
    expect(html).toContain('1 de 2');
    expect(html).toContain('1 de 1');
    expect(html).toContain('Trocar plano');
    expect(html.match(/class="barra-acoes barra-bloco"/g)).toHaveLength(1);
    expect(formatarReais(19900)).toContain('199,00');
  });

  it('quando sem assinatura vinculada, exibe estado vazio e botão Definir plano', () => {
    const html = renderToStaticMarkup(
      <BlocoPlano empresaId={FICHA.tenant_id} assinatura={null} planos={[PLANO_ESSENCIAL]} />,
    );
    expect(html).toContain('ainda não possui assinatura vinculada');
    expect(html).toContain('Definir plano');
  });
});
