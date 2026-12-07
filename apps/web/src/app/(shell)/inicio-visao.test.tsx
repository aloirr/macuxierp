import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { assinaturaAPositivo, paraDataUri } from '@macuxierp/ui/marca';
import { TelaBoasVindasInicio } from '@/components/tela-boas-vindas-inicio';
import { InicioVisao } from './inicio-visao';

describe('Tela de Início padrão do Macuxi ERP (BKO e Superadmin)', () => {
  it('renderiza a logomarca oficial positiva Macuxi ERP centralizada e a mensagem exata "Seja bem vindo!"', () => {
    const h = renderToStaticMarkup(<InicioVisao />);
    expect(h).toContain('data-testid="tela-inicio-boas-vindas"');
    expect(h).toContain('<h1 id="titulo-inicio" class="sr-only">Início</h1>');
    expect(h).toContain('alt="Macuxi ERP"');
    expect(h).toContain(paraDataUri(assinaturaAPositivo));
    expect(h).toContain('<p class="tela-inicio-mensagem">Seja bem vindo!</p>');
    expect(h).not.toContain('class="atalho"');
    expect(h).not.toContain('data-botao-atualizar');
  });

  it('TelaBoasVindasInicio e InicioVisao entregam exatamente o mesmo HTML limpo (MENOS É MAIS)', () => {
    expect(renderToStaticMarkup(<InicioVisao />)).toBe(renderToStaticMarkup(<TelaBoasVindasInicio />));
  });
});
