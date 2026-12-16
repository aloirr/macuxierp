/** Janela do usuário (T-0151, ADR 0025): RN-CORE-43 (superior), RN-CORE-45 (gerente herdado), RN-CORE-46 (sem acesso), RN-CAD-21 (carteira) e os erros 422 da API. */
import { describe, expect, it } from 'vitest';
import {
  OPCOES_PERFIL_USUARIO, aoTrocarPerfil, emailMudou, podeEnviarSenhaTemporaria, corpoDaEdicao, corpoDoNovoUsuario, errosDaApi, gerenteDaTela, leiturasDeSuperiores, linhaDoHistorico, mostraAbaCarteira, mostraHierarquia, podeEscolherSemAcesso,
  rotuloDoSuperior, validarUsuario, valoresIniciais, type UsuarioDaJanela, type ValoresUsuario,
} from './usuario-janela';

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const FILIAL = '8a2b4c6d-1e3f-4a5b-9c7d-0e1f2a3b4c5d';
const SUP = '11111111-1111-4111-8111-111111111111';
const GER = '22222222-2222-4222-8222-222222222222';
const usuario = (extra: Partial<UsuarioDaJanela> = {}): UsuarioDaJanela => ({
  id: ID,
  nome: 'Fulano de Tal',
  email: 'fulano@exemplo.com.br',
  data_nascimento: '1990-05-15',
  email_recuperacao: null,
  perfil: 'vendedor',
  filial_ids: [FILIAL],
  ativo: true,
  acessa_sistema: true,
  superior: { id: SUP, nome: 'Carlos Pereira' },
  gerente: { id: GER, nome: 'Renato Campos' },
  updated_at: '2026-11-30T12:00:00.000Z',
  ...extra,
});
const base: ValoresUsuario = {
  nome: 'Fulano de Tal',
  email: 'fulano@exemplo.com.br',
  data_nascimento: '15/05/1990',
  email_recuperacao: '',
  perfil: 'vendedor',
  filial_id: FILIAL,
  superior_id: SUP,
  acessa_sistema: 'true',
};

describe('e-mail, "Sua senha" e senha temporária (T-0165; RN-CORE-56, RN-CORE-57, RN-CORE-58)', () => {
  const novoEmail = { ...base, email: ' Novo@Exemplo.com.br ' };
  it('só e-mail diferente (sem caixa nem espaço) e preenchido conta como troca; usuário novo nunca pede a senha', () => {
    expect(emailMudou(base, usuario())).toBe(false);
    expect(emailMudou({ ...base, email: 'FULANO@exemplo.com.br ' }, usuario())).toBe(false);
    expect(emailMudou({ ...base, email: '' }, usuario())).toBe(false);
    expect(emailMudou(novoEmail, usuario())).toBe(true);
    expect(emailMudou(novoEmail, undefined)).toBe(false);
  });
  it('trocar o e-mail sem a senha de quem edita é recusado na tela; com a senha, o PATCH leva `senha_confirmacao` junto do e-mail', () => {
    expect(validarUsuario(novoEmail, usuario(), '')).toEqual({ senha_confirmacao: 'Informe sua senha para trocar o e-mail.' });
    expect(validarUsuario(novoEmail, usuario(), 'minha-senha')).toEqual({});
    expect(corpoDaEdicao(novoEmail, usuario(), 'minha-senha')).toEqual({ email: 'Novo@Exemplo.com.br', senha_confirmacao: 'minha-senha', updated_at: '2026-11-30T12:00:00.000Z' });
  });
  it('sem troca de e-mail a senha não vai ao corpo, mesmo digitada', () => {
    expect(corpoDaEdicao({ ...base, nome: 'Fulano Silva' }, usuario(), 'minha-senha')).toEqual({ nome: 'Fulano Silva', updated_at: '2026-11-30T12:00:00.000Z' });
  });
  it('"Enviar senha temporária" só para quem está ativo, acessa o sistema e já tem e-mail salvo', () => {
    expect(podeEnviarSenhaTemporaria(usuario())).toBe(true);
    expect(podeEnviarSenhaTemporaria(usuario({ ativo: false }))).toBe(false);
    expect(podeEnviarSenhaTemporaria(usuario({ acessa_sistema: false }))).toBe(false);
    expect(podeEnviarSenhaTemporaria(usuario({ email: null }))).toBe(false);
    expect(podeEnviarSenhaTemporaria(undefined)).toBe(false);
  });
  it('400 em `campos.senha_confirmacao` vira o texto fixo no campo; 409 email_em_uso segue o campo e-mail', () => {
    expect(errosDaApi({ status: 400, mensagem: 'x', campos: { senha_confirmacao: 'qualquer coisa' } })).toEqual({ campos: { senha_confirmacao: 'Senha incorreta. Confira e tente de novo.' }, geral: null });
    expect(errosDaApi({ status: 409, mensagem: 'E-mail já usado', campos: { email: 'E-mail já usado' } }).campos).toEqual({ email: 'E-mail já usado' });
  });
});

