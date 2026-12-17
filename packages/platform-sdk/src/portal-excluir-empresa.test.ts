import { describe, expect, it } from 'vitest';
import {
  CAMINHOS_EXCLUIR_EMPRESA_PLATAFORMA,
  codigoConfirmacaoEmpresaConfere,
  ExcluirEmpresaEntrada,
  ExcluirEmpresaResposta,
  PreviaExcluirEmpresaResposta,
} from './portal-excluir-empresa';

const UUID = '11111111-1111-4111-8111-111111111111';

describe('portal-excluir-empresa', () => {
  it('define caminhos relativos ao prefixo de plataforma', () => {
    expect(CAMINHOS_EXCLUIR_EMPRESA_PLATAFORMA).toEqual({
      previa: '/empresas/:id/excluir/previa',
      excluir: '/empresas/:id/excluir',
    });
  });

  it('valida prévia liberada e prévia bloqueada pela trava fiscal', () => {
    expect(
      PreviaExcluirEmpresaResposta.parse({
        empresa_id: UUID,
        codigo: 'HOMOLOG01',
        pode_excluir: true,
        motivo_bloqueio: null,
        notas_producao: 0,
        notas_homologacao: 2,
        pedidos: 4,
        usuarios: 2,
      }).pode_excluir,
    ).toBe(true);

    expect(
      PreviaExcluirEmpresaResposta.parse({
        empresa_id: UUID,
        codigo: 'PROD01',
        pode_excluir: false,
        motivo_bloqueio: 'producao_fiscal',
        notas_producao: 3,
        notas_homologacao: 0,
        pedidos: 10,
        usuarios: 5,
      }).motivo_bloqueio,
    ).toBe('producao_fiscal');

    expect(() =>
      PreviaExcluirEmpresaResposta.parse({
        empresa_id: UUID,
        codigo: 'PROD01',
        pode_excluir: false,
        motivo_bloqueio: 'motivo_invalido',
        notas_producao: 0,
        notas_homologacao: 0,
        pedidos: 0,
        usuarios: 0,
      }),
    ).toThrow();
  });

  it('valida entrada e resposta da exclusão (strict, trim no código)', () => {
    expect(ExcluirEmpresaEntrada.parse({ codigo_confirmacao: '  HOMOLOG01  ' })).toEqual({
      codigo_confirmacao: 'HOMOLOG01',
    });
    expect(() => ExcluirEmpresaEntrada.parse({ codigo_confirmacao: '   ' })).toThrow();
    expect(() => ExcluirEmpresaEntrada.parse({ codigo_confirmacao: 'A', extra: 1 })).toThrow();

    expect(
      ExcluirEmpresaResposta.parse({
        empresa_id: UUID,
        codigo: 'HOMOLOG01',
        excluida: true,
        apagados: [{ tabela: 'plataforma.tenant', quantidade: 1 }],
      }).excluida,
    ).toBe(true);
  });

  it('confere código de confirmação ignorando espaços e caixa', () => {
    expect(codigoConfirmacaoEmpresaConfere(' homolog01 ', 'HOMOLOG01')).toBe(true);
    expect(codigoConfirmacaoEmpresaConfere('HOMOLOG01', 'homolog01')).toBe(true);
    expect(codigoConfirmacaoEmpresaConfere('OUTRO', 'HOMOLOG01')).toBe(false);
    expect(codigoConfirmacaoEmpresaConfere('', '')).toBe(false);
  });
});
