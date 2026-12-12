import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { fichaEmpresa, quadroEmpresaFiscal, TEXTO_AMBIENTE_HOMOLOGACAO } from '@macuxierp/core/web';
import { AmbienteFiscal, Empresa } from '@macuxierp/core/contracts';
import { VistaAmbienteFiscal, VistaEmpresa } from './vistas';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/app/(shell)/[modulo]/[...pagina]/acoes', () => ({ escrever: vi.fn() }));

const F1 = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const F2 = '8a2b4c6d-1e3f-4a5b-9c7d-0e1f2a3b4c5d';
const empresa = Empresa.parse({
  id: F1, razao_social: 'Distribuidora Rio Negro Ltda', nome_fantasia: 'Rio Negro', cnpj: '11222333000181', ie: '041234567', fuso: 'America/Manaus', updated_at: '2026-11-24T12:00:00.000Z',
});
const amb = (filial_id: string, ambiente: 'homologacao' | 'producao') => AmbienteFiscal.parse({ filial_id, ambiente, recado_aprovacao: null });

describe('ambiente fiscal no BKO (T-0088): só exibição', () => {
  it('mostra empresa, filiais pelo nome do cadastros e o texto de homologação; nenhum botão, formulário nem troca', () => {
    const h = renderToStaticMarkup(<VistaAmbienteFiscal quadro={quadroEmpresaFiscal(empresa, [amb(F1, 'homologacao'), amb(F2, 'producao')], { [F1]: 'Matriz Manaus', [F2]: 'Filial Parintins' })} />);
    expect(h).not.toContain('Distribuidora Rio Negro Ltda'); // RD-2397: a ficha da empresa mora na aba Empresa
    expect(h).toContain('Matriz Manaus');
    expect(h).toContain('Filial Parintins');
    expect(h).toContain(TEXTO_AMBIENTE_HOMOLOGACAO);
    expect(h).not.toMatch(/<button|<form|<input|<select/);
    for (const t of ['Voltar para homologação', 'Trocar', 'Mudar para produção', 'Ir para produção', 'Passar para produção']) expect(h, t).not.toContain(t);
  });
  it('empresa sem filial com ambiente avisa em vez de tabela vazia', () => {
    expect(renderToStaticMarkup(<VistaAmbienteFiscal quadro={quadroEmpresaFiscal(empresa, [])} />)).toContain('Nenhuma filial configurada.');
  });
});

describe('Empresa no BKO (T-0125, RF-CORE-01): a ficha do core com o Ambiente fiscal como bloco', () => {
  const h = renderToStaticMarkup(<VistaEmpresa ficha={fichaEmpresa(empresa, [amb(F1, 'homologacao')], { [F1]: 'Matriz Manaus' })} />);
  it('dados só de leitura como texto, na grade de 12 (IE curta) e o CNPJ formatado', () => {
    expect(h).toContain('Dados da empresa');
    expect(h).toContain('11.222.333/0001-81');
    expect(h).toContain('campo-col-1');
    expect(h).not.toMatch(/<input|<button|<select/);
  });
  it('mesmo com permissão, o registro vem em leitura e Editar abre a janela sob demanda', () => {
    const origem = renderToStaticMarkup(<VistaEmpresa ficha={fichaEmpresa(empresa, [])} empresa={empresa} editavel />);
    expect(origem).toContain('Distribuidora Rio Negro Ltda');
    expect(origem).toContain('>Editar</button>');
    expect(origem).not.toMatch(/<input|role="dialog"|>Salvar</);
  });
  it('o Ambiente fiscal é bloco da mesma página, com a filial e sem troca para produção (RN-CORE-08)', () => {
    expect(h).toContain('Ambiente fiscal');
    expect(h).toContain('Matriz Manaus');
    expect(h).toContain(TEXTO_AMBIENTE_HOMOLOGACAO);
  });
  it('Fase ERP-1D: com dados de plataforma, renderiza Ficha completa, Suspender empresa e Ambiente fiscal sem duplicar BlocoUsuarios', () => {
    const platHtml = renderToStaticMarkup(
      <VistaEmpresa
        ficha={fichaEmpresa(empresa, [amb(F1, 'homologacao')], { [F1]: 'Matriz Manaus' })}
        empresa={empresa}
        editavel
        plataforma={{
          empresa: {
            id: F1,
            slug: 'am0001',
            codigo: 'AM0001',
            nome: 'Distribuidora Rio Negro Ltda',
            razao_social: 'Distribuidora Rio Negro Ltda',
            cnpj: '11222333000181',
            situacao: 'ativo',
            fuso: 'America/Manaus',
            tem_fdv: false,
            created_at: '2026-11-24T12:00:00.000Z',
            updated_at: '2026-11-24T12:00:00.000Z',
            modulos: [],
            primeiro_admin: null,
          },
          ficha: null,
          cnpj: { permitida: true },
          chaveSituacao: 'k-sit',
          criada: true,
        }}
      />,
    );
    expect(platHtml).toContain('id="h-ficha"');
    expect(platHtml).toContain('11.222.333/0001-81');
    expect(platHtml).toContain('Suspender empresa');
    expect(platHtml).toContain('Ambiente fiscal');
    expect(platHtml).toContain('Matriz Manaus');
    expect(platHtml).toContain('Empresa criada.');
    expect(platHtml).not.toContain('id="h-usuarios"');
  });
});
