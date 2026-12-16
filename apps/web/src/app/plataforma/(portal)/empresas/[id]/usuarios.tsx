'use client';
import { type AcaoUsuario, type FilialConfig, type UsuarioConfig } from '@macuxierp/core/contracts';
import { AVISO_ENVIO_SENHA, AVISO_SENHA_ENVIADA, AVISO_USUARIO, AVISO_USUARIO_CRIADO_COM_EMAIL } from '@/lib/usuarios-textos';
import { PERFIS, type IsencaoLicenca } from '@macuxierp/platform-sdk';
import { Chip, Dialogo, DialogoMotivo, MenuAcoes, ResultadoAcao, TabelaDensa, useResultado, type ColunaTabela, AsteriscoObrigatorio } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { criarUsuarioAcao, editarUsuarioAcao, enviarSenhaTemporariaUsuarioAcao, excluirUsuarioAcao, inativarUsuarioAcao, marcarIsencaoLicencaAcao, reativarUsuarioAcao, redefinirSenhaUsuarioAcao } from '@/lib/acoes-cliente';
import { ChavesIdempotencia } from '@/lib/config/chaves';
import { alternarFilial, etiquetaUltimoAdmin, filiaisIniciais, filtrarUsuarios, itensDoMenuUsuario, podeEnviarSenha, montarEnvioUsuario, rotuloPerfil, seloDoUsuario, textoUltimoAcesso } from '@/lib/config/usuarios';
import { converterDataParaIso, converterIsoParaDataBr, mascararDataBr } from '@/lib/esqueci-resultado';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';

/**
 * Bloco Usuários da aba Empresa (v0.3.29, Config v4, MC-0212; RN-CORE-01 e RN-CORE-17). A tela não recalcula regra: o "Ações ▾" de
 * cada linha é `acoes[]` da API (Excluir por último, em vermelho) e a etiqueta "último administrador" vem de `ultimo_admin_ativo`.
 * Depois de cada ação a lista é relida no servidor (`router.refresh`), porque uma ação muda as `acoes` das outras linhas. RN-CORE-58: nenhuma
 * senha aparece na tela; criar, redefinir e "Enviar senha temporária" respondem `email_enviado` e a tela avisa "Senha temporária enviada.".
 * Trocar o e-mail pede "Sua senha" (`senha_confirmacao`, RN-CORE-56), que não fica em estado depois do envio. Botões embaixo e juntos (regra 12).
 */
type Formulario = { tipo: 'criar' } | { tipo: 'editar'; usuario: UsuarioConfig };
type AcaoConfirmada = Exclude<AcaoUsuario, 'editar'> | 'enviar_senha_temporaria';
type Confirmacao = { acao: AcaoConfirmada; usuario: UsuarioConfig };

const TEXTOS_CONFIRMACAO: Readonly<Record<Confirmacao['acao'], { titulo: (n: string) => string; aviso: string; botao: string; fechar: string; sucesso?: string; destrutivo?: boolean }>> = {
  redefinir_senha: { titulo: (n) => `Redefinir a senha de ${n}?`, aviso: 'A senha atual deixa de valer e a pessoa recebe uma temporária por e-mail.', botao: 'Redefinir senha', fechar: 'Cancelar', sucesso: AVISO_SENHA_ENVIADA },
  enviar_senha_temporaria: { titulo: (n) => `Enviar senha temporária para ${n}?`, aviso: AVISO_ENVIO_SENHA, botao: 'Enviar', fechar: 'Cancelar', sucesso: AVISO_SENHA_ENVIADA },
  inativar: { titulo: (n) => `Inativar ${n}?`, aviso: AVISO_USUARIO.inativar, botao: 'Inativar', fechar: 'Cancelar', sucesso: 'Usuário inativado.' },
  reativar: { titulo: (n) => `Reativar ${n}?`, aviso: AVISO_USUARIO.reativar, botao: 'Reativar', fechar: 'Cancelar', sucesso: 'Usuário reativado.' },
  excluir: { titulo: (n) => `Excluir ${n}?`, aviso: AVISO_USUARIO.excluir, botao: 'Excluir', fechar: 'Manter usuário', sucesso: 'Usuário excluído.', destrutivo: true },
};

