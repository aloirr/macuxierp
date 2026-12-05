'use client';
import { DialogoMotivo, Dialogo, MenuAcoes, ResultadoAcao, TabelaDensa, useResultado, type AcaoMenu, type ColunaTabela } from '@macuxierp/ui';
import { podeAgirSobrePlataforma, type PerfilPlataforma } from '@macuxierp/platform-sdk';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { enviarSenhaTemporariaAcao, situacaoEquipeAcao } from '@/lib/acoes-cliente';
import { ROTA_NOVO_USUARIO, rotaUsuarioEquipe } from '@/lib/config/menu-config';
import { AVISOS_EQUIPE, emailMascarado, ehMaster, ROTULO_SITUACAO_EQUIPE, rotuloPerfilEquipe, TOM_SITUACAO_EQUIPE, type PermissoesEquipe, type UsuarioEquipe } from '@/lib/config/acesso';
import { ROTULO_NOVO } from '@/lib/descritor/cadastro';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';

/**
 * Plataforma > Usuários (T-0140-B, T-0165; simulação "T65 aprovado"): a equipe da Macuxi na largura toda, com Nome, E-mail, Perfil e Situação (em 390 px o perfil
 * e o selo descem para baixo do nome). Quem pode agir vê "Editar" e "Ações ▾" (Enviar senha temporária; Desativar em vermelho, com confirmação);
 * a linha do Master, a da própria conta e as de nível acima mostram "Somente leitura" (RN-CORE-54, hierarquia). O "+ Novo" fica no rodapé e só
 * aparece com a permissão de criar (o Analista não vê botão nem coluna de ações). Tudo pela matriz da sessão; a API revalida.
 */
