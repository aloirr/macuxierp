import { describe, expect, it } from 'vitest';
import { CAMINHO_CONSULTAR_CNPJ_PLATAFORMA, ErroApi } from '@macuxierp/platform-sdk';
import { criarConsultarCnpjAvulsoHttp, pluginReceitaAvulsaPlataforma } from './receita-avulsa';

const CNPJ_VALIDO = '11222333000181';

describe('T-0240: consulta pré-cadastro na Receita (receita-avulsa)', () => {
  it('normaliza BrasilAPI, remove CPF de MEI e sugere fuso pela UF', async () => {
    const buscar = async (url: string) => {
      expect(url).toContain('brasilapi.com.br');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          razao_social: '123.456.789-01 JOAO TESTE AUTO PECAS MEI',
          nome_fantasia: 'AUTO PECAS AMAZONIA',
          descricao_situacao_cadastral: 'ATIVA',
          data_situacao_cadastral: '2020-01-15',
          data_inicio_atividade: '2020-01-15',
          porte: 'MICRO EMPRESA',
          natureza_juridica: 'Empresário (Individual)',
          cnae_fiscal: 4530701,
          cnaes_secundarios: [{ codigo: 4530703 }],
          opcao_pelo_mei: true,
          opcao_pelo_simples: true,
          email: 'FISCAL@TESTE.EXEMPLO',
          ddd_telefone_1: '9232110000',
          descricao_tipo_de_logradouro: 'AVENIDA',
          logradouro: 'DJALMA BATISTA',
          numero: '500',
          complemento: 'SALA 2',
          bairro: 'CHAPADA',
          municipio: 'MANAUS',
          codigo_municipio_ibge: 1302603,
          uf: 'AM',
          cep: '69050010',
        }),
      };
    };

    const consultar = criarConsultarCnpjAvulsoHttp(buscar, () => new Date('2026-12-10T16:00:00.000Z'));
    const plugin = pluginReceitaAvulsaPlataforma({ consultarCnpjAvulso: consultar });
    const rota = plugin.rotas.find((r) => r.caminho === CAMINHO_CONSULTAR_CNPJ_PLATAFORMA);
    expect(rota).toBeDefined();
    expect(rota?.transacoes).toBe('sem_transacao');

    const res = await rota!.executar({} as never, {
      corpo: rota!.corpo!.parse({ cnpj: '11.222.333/0001-81' }),
      consulta: undefined,
      params: {},
      cabecalhos: {},
      arquivos: {},
    } as never);

    expect(res.status).toBe(200);
    const corpo = res.corpo as Record<string, unknown>;
    expect(corpo.razao_social).toBe('JOAO TESTE AUTO PECAS MEI');
    expect(corpo.regime_receita).toBe('mei');
    expect(corpo.fuso_sugerido).toBe('America/Manaus');
    expect(corpo.municipio_ibge).toBe('1302603');
    expect(corpo.fonte).toBe('brasilapi');
  });

  it('usa fallback CNPJ.ws quando BrasilAPI falha e devolve 503 se ambas falham', async () => {
    let chamadas = 0;
    const buscarFallback = async (url: string) => {
      chamadas++;
      if (url.includes('brasilapi')) return { ok: false, status: 503, json: async () => ({}) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          razao_social: 'COMERCIAL PAULISTA LTDA',
          porte: { descricao: 'EPP' },
          simples: { simples: 'Sim', mei: 'Nao' },
          estabelecimento: {
            nome_fantasia: 'PAULISTA PECAS',
            situacao_cadastral: 'Ativa',
            atividade_principal: { id: '4530701' },
            atividades_secundarias: [],
            tipo_logradouro: 'RUA',
            logradouro: 'AUGUSTA',
            numero: '100',
            bairro: 'CONSOLACAO',
            cidade: { nome: 'SAO PAULO', ibge_id: 3550308 },
            estado: { sigla: 'SP' },
            cep: '01305000',
          },
        }),
      };
    };

    const consultarOk = criarConsultarCnpjAvulsoHttp(buscarFallback, () => new Date('2026-12-10T16:00:00.000Z'));
    const r = await consultarOk(CNPJ_VALIDO);
    expect(chamadas).toBe(2);
    expect(r.fonte).toBe('receita-aberta');
    expect(r.fuso_sugerido).toBe('America/Sao_Paulo');
    expect(r.regime_receita).toBe('simples');

    const consultarFora = criarConsultarCnpjAvulsoHttp(async () => ({ ok: false, status: 503, json: async () => ({}) }));
    await expect(consultarFora(CNPJ_VALIDO)).rejects.toMatchObject({ status: 503, codigo: 'FONTE_INDISPONIVEL' } satisfies Partial<ErroApi>);
  });
});