describe('perfis e abas', () => {
  it('o seletor de perfil traz Supervisor e Administrativo (ADR 0025)', () => {
    expect(OPCOES_PERFIL_USUARIO.map((o) => o.rotulo)).toEqual(expect.arrayContaining(['Supervisor', 'Administrativo', 'Vendedor', 'Gerente']));
  });
  it('a aba Carteira só existe no vendedor já salvo (RN-CAD-21); o novo e os demais perfis ficam só com Dados cadastrais', () => {
    expect(mostraAbaCarteira(usuario())).toBe(true);
    expect(mostraAbaCarteira(usuario({ perfil: 'supervisor' }))).toBe(false);
    expect(mostraAbaCarteira(usuario({ perfil: 'gerente' }))).toBe(false);
    expect(mostraAbaCarteira(undefined)).toBe(false);
  });
  it('a Hierarquia (superior e gerente) segue o domínio: aparece para quem aceita superior (vendedor, supervisor) e some em gerente e administrador (RN-CORE-43)', () => {
    expect(['vendedor', 'supervisor'].every(mostraHierarquia)).toBe(true);
    expect(['gerente', 'administrador', 'analista_implantacao'].some(mostraHierarquia)).toBe(false);
  });
});

describe('RN-CORE-46: acessa o sistema', () => {
  it('sem acesso não exige e-mail (nem senha); com acesso, exige o e-mail', () => {
    expect(validarUsuario({ ...base, acessa_sistema: 'false', email: '' })).toEqual({});
    expect(validarUsuario({ ...base, acessa_sistema: 'true', email: '' })).toEqual({ email: 'Informe o e-mail para dar acesso ao sistema.' });
    expect(validarUsuario({ ...base, email: 'sem-arroba' })).toEqual({ email: 'Informe um e-mail válido.' });
    expect(validarUsuario({ ...base, acessa_sistema: 'false', email: 'sem-arroba' })).toEqual({ email: 'Informe um e-mail válido.' });
  });
  it('nome, perfil, filial e data de nascimento são obrigatórios na criação', () => {
    expect(validarUsuario({ nome: '', email: '', data_nascimento: '', email_recuperacao: '', perfil: '', filial_id: '', superior_id: '', acessa_sistema: 'false' })).toEqual({
      nome: 'Informe o nome, de 2 a 80 caracteres.',
      perfil: 'Escolha o perfil.',
      filial_id: 'Escolha a filial.',
      data_nascimento: 'Informe a data de nascimento (DD/MM/AAAA).',
    });
  });
  it('o "Não" só é oferecido aos perfis que podem ficar sem acesso; trocar para outro perfil volta para "Sim"', () => {
    expect(['vendedor', 'supervisor', 'gerente', 'administrativo'].every(podeEscolherSemAcesso)).toBe(true);
    expect(['administrador', 'faturista', 'fiscal', 'leitura'].some(podeEscolherSemAcesso)).toBe(false);
    expect(aoTrocarPerfil({ ...base, acessa_sistema: 'false' }, 'faturista').acessa_sistema).toBe('true');
    expect(aoTrocarPerfil({ ...base, acessa_sistema: 'false' }, 'supervisor').acessa_sistema).toBe('false');
  });
  it('o POST do usuário sem acesso não leva e-mail em branco; com acesso leva e-mail, data_nascimento e superior', () => {
    expect(corpoDoNovoUsuario({ ...base, acessa_sistema: 'false', email: '', superior_id: '' })).toEqual({
      nome: 'Fulano de Tal',
      perfil: 'vendedor',
      filial_ids: [FILIAL],
      acessa_sistema: false,
      data_nascimento: '1990-05-15',
    });
    expect(corpoDoNovoUsuario({ ...base, nome: ' Fulano de Tal ' })).toEqual({
      nome: 'Fulano de Tal',
      perfil: 'vendedor',
      filial_ids: [FILIAL],
      acessa_sistema: true,
      email: 'fulano@exemplo.com.br',
      data_nascimento: '1990-05-15',
      superior_id: SUP,
    });
  });
  it('valores iniciais: usuário sem acesso abre com "Não" e e-mail vazio; o novo começa com "Sim"', () => {
    expect(valoresIniciais(usuario({ acessa_sistema: false, email: null }))).toMatchObject({ acessa_sistema: 'false', email: '', data_nascimento: '15/05/1990' });
    expect(valoresIniciais()).toMatchObject({ acessa_sistema: 'true', perfil: '', data_nascimento: '', email_recuperacao: '' });
    expect(valoresIniciais(usuario({ acessa_sistema: undefined })).acessa_sistema).toBe('true'); // ausente = acessa
  });
});

