'use client';
import { ResultadoAcao, TabelaDensa, useResultado, type ColunaTabela } from '@macuxierp/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ROTA_NOVO_USUARIO, rotaUsuarioEquipe } from '@/lib/config/menu-config';
import { filtrarEquipe, ROTULO_SITUACAO_EQUIPE, rotuloPerfilEquipe, TOM_SITUACAO_EQUIPE, ultimoAcessoTexto, type UsuarioEquipe } from '@/lib/config/acesso';
import { resultadoSucesso } from '@/lib/resultado-acao';

/**
 * Acesso > Usuários (T-0140-B, simulação aprovada): a equipe da Macuxi ERP na largura toda, com a busca no título (nome ou e-mail,
 * filtra ao digitar). O Administrador vê o perfil, abre o usuário pelo nome e tem "Novo usuário" no rodapé; a Consulta de equipe
 * vê só a lista, sem link nem botão. A coluna E-mail e a coluna Perfil só existem quando a API as manda.
 */
export function ListaEquipe({ usuarios, gerir = false, aviso = null }: { usuarios: UsuarioEquipe[]; gerir?: boolean; aviso?: string | null }) {
  const [termo, setTermo] = useState('');
  const [resultado, chaveResultado, mostrar] = useResultado();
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
          <Link className="mx-botao" href={ROTA_NOVO_USUARIO}>Novo usuário</Link>
        </div>
      )}
    </>
  );
}
