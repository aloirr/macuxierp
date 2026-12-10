import { describe, expect, it } from 'vitest';
import {
  AdminInicialEmpresaCompletoEntrada,
  CadastroInicialEmpresaEntrada,
  CriarEmpresaComPlanoEntrada,
  fusoSugeridoPorUf,
} from './portal-config';

const PLANO_UUID = '00000000-0000-4000-8000-000000000101';
const CNPJ_VALIDO = '11.222.333/0001-81';

describe('T-0240: contratos de Nova Empresa completa e fuso sugerido por UF', () => {
  it('sugere o fuso IANA correto por UF', () => {
    expect(fusoSugeridoPorUf('AC')).toBe('America/Rio_Branco');
    expect(fusoSugeridoPorUf('AM')).toBe('America/Manaus');
    expect(fusoSugeridoPorUf('RO')).toBe('America/Manaus');
    expect(fusoSugeridoPorUf('SP')).toBe('America/Sao_Paulo');
    expect(fusoSugeridoPorUf('RJ')).toBe('America/Sao_Paulo');
    expect(fusoSugeridoPorUf(null)).toBe('America/Manaus');
  });

  it('valida CadastroInicialEmpresaEntrada com CNPJ normalizado, IE isento, IM e subdomínio', () => {
    const ok = CadastroInicialEmpresaEntrada.parse({
      cnpj: CNPJ_VALIDO,
      razao_social: 'Distribuidora Modelo Ltda',
      nome_fantasia: 'Distribuidora Modelo',
      ie: 'ISENTO',
      inscricao_municipal: '123456',
      logradouro: 'Av. Constantino Nery',
      numero: '1500',
      bairro: 'Chapada',
      cep: '69050001',
      municipio_ibge: '1302603',
      uf: 'AM',
      email: 'fiscal@modelo.macuxifdv.com.br',
      telefone: '9232110000',
      cnae_principal: '4530701',
      regime_receita: 'simples',
      slug_subdominio: 'modelo-am',
    });
    expect(ok.cnpj).toBe('11222333000181');
    expect(ok.slug_subdominio).toBe('modelo-am');
    expect(ok.inscricao_municipal).toBe('123456');

    expect(() =>
      CadastroInicialEmpresaEntrada.parse({
        cnpj: CNPJ_VALIDO,
        razao_social: 'Teste Reservado',
        slug_subdominio: 'erp',
      }),
    ).toThrow(/reservado/i);
  });

  it('valida AdminInicialEmpresaCompletoEntrada pela regra global única de senha (8+ chars, letra e especial)', () => {
    const ok = AdminInicialEmpresaCompletoEntrada.parse({
      nome: 'Operador Teste',
      email: 'operador@modelo-am.macuxifdv.com.br',
      senha: 'Senha@ok',
    });
    expect(ok.deve_trocar_senha).toBe(true);
    expect(ok.ativar_email_corporativo).toBe(false);

    expect(() =>
      AdminInicialEmpresaCompletoEntrada.parse({
        nome: 'Operador Teste',
        email: 'operador@modelo-am.macuxifdv.com.br',
        senha: 'semespecial',
      }),
    ).toThrow();
  });

  it('mantém CriarEmpresaComPlanoEntrada retrocompatível com payload legado e completo com cadastro+admin+combo_fdv', () => {
    const legado = CriarEmpresaComPlanoEntrada.parse({
      empresa: { uf: 'AM', nome: 'Empresa Legada', fuso: 'America/Manaus' },
      assinatura: { plano_id: PLANO_UUID, ciclo: 'mensal', adicionais: {}, teste: true },
    });
    expect(legado.cadastro).toBeUndefined();
    expect(legado.admin).toBeUndefined();

    const completo = CriarEmpresaComPlanoEntrada.parse({
      empresa: { uf: 'SP', nome: 'Auto Peças Paulista Ltda', fuso: 'America/Sao_Paulo' },
      assinatura: {
        plano_id: PLANO_UUID,
        ciclo: 'anual',
        adicionais: { usuario_extra: 2 },
        teste: false,
        vendedores_fdv: 15,
        modo_inicio: 'ativa',
      },
      cadastro: {
        cnpj: CNPJ_VALIDO,
        razao_social: 'Auto Peças Paulista Ltda',
        slug_subdominio: 'paulista',
      },
      admin: {
        nome: 'Admin Paulista',
        email: 'admin@paulista.macuxifdv.com.br',
        senha: 'Senha#Inicial',
        deve_trocar_senha: false,
        ativar_email_corporativo: true,
      },
    });
    expect(completo.assinatura.vendedores_fdv).toBe(15);
    expect(completo.assinatura.modo_inicio).toBe('ativa');
    expect(completo.admin?.ativar_email_corporativo).toBe(true);
  });
});
