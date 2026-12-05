import { describe, expect, it, vi } from 'vitest';
import {
  aplicarEnderecoNoFormulario,
  buscarCepNoCliente,
  camposEnderecoDoCep,
  cepCompleto,
  consultarCep,
  normalizarCep,
  parseBrasilApi,
  parseViaCep,
  textoSucessoCep,
} from './cep';

const jsonResp = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('lib/cep — validação e parse', () => {
  it('normalizarCep e cepCompleto exigem exatamente 8 dígitos', () => {
    expect(normalizarCep('69000-000')).toBe('69000000');
    expect(normalizarCep('69.000-000')).toBe('69000000');
    expect(normalizarCep('69000000')).toBe('69000000');
    expect(normalizarCep('6900000')).toBeNull();
    expect(normalizarCep('690000001')).toBeNull();
    expect(normalizarCep('')).toBeNull();
    expect(normalizarCep(null)).toBeNull();
    expect(cepCompleto('69000-000')).toBe(true);
    expect(cepCompleto('6900')).toBe(false);
  });

  it('parseViaCep extrai endereço completo com municipio_ibge de 7 dígitos e rejeita { erro: true }', () => {
    expect(
      parseViaCep('69005010', {
        cep: '69005-010',
        logradouro: 'Avenida Eduardo Ribeiro',
        bairro: 'Centro',
        localidade: 'Manaus',
        uf: 'am',
        ibge: '1302603',
      }),
    ).toEqual({
      cep: '69005010',
      logradouro: 'Avenida Eduardo Ribeiro',
      bairro: 'Centro',
      municipio: 'Manaus',
      municipio_ibge: '1302603',
      uf: 'AM',
      fonte: 'viacep',
    });
    expect(parseViaCep('00000000', { erro: true })).toBeNull();
    expect(parseViaCep('00000000', { erro: 'true' })).toBeNull();
    expect(parseViaCep('69005010', null)).toBeNull();
  });

  it('parseBrasilApi extrai endereço e aceita municipio_ibge nulo quando ausente', () => {
    expect(
      parseBrasilApi('69005010', {
        cep: '69005010',
        state: 'am',
        city: 'Manaus',
        neighborhood: 'Centro',
        street: 'Avenida Eduardo Ribeiro',
      }),
    ).toEqual({
      cep: '69005010',
      logradouro: 'Avenida Eduardo Ribeiro',
      bairro: 'Centro',
      municipio: 'Manaus',
      municipio_ibge: null,
      uf: 'AM',
      fonte: 'brasilapi',
    });
    expect(parseBrasilApi('69005010', { state: 'INVALIDO', city: 'Manaus' })).toBeNull();
  });
});

describe('lib/cep — consultarCep (ViaCEP primeiro + fallback BrasilAPI v2)', () => {
  it('retorna 400 sem chamar rede quando CEP não tem 8 dígitos', async () => {
    const fetchImpl = vi.fn();
    const r = await consultarCep('6900', { fetchImpl });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('retorna ViaCEP direto sem chamar BrasilAPI quando ViaCEP responde com sucesso', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toBe('https://viacep.com.br/ws/69005010/json/');
      return jsonResp({
        logradouro: 'Avenida Eduardo Ribeiro',
        bairro: 'Centro',
        localidade: 'Manaus',
        uf: 'AM',
        ibge: '1302603',
      });
    });
    const r = await consultarCep('69005-010', { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(r).toEqual({
      ok: true,
      endereco: {
        cep: '69005010',
        logradouro: 'Avenida Eduardo Ribeiro',
        bairro: 'Centro',
        municipio: 'Manaus',
        municipio_ibge: '1302603',
        uf: 'AM',
        fonte: 'viacep',
      },
    });
  });

  it('faz fallback para BrasilAPI v2 quando ViaCEP falha (timeout/500)', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('viacep.com.br')) throw new Error('timeout');
      expect(String(url)).toBe('https://brasilapi.com.br/api/cep/v2/69005010');
      return jsonResp({
        street: 'Avenida Eduardo Ribeiro',
        neighborhood: 'Centro',
        city: 'Manaus',
        state: 'AM',
      });
    });
    const r = await consultarCep('69005010', { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(r).toEqual({
      ok: true,
      endereco: {
        cep: '69005010',
        logradouro: 'Avenida Eduardo Ribeiro',
        bairro: 'Centro',
        municipio: 'Manaus',
        municipio_ibge: null,
        uf: 'AM',
        fonte: 'brasilapi',
      },
    });
  });

  it('retorna 404 quando ViaCEP devolve erro:true e BrasilAPI devolve 404', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('viacep.com.br')) return jsonResp({ erro: true });
      return jsonResp({ message: 'Todos os serviços de CEP retornaram erro.' }, 404);
    });
    const r = await consultarCep('99999999', { fetchImpl });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(404);
  });

  it('retorna 503 quando ambos os serviços estão indisponíveis', async () => {
    const fetchImpl = vi.fn(async () => jsonResp({}, 503));
    const r = await consultarCep('69005010', { fetchImpl });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(503);
  });
});