const ROTULO_ISENCAO: Readonly<Record<IsencaoLicenca, string>> = {
  equipe_macuxi: 'Isento · Equipe Macuxi',
  servico_integracao: 'Isento · Integração',
  implantacao: 'Isento · Implantação (60 d)',
};

export function BlocoUsuarios({ empresaId, itens, filiais = null, fuso, editavel = true, planosAtivos = false }: { empresaId: string; itens: UsuarioConfig[] | null; filiais?: FilialConfig[] | null; fuso: string; editavel?: boolean; planosAtivos?: boolean }) {
  const router = useRouter();
  const [busca, setBusca] = useState('');
  const [formulario, setFormulario] = useState<Formulario | null>(null);
  const [confirmacao, setConfirmacao] = useState<Confirmacao | null>(null);
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const [pendente, iniciar] = useTransition();
  const chaves = useRef(new ChavesIdempotencia());

  if (itens === null) {
    return (
      <section className="bloco bloco-usuarios" aria-labelledby="h-usuarios">
        <h2 id="h-usuarios">Usuários</h2>
        <p className="erro" role="alert">Não foi possível carregar os usuários.</p>
        <div className="barra-acoes"><button className="mx-botao-secundario" type="button" onClick={() => router.refresh()}>Recarregar</button></div>
      </section>
    );
  }

  const visiveis = filtrarUsuarios(itens, busca);
  const semAdmin = !itens.some((u) => u.perfil === 'administrador' && u.situacao !== 'inativo');

  const terminar = (sucesso: string) => {
    mostrar(resultadoSucesso(sucesso));
    router.refresh();
  };
  const falhou = (erro: string) => mostrar(resultadoErro(erro || 'Não foi possível concluir. Tente de novo.'));

  const executar = (c: Confirmacao) => {
    setConfirmacao(null);
    limpar();
    iniciar(async () => {
      const texto = TEXTOS_CONFIRMACAO[c.acao];
      if (c.acao === 'redefinir_senha') {
        const id = `senha:${c.usuario.id}`;
        const r = await redefinirSenhaUsuarioAcao(empresaId, c.usuario.id, chaves.current.de(id));
        chaves.current.aposResposta(id, r);
        if (!r.ok) return falhou(r.erro);
        return terminar(texto.sucesso ?? '');
      }
      if (c.acao === 'enviar_senha_temporaria') {
        const r = await enviarSenhaTemporariaUsuarioAcao(empresaId, c.usuario.id);
        if (!r.ok) return falhou(r.erro);
        return terminar(texto.sucesso ?? '');
      }
      const r = await (c.acao === 'inativar' ? inativarUsuarioAcao : c.acao === 'reativar' ? reativarUsuarioAcao : excluirUsuarioAcao)(empresaId, c.usuario.id);
      if (!r.ok) return falhou(r.erro);
      terminar(texto.sucesso ?? '');
    });
  };

  const colunas: ColunaTabela<UsuarioConfig>[] = [
    { id: 'nome', titulo: 'Nome', celula: (u) => <strong>{u.nome}</strong> },
    { id: 'email', titulo: 'E-mail', celula: (u) => u.email_mascarado ?? 'Sem acesso' },
    {
      id: 'perfil',
      titulo: 'Perfil',
      celula: (u) => (
        <>
          {rotuloPerfil(u.perfil)}
          {etiquetaUltimoAdmin(u) && <span className="etiqueta-ultimo-admin">{etiquetaUltimoAdmin(u)}</span>}
          {planosAtivos && u.isencao_licenca && <span className="etiqueta-ultimo-admin">{ROTULO_ISENCAO[u.isencao_licenca]}</span>}
        </>
      ),
    },
    { id: 'situacao', titulo: 'Situação', tipo: 'status', celula: (u) => { const s = seloDoUsuario(u); return <Chip tom={s.tom}>{s.texto}</Chip>; } },
    { id: 'ultimo', titulo: 'Último acesso', tipo: 'data', celula: (u) => textoUltimoAcesso(u, fuso) },
    {
      id: 'acoes',
      titulo: '', // o botão da linha já diz "Ações de <nome>" ao leitor de tela
      celula: (u) => <MenuDoUsuario usuario={u} desabilitado={pendente || !editavel} aoAcionar={(chave) => (chave === 'editar' ? setFormulario({ tipo: 'editar', usuario: u }) : setConfirmacao({ acao: chave, usuario: u }))} />,
    },
  ];

  return (
    <section id="usuarios" className="bloco bloco-largo bloco-usuarios" aria-labelledby="h-usuarios">
      <div className="cabecalho-bloco">
        <h2 id="h-usuarios">Usuários <span className="contagem">· {itens.length}</span></h2>
        <input type="search" className="busca-usuarios" aria-label="Buscar nome ou e-mail" placeholder="Buscar nome ou e-mail" value={busca} onChange={(e) => setBusca(e.target.value)} />
      </div>
      <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor">
        <TabelaDensa colunas={colunas} linhas={visiveis} chaveLinha={(u) => u.id} textoVazio={itens.length === 0 ? 'Nenhum usuário. Adicione o primeiro administrador.' : 'Nenhum usuário encontrado.'} legenda="Usuários da empresa" />
      </div>
      <div className="barra-acoes">
        <button className="mx-botao-secundario" type="button" disabled={pendente || !editavel} onClick={() => { limpar(); setFormulario({ tipo: 'criar' }); }}>Adicionar usuário</button>
      </div>
      <ResultadoAcao resultado={resultado} chave={chaveResultado} />
      {formulario && (
        <div hidden={confirmacao !== null}>
          <FormularioUsuario
            empresaId={empresaId}
            filiais={filiais}
            formulario={formulario}
            primeiro={semAdmin && formulario.tipo === 'criar'}
            planosAtivos={planosAtivos}
            chaves={chaves.current}
            aoFechar={() => setFormulario(null)}
            aoSalvar={(sucesso) => {
              setFormulario(null);
              terminar(sucesso);
            }}
            aoEnviarSenha={(u) => { limpar(); setConfirmacao({ acao: 'enviar_senha_temporaria', usuario: u }); }}
          />
        </div>
      )}
      {confirmacao && (
        <DialogoMotivo
          titulo={TEXTOS_CONFIRMACAO[confirmacao.acao].titulo(confirmacao.usuario.nome)}
          aviso={confirmacao.acao === 'enviar_senha_temporaria' ? `Destino: ${confirmacao.usuario.email_mascarado ?? '—'}. ${AVISO_ENVIO_SENHA}` : TEXTOS_CONFIRMACAO[confirmacao.acao].aviso}
          semTexto
          rotuloConfirmar={TEXTOS_CONFIRMACAO[confirmacao.acao].botao}
          rotuloFechar={TEXTOS_CONFIRMACAO[confirmacao.acao].fechar}
          destrutivo={Boolean(TEXTOS_CONFIRMACAO[confirmacao.acao].destrutivo)}
          aoConfirmar={() => executar(confirmacao)}
          aoCancelar={() => setConfirmacao(null)}
        />
      )}
    </section>
  );
}

