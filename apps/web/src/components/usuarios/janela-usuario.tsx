'use client';
/**
 * Janela do usuário (T-0151, ADR 0025; padrão T-0147, simulação seção 15): abas "Dados cadastrais" (nome, e-mail, perfil, filial, "Acessa o sistema", Hierarquia com
 * superior imediato e gerente herdado só leitura, e o Histórico de superiores) e "Carteira" (só para vendedor já salvo). A regra é do core (RN-CORE-43 a 46, no
 * domínio) e a API revalida e devolve o 422 pronto em português, que cai no campo certo. Botões embaixo e juntos (regra 12): a barra do rodapé da janela troca com a aba.
 * RN-CORE-58: nenhuma senha aparece na tela; a temporária vai por e-mail ("Senha temporária enviada."). Trocar o e-mail pede "Sua senha"
 * (`senha_confirmacao`, RN-CORE-56), que nunca fica em estado depois do envio. "Enviar senha temporária" fica no rodapé da janela, com confirmação. Sem dado pessoal em log.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Abas, AsteriscoObrigatorio, Dialogo, RegiaoErros, ResultadoAcao, useResultado } from '@macuxierp/ui';
import type { Opcao } from '@/lib/descritor/fontes';
import { aposResposta, chaveParaEnvio, novoEstado, type EstadoChave } from '@/lib/descritor/idempotencia';
import { resultadoErro } from '@/lib/resultado-acao';
import {
  OPCOES_PERFIL_USUARIO, PaginaHistoricoSuperior, TEXTOS_DADOS_CADASTRAIS, TEXTOS_JANELA_USUARIO as T, aoTrocarPerfil, corpoDaEdicao, corpoDoNovoUsuario, errosDaApi, gerenteDaTela,
  emailMudou, leiturasDeSuperiores, linhaDoHistorico, podeEnviarSenhaTemporaria, mostraAbaCarteira, mostraHierarquia, podeEscolherSemAcesso, rotuloDoSuperior, validarUsuario, valoresIniciais, acessaDosValores,
  type ItemHistoricoSuperior, type UsuarioDaJanela, type ValoresUsuario,
} from '@/lib/telas/usuario-janela';
import {
  escrever,
  ler,
  lerSubdominioUsuarioAcao,
  liberarAcessoUsuarioAcao,
  verificarIdentidadeUsuarioAcao,
} from '@/lib/acoes-cliente';
import { novaChave } from '@/lib/telas/comum';
import { mascararDataBr } from '@/lib/esqueci-resultado';
import { PainelCarteira } from '@/components/carteira/painel-carteira';
import { AVISO_ENVIO_SENHA, AVISO_SENHA_ENVIADA, AVISO_USUARIO_CRIADO_COM_EMAIL, mascararEmail } from '@/lib/usuarios-textos';
import { JanelaCadastro, useJanela } from '@/components/descritor/janela-cadastro';
import { z } from 'zod';

const API_USUARIOS = '/v1/core/usuarios';
const ListaSuperiores = z.object({ itens: z.array(z.object({ id: z.string(), nome: z.string(), perfil: z.string().optional() })) });

interface Superior { id: string; nome: string; perfil?: string | undefined }

/** Regra pura (ACH-3B-06): detecta alterações não salvas nos campos da janela de usuário. */
export function usuarioAlterado(
  iniciais: ValoresUsuario,
  atual: ValoresUsuario,
  senha = '',
): boolean {
  return (
    atual.nome !== iniciais.nome
    || atual.email !== iniciais.email
    || atual.data_nascimento !== iniciais.data_nascimento
    || atual.email_recuperacao !== iniciais.email_recuperacao
    || atual.perfil !== iniciais.perfil
    || atual.filial_id !== iniciais.filial_id
    || atual.superior_id !== iniciais.superior_id
    || atual.acessa_sistema !== iniciais.acessa_sistema
    || senha !== ''
  );
}

