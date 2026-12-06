import { describe, expect, it } from 'vitest';
import { destinatarioDoRetrato, destParaEmissao } from './destinatario';
import { retratoCliente } from './fixtures';

describe('destinatário a partir do retrato do pedido', () => {
  it('RF-FAT-01: sem endereço do cadastro, o endereço principal do retrato é a reserva (com o xMun do próprio retrato)', () => {
    const r = destinatarioDoRetrato(retratoCliente, null);
    if (!r.ok) throw new Error('esperava ok');
    expect(r.destinatario).toMatchObject({ documento: '45.723.174/0001-10', ind_ie_dest: 1, endereco: { logradouro: 'Rua A', municipio_nome: 'Manaus', municipio_ibge: '1302603', complemento: null } });
  });
  it('RF-FAT-01: o endereço do cadastro tem preferência sobre o do retrato', () => {
    const cad = { logradouro: 'Av. B', numero: '2', bairro: 'Sul', municipio_ibge: '1302603', municipio_nome: 'Manaus', uf: 'AM', cep: '69000-001' };
    const r = destinatarioDoRetrato(retratoCliente, cad);
    expect(r.ok && r.destinatario.endereco.logradouro).toBe('Av. B');
  });
  it('RF-FAT-01: retrato sem campo do endereço não vira XML', () => {
    const sem = destinatarioDoRetrato({ ...retratoCliente, endereco: { ...retratoCliente.endereco, bairro: '' } }, null);
    expect(!sem.ok && sem.violacoes.map((v) => v.campo)).toEqual(['cliente.endereco.bairro']);
  });
  it('RF-FAT-01: o xMun nulo passa por aqui como nulo; quem o recusa é só validarNotaParaEmissao (único lugar da regra)', () => {
    const r = destinatarioDoRetrato({ ...retratoCliente, endereco: { ...retratoCliente.endereco, municipio_nome: null } }, null);
    expect(r.ok && r.destinatario.endereco.municipio_nome).toBeNull();
  });
  it('RF-FAT-01: indIEDest do retrato (texto) vira número', () => {
    const r = destinatarioDoRetrato({ ...retratoCliente, ind_ie_dest: '9', ie: null }, null);
    expect(r.ok && r.destinatario.ind_ie_dest).toBe(9);
  });
  it('T-0227 / RN-FIS-07: destParaEmissao normaliza inscricao_suframa válida para ISUF no XML', () => {
    const r = destinatarioDoRetrato(retratoCliente, null);
    if (!r.ok) throw new Error('esperava ok');
    const dest = destParaEmissao({ ...r.destinatario, inscricao_suframa: '20.012.345-6' });
    expect(dest.ISUF).toBe('200123456');
  });
  it('T-0081: repassa e-mail válido do cliente para dest.email e omite quando ausente, inválido ou acima de 60 chars', () => {
    const com = destinatarioDoRetrato(retratoCliente, null, '  fiscal@cliente.exemplo.br  ');
    if (!com.ok) throw new Error('esperava ok');
    expect(com.destinatario.email).toBe('fiscal@cliente.exemplo.br');
    expect(destParaEmissao(com.destinatario).email).toBe('fiscal@cliente.exemplo.br');

    const sem = destinatarioDoRetrato(retratoCliente, null, null);
    if (!sem.ok) throw new Error('esperava ok');
    expect(sem.destinatario.email).toBeUndefined();
    expect('email' in destParaEmissao(sem.destinatario)).toBe(false);

    const invalido = destinatarioDoRetrato(retratoCliente, null, 'sem-arroba');
    if (!invalido.ok) throw new Error('esperava ok');
    expect(destParaEmissao(invalido.destinatario).email).toBeUndefined();

    const longo = destinatarioDoRetrato(retratoCliente, null, `${'a'.repeat(55)}@exemplo.com`);
    if (!longo.ok) throw new Error('esperava ok');
    expect(destParaEmissao(longo.destinatario).email).toBeUndefined();
  });
});
