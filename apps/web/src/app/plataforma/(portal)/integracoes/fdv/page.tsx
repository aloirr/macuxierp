import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { lerEmpresa, lerIntegracaoFdv, lerLigacoesFdv, lerMonitorFdv, listarEmpresas } from '@/lib/config/api';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { ehAdministrador } from '@/lib/config/acesso';
import { lerApoio } from '@/lib/config/empresa';
import { UUID_COMPLETO } from '@/lib/uuid';
import { ConfigIndisponivel, ConfigNaoAutenticado } from '@/lib/config/erros';
import { exigirPermissaoConfig } from '@/lib/config/permissao';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { PainelFdv } from '../../empresas/[id]/painel-fdv';
import { SeletorEmpresa } from './seletor-empresa';

export const metadata: Metadata = { title: 'Integração · Macuxi FDV' };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Integrações > Macuxi FDV > Integração (T-0140, README §2.3). Faixa de topo com o seletor de empresa (3 colunas); com a
 * empresa escolhida pela URL, a ligação "ERP → Macuxi FDV", os cadastros enviados, os envios e a barra única. Sem API nova.
 */
export default async function IntegracaoFdv({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const pedida = um(sp.empresa);
  const escolhida = pedida && UUID_COMPLETO.test(pedida) ? pedida : '';
  const token = await exigirTokenConfig();
  const eu = await exigirPermissaoConfig('plataforma.integracoes', token);
  let empresas;
  try {
    empresas = (await listarEmpresas(token)).itens;
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    return (
      <>
        <h1>Integração</h1>
        <p className="erro" role="alert">Não foi possível carregar as empresas.</p>
        <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
        <a className="mx-botao-secundario" href="/plataforma/integracoes/fdv">Recarregar</a>
      </>
    );
  }
  const ler = async <T,>(f: () => Promise<T>) => {
    const r = await lerApoio(f);
    if (r.naoAutenticado) redirect(ROTA_ENCERRAR);
    return r;
  };
  const empresa = escolhida ? (await ler(() => lerEmpresa(token, escolhida))).valor : null;
  const lida = empresa ? await ler(() => lerIntegracaoFdv(token, escolhida)) : null;
  const monitor = empresa ? (await ler(() => lerMonitorFdv(token, escolhida))).valor : null;
  const ligacoes = empresa ? (await ler(() => lerLigacoesFdv(token, escolhida))).valor : null;
  return (
    <>
      <h1>Integração <span className="contagem">· Macuxi FDV</span></h1>
      <div className="faixa-fdv">
        <SeletorEmpresa empresas={empresas} escolhida={empresa ? escolhida : ''} />
      </div>
      {escolhida && !empresa && <p className="erro" role="alert">Não foi possível abrir a empresa escolhida.</p>}
      {empresa && lida?.valor && <PainelFdv key={escolhida} empresaId={empresa.id} dados={lida.valor} fuso={empresa.fuso} monitor={monitor} ligacoes={ligacoes} podeCopiar={ehAdministrador(eu.superadmin.perfil)} />}
      {empresa && !lida?.valor && (
        <>
          <p className="erro" role="alert">Não foi possível carregar a integração.</p>
          <CodigoDoErro id={lida?.requestId} />
          <a className="mx-botao-secundario" href={`/plataforma/integracoes/fdv?empresa=${escolhida}`}>Recarregar</a>
        </>
      )}
    </>
  );
}
