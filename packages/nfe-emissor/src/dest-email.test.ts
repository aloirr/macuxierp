/**
 * Teste dedicado de `<dest><email>` no XML NF-e 4.00 validado contra o XSD oficial `PL_010g` (T-0081).
 */
import { validarXsd } from '@macuxierp/nfe-sefaz';
import { describe, expect, it } from 'vitest';
import { criarEmissorNFe } from './emissor';
import type { NotaParaEmissaoEntrada } from './entrada';
import { a1DeTesteAberto } from './testes/a1';
import { vendaSimplesAm as notaBase } from './testes/notas';

const emissor = criarEmissorNFe();
const { a1 } = a1DeTesteAberto();

describe('T-0081: <dest><email> no XML NF-e 4.00 validado pelo XSD PL_010g', () => {
  it('inclui <email> ao final de <dest> quando informado e valida no XSD PL_010g', async () => {
    const entrada: NotaParaEmissaoEntrada = {
      ...notaBase,
      dest: { ...notaBase.dest!, email: 'fiscal@cliente-teste.exemplo.br' },
    };
    const assinada = emissor.assinar(emissor.montar(entrada).xml, a1);
    expect(assinada.xml).toContain('<email>fiscal@cliente-teste.exemplo.br</email></dest>');
    expect((await validarXsd(assinada.xml, 'nfe')).erros).toEqual([]);
  });

  it('omite <email> em <dest> quando não informado e valida no XSD PL_010g', async () => {
    const { email: _omitido, ...destSemEmail } = notaBase.dest!;
    const entrada: NotaParaEmissaoEntrada = { ...notaBase, dest: destSemEmail };
    const assinada = emissor.assinar(emissor.montar(entrada).xml, a1);
    const blocoDest = /<dest>[\s\S]*?<\/dest>/.exec(assinada.xml)?.[0] ?? '';
    expect(blocoDest).not.toContain('<email>');
    expect((await validarXsd(assinada.xml, 'nfe')).erros).toEqual([]);
  });
});