export function ListaEquipe({
  usuarios,
  ator,
  permissoes,
  aviso = null,
}: {
  usuarios: UsuarioEquipe[];
  ator: { id: string; perfil: PerfilPlataforma | undefined };
  permissoes: PermissoesEquipe;
  aviso?: string | null;
}) {
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [desativando, setDesativando] = useState<UsuarioEquipe | null>(null);
  const [enviando, setEnviando] = useState<UsuarioEquipe | null>(null);
  useEffect(() => { if (aviso) mostrar(resultadoSucesso(aviso)); }, [aviso, mostrar]);

  const mudarSituacao = (u: UsuarioEquipe, ativo: boolean) => {
    setDesativando(null);
    limpar();
    iniciar(async () => {
      const r = await situacaoEquipeAcao(u.id, ativo);
      if (!r.ok) return mostrar(resultadoErro(r.erro || 'Não foi possível concluir. Tente de novo.'));
      mostrar(resultadoSucesso(ativo ? 'Usuário reativado.' : 'Usuário inativado.'));
      router.refresh();
    });
  };
  const enviarSenha = (u: UsuarioEquipe) => {
    setEnviando(null);
    limpar();
    iniciar(async () => {
      const r = await enviarSenhaTemporariaAcao(u.id);
      if (!r.ok) return mostrar(resultadoErro(r.erro || 'Não foi possível concluir. Tente de novo.'));
      if (r.valor.email_enviado) mostrar(resultadoSucesso(AVISOS_EQUIPE.senha_enviada));
      router.refresh();
    });
  };

  // o Master primeiro (a simulação), depois por nome
  const ordenados = [...usuarios].sort((a, b) => Number(ehMaster(b)) - Number(ehMaster(a)) || a.nome.localeCompare(b.nome, 'pt-BR'));
  const comPerfil = usuarios.some((u) => u.perfil !== undefined);
  const alguma = permissoes.editar || permissoes.situacao || permissoes.senha;
  const podeAgir = (u: UsuarioEquipe): boolean =>
    !ehMaster(u) && ator.perfil !== undefined && u.perfil !== undefined && podeAgirSobrePlataforma({ id: ator.id, perfil: ator.perfil }, { id: u.id, perfil: u.perfil }, 'editar').ok;
  const itens = (u: UsuarioEquipe): AcaoMenu[] => [
    ...(permissoes.senha && u.situacao !== 'inativo' ? [{ chave: 'senha', rotulo: 'Enviar senha temporária', desabilitado: pendente, aoAcionar: () => { limpar(); setEnviando(u); } }] : []),
    ...(permissoes.situacao
      ? [u.situacao === 'inativo'
          ? { chave: 'reativar', rotulo: 'Reativar', desabilitado: pendente, aoAcionar: () => mudarSituacao(u, true) }
          : { chave: 'inativar', rotulo: 'Inativar', perigo: true, desabilitado: pendente, aoAcionar: () => { limpar(); setDesativando(u); } }]
      : []),
  ];
  const selo = (u: UsuarioEquipe) => {
    const tom = TOM_SITUACAO_EQUIPE[u.situacao];
    return tom ? <span className={`selo ${tom}`}>{ROTULO_SITUACAO_EQUIPE[u.situacao]}</span> : <span className="situacao-ativa-texto">{ROTULO_SITUACAO_EQUIPE[u.situacao]}</span>;
  };
  const colunas: ColunaTabela<UsuarioEquipe>[] = [
    {
      id: 'nome',
      titulo: 'Nome',
      celula: (u) => (
        <>
          {u.nome}
          <small className="equipe-sub">{u.perfil !== undefined && `${rotuloPerfilEquipe(u.perfil)} `}{selo(u)}</small>
        </>
      ),
    },
    { id: 'email', titulo: 'E-mail', celula: (u) => u.email ?? '—' },
    ...(comPerfil ? [{ id: 'perfil', titulo: 'Perfil', celula: (u: UsuarioEquipe) => rotuloPerfilEquipe(u.perfil) }] : []), // a API só manda o perfil a quem gere
    { id: 'situacao', titulo: 'Situação', celula: selo },
    ...(alguma ? [{
      id: 'acoes',
      titulo: 'Ações', // só para o leitor de tela (.cabeca-acoes-so-leitor); o botão da linha diz "Ações de <usuário>"
      celula: (u: UsuarioEquipe) =>
        podeAgir(u) ? (
          <MenuAcoes
            rotuloLinha={u.nome}
            {...(permissoes.editar ? { principal: { rotulo: 'Editar', aoAcionar: () => router.push(rotaUsuarioEquipe(u.id)) } } : {})}
            acoes={itens(u)}
          />
        ) : (
          <span className="leitura">Somente leitura</span>
        ),
    }] : []),
  ];
  return (
    <>
      <div className="titulo-lista">
        <h1>Usuários</h1>
      </div>
      <ResultadoAcao resultado={resultado} chave={chaveResultado} />
      <div className="cartao-tabela">
        <div className={`tabela-rolavel com-sinal-rolagem legenda-so-leitor tabela-equipe${alguma ? ' acoes-direita cabeca-acoes-so-leitor' : ''}`}>
          <TabelaDensa colunas={colunas} linhas={ordenados} chaveLinha={(u) => u.id} textoVazio="Nenhum usuário encontrado." legenda="Equipe da Macuxi" />
        </div>
      </div>
      {permissoes.criar && (
        <div className="barra-acoes barra-rodape-lista">
          <Link className="mx-botao" href={ROTA_NOVO_USUARIO}>{ROTULO_NOVO}</Link>
        </div>
      )}
      {enviando && (
        <Dialogo
          titulo="Enviar senha temporária"
          aoFechar={() => setEnviando(null)}
          rodape={(
            <>
              <button type="button" className="mx-botao" disabled={pendente} onClick={() => enviarSenha(enviando)}>Enviar</button>
              <button type="button" className="mx-botao-secundario" onClick={() => setEnviando(null)}>Cancelar</button>
            </>
          )}
        >
          <p style={{ margin: 0 }}>
            Enviar senha temporária para <b>{enviando.email ? emailMascarado(enviando.email) : enviando.nome}</b>? Vale 24 h, uso único, troca no primeiro acesso.
          </p>
        </Dialogo>
      )}
      {desativando && (
        <DialogoMotivo
          titulo={`Inativar ${desativando.nome}?`}
          aviso="O usuário perde o acesso e as sessões abertas são encerradas."
          semTexto
          destrutivo
          rotuloConfirmar="Inativar usuário"
          rotuloFechar="Cancelar"
          aoConfirmar={() => mudarSituacao(desativando, false)}
          aoCancelar={() => setDesativando(null)}
        />
      )}
    </>
  );
}
