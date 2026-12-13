import { connection } from 'next/server';
import { dadosDoRodape } from '@/lib/rodape-legal';
import { NOME_PRODUTO } from '@/lib/marca';
import { RodapeLegalCliente } from './rodape-legal-cliente';

/**
 * T-0153 / RODAPE aprovado (#1371): o rodapé legal azul de TODA página do BKO (login, shell, /plataforma e erros),
 * um só, montado no layout raiz. Dinâmico de propósito: `MACUXI_URL_*` são lidas na execução, não no build.
 */
export async function RodapePagina() {
  await connection();
  const d = dadosDoRodape(process.env, new Date());
  return <RodapeLegalCliente urlTermos={d.urlTermos} urlPrivacidade={d.urlPrivacidade} ano={d.ano} produto={NOME_PRODUTO} versao={d.versao ?? undefined} />;
}