describe('PATCH só com o que mudou', () => {
  it('nada mudou = nada a enviar', () => expect(corpoDaEdicao(base, usuario())).toBeNull());
  it('leva só os campos alterados e o token updated_at; o superior some com null', () => {
    expect(corpoDaEdicao({ ...base, nome: 'Fulano Silva' }, usuario())).toEqual({ nome: 'Fulano Silva', updated_at: '2026-11-30T12:00:00.000Z' });
    expect(corpoDaEdicao({ ...base, superior_id: '' }, usuario())).toEqual({ superior_id: null, updated_at: '2026-11-30T12:00:00.000Z' });
    expect(corpoDaEdicao({ ...base, acessa_sistema: 'false' }, usuario())).toEqual({ acessa_sistema: false, updated_at: '2026-11-30T12:00:00.000Z' });
    expect(corpoDaEdicao({ ...base, email_recuperacao: 'pessoal@exemplo.invalid' }, usuario())).toEqual({ email_recuperacao: 'pessoal@exemplo.invalid', updated_at: '2026-11-30T12:00:00.000Z' });
  });
  it('sem acesso e e-mail vazio não manda e-mail', () => {
    expect(corpoDaEdicao({ ...base, acessa_sistema: 'false', email: '' }, usuario())).toEqual({ acessa_sistema: false, updated_at: '2026-11-30T12:00:00.000Z' });
  });
});

describe('RN-CORE-43: de onde vêm os superiores', () => {
  it('usuário salvo com o perfil de sempre: superiores-validos; perfil trocado ou usuário novo: resumo por perfil aceito', () => {
    expect(leiturasDeSuperiores({ usuarioId: ID, perfilSalvo: 'vendedor', perfil: 'vendedor' })).toEqual([`/v1/core/usuarios/${ID}/superiores-validos`]);
    expect(leiturasDeSuperiores({ usuarioId: ID, perfilSalvo: 'vendedor', perfil: 'supervisor' })).toEqual(['/v1/core/usuarios/resumo?perfil=gerente&limite=100']);
    expect(leiturasDeSuperiores({ perfil: 'vendedor' })).toEqual(['/v1/core/usuarios/resumo?perfil=supervisor&limite=100', '/v1/core/usuarios/resumo?perfil=gerente&limite=100']);
    expect(leiturasDeSuperiores({ perfil: 'gerente' })).toEqual([]);
    expect(leiturasDeSuperiores({ perfil: '' })).toEqual([]);
  });
  it('trocar o perfil descarta o superior escolhido (outro nível)', () => expect(aoTrocarPerfil(base, 'supervisor').superior_id).toBe(''));
  it('rótulo do superior com o perfil quando há dois níveis na lista', () => {
    expect(rotuloDoSuperior({ nome: 'Carlos', perfil: 'supervisor' }, true)).toBe('Carlos · Supervisor');
    expect(rotuloDoSuperior({ nome: 'Carlos', perfil: 'supervisor' }, false)).toBe('Carlos');
  });
});

