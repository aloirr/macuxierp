import { describe, expect, it } from 'vitest';
import { ROTULOS_PERFIL } from '@macuxierp/platform-sdk';
import { paraCsv } from '@macuxierp/platform-sdk/listas';
import { COLUNAS_USUARIOS, VAZIO_COLUNA, gerenteDaColuna, linhaUsuario, opcoesDePerfil, opcoesDePerfilHierarquia, paginaUsuarios } from './listas';
import {
  TEXTOS_DADOS_CADASTRAIS,
  TEXTOS_TRANSFERIR_CARTEIRA,
  acessaOSistema,
  obrigatoriosDoUsuario,
  opcoesDeSuperior,
  perfilPodeFicarSemAcesso,
  rotuloPerfil,
  textoGerenteHerdado,
  tituloTransferirCarteira,
} from './hierarquia';
import { superioresAceitos } from '../domain/hierarquia';
import { PERFIS_HIERARQUIA, type PerfilHierarquia, type Usuario } from '../contracts';

const ID = '11111111-1111-4111-8111-111111111111';
const SUP = { id: '22222222-2222-4222-8222-222222222222', nome: 'Sara Supervisora', external_id: null };
const GER = { id: '33333333-3333-4333-8333-333333333333', nome: 'Gil Gerente', external_id: null };

const vendedor = {
  id: ID,
  nome: 'Vera Vendedora',
  email: null,
  perfil: 'vendedor',
  filial_ids: [ID],
  ativo: true,
  acessa_sistema: false,
  superior: SUP,
  gerente: GER,
  situacao: 'ativo',
  external_id: null,
  ultimo_acesso_em: null,
  updated_at: '2026-11-30T12:00:00.000Z',
} as unknown as Usuario;

