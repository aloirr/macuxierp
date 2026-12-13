'use client';
import { CAMPO_SENHA_CONFIRMACAO, type PerfilPlataforma } from '@macuxierp/platform-sdk';
import { AsteriscoObrigatorio, Dialogo } from '@macuxierp/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLayoutEffect, useId, useRef, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { useJanela } from '@/components/descritor/janela-cadastro';
import { criarEquipeAcao, editarEquipeAcao, enviarSenhaTemporariaAcao, situacaoEquipeAcao } from '@/lib/acoes-cliente';
import { emailMascarado, PERFIS_EQUIPE, ROTULO_PERFIL_PLATAFORMA, type ChaveAvisoEquipe, type PermissoesEquipe, type UsuarioEquipe } from '@/lib/config/acesso';
import { ChavesIdempotencia } from '@/lib/config/chaves';
import { ROTA_ACESSO } from '@/lib/config/menu-config';

const VOLTAR = ROTA_ACESSO;
const voltar = (aviso: ChaveAvisoEquipe) => `${VOLTAR}?aviso=${aviso}`;

type Situacao = 'ativo' | 'inativo';
const ROTULO_SITUACAO: Readonly<Record<Situacao, string>> = { ativo: 'Ativo', inativo: 'Inativo' };

/**
 * Cadastro e edição de usuário da equipe (T-0140-B, T-0165; simulação "T65 aprovado"). Janela sobre a lista, grade de 12 colunas e uma barra só no rodapé:
 * Salvar, Cancelar e, na edição, Enviar senha temporária. Editar: Nome, E-mail, Perfil (Administrador ou Analista) e Situação; "Sua senha"
 * só aparece quando o e-mail muda (`senha_confirmacao`, RN-CORE-56) e nunca fica em estado depois do envio. Novo: Nome, E-mail e Perfil; a conta
 * nasce sem senha na tela: a temporária vai ao e-mail do titular (RN-CORE-57). Erros da API: 403 `HIERARQUIA` e 409 `email_atual_divergente`
 * ficam no aviso da janela; e-mail em uso e senha errada, junto do campo.
 */
