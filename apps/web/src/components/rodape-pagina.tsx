import { RodapeLegal } from '@macuxierp/ui';
import { connection } from 'next/server';
import { dadosDoRodape } from '@/lib/rodape-legal';
import { NOME_PRODUTO } from '@/lib/marca';

/**
 * T-0153: o rodapé legal de TODA página do BKO (login, shell, /config e erros), um só, montado no layout raiz. Dinâmico de propósito:
 * as variáveis `MACUXI_URL_*` são lidas na execução, não no build. Fora da sessão o ano é o de Manaus.
 */
export async function RodapePagina() {
  await connection();
  const d = dadosDoRodape(process.env, new Date());
  if (!d.versao) {
    // O RodapeLegal do packages/ui sempre escreve "v<versão>"; sem versão, mesmas classes e sem o "v" (pendência do designer-ux: aceitar versão vazia).
    return (
      <footer role="contentinfo" className="mx-rodape">
        <span className="mx-rodape-info">
          <span>© {d.ano} Macuxi</span>
          <span className="mx-rodape-sep" aria-hidden="true">{' · '}</span>
          <span>{NOME_PRODUTO}</span>
        </span>
      </footer>
    );
  }
  return <RodapeLegal urlTermos={d.urlTermos} urlPrivacidade={d.urlPrivacidade} ano={d.ano} produto={NOME_PRODUTO} versao={d.versao} />;
}