describe('RN-CORE-45: gerente herdado, só leitura', () => {
  const superiores = [{ id: SUP, nome: 'Carlos Pereira', perfil: 'supervisor' }, { id: GER, nome: 'Renato Campos', perfil: 'gerente' }];
  it('superior não mudou: o gerente que a API devolveu', () => {
    expect(gerenteDaTela({ perfil: 'vendedor', superiorId: SUP, original: usuario(), superiores })).toBe('Renato Campos');
  });
  it('sem superior: pede para escolher; com superior mas sem gerente: "Sem gerente"', () => {
    expect(gerenteDaTela({ perfil: 'vendedor', superiorId: '', superiores })).toBe('Escolha o superior para ver o gerente.');
    expect(gerenteDaTela({ perfil: 'vendedor', superiorId: SUP, original: usuario({ gerente: null }), superiores })).toBe('Sem gerente');
  });
  it('superior novo que é gerente: ele é o gerente; superior novo supervisor: o gerente vem depois de salvar', () => {
    expect(gerenteDaTela({ perfil: 'vendedor', superiorId: GER, original: usuario(), superiores })).toBe('Renato Campos');
    expect(gerenteDaTela({ perfil: 'vendedor', superiorId: SUP, original: usuario({ superior: null, gerente: null }), superiores })).toBe('Sem gerente');
  });
});

describe('histórico e erros da API', () => {
  it('linha do histórico: data no fuso, "de → para" e quem alterou; a criação sai como "Criado (Vendedor)"', () => {
    const i = { id: ID, superior_de: { nome: 'Marta Lima' }, superior_para: { nome: 'Carlos Pereira' }, perfil: 'vendedor', alterado_em: '2026-10-12T15:00:00.000Z', alterado_por_nome: 'Ana Souza' };
    expect(linhaDoHistorico(i, 'America/Manaus')).toEqual({ quando: '12/10/2026', troca: 'Marta Lima → Carlos Pereira', quem: 'Ana Souza' });
    expect(linhaDoHistorico({ ...i, superior_de: null, superior_para: null, alterado_por_nome: null }, 'America/Manaus')).toMatchObject({ troca: 'Criado (Vendedor)', quem: '—' });
    expect(linhaDoHistorico({ ...i, superior_de: null }, 'America/Manaus').troca).toBe('— → Carlos Pereira');
  });
  it('422 da API vira erro do campo certo, com a mensagem pronta (RN-CORE-43, RN-CORE-44, RN-CORE-46, RN-CAD-21)', () => {
    expect(errosDaApi({ status: 422, mensagem: 'Escolha um superior com perfil Supervisor.' })).toEqual({ campos: { superior_id: 'Escolha um superior com perfil Supervisor.' }, geral: null });
    expect(errosDaApi({ status: 422, mensagem: 'Esse superior criaria um ciclo na hierarquia.' }).campos).toHaveProperty('superior_id');
    expect(errosDaApi({ status: 422, mensagem: 'Troque o superior dos 3 subordinados antes.' }).campos).toHaveProperty('perfil');
    expect(errosDaApi({ status: 422, mensagem: 'Transfira a carteira antes de trocar o perfil.' }).campos).toHaveProperty('perfil');
    expect(errosDaApi({ status: 422, mensagem: 'Informe o e-mail para dar acesso ao sistema.' }).campos).toHaveProperty('email');
  });
  it('a API que aponta o campo vale como veio; 403 e o que não casa ficam como erro geral', () => {
    expect(errosDaApi({ status: 422, mensagem: 'x', campos: { email: 'E-mail em uso.' } })).toEqual({ campos: { email: 'E-mail em uso.' }, geral: null });
    expect(errosDaApi({ status: 403, mensagem: 'Seu perfil não pode fazer esta ação.' })).toEqual({ campos: {}, geral: 'Seu perfil não pode fazer esta ação.' });
    expect(errosDaApi({ status: 409, mensagem: 'Outra pessoa alterou este registro.' }).geral).toBe('Outra pessoa alterou este registro.');
  });
});
