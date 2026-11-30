/** Duplicar (T-0147, lote 2): `?de=<id>` pré-preenche o "novo" com o registro de origem, sem os campos únicos e sem escrita nova. */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ROTA_CONDICAO_NOVA, ROTA_TRANSFERIR_CARTEIRA } from '@/lib/telas/cadastros-outros/condicoes-equipe';
import { ROTA_FILIAL_NOVA } from '@/lib/telas/cadastros';
import { FormularioGenerico } from './formulario-generico';
import { TelaGenerica } from './tela-generica';

const api = vi.hoisted(() => ({ get: vi.fn(), registro: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), redirect: (d: string) => { throw new Error(`REDIRECT ${d}`); }, notFound: () => { throw new Error('404'); } }));
vi.mock('@/lib/acoes-cliente', () => ({ escrever: vi.fn() }));
vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), getValidado: api.get, buscarRegistro: api.registro }));

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const condicao = { id: ID, codigo: 'C30', descricao: 'Boleto 30/60', forma_tpag: '15', prazos_dias: [30, 60], prazo_medio_dias: 45, inativo: false, external_id: 'FDV-9' };
const tela = async (rota: string, busca: string) => {
  const { telaDaRota } = await import('@/lib/telas');
  return renderToStaticMarkup(await TelaGenerica({ tela: telaDaRota(rota)!, titulo: 'x', rotaDaPagina: rota, rota, params: {}, busca: new URLSearchParams(busca), perfil: 'administrador', acesso: 't', fuso: 'America/Manaus' }));
};

beforeEach(() => { api.get.mockReset().mockResolvedValue({ itens: [], proximo_cursor: null }); api.registro.mockReset(); });

describe('formulário de novo com `?de=<id>`', () => {
  it('Condição: lê o registro de origem, preenche os campos e deixa o código (único) em branco', async () => {
    api.registro.mockResolvedValue(condicao);
    const h = await tela(ROTA_CONDICAO_NOVA, `de=${ID}`);
    expect(api.registro.mock.calls[0]?.[0]).toBe(`/v1/cadastros/condicoes-pagamento/${ID}`);
    expect(h).toContain('value="Boleto 30/60"');
    expect(h).toContain('value="30/60"');
    expect(h).not.toContain('value="C30"');
    expect(h).not.toContain('FDV-9');
  });

  it('sem `de`, ou com `de` que não é UUID, não lê nada e o formulário abre em branco', async () => {
    const a = await tela(ROTA_CONDICAO_NOVA, '');
    const b = await tela(ROTA_CONDICAO_NOVA, 'de=../../x');
    expect(api.registro).not.toHaveBeenCalled();
    expect(a).not.toContain('value="Boleto 30/60"');
    expect(b).not.toContain('value="Boleto 30/60"');
  });

  it('origem não encontrada ou com falha na leitura: o formulário abre em branco (a tela não cai)', async () => {
    api.registro.mockResolvedValueOnce(null);
    expect(await tela(ROTA_CONDICAO_NOVA, `de=${ID}`)).toContain('Salvar condição');
    api.registro.mockRejectedValueOnce(new Error('falha'));
    expect(await tela(ROTA_CONDICAO_NOVA, `de=${ID}`)).toContain('Salvar condição');
  });

  it('Filial: CNPJ, IE, série e número da NF-e nascem em branco; razão social vem da origem', async () => {
    api.registro.mockResolvedValue({
      id: ID, cnpj: '11222333000181', razao_social: 'Matriz Ltda', nome_fantasia: null, ie: '123456789', crt: '3', regime_pis_cofins: 'nao_cumulativo', industrial_ipi: false,
      endereco: { logradouro: 'Rua A', numero: '10', bairro: 'Centro', municipio_ibge: '1302603', uf: 'AM', cep: '69000000' },
      padrao: true, emissora: true, nfe_serie: 1, nfe_numero_inicial: 77, external_id: null, inativo: false,
    });
    const h = await tela(ROTA_FILIAL_NOVA, `de=${ID}`);
    expect(h).toContain('value="Matriz Ltda"');
    expect(h).toContain('value="Rua A"'); // o endereço vem da origem
    expect(h).not.toContain('11.222.333/0001-81');
    expect(h).not.toContain('123456789');
    expect(h).not.toContain('value="77"');
  });

  it('Transferir carteira: o `?de=` vira o valor do campo "de" sem ler o vendedor', async () => {
    api.get.mockResolvedValue({ itens: [{ id: ID, codigo: '7', nome: 'Zé Vendedor' }], proximo_cursor: null });
    const h = await tela(ROTA_TRANSFERIR_CARTEIRA, `de=${ID}`);
    expect(api.registro).not.toHaveBeenCalled();
    expect(h).toMatch(new RegExp(`<option value="${ID}" selected`));
  });

  it('trocar de `?de=A` para `?de=B` remonta o formulário: a `key` leva o id da origem', () => {
    const outro = '7a9c1e22-1b0e-4a52-9d3c-4a6b8e2f1c71';
    const base = { rota: ROTA_CONDICAO_NOVA, opcoes: {}, produtos: [], perfil: 'administrador' as const };
    const chave = (de?: string) => FormularioGenerico({ ...base, ...(de ? { de, copia: { descricao: 'x' } } : {}) })!.key;
    expect(chave(ID)).not.toBe(chave(outro));
    expect(chave()).toBe('novo');
  });
});