export function FormularioEquipe({ usuario, permissoes }: { usuario?: UsuarioEquipe; permissoes: PermissoesEquipe }) {
  const router = useRouter();
  const janela = useJanela();
  const idForm = useId();
  const situacaoInicial: Situacao = usuario?.situacao === 'inativo' ? 'inativo' : 'ativo';
  const [nome, setNome] = useState(usuario?.nome ?? '');
  const [email, setEmail] = useState(usuario?.email ?? '');
  const [perfil, setPerfil] = useState<PerfilPlataforma | ''>(usuario ? (usuario.perfil ?? 'consulta_equipe') : '');
  const [situacao, setSituacao] = useState<Situacao>(situacaoInicial);
  const [senha, setSenha] = useState('');
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState('');
  const [confirmandoSenha, setConfirmandoSenha] = useState(false);
  const [pendente, iniciar] = useTransition();
  const alterado = nome !== (usuario?.nome ?? '') || email !== (usuario?.email ?? '')
    || perfil !== (usuario ? (usuario.perfil ?? 'consulta_equipe') : '') || situacao !== situacaoInicial || senha !== '';
  const marcarAlterado = janela?.marcarAlterado;
  useLayoutEffect(() => {
    marcarAlterado?.(alterado);
    return () => marcarAlterado?.(false);
  }, [alterado, marcarAlterado]);
  const chaves = useRef(new ChavesIdempotencia());
  const alvo = useRef<HTMLParagraphElement>(null);
  const emailMudou = usuario !== undefined && email.trim().toLowerCase() !== (usuario.email ?? '').toLowerCase();

  const falhou = (r: { erro: string; campos: Record<string, string> }) => {
    setCampos(r.campos);
    // o texto que já está sob o campo (ex.: e-mail em uso) não se repete na caixa
    setErro(Object.values(r.campos).includes(r.erro) ? '' : r.erro || 'Não foi possível concluir. Tente de novo.');
    requestAnimationFrame(() => alvo.current?.focus());
  };

  const enviar = () =>
    iniciar(async () => {
      setErro('');
      setCampos({});
      if (!usuario) {
        const r = await criarEquipeAcao({ nome, email, perfil }, chaves.current.de('criar'));
        chaves.current.aposResposta('criar', r);
        if (!r.ok) return falhou(r);
        return router.push(voltar('criado'));
      }
      const corpo = {
        ...(nome.trim() !== usuario.nome ? { nome } : {}),
        ...(perfil !== '' && perfil !== usuario.perfil ? { perfil } : {}),
        ...(emailMudou ? { email, [CAMPO_SENHA_CONFIRMACAO]: senha } : {}),
      };
      const mudouSituacao = situacao !== situacaoInicial;
      if (Object.keys(corpo).length === 0 && !mudouSituacao) return setErro('Nada foi alterado.');
      if (Object.keys(corpo).length > 0) {
        const r = await editarEquipeAcao(usuario.id, corpo);
        setSenha('');
        if (!r.ok) return falhou(r);
      }
      if (mudouSituacao) {
        const r = await situacaoEquipeAcao(usuario.id, situacao === 'ativo');
        if (!r.ok) return falhou(r);
        if (Object.keys(corpo).length === 0) return router.push(voltar(situacao === 'ativo' ? 'reativado' : 'inativado'));
      }
      router.push(voltar(corpo.perfil !== undefined ? 'promovido' : 'editado'));
    });

  const enviarSenhaTemporaria = () => {
    if (!usuario) return;
    setConfirmandoSenha(false);
    setErro('');
    iniciar(async () => {
      const r = await enviarSenhaTemporariaAcao(usuario.id);
      if (!r.ok) return falhou(r);
      router.push(voltar('senha_enviada'));
    });
  };

  // Regra 12: uma barra só. Na janela ela vai para o rodapé dela (o submit liga ao formulário pelo `form`); na página fica no rodapé da página.
  const barra = (
    <>
      <button className="mx-botao" type="submit" form={idForm} disabled={pendente}>{pendente ? 'Salvando…' : 'Salvar'}</button>
      {janela
        ? <a className="mx-botao-secundario" href={janela.urlDaLista} onClick={(e) => { e.preventDefault(); janela.pedirFechar(); }}>Cancelar</a>
        : <Link className="mx-botao-secundario" href={VOLTAR}>Cancelar</Link>}
      {usuario && permissoes.senha && usuario.situacao !== 'inativo' && (
        <button className="mx-botao-secundario" type="button" disabled={pendente} onClick={() => setConfirmandoSenha(true)}>Enviar senha temporária</button>
      )}
    </>
  );

  return (
    <>
      {!janela && <h1>{usuario ? 'Editar usuário' : 'Novo usuário'}</h1>}
      <form id={idForm} method="post" noValidate onSubmit={(e) => { e.preventDefault(); enviar(); }}>
        <p ref={alvo} className="erro erro-pagina" role="alert" tabIndex={-1} hidden={!erro}>{erro}</p>
        <div className="formulario">
          <label className="campo campo-col-6">
            <span>Nome<AsteriscoObrigatorio /></span>
            <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={80} autoComplete="off" required aria-required="true" aria-invalid={campos.nome ? true : undefined} />
            {campos.nome && <span className="erro-campo">{campos.nome}</span>}
          </label>
          <label className="campo campo-col-6">
            <span>E-mail<AsteriscoObrigatorio /></span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" required aria-required="true" aria-invalid={campos.email ? true : undefined} />
            {campos.email && <span className="erro-campo">{campos.email}</span>}
          </label>
          <label className={`campo ${usuario ? 'campo-col-4' : 'campo-col-6'}`}>
            <span>Perfil<AsteriscoObrigatorio /></span>
            <select value={perfil} onChange={(e) => setPerfil(e.target.value as PerfilPlataforma | '')} required aria-required="true" aria-invalid={campos.perfil ? true : undefined}>
              {!usuario && <option value="">Selecione</option>}
              {PERFIS_EQUIPE.map((p) => <option key={p} value={p}>{ROTULO_PERFIL_PLATAFORMA[p]}</option>)}
            </select>
            {campos.perfil && <span className="erro-campo">{campos.perfil}</span>}
          </label>
          {usuario && (
            <label className="campo campo-col-4">
              <span>Situação</span>
              <select value={situacao} onChange={(e) => setSituacao(e.target.value as Situacao)} disabled={!permissoes.situacao}>
                {(Object.keys(ROTULO_SITUACAO) as Situacao[]).map((s) => <option key={s} value={s}>{ROTULO_SITUACAO[s]}</option>)}
              </select>
            </label>
          )}
          {emailMudou && (
            <label className="campo campo-col-4">
              <span>Sua senha<AsteriscoObrigatorio /></span>
              <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" required aria-required="true" aria-invalid={campos[CAMPO_SENHA_CONFIRMACAO] ? true : undefined} />
              {campos[CAMPO_SENHA_CONFIRMACAO] && <span className="erro-campo">{campos[CAMPO_SENHA_CONFIRMACAO]}</span>}
            </label>
          )}
        </div>
        {janela ? janela.rodape && createPortal(barra, janela.rodape) : <div className="rodape-pagina">{barra}</div>}
      </form>
      {confirmandoSenha && usuario && (
        <Dialogo
          titulo="Enviar senha temporária"
          aoFechar={() => setConfirmandoSenha(false)}
          rodape={(
            <>
              <button type="button" className="mx-botao" onClick={enviarSenhaTemporaria}>Enviar</button>
              <button type="button" className="mx-botao-secundario" onClick={() => setConfirmandoSenha(false)}>Cancelar</button>
            </>
          )}
        >
          <p style={{ margin: 0 }}>
            Enviar senha temporária para <b>{emailMascarado(usuario.email ?? usuario.nome)}</b>? Vale 24 h, uso único, troca no primeiro acesso.
          </p>
        </Dialogo>
      )}
    </>
  );
}