/** Janela sobre a lista: título, tamanho grande (tem abas) e a volta à lista pela URL (padrão T-0147). */
export function JanelaUsuario({ usuario, filiais, urlDaLista, fuso }: { usuario?: UsuarioDaJanela | undefined; filiais: readonly Opcao[]; urlDaLista: string; fuso: string }) {
  return (
    <JanelaCadastro titulo={usuario ? T.tituloEditar(usuario.nome) : T.tituloNovo} tamanho="grande" urlDaLista={urlDaLista} salvo={T.salvo}>
      <ConteudoDaJanela key={usuario?.id ?? 'novo'} usuario={usuario} filiais={filiais} fuso={fuso} />
    </JanelaCadastro>
  );
}

function ConteudoDaJanela({ usuario, filiais, fuso }: { usuario?: UsuarioDaJanela | undefined; filiais: readonly Opcao[]; fuso: string }) {
  const janela = useJanela();
  const rodape = janela?.rodape ?? null;
  const [aba, setAba] = useState('dados');
  const comCarteira = mostraAbaCarteira(usuario);
  const abas = [
    { id: 'dados', rotulo: T.abaDados, conteudo: <DadosCadastrais usuario={usuario} filiais={filiais} fuso={fuso} rodape={aba === 'dados' ? rodape : null} /> },
    ...(comCarteira && usuario ? [{ id: 'carteira', rotulo: T.abaCarteira, conteudo: <PainelCarteira usuarioId={usuario.id} rodape={rodape} ativo={aba === 'carteira'} fuso={fuso} /> }] : []),
  ];
  // Com uma aba só (usuário novo ou perfil sem carteira) o conjunto de abas não repete o título: só o corpo.
  return abas.length === 1 ? <>{abas[0]?.conteudo}</> : <Abas rotulo="Usuário" abas={abas} ativa={aba} aoMudar={setAba} />;
}