describe('T-0151: hierarquia de usuários no BKO (ADR 0025)', () => {
  it('rótulos: Supervisor e Administrativo existem, e todo perfil da hierarquia tem rótulo', () => {
    expect(rotuloPerfil('supervisor')).toBe('Supervisor');
    expect(rotuloPerfil('administrativo')).toBe('Administrativo');
    expect(rotuloPerfil('vendedor')).toBe('Vendedor');
    expect(rotuloPerfil('desconhecido')).toBe('desconhecido');
    for (const p of PERFIS_HIERARQUIA) expect(rotuloPerfil(p)).toBe(ROTULOS_PERFIL[p]);
    expect(rotuloPerfil('analista_implantacao')).toBe('Analista de implantação');
    expect(opcoesDePerfil().map((o) => o.rotulo)).toEqual(expect.arrayContaining(['Supervisor', 'Administrativo']));
    // Fonte única: o nome antigo é só alias da mesma função.
    expect(opcoesDePerfilHierarquia).toBe(opcoesDePerfil);
  });

  it('RN-CORE-43: opcoesDeSuperior segue o domain (vendedor aceita supervisor e gerente; supervisor, gerente; os demais, nenhum)', () => {
    expect(opcoesDeSuperior('vendedor').map((o) => o.valor)).toEqual(['supervisor', 'gerente']);
    expect(opcoesDeSuperior('vendedor').map((o) => o.rotulo)).toEqual(['Supervisor', 'Gerente']);
    expect(opcoesDeSuperior('supervisor').map((o) => o.valor)).toEqual(['gerente']);
    for (const p of PERFIS_HIERARQUIA) expect(opcoesDeSuperior(p).map((o) => o.valor)).toEqual(superioresAceitos(p as PerfilHierarquia));
    expect(opcoesDeSuperior('gerente')).toEqual([]);
    expect(opcoesDeSuperior('administrador')).toEqual([]);
    expect(opcoesDeSuperior('perfil_que_nao_existe')).toEqual([]);
  });

  it('RN-CORE-45: o gerente herdado é texto só de leitura, calculado pelo superior', () => {
    expect(textoGerenteHerdado({ perfil: 'vendedor', superior: SUP, gerente: GER })).toBe('Gil Gerente');
    expect(textoGerenteHerdado({ perfil: 'vendedor', superior: SUP, gerente: null })).toBe(TEXTOS_DADOS_CADASTRAIS.gerenteSemGerente);
    expect(textoGerenteHerdado({ perfil: 'vendedor', superior: null, gerente: null })).toBe(TEXTOS_DADOS_CADASTRAIS.gerenteSemSuperior);
    expect(textoGerenteHerdado({ perfil: 'supervisor', superior: GER, gerente: GER })).toBe('Gil Gerente');
    expect(textoGerenteHerdado({ perfil: 'gerente' })).toBe(TEXTOS_DADOS_CADASTRAIS.gerenteNaoSeAplica);
    expect(textoGerenteHerdado({ perfil: 'administrador' })).toBe(TEXTOS_DADOS_CADASTRAIS.gerenteNaoSeAplica);
  });

  it('RN-CORE-46: sem acesso ao sistema não exige e-mail nem senha; com acesso (ou ausente) exige os dois', () => {
    expect(obrigatoriosDoUsuario(false)).toEqual({ nome: true, perfil: true, email: false, senha: false });
    expect(obrigatoriosDoUsuario(true)).toEqual({ nome: true, perfil: true, email: true, senha: true });
    expect(obrigatoriosDoUsuario(undefined)).toEqual({ nome: true, perfil: true, email: true, senha: true });
    expect(acessaOSistema({})).toBe(true);
    expect(acessaOSistema({ acessa_sistema: false })).toBe(false);
    expect(perfilPodeFicarSemAcesso('vendedor') && perfilPodeFicarSemAcesso('supervisor') && perfilPodeFicarSemAcesso('administrativo')).toBe(true);
    expect(perfilPodeFicarSemAcesso('administrador')).toBe(false);
  });

  it('RN-CORE-43/45/46: a lista de usuários mostra Perfil, Superior, Gerente e Acessa o sistema, sem coluna repetida', () => {
    const ids = COLUNAS_USUARIOS.map((c) => c.id);
    expect(ids).toEqual(['nome', 'email', 'perfil', 'superior', 'gerente', 'acessa_sistema', 'situacao', 'ultimo_acesso_em']);
    expect(new Set(ids).size).toBe(ids.length);
    expect(linhaUsuario(vendedor, 'America/Manaus')).toMatchObject({ perfil: 'Vendedor', superior: 'Sara Supervisora', gerente: 'Gil Gerente', acessa_sistema: 'não', email: '' });
    const sup = { ...vendedor, perfil: 'supervisor', acessa_sistema: undefined, superior: GER, gerente: GER } as unknown as Usuario;
    // RN-CORE-45: o gerente que já é o superior não se repete na coluna Gerente; vazio num formato só.
    expect(linhaUsuario(sup, 'America/Manaus')).toMatchObject({ perfil: 'Supervisor', superior: 'Gil Gerente', gerente: VAZIO_COLUNA, acessa_sistema: 'sim' });
    expect(gerenteDaColuna({ superior: SUP, gerente: GER })).toBe('Gil Gerente');
    expect(gerenteDaColuna({ superior: null, gerente: GER })).toBe('Gil Gerente');
    expect(gerenteDaColuna({ superior: GER, gerente: null })).toBe(VAZIO_COLUNA);
    expect(gerenteDaColuna({})).toBe(VAZIO_COLUNA);
    const antigo = { ...vendedor, perfil: 'administrador', acessa_sistema: undefined, superior: undefined, gerente: undefined } as unknown as Usuario;
    expect(linhaUsuario(antigo, 'America/Manaus')).toMatchObject({ superior: VAZIO_COLUNA, gerente: VAZIO_COLUNA, acessa_sistema: 'sim' });
    expect(paraCsv(paginaUsuarios.colunas, [vendedor])).toContain('Acessa o sistema');
  });

  it('RN-CORE-43/46: os filtros perfil, superior_id e acessa_sistema entram na URL da lista e recusam valor inválido', () => {
    expect(paginaUsuarios.chaves).toEqual(expect.arrayContaining(['perfil', 'superior_id', 'acessa_sistema']));
    expect(paginaUsuarios.consulta.safeParse({ perfil: 'supervisor', superior_id: SUP.id, acessa_sistema: 'false' }).success).toBe(true);
    expect(paginaUsuarios.consulta.safeParse({ perfil: 'chefe' }).success).toBe(false);
    expect(paginaUsuarios.consulta.safeParse({ superior_id: 'sara' }).success).toBe(false);
    expect(paginaUsuarios.consulta.safeParse({ acessa_sistema: 'talvez' }).success).toBe(false);
  });

  it('RN-CAD-21: textos da janela Transferir carteira (destino e clientes) e do título com a quantidade', () => {
    expect(TEXTOS_TRANSFERIR_CARTEIRA.acao).toBe('Transferir carteira');
    expect(TEXTOS_TRANSFERIR_CARTEIRA.destino).toBe('Para');
    expect(Object.keys(TEXTOS_TRANSFERIR_CARTEIRA).sort()).toEqual(['acao', 'cancelar', 'confirmar', 'destino', 'destinoPlaceholder']);
    expect(tituloTransferirCarteira({ quantidade: 3, origem: 'Fulano de Tal' })).toBe('Transferir 3 clientes de Fulano de Tal para');
    expect(tituloTransferirCarteira({ quantidade: 1, origem: 'Fulano de Tal' })).toBe('Transferir 1 cliente de Fulano de Tal para');
    expect(TEXTOS_DADOS_CADASTRAIS.superior).toBe('Superior imediato');
    expect(TEXTOS_DADOS_CADASTRAIS.acessaOSistema).toBe('Acessa o sistema');
  });
});
