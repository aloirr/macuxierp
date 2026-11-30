'use client';
import { DialogoMotivo, MenuAcoes, ResultadoAcao, TabelaDensa, useResultado, type ColunaTabela } from '@macuxierp/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { situacaoEquipeAcao } from '@/lib/acoes-cliente';
import { ROTA_NOVO_USUARIO, rotaUsuarioEquipe } from '@/lib/config/menu-config';
import { filtrarEquipe, ROTULO_SITUACAO_EQUIPE, rotuloPerfilEquipe, TOM_SITUACAO_EQUIPE, ultimoAcessoTexto, type UsuarioEquipe } from '@/lib/config/acesso';
import { ROTULO_NOVO } from '@/lib/descritor/cadastro';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';

/**
 * Acesso > Usuários (T-0140-B, simulação aprovada): a equipe da Macuxi ERP na largura toda, com a busca no título (nome ou e-mail,
 * filtra ao digitar). O Administrador vê o perfil e, no fim de cada linha, "Editar" e "Ações ▾" (Reativar, ou Inativar em vermelho
 * por último, com confirmação); o nome também abre o usuário. O "+ Novo" fica no rodapé (padrão de cadastro, T-0147). A Consulta de
 * equipe vê só a lista, sem link nem botão. A coluna E-mail e a coluna Perfil só existem quando a API as manda.
 */
export function ListaEquipe({ usuarios, gerir = false, aviso = null }: { usuarios: UsuarioEquipe[]; gerir?: boolean; aviso?: string | null }) {
  const [termo, setTermo] = useState('');
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [inativando, setInativando] = useState<UsuarioEquipe | null>(null);
  const mudarSituacao = (u: UsuarioEquipe, ativo: boolean) => {
    setInativando(null);
    limpar();
    iniciar(async () => {
      const r = await situacaoEquipeAcao(u.id, ativo);
      if (!r.ok) return mostrar(resultadoErro(r.erro || 'Não foi possível concluir. Tente de novo.'));
      mostrar(resultadoSucesso(ativo ? 'Usuário reativado.' : 'Usuário inativado.'));
      router.refresh();
    });
  };
  useEffect(() => { if (aviso) mostrar(resultadoSucesso(aviso)); }, [aviso, mostrar]);
  const visiveis = filtrarEquipe(usuarios, termo);
  const comEmail = usuarios.length === 0 || usuarios.some((u) => u.email !== undefined);
  const comPerfil = usuarios.some((u) => u.perfil !== undefined);
  const colunas: ColunaTabela<UsuarioEquipe>[] = [
    { id: 'nome', titulo: 'Nome', celula: (u) => (gerir ? <Link href={rotaUsuarioEquipe(u.id)} className="link-nome">{u.nome}</Link> : u.nome) },
    ...(comEmail ? [{ id: 'email', titulo: 'E-mail', celula: (u: UsuarioEquipe) => u.email ?? '—' }] : []),
    ...(comPerfil ? [{ id: 'perfil', titulo: 'Perfil', celula: (u: UsuarioEquipe) => rotuloPerfilEquipe(u.perfil) }] : []),
    { id: 'situacao', titulo: 'Situação', celula: (u) => <span className={`selo ${TOM_SITUACAO_EQUIPE[u.situacao]}`}>{ROTULO_SITUACAO_EQUIPE[u.situacao]}</span> },
    { id: 'ultimo', titulo: 'Último acesso', celula: (u) => <span className="sem-quebra">{ultimoAcessoTexto(u.ultimo_acesso_em)}</span> },
    ...(gerir ? [{
      id: 'acoes',
      titulo: '', // o botão da linha já diz "Ações de <usuário>" ao leitor de tela
      celula: (u: UsuarioEquipe) => (
        <MenuAcoes
          rotuloLinha={u.nome}
          principal={{ rotulo: 'Editar', aoAcionar: () => router.push(rotaUsuarioEquipe(u.id)) }}
          acoes={[u.situacao === 'inativo'
            ? { chave: 'reativar', rotulo: 'Reativar', desabilitado: pendente, aoAcionar: () => mudarSituacao(u, true) }
            : { chave: 'inativar', rotulo: 'Inativar', perigo: true, desabilitado: pendente, aoAcionar: () => { limpar(); setInativando(u); } }]}
        />
      ),
    }] : []),
  ];
  return (
    <>
      <div className="titulo-lista">
        <h1>Usuários{usuarios.length > 0 && <> <span className="contagem">· {visiveis.length}</span></>}</h1>
        <form role="search" className="busca-lista" onSubmit={(ev) => ev.preventDefault()}>
          <input type="search" name="busca" maxLength={80} autoComplete="off" placeholder="Buscar por nome ou e-mail" aria-label="Buscar por nome ou e-mail" value={termo} onChange={(ev) => setTermo(ev.target.value)} />
        </form>
      </div>
      <div className="cartao-tabela">
        <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor">
          <TabelaDensa
            colunas={colunas}
            linhas={visiveis}
            chaveLinha={(u) => u.id}
            textoVazio={termo.trim() && usuarios.length > 0 ? 'Nenhum usuário corresponde à busca.' : 'Nenhum usuário encontrado.'}
            legenda="Equipe da Macuxi ERP"
          />
        </div>
      </div>
      <ResultadoAcao resultado={resultado} chave={chaveResultado} />
      {gerir && (
        <div className="barra-acoes barra-rodape-lista">
          <Link className="mx-botao" href={ROTA_NOVO_USUARIO} aria-label="Novo usuário" title="Novo usuário">{ROTULO_NOVO}</Link>
        </div>
      )}
      {inativando && (
        <DialogoMotivo
          titulo={`Inativar ${inativando.nome}?`}
          aviso="O usuário perde o acesso e as sessões abertas são encerradas."
          semTexto
          destrutivo
          rotuloConfirmar="Inativar usuário"
          rotuloFechar="Cancelar"
          aoConfirmar={() => mudarSituacao(inativando, false)}
          aoCancelar={() => setInativando(null)}
        />
      )}
    </>
  );
}
