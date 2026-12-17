import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MENSAGENS_EXCLUIR_EMPRESA_WEB, type PreviaExcluirEmpresaWeb } from '@/lib/config/empresa-excluir';
import { DialogoExcluirEmpresa } from './dialogo-excluir-empresa';

const EMPRESA = {
  id: '11111111-1111-4111-8111-111111111111',
  nome: 'Autopeças Modelo Homologação',
  slug: 'homolog01',
  codigo: 'HOMOLOG01',
};

const previaBase = (extra: Partial<PreviaExcluirEmpresaWeb> = {}): PreviaExcluirEmpresaWeb => ({
  empresa_id: EMPRESA.id,
  codigo: 'HOMOLOG01',
  pode_excluir: true,
  motivo_bloqueio: null,
  notas_producao: 0,
  notas_homologacao: 2,
  pedidos: 3,
  usuarios: 1,
  ...extra,
});

describe('DialogoExcluirEmpresa (Plataforma › Empresas · paridade FDV ADR 0052)', () => {
  it('liberada (homologação): exibe frase única enxuta, campo código, CampoSenha ("Sua senha") e Excluir desabilitado à direita', () => {
    const h = renderToStaticMarkup(
      <DialogoExcluirEmpresa
        empresa={EMPRESA}
        previaInicial={previaBase()}
        aoFechar={() => undefined}
        aoExcluir={() => undefined}
      />,
    );
    expect(h).toContain('Excluir empresa · Autopeças Modelo Homologação');
    expect(h).toContain(
      'Remove permanentemente cadastros, pedidos, notas de homologação, integrações e usuários.',
    );
    expect(h).toContain('Digite <strong class="frase-confirmar">HOMOLOG01</strong> para confirmar');
    expect(h).toContain('Sua senha');
    expect(h).not.toContain('Sua senha atual');
    expect(h).toContain('type="password"');
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>Excluir<\/button>/);
    expect(h.indexOf('>Cancelar<')).toBeLessThan(h.indexOf('mx-botao-destrutivo'));
  });

  it('trava fiscal (produção): bloqueia exclusão com parágrafo único sem repetição e deixa só Fechar', () => {
    const h = renderToStaticMarkup(
      <DialogoExcluirEmpresa
        empresa={EMPRESA}
        previaInicial={previaBase({ pode_excluir: false, motivo_bloqueio: 'producao_fiscal', notas_producao: 4 })}
        aoFechar={() => undefined}
        aoExcluir={() => undefined}
      />,
    );
    expect(h).toContain(MENSAGENS_EXCLUIR_EMPRESA_WEB.travaFiscal);
    expect(h).not.toContain('4 notas fiscais em produção.');
    expect(h).toContain('>Fechar<');
    expect(h).not.toContain('mx-botao-destrutivo');
    expect(h).not.toContain('Sua senha');
  });

  it('empresa do sistema: bloqueia exclusão e deixa só Fechar', () => {
    const h = renderToStaticMarkup(
      <DialogoExcluirEmpresa
        empresa={EMPRESA}
        previaInicial={previaBase({ pode_excluir: false, motivo_bloqueio: 'empresa_sistema', notas_producao: 0 })}
        aoFechar={() => undefined}
        aoExcluir={() => undefined}
      />,
    );
    expect(h).toContain(MENSAGENS_EXCLUIR_EMPRESA_WEB.empresaSistema);
    expect(h).toContain('>Fechar<');
    expect(h).not.toContain('mx-botao-destrutivo');
  });
});
