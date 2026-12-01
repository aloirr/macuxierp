'use client';
import { DialogoMotivo } from '@macuxierp/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { useJanela } from '@/components/descritor/janela-cadastro';
import { criarEquipeAcao, editarEquipeAcao, situacaoEquipeAcao } from '@/lib/acoes-cliente';
import {
  PERFIS_EQUIPE,
  ROTULO_PERFIL_PLATAFORMA,
  ROTULO_SITUACAO_EQUIPE,
  TOM_SITUACAO_EQUIPE,
  ultimoAcessoTexto,
  type ChaveAvisoEquipe,
  type PerfilPlataforma,
  type UsuarioEquipe,
} from '@/lib/config/acesso';
import { ChavesIdempotencia } from '@/lib/config/chaves';
import { ROTA_ACESSO } from '@/lib/config/menu-config';
import { DialogoSenha } from '../empresas/[id]/usuarios';

const VOLTAR = ROTA_ACESSO;
const voltar = (aviso: ChaveAvisoEquipe) => `${VOLTAR}?aviso=${aviso}`;

/**
 * Cadastro e edição de usuário da equipe (T-0140-B, simulação aprovada). Um bloco "Dados do usuário" na grade de 12 colunas
 * (Nome 5, E-mail 4, Perfil 3) e uma barra só no rodapé: Descartar e Salvar (ou Criar usuário), Reativar à esquerda e
 * "Inativar usuário" (vermelho) por último, à direita. O e-mail é só leitura na edição. A recusa do último administrador (409) mantém o
 * cadastro aberto, com a mensagem do SDK. A senha provisória fica só no estado deste componente, aparece uma vez e some ao fechar:
 * nunca em URL, armazenamento ou log.
 */
export function FormularioEquipe({ usuario }: { usuario?: UsuarioEquipe }) {
  const router = useRouter();
  const janela = useJanela();
  const idForm = useId();
  const [nome, setNome] = useState(usuario?.nome ?? '');
  const [email, setEmail] = useState('');
  const [perfil, setPerfil] = useState<PerfilPlataforma>(usuario?.perfil ?? 'consulta_equipe');
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState('');
  const [confirmando, setConfirmando] = useState(false);
  const [senha, setSenha] = useState<{ nome: string; senha: string } | null>(null);
  const [pendente, iniciar] = useTransition();
  const chaves = useRef(new ChavesIdempotencia());
  const alvo = useRef<HTMLParagraphElement>(null);
  const inativo = usuario?.situacao === 'inativo';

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
        return setSenha({ nome: r.valor.usuario.nome, senha: r.valor.senha_provisoria });
      }
      const corpo = { ...(nome.trim() !== usuario.nome ? { nome } : {}), ...(perfil !== usuario.perfil ? { perfil } : {}) };
      if (Object.keys(corpo).length === 0) return setErro('Nada foi alterado.');
      const r = await editarEquipeAcao(usuario.id, corpo);
      if (!r.ok) return falhou(r);
      router.push(voltar(corpo.perfil === 'superadmin' ? 'promovido' : 'editado'));
    });

  const mudarSituacao = (ativo: boolean) => {
    if (!usuario) return;
    setConfirmando(false);
    setErro('');
    iniciar(async () => {
      const r = await situacaoEquipeAcao(usuario.id, ativo);
      if (!r.ok) return falhou(r);
      router.push(voltar(ativo ? 'reativado' : 'inativado'));
    });
  };

  // Regra 12: uma barra só. Na janela ela vai para o rodapé dela (o submit liga ao formulário pelo `form`); na página fica no rodapé da página.
  const barra = (
    <>
      {janela
        ? <a className="mx-botao-secundario" href={janela.urlDaLista} onClick={(e) => { e.preventDefault(); janela.fechar(); }}>{usuario ? 'Descartar' : 'Cancelar'}</a>
        : <Link className="mx-botao-secundario" href={VOLTAR}>{usuario ? 'Descartar' : 'Cancelar'}</Link>}
      <button className="mx-botao" type="submit" form={idForm} disabled={pendente}>{pendente ? 'Salvando…' : usuario ? 'Salvar' : 'Criar usuário'}</button>
      {usuario && inativo && <button className="mx-botao-secundario" type="button" disabled={pendente} onClick={() => mudarSituacao(true)}>Reativar usuário</button>}
      {usuario && !inativo && <button className="mx-botao-destrutivo rodape-destrutivo" type="button" disabled={pendente} onClick={() => setConfirmando(true)}>Inativar usuário</button>}
    </>
  );

  return (
    <>
      {!janela && <h1>{usuario ? 'Editar usuário' : 'Novo usuário'}</h1>}
      <form id={idForm} noValidate onSubmit={(e) => { e.preventDefault(); enviar(); }}>
        <p ref={alvo} className="erro erro-pagina" role="alert" tabIndex={-1} hidden={!erro}>{erro}</p>
        <section className="bloco" aria-labelledby="h-dados-usuario">
          <div className="cabecalho-bloco">
            <h2 id="h-dados-usuario">Dados do usuário</h2>
            {usuario && (
              <span className="apoio">
                <span className={`selo ${TOM_SITUACAO_EQUIPE[usuario.situacao]}`}>{ROTULO_SITUACAO_EQUIPE[usuario.situacao]}</span>{' '}
                Último acesso: {ultimoAcessoTexto(usuario.ultimo_acesso_em)}
              </span>
            )}
          </div>
          <div className="formulario">
            <label className={`campo ${janela ? 'campo-col-4' : 'campo-col-5'}`}>
              <span>Nome</span>
              <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={80} autoComplete="off" required aria-invalid={campos.nome ? true : undefined} />
              {campos.nome && <span className="erro-campo">{campos.nome}</span>}
            </label>
            {usuario ? (
              <div className="campo campo-col-4">
                <span>E-mail</span>
                <p className="dado-leitura">{usuario.email ?? '—'}</p>
              </div>
            ) : (
              <label className="campo campo-col-4">
                <span>E-mail</span>
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" required aria-invalid={campos.email ? true : undefined} />
                {campos.email && <span className="erro-campo">{campos.email}</span>}
              </label>
            )}
            <label className={`campo ${janela ? 'campo-col-4' : 'campo-col-3'}`}>
              <span>Perfil</span>
              <select value={perfil} onChange={(e) => setPerfil(e.target.value as PerfilPlataforma)} aria-invalid={campos.perfil ? true : undefined}>
                {PERFIS_EQUIPE.map((p) => <option key={p} value={p}>{ROTULO_PERFIL_PLATAFORMA[p]}</option>)}
              </select>
              {campos.perfil && <span className="erro-campo">{campos.perfil}</span>}
            </label>
          </div>
        </section>
        {barra && (janela ? janela.rodape && createPortal(barra, janela.rodape) : <div className="rodape-pagina">{barra}</div>)}
      </form>
      {confirmando && usuario && (
        <DialogoMotivo
          titulo={`Inativar ${usuario.nome}?`}
          aviso="O usuário perde o acesso e as sessões abertas são encerradas."
          semTexto
          destrutivo
          rotuloConfirmar="Inativar usuário"
          rotuloFechar="Cancelar"
          aoConfirmar={() => mudarSituacao(false)}
          aoCancelar={() => setConfirmando(false)}
        />
      )}
      {senha && <DialogoSenha nome={senha.nome} senha={senha.senha} aoFechar={() => { setSenha(null); router.push(voltar('criado')); }} />}
    </>
  );
}
