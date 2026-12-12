import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BlocoUnidadesProduto } from './bloco-unidades-produto';
import { BlocoEnderecosCliente } from './bloco-enderecos-cliente';

describe('Blocos dedicados de Cadastros (Frente B — aprovado em 05/12/2026)', () => {
  it('BlocoUnidadesProduto renderiza Unidade base e Caixa Master lado a lado (6 + 6)', () => {
    const h = renderToStaticMarkup(
      <BlocoUnidadesProduto
        valores={{
          unidade_comercial: 'UN',
          ean: '7891234567895',
          caixa_master_unidade: 'CX',
          caixa_master_quantidade: '12',
          caixa_master_ean: '7891234567802',
        }}
        erros={{}}
        ocupado={false}
        onChange={() => undefined}
      />,
    );
    expect(h).toContain('Unidades de medida');
    expect(h).toContain('Caixa Master');
    expect(h.match(/Unidade base/g)).toHaveLength(1);
    expect(h.match(/EAN\/GTIN/g)).toHaveLength(2);
    expect(h).toContain('Quantidade');
    expect(h).toContain('value="UN"');
    expect(h).toContain('value="CX"');
    expect(h).toContain('value="12"');
  });

  it('BlocoEnderecosCliente renderiza os 3 endereços com Mesmo endereço principal, Copiar do endereço principal e campos IBGE', () => {
    const h = renderToStaticMarkup(
      <BlocoEnderecosCliente
        valores={{
          end_cep: '69058795',
          end_logradouro: 'Av. Constantino Nery',
          end_numero: '500',
          end_bairro: 'Flores',
          end_uf: 'AM',
          end_codigo_uf: '13',
          end_municipio_ibge: '1302603',
          end_cob_mesmo_principal: 'true',
          end_ent_mesmo_principal: 'false',
          end_ent_uf: 'AM',
          end_ent_municipio_ibge: '1302603',
          end_ent_bairro: 'Aleixo',
        }}
        erros={{}}
        ocupado={false}
        onPatch={() => undefined}
      />,
    );
    expect(h).toContain('Endereço Principal (Receita Federal)');
    expect(h).toContain('Endereço de Cobrança');
    expect(h).toContain('Endereço de Entrega');
    expect(h).toContain('Mesmo endereço principal');
    expect(h).toContain('Copiar do endereço principal');
    expect(h).toContain('Cód. UF');
    expect(h).toContain('value="13"');
    expect(h).toContain('Município (IBGE)');
    expect(h).toContain('value="1302603"');
    expect(h).toContain('value="Flores"');
    expect(h).toContain('value="Aleixo"');
  });
});