describe('lib/cep — mapeamento de campos e preenchimento de formulário', () => {
  it('detecta campos irmãos tanto para end_cep quanto para cep', () => {
    expect(
      camposEnderecoDoCep(
        'end_cep',
        new Set(['end_cep', 'end_logradouro', 'end_bairro', 'end_municipio_ibge', 'end_uf']),
      ),
    ).toEqual({
      logradouro: 'end_logradouro',
      bairro: 'end_bairro',
      municipio_ibge: 'end_municipio_ibge',
      uf: 'end_uf',
    });
    expect(
      camposEnderecoDoCep('cep', new Set(['cep', 'logradouro', 'bairro', 'municipio_ibge', 'uf'])),
    ).toEqual({
      logradouro: 'logradouro',
      bairro: 'bairro',
      municipio_ibge: 'municipio_ibge',
      uf: 'uf',
    });
    expect(camposEnderecoDoCep('cep', new Set(['cep', 'razao_social']))).toBeNull();
    expect(camposEnderecoDoCep('codigo', new Set(['codigo', 'uf']))).toBeNull();
  });

  it('aplica apenas campos preenchidos sem apagar valores já existentes quando IBGE vier nulo', () => {
    const atual = {
      end_cep: '69005010',
      end_logradouro: 'Rua Antiga',
      end_bairro: 'Bairro Antigo',
      end_municipio_ibge: '1302603',
      end_uf: 'SP',
    };
    const mapa = {
      logradouro: 'end_logradouro',
      bairro: 'end_bairro',
      municipio_ibge: 'end_municipio_ibge',
      uf: 'end_uf',
    };
    const { proximo, alterados } = aplicarEnderecoNoFormulario(atual, mapa, {
      cep: '69005010',
      logradouro: 'Av. Eduardo Ribeiro',
      bairro: 'Centro',
      municipio: 'Manaus',
      municipio_ibge: null,
      uf: 'AM',
      fonte: 'brasilapi',
    });
    expect(proximo).toEqual({
      end_cep: '69005010',
      end_logradouro: 'Av. Eduardo Ribeiro',
      end_bairro: 'Centro',
      end_municipio_ibge: '1302603',
      end_uf: 'AM',
    });
    expect(alterados).toEqual(['end_logradouro', 'end_bairro', 'end_uf']);
    expect(
      textoSucessoCep({
        cep: '69005010',
        logradouro: 'Av. Eduardo Ribeiro',
        bairro: 'Centro',
        municipio: 'Manaus',
        municipio_ibge: '1302603',
        uf: 'AM',
        fonte: 'viacep',
      }),
    ).toBe('Endereço preenchido (Manaus/AM).');
  });

  it('buscarCepNoCliente chama /api/cep e faz fallback para /plataforma/api/cep quando portal recebe 401', async () => {
    const chamadas: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      chamadas.push(String(url));
      if (String(url).startsWith('/api/cep')) return jsonResp({ erro: 'Sem sessão' }, 401);
      return jsonResp({
        cep: '69005010',
        logradouro: 'Av. Eduardo Ribeiro',
        bairro: 'Centro',
        municipio: 'Manaus',
        municipio_ibge: '1302603',
        uf: 'AM',
        fonte: 'viacep',
      });
    });
    const r = await buscarCepNoCliente('69005-010', { portal: true, fetchImpl });
    expect(chamadas).toEqual(['/api/cep?cep=69005010', '/plataforma/api/cep?cep=69005010']);
    expect(r.ok).toBe(true);
  });
});
