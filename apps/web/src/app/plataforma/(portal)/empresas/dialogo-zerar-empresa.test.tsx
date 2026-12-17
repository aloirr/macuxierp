import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ZeragemPedidosResposta } from '@macuxierp/pedido/contracts';
import { CADASTROS_ZERAR_PORTAL, FRASE_ZERAR_DADOS, ZeragemPlataformaResposta } from '@macuxierp/platform-sdk';
import { DialogoZerarEmpresa } from './dialogo-zerar-empresa';

const EMPRESA = { id: '11111111-1111-4111-8111-111111111111', nome: 'Autopeças Modelo Homologação' };

describe('DialogoZerarEmpresa (Plataforma › Empresas)', () => {
  it('renderiza seletor enxuto, contagens reais da prévia, linha Mantém fixa e botão Zerar desabilitado até digitar ZERAR', () => {
    const previaCadastros = ZeragemPlataformaResposta.parse({
      empresa_id: EMPRESA.id,
      simulado: true,
      efetivos: [...CADASTROS_ZERAR_PORTAL],
      apagados: [{ tabela: 'produto', quantidade: 1132 }],
      anulados: [],
      mantidos: [],
      bloqueios: [],
      sem_chave: 0,
      inativacao_fdv: [],
    });
    const previaPedidos = ZeragemPedidosResposta.parse({
      empresa_id: EMPRESA.id,
      simulado: true,
      apagados: [{ tabela: 'pedido', quantidade: 14 }],
      apagados_fdv: 0,
      mantidos: [],
    });
    const h = renderToStaticMarkup(
      <DialogoZerarEmpresa
        empresa={EMPRESA}
        previaCadastrosInicial={previaCadastros}
        previaPedidosInicial={previaPedidos}
        aoFechar={() => undefined}
        aoConcluir={() => undefined}
      />,
    );
    expect(h).toContain('Zerar dados · Autopeças Modelo Homologação');
    expect(h).toContain('O que zerar');
    expect(h).toContain('Tudo (cadastros e pedidos)');
    expect(h).toContain('Só pedidos não faturados');
    expect(h).toContain('Cadastros específicos');
    expect(h).toContain('Apaga 14 pedidos não faturados e 1.132 registros dos 8 cadastros no ERP e inativa nas integrações conectadas.');
    expect(h).toContain('Mantém: empresa, plano, usuários, perfis e notas fiscais em produção.');
    expect(h).toContain(`Digite <strong class="frase-confirmar">${FRASE_ZERAR_DADOS}</strong> para confirmar`);
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>Zerar<\/button>/);
    expect(h.indexOf('>Cancelar<')).toBeLessThan(h.indexOf('mx-botao-destrutivo'));
  });
});