/** "Ações ▾" da linha: exatamente `acoes[]` da API, na ordem dela; só o Excluir vai depois do separador, em vermelho. Sem ações, nada. */
export function MenuDoUsuario({ usuario, desabilitado = false, aoAcionar, abertoInicial = false }: { usuario: UsuarioConfig; desabilitado?: boolean; aoAcionar: (acao: AcaoUsuario | 'enviar_senha_temporaria') => void; abertoInicial?: boolean }) {
  const acoes = itensDoMenuUsuario(usuario).map((i) => ({ chave: i.chave, rotulo: i.rotulo, perigo: i.perigo, desabilitado, aoAcionar: () => aoAcionar(i.chave) }));
  return acoes.length > 0 ? <MenuAcoes rotuloLinha={usuario.nome} acoes={acoes} abertoInicial={abertoInicial} /> : null;
}

export function FormularioUsuario({ empresaId, filiais, formulario, primeiro, planosAtivos = false, chaves, aoFechar, aoSalvar, aoEnviarSenha }: {
  empresaId: string;
  filiais: FilialConfig[] | null;
  formulario: Formulario;
  primeiro: boolean;
  planosAtivos?: boolean;
  chaves: ChavesIdempotencia;
  aoFechar: () => void;
  aoSalvar: (sucesso: string) => void;
  /** Editar: abre a confirmação do envio da senha temporária (e-mail mascarado), fora desta janela. */
  aoEnviarSenha?: (usuario: UsuarioConfig) => void;
}) {
  const edicao = formulario.tipo === 'editar' ? formulario.usuario : null;
  const [nome, setNome] = useState(edicao?.nome ?? '');
  const [email, setEmail] = useState('');
  const [dataNascimento, setDataNascimento] = useState(() => converterIsoParaDataBr(edicao?.data_nascimento));
  const [emailRecuperacao, setEmailRecuperacao] = useState(() => edicao?.email_recuperacao ?? '');
  const [senha, setSenha] = useState('');
  const [perfil, setPerfil] = useState<string>(edicao?.perfil ?? (primeiro ? 'administrador' : 'leitura'));
  const [isencao, setIsencao] = useState<IsencaoLicenca | ''>(() => edicao?.isencao_licenca ?? '');
  const [marcadas, setMarcadas] = useState<string[]>(() => filiaisIniciais(filiais ?? [], edicao ? edicao.filial_ids : null));
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState('');
  const [pendente, iniciar] = useTransition();

  const enviar = () =>
    iniciar(async () => {
      setErro('');
      setCampos({});
      const nascLimpo = dataNascimento.trim();
      const nascIso = nascLimpo === '' ? '' : (converterDataParaIso(nascLimpo) ?? '');
      if (!edicao && nascLimpo === '') {
        return setCampos({ data_nascimento: 'Informe a data de nascimento (DD/MM/AAAA).' });
      }
      if (nascLimpo !== '' && !nascIso) {
        return setCampos({ data_nascimento: 'Informe a data de nascimento no formato DD/MM/AAAA.' });
      }
      const envio = montarEnvioUsuario(
        { nome, email, perfil, marcadas, data_nascimento: nascIso, email_recuperacao: emailRecuperacao },
        filiais,
        edicao,
      );
      if (envio.tipo === 'editar' && envio.corpo.email !== undefined && senha === '') return setCampos({ senha_confirmacao: 'Informe sua senha para trocar o e-mail.' });
      if (envio.tipo === 'recusado') return setCampos(envio.campos);
      if (envio.tipo === 'editar' && edicao) {
        const isencaoAtual = edicao.isencao_licenca ?? '';
        const mudouIsencao = planosAtivos && isencao !== isencaoAtual;
        const mudouDados = Object.keys(envio.corpo).length > 0;
        if (!mudouDados && !mudouIsencao) return setErro('Nada foi alterado.');
        if (mudouDados) {
          const r = await editarUsuarioAcao(empresaId, edicao.id, envio.corpo.email !== undefined ? { ...envio.corpo, senha_confirmacao: senha } : envio.corpo);
          setSenha(''); // a senha de quem edita não fica em estado depois do envio
          if (!r.ok) {
            setCampos(r.campos);
            return setErro(r.erro);
          }
        }
        if (mudouIsencao) {
          const ri = await marcarIsencaoLicencaAcao(empresaId, edicao.id, isencao === '' ? null : isencao);
          if (!ri.ok) return setErro(ri.erro);
        }
        return aoSalvar('Usuário salvo.');
      }
      if (envio.tipo !== 'criar') return;
      const r = await criarUsuarioAcao(empresaId, envio.corpo, chaves.de('criar'));
      chaves.aposResposta('criar', r);
      if (r.ok) return aoSalvar(AVISO_USUARIO_CRIADO_COM_EMAIL);
      setCampos(r.campos);
      setErro(r.erro);
    });

  return (
    <Dialogo
      titulo={edicao ? `Editar ${edicao.nome}` : 'Adicionar usuário'}
      aoFechar={aoFechar}
      rodape={
        <div className="barra-acoes">
          <button className="mx-botao" type="submit" form="form-usuario" disabled={pendente}>{pendente ? 'Salvando…' : edicao ? 'Salvar' : 'Criar'}</button>
          <button className="mx-botao-secundario" type="button" onClick={aoFechar}>Cancelar</button>
          {edicao && aoEnviarSenha && podeEnviarSenha(edicao) && <button className="mx-botao-secundario" type="button" disabled={pendente} onClick={() => aoEnviarSenha(edicao)}>Enviar senha temporária</button>}
        </div>
      }
    >
      <form id="form-usuario" method="post" className="formulario" noValidate onSubmit={(e) => { e.preventDefault(); enviar(); }}>
        <label className="campo campo-col-6">
          <span>Nome<AsteriscoObrigatorio /></span>
          <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={80} autoComplete="off" required aria-required="true" aria-invalid={campos.nome ? true : undefined} />
          {campos.nome && <span className="erro-campo">{campos.nome}</span>}
        </label>
        <label className="campo campo-col-6">
          <span>E-mail{!edicao ? <AsteriscoObrigatorio /> : null}</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" required={!edicao} aria-required={!edicao || undefined} placeholder={edicao?.email_mascarado ?? undefined} aria-invalid={campos.email ? true : undefined} />
          {edicao && (
            <small className="apoio">
              {edicao.email_mascarado ? `Deixe em branco para manter ${edicao.email_mascarado}.` : 'Sem e-mail cadastrado.'}
            </small>
          )}
          {campos.email && <span className="erro-campo">{campos.email}</span>}
        </label>
        <label className="campo campo-col-4">
          <span>Data de nascimento{!edicao ? <AsteriscoObrigatorio /> : null}</span>
          <input
            type="text"
            inputMode="numeric"
            maxLength={10}
            placeholder="DD/MM/AAAA"
            required={!edicao}
            aria-required={!edicao || undefined}
            value={dataNascimento}
            onChange={(e) => setDataNascimento(mascararDataBr(e.target.value))}
            aria-invalid={campos.data_nascimento ? true : undefined}
          />
          {campos.data_nascimento && <span className="erro-campo">{campos.data_nascimento}</span>}
        </label>
        <label className="campo campo-col-8">
          <span>E-mail de recuperação</span>
          <input
            type="email"
            maxLength={180}
            placeholder="nome@exemplo.com.br"
            value={emailRecuperacao}
            onChange={(e) => setEmailRecuperacao(e.target.value)}
            autoComplete="off"
            aria-invalid={campos.email_recuperacao ? true : undefined}
          />
          {campos.email_recuperacao && <span className="erro-campo">{campos.email_recuperacao}</span>}
        </label>
        {edicao && email.trim() !== '' && (
          <label className="campo campo-col-4">
            <span>Sua senha<AsteriscoObrigatorio /></span>
            <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" required aria-required="true" aria-invalid={campos.senha_confirmacao ? true : undefined} />
            {campos.senha_confirmacao && <span className="erro-campo">{campos.senha_confirmacao}</span>}
          </label>
        )}
        <label className="campo campo-col-4 campo-inicio-linha">
          <span>Perfil<AsteriscoObrigatorio /></span>
          <select value={perfil} onChange={(e) => setPerfil(e.target.value)} required aria-required="true" aria-invalid={campos.perfil ? true : undefined}>
            {PERFIS.map((p) => <option key={p} value={p}>{rotuloPerfil(p)}</option>)}
          </select>
          {campos.perfil && <span className="erro-campo">{campos.perfil}</span>}
        </label>
        {edicao && planosAtivos && (
          <label className="campo campo-col-4">
            <span>Isenção de licença</span>
            <select value={isencao} onChange={(e) => setIsencao(e.target.value as IsencaoLicenca | '')}>
              <option value="">Conta na licença</option>
              <option value="equipe_macuxi">Equipe Macuxi (suporte)</option>
              <option value="servico_integracao">Serviço / Integração</option>
              <option value="implantacao">Implantação (60 dias)</option>
            </select>
          </label>
        )}
        <fieldset className="campo campo-filiais campo-col-8" aria-invalid={campos.filial_ids ? true : undefined}>
          <legend>Filiais</legend>
          {filiais === null ? (
            <p className="apoio">Não foi possível carregar as filiais.</p>
          ) : filiais.length === 0 ? (
            <p className="apoio">Nenhuma filial cadastrada.</p>
          ) : (
            <ul className="lista-filiais">
              {filiais.map((f) => (
                <li key={f.id}>
                  <label>
                    <input type="checkbox" className="mx-checkbox" checked={marcadas.includes(f.id)} onChange={(e) => setMarcadas(alternarFilial(filiais, marcadas, f.id, e.target.checked))} />
                    <span>{f.nome}{f.padrao ? ' (principal)' : ''}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {campos.filial_ids && <span className="erro-campo">{campos.filial_ids}</span>}
        </fieldset>
        {/* o texto que já está sob o campo (ex.: e-mail em uso, ADR 0021) não se repete na caixa */}
        {erro && !Object.values(campos).includes(erro) && <p className="erro" role="alert">{erro}</p>}
      </form>
    </Dialogo>
  );
}