function DadosCadastrais({ usuario, filiais, fuso, rodape }: { usuario?: UsuarioDaJanela | undefined; filiais: readonly Opcao[]; fuso: string; rodape: HTMLElement | null }) {
  const janela = useJanela();
  const idForm = useId();
  const iniciais = useMemo(() => valoresIniciais(usuario), [usuario]);
  const [valores, setValores] = useState<ValoresUsuario>(iniciais);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const [ocupado, setOcupado] = useState(false);
  const [senha, setSenha] = useState('');
  const [confirmandoEnvio, setConfirmandoEnvio] = useState(false);
  const [superiores, setSuperiores] = useState<readonly Superior[]>([]);
  const [historico, setHistorico] = useState<readonly ItemHistoricoSuperior[]>([]);
  const [dominioEmpresa, setDominioEmpresa] = useState<string | null>(null);
  const [identidadeRemota, setIdentidadeRemota] = useState<{ encontrada: boolean; nome?: string; mensagem?: string } | null>(null);
  const chave = useRef<EstadoChave | null>(null);
  const acessa = acessaDosValores(valores);
  const pedeSenha = emailMudou(valores, usuario);
  const comHierarquia = mostraHierarquia(valores.perfil);
  const modoLiberar = !usuario && identidadeRemota?.encontrada === true;
  const estaAlterado = usuarioAlterado(iniciais, valores, senha);
  const marcarAlterado = janela?.marcarAlterado;

  useEffect(() => {
    marcarAlterado?.(estaAlterado);
    return () => marcarAlterado?.(false);
  }, [estaAlterado, marcarAlterado]);

  useEffect(() => {
    if (usuario) return;
    let vivo = true;
    void lerSubdominioUsuarioAcao().then((r) => {
      if (vivo && r.dominio_completo) setDominioEmpresa(r.dominio_completo);
    });
    return () => { vivo = false; };
  }, [usuario]);

  const verificarIdentidade = async (emailCompleto: string) => {
    if (usuario) return;
    const limpo = emailCompleto.trim().toLowerCase();
    if (!limpo || !limpo.includes('@')) {
      setIdentidadeRemota(null);
      return;
    }
    const r = await verificarIdentidadeUsuarioAcao(limpo);
    setIdentidadeRemota(r.encontrada ? { encontrada: true, nome: r.nome, mensagem: r.mensagem } : null);
  };

  const caminhos = useMemo(() => leiturasDeSuperiores({ usuarioId: usuario?.id, perfilSalvo: usuario?.perfil, perfil: valores.perfil }), [usuario?.id, usuario?.perfil, valores.perfil]);
  useEffect(() => {
    let vivo = true;
    void Promise.all(caminhos.map((c) => ler(c))).then((rs) => {
      if (!vivo) return;
      const lista = rs.flatMap((r) => { const p = r.ok ? ListaSuperiores.safeParse(r.dados) : null; return p?.success ? p.data.itens : []; });
      setSuperiores([...new Map(lista.map((u) => [u.id, u])).values()].filter((u) => u.id !== usuario?.id));
    });
    return () => { vivo = false; };
  }, [caminhos, usuario?.id]);

  useEffect(() => {
    if (!usuario) return;
    let vivo = true;
    void ler(`${API_USUARIOS}/${encodeURIComponent(usuario.id)}/historico-superior?limite=10`).then((r) => {
      const p = r.ok ? PaginaHistoricoSuperior.safeParse(r.dados) : null;
      if (vivo && p?.success) setHistorico(p.data.itens);
    });
    return () => { vivo = false; };
  }, [usuario]);

  const trocar = (nome: keyof ValoresUsuario, v: string) => {
    if (nome === 'email' && identidadeRemota) setIdentidadeRemota(null);
    setValores((x) => ({ ...x, [nome]: v }) as ValoresUsuario);
    setErros((e) => ({ ...e, [nome]: '' }));
  };
  // O superior atual entra nas opções mesmo que a leitura dos candidatos falhe ou não o traga (o seletor nunca mostra "Sem superior" por engano).
  const atual = usuario?.superior && valores.superior_id === usuario.superior.id && !superiores.some((s) => s.id === usuario.superior?.id) ? [{ id: usuario.superior.id, nome: usuario.superior.nome } as Superior] : [];
  const opcoesSuperior = [...atual, ...superiores];
  const comPerfil = new Set(superiores.map((s) => s.perfil)).size > 1;

  const sufixoSubdominio = !usuario && dominioEmpresa ? `@${dominioEmpresa}` : '';
  const parteLocalEmail =
    sufixoSubdominio && valores.email.toLowerCase().endsWith(sufixoSubdominio)
      ? valores.email.slice(0, -sufixoSubdominio.length)
      : valores.email;

  async function enviar(ev: React.FormEvent) {
    ev.preventDefault();
    limpar();
    if (modoLiberar) {
      const errsLib: Record<string, string> = {};
      if (!valores.perfil) errsLib.perfil = 'Selecione o perfil.';
      if (!valores.filial_id) errsLib.filial_id = 'Selecione a filial.';
      setErros(errsLib);
      if (Object.keys(errsLib).length > 0) return;
      setOcupado(true);
      const r = await liberarAcessoUsuarioAcao({
        email: valores.email.trim().toLowerCase(),
        perfil: valores.perfil,
        filial_ids: [valores.filial_id],
      });
      setOcupado(false);
      if (r.ok) {
        marcarAlterado?.(false);
        return janela?.salvou(r.mensagem);
      }
      mostrar(resultadoErro(r.mensagem));
      return;
    }
    const e = validarUsuario(valores, usuario, senha);
    setErros(e);
    if (Object.keys(e).length > 0) return;
    const corpo = usuario ? corpoDaEdicao(valores, usuario, senha) : corpoDoNovoUsuario(valores);
    if (corpo === null) return mostrar(resultadoErro(T.semMudanca));
    const estado = chaveParaEnvio(chave.current ?? novoEstado(novaChave), corpo, novaChave);
    chave.current = estado;
    setOcupado(true);
    const r = await escrever({ metodo: usuario ? 'PATCH' : 'POST', caminho: usuario ? `${API_USUARIOS}/${usuario.id}` : API_USUARIOS, corpo, idempotencia: estado.chave });
    chave.current = aposResposta(estado, Boolean(r.definitivo));
    setOcupado(false);
    setSenha(''); // a senha de quem edita não fica em estado depois do envio
    if (r.ok) {
      marcarAlterado?.(false);
      return janela?.salvou(r.emailEnviado ? AVISO_USUARIO_CRIADO_COM_EMAIL : undefined);
    }
    const falha = errosDaApi(r);
    setErros(falha.campos);
    if (falha.geral) mostrar(resultadoErro(falha.geral));
  }

  async function enviarSenhaTemporaria() {
    if (!usuario) return;
    setConfirmandoEnvio(false);
    limpar();
    setOcupado(true);
    const r = await escrever({ metodo: 'POST', caminho: `${API_USUARIOS}/${usuario.id}/senha-temporaria` });
    setOcupado(false);
    if (r.ok) {
      marcarAlterado?.(false);
      return janela?.salvou(AVISO_SENHA_ENVIADA);
    }
    mostrar(resultadoErro(r.mensagem));
  }

  const barra: ReactNode = (
    <>
      <button className="mx-botao" type="submit" form={idForm} disabled={ocupado} data-testid={modoLiberar ? 'usuario-liberar-acesso' : undefined}>
        {ocupado ? T.salvando : modoLiberar ? 'Liberar acesso' : usuario ? T.salvar : T.criar}
      </button>
      {janela && <a className="mx-botao-secundario" href={janela.urlDaLista} onClick={(e) => { e.preventDefault(); janela.pedirFechar(); }}>{T.cancelar}</a>}
      {podeEnviarSenhaTemporaria(usuario) && <button className="mx-botao-secundario" type="button" disabled={ocupado} onClick={() => setConfirmandoEnvio(true)}>{T.enviarSenha}</button>}
    </>
  );
  const gerente = gerenteDaTela({ perfil: valores.perfil, superiorId: valores.superior_id, original: usuario, superiores });

  return (
    <form id={idForm} method="post" className="formulario" onSubmit={(ev) => void enviar(ev)} noValidate aria-busy={ocupado}>
      <RegiaoErros temErro={Object.values(erros).some(Boolean) || resultado !== null} />
      {modoLiberar && identidadeRemota?.mensagem && (
        <div style={{ gridColumn: '1 / -1' }} role="status" className="aviso" data-testid="usuario-aviso-conta-outro-sistema">
          {identidadeRemota.mensagem}
        </div>
      )}
      {!modoLiberar && (
        <Campo id="nome" rotulo={T.nome} largura="campo-col-6" obrigatorio erro={erros.nome}>
          <input id="campo-nome" type="text" required aria-required="true" value={valores.nome} maxLength={80} onChange={(e) => trocar('nome', e.target.value)} aria-invalid={erros.nome ? true : undefined} />
        </Campo>
      )}
      <Campo id="email" rotulo={sufixoSubdominio ? 'Login (e-mail)' : T.email} largura="campo-col-6" obrigatorio={acessa} erro={erros.email}>
        {sufixoSubdominio ? (
          <div className="campo-afixo" style={{ display: 'flex', alignItems: 'stretch', width: '100%' }}>
            <input
              id="campo-email"
              type="text"
              required={acessa}
              aria-required={acessa || undefined}
              value={parteLocalEmail}
              placeholder="usuario"
              maxLength={80}
              onChange={(e) => {
                const limpo = e.target.value.trim().toLowerCase();
                const local = limpo.includes('@') ? limpo.split('@')[0] ?? '' : limpo;
                trocar('email', local ? `${local}${sufixoSubdominio}` : '');
              }}
              onBlur={() => void verificarIdentidade(valores.email)}
              aria-invalid={erros.email ? true : undefined}
              style={{ flex: 1, minWidth: 0 }}
            />
            <span className="bd-codigo" data-testid="usuario-afixo-subdominio" style={{ display: 'inline-flex', alignItems: 'center', padding: '0 10px', border: '1px solid var(--mx-cor-borda-campo)', borderLeft: 0, background: 'var(--mx-cor-nevoa)', fontSize: 12 }}>
              {sufixoSubdominio}
            </span>
          </div>
        ) : (
          <input
            id="campo-email"
            type="email"
            required={acessa}
            aria-required={acessa || undefined}
            value={valores.email}
            maxLength={254}
            onChange={(e) => trocar('email', e.target.value)}
            onBlur={() => void verificarIdentidade(valores.email)}
            aria-invalid={erros.email ? true : undefined}
          />
        )}
      </Campo>
      {!modoLiberar && (
        <>
          <Campo id="data_nascimento" rotulo={T.dataNascimento} largura="campo-col-4" obrigatorio={!usuario} erro={erros.data_nascimento}>
            <input
              id="campo-data_nascimento"
              type="text"
              inputMode="numeric"
              maxLength={10}
              placeholder="DD/MM/AAAA"
              required={!usuario}
              aria-required={!usuario || undefined}
              value={valores.data_nascimento}
              onChange={(e) => trocar('data_nascimento', mascararDataBr(e.target.value))}
              aria-invalid={erros.data_nascimento ? true : undefined}
            />
          </Campo>
          <Campo id="email_recuperacao" rotulo={T.emailRecuperacao} largura="campo-col-8" erro={erros.email_recuperacao}>
            <input
              id="campo-email_recuperacao"
              type="email"
              maxLength={180}
              placeholder="nome@exemplo.com.br"
              value={valores.email_recuperacao}
              onChange={(e) => trocar('email_recuperacao', e.target.value)}
              aria-invalid={erros.email_recuperacao ? true : undefined}
            />
          </Campo>
        </>
      )}
      {pedeSenha && (
        <Campo id="senha_confirmacao" rotulo={T.suaSenha} largura="campo-col-4" obrigatorio erro={erros.senha_confirmacao}>
          <input id="campo-senha_confirmacao" type="password" required aria-required="true" value={senha} autoComplete="current-password" onChange={(e) => { setSenha(e.target.value); setErros((x) => ({ ...x, senha_confirmacao: '' })); }} aria-invalid={erros.senha_confirmacao ? true : undefined} />
        </Campo>
      )}
      <Campo id="perfil" rotulo={T.perfil} largura="campo-col-4" obrigatorio erro={erros.perfil}>
        <select id="campo-perfil" required aria-required="true" value={valores.perfil} onChange={(e) => { setValores((x) => aoTrocarPerfil(x, e.target.value)); setErros((x) => ({ ...x, perfil: '', superior_id: '' })); }} aria-invalid={erros.perfil ? true : undefined}>
          <option value="">Selecione</option>
          {OPCOES_PERFIL_USUARIO.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
        </select>
      </Campo>
      <Campo id="filial_id" rotulo={T.filial} largura="campo-col-4" obrigatorio erro={erros.filial_id}>
        <select id="campo-filial_id" required aria-required="true" value={valores.filial_id} onChange={(e) => trocar('filial_id', e.target.value)} aria-invalid={erros.filial_id ? true : undefined}>
          <option value="">Selecione</option>
          {filiais.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
        </select>
      </Campo>
      <Campo id="acessa_sistema" rotulo={TEXTOS_DADOS_CADASTRAIS.acessaOSistema} largura="campo-col-2" erro={erros.acessa_sistema} ajuda={acessa ? TEXTOS_DADOS_CADASTRAIS.acessaOSistemaAjuda : undefined}>
        <select id="campo-acessa_sistema" value={valores.acessa_sistema} onChange={(e) => trocar('acessa_sistema', e.target.value)} disabled={!podeEscolherSemAcesso(valores.perfil)}>
          <option value="true">{T.sim}</option>
          <option value="false">{T.nao}</option>
        </select>
      </Campo>
      {usuario && <div className="campo campo-col-2"><span>{T.situacao}</span><span className="texto-campo">{usuario.ativo ? 'Ativo' : 'Inativo'}</span></div>}
      {comHierarquia && (
        <section className="janela-bloco-5" aria-label={T.hierarquia}>
          <h3 className="janela-titulo-bloco">{T.hierarquia}</h3>
          <div className="janela-linha">
            <Campo id="superior_id" rotulo={TEXTOS_DADOS_CADASTRAIS.superior} erro={erros.superior_id}>
              <select id="campo-superior_id" value={valores.superior_id} onChange={(e) => trocar('superior_id', e.target.value)} aria-invalid={erros.superior_id ? true : undefined}>
                <option value="">{TEXTOS_DADOS_CADASTRAIS.superiorVazio}</option>
                {opcoesSuperior.map((s) => <option key={s.id} value={s.id}>{rotuloDoSuperior(s, comPerfil)}</option>)}
              </select>
            </Campo>
            <div className="campo"><span>{TEXTOS_DADOS_CADASTRAIS.gerente}</span><span className="texto-campo" data-testid="gerente-herdado">{gerente}</span></div>
          </div>
        </section>
      )}
      {usuario && comHierarquia && (
        <section className="janela-bloco-7" aria-label={T.historico}>
          <h3 className="janela-titulo-bloco">{T.historico}</h3>
          <div className="tabela-rolavel">
            <table>
              <thead><tr><th scope="col">Quando</th><th scope="col">Superior (de → para)</th><th scope="col">Quem alterou</th></tr></thead>
              <tbody>
                {historico.length === 0 && <tr><td colSpan={3}>{T.semHistorico}</td></tr>}
                {historico.map((i) => { const l = linhaDoHistorico(i, fuso); return <tr key={i.id}><td>{l.quando}</td><td>{l.troca}</td><td>{l.quem}</td></tr>; })}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <div style={{ gridColumn: '1 / -1' }}><ResultadoAcao resultado={resultado} chave={chaveResultado} /></div>
      {rodape && createPortal(barra, rodape)}
      {confirmandoEnvio && usuario?.email && (
        <Dialogo
          titulo={T.enviarSenha}
          aoFechar={() => setConfirmandoEnvio(false)}
          rodape={(
            <>
              <button type="button" className="mx-botao" onClick={() => void enviarSenhaTemporaria()}>{T.enviar}</button>
              <button type="button" className="mx-botao-secundario" onClick={() => setConfirmandoEnvio(false)}>{T.cancelar}</button>
            </>
          )}
        >
          <p style={{ margin: 0 }}>Enviar uma senha temporária para <b>{mascararEmail(usuario.email)}</b>? {AVISO_ENVIO_SENHA}</p>
        </Dialogo>
      )}
    </form>
  );
}

/** Rótulo, controle e mensagem de erro do campo, na célula da grade de 12 colunas (largura em `campo-col-N`). */
function Campo({ id, rotulo, largura = '', obrigatorio = false, erro, ajuda, children }: { id: string; rotulo: string; largura?: string; obrigatorio?: boolean; erro?: string | undefined; ajuda?: string | undefined; children: ReactNode }) {
  return (
    <label className={`campo ${largura}`.trim()} htmlFor={`campo-${id}`}>
      <span>{rotulo}{obrigatorio ? <AsteriscoObrigatorio /> : null}</span>
      {children}
      {ajuda && <small className="apoio">{ajuda}</small>}
      {erro && <span className="erro-campo" role="alert">{erro}</span>}
    </label>
  );
}
