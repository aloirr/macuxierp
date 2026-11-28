import { describe, expect, it } from 'vitest';
import { abertosDoAtivo, ativoConfig, GRUPOS_CONFIG, hrefsConfig } from './menu-config';
import { situacaoDoEnvio } from './operacao-fdv';

describe('menu da Config (T-0140)', () => {
  it('Empresas (lista, ficha e nova) marca "Empresas"; a Integração do FDV marca o próprio item', () => {
    expect(ativoConfig('/config')).toBe('/config');
    expect(ativoConfig('/config/empresas/abc')).toBe('/config');
    expect(ativoConfig('/config/empresas/nova')).toBe('/config');
    expect(ativoConfig('/config/integracoes/fdv')).toBe('/config/integracoes/fdv');
    expect(ativoConfig('/config/perfil')).toBeUndefined(); // Meu perfil não marca nenhum item
  });
  it('só o grupo da tela atual abre sozinho: Integrações e o subgrupo Macuxi FDV', () => {
    expect(abertosDoAtivo('/config')).toEqual([]);
    expect(abertosDoAtivo('/config/integracoes/fdv')).toEqual(['integracoes', 'fdv']);
  });
  it('todo href do menu tem tela (sem item órfão)', () => {
    expect(hrefsConfig()).toEqual(['/config', '/config/integracoes/fdv']);
    expect(GRUPOS_CONFIG[0]!.subgrupos[0]!.rotulo).toBe('Macuxi FDV');
  });
});

describe('"Com erro" e "Falha" viram um nome só', () => {
  it('Com erros e Falhou mostram "Com erro", cada um com o tom de origem; o resto segue', () => {
    expect(situacaoDoEnvio('com_erros')).toEqual({ texto: 'Com erro', tom: 'aviso' });
    expect(situacaoDoEnvio('falhou')).toEqual({ texto: 'Com erro', tom: 'erro' });
    expect(situacaoDoEnvio('concluido').texto).toBe('Concluído');
  });
});
