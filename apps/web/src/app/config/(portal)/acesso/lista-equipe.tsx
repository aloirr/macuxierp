'use client';
import { TabelaDensa, type ColunaTabela } from '@macuxierp/ui';
import { ROTULO_SITUACAO_EQUIPE, TOM_SITUACAO_EQUIPE, ultimoAcessoTexto, type UsuarioEquipe } from '@/lib/config/acesso';

/**
 * Acesso (decisão 144 B, v0.3.33): a equipe da Macuxi ERP, só leitura, na largura toda. Sem busca, botão ou link de linha.
 * A coluna E-mail só existe quando a API a manda (só o superadmin a recebe).
 */
export function ListaEquipe({ usuarios }: { usuarios: UsuarioEquipe[] }) {
  const comEmail = usuarios.length === 0 || usuarios.some((u) => u.email !== undefined);
  const colunas: ColunaTabela<UsuarioEquipe>[] = [
    { id: 'nome', titulo: 'Nome', celula: (u) => u.nome },
    ...(comEmail ? [{ id: 'email', titulo: 'E-mail', celula: (u: UsuarioEquipe) => u.email ?? '—' }] : []),
    { id: 'situacao', titulo: 'Situação', celula: (u) => <span className={`selo ${TOM_SITUACAO_EQUIPE[u.situacao]}`}>{ROTULO_SITUACAO_EQUIPE[u.situacao]}</span> },
    { id: 'ultimo', titulo: 'Último acesso', celula: (u) => <span className="sem-quebra">{ultimoAcessoTexto(u.ultimo_acesso_em)}</span> },
  ];
  return (
    <>
      <div className="titulo-lista">
        <h1>Acesso{usuarios.length > 0 && <> <span className="contagem">· {usuarios.length}</span></>}</h1>
      </div>
      <div className="cartao-tabela">
        <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor">
          <TabelaDensa colunas={colunas} linhas={usuarios} chaveLinha={(u) => u.id} textoVazio="Nenhum usuário encontrado." legenda="Equipe da Macuxi ERP" />
        </div>
      </div>
    </>
  );
}
