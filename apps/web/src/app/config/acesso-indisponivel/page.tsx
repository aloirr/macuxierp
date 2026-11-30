import type { Metadata } from 'next';
import { AcessoIndisponivel } from '../(portal)/acesso-indisponivel';

export const metadata: Metadata = { title: 'Acesso indisponível' };

/** Destino de quem entrou pelo BKO sem identidade de plataforma (T-0140-B): fica fora do layout do portal, que exige sessão do /config. */
export default function AcessoIndisponivelPagina() {
  return <AcessoIndisponivel />;
}
