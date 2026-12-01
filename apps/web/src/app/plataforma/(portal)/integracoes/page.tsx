import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { lerCadastrosFdv, lerEmpresa, lerIntegracaoFdv, lerLigacoesFdv, lerMonitorFdv, listarEmpresas } from '@/lib/config/api';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { permiteAcaoPlataforma, permiteParPlataforma } from '@macuxierp/platform-sdk';
import { lerEntidadesEntrada, lerEntrada } from '@/lib/config/entrada-api';
import { lerApoio } from '@/lib/config/empresa';
import { UUID_COMPLETO } from '@/lib/uuid';
import { ConfigIndisponivel, ConfigNaoAutenticado } from '@/lib/config/erros';
import { exigirPermissaoConfig } from '@/lib/config/permissao';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { BlocoEntrada } from './bloco-entrada';
import { BlocoSaida } from './bloco-saida';
import { SeletorEmpresa } from './seletor-empresa';

export const metadata: Metadata = { title: 'Integração' };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Plataforma › Integração (T-0166, fase 1): UMA tela para todas as integrações da empresa escolhida. Seletor de Empresa no topo e um bloco
 * por integração, cada um com a sua barra no rodapé: "Sistema do cliente → ERP" (quando a empresa tem chave de entrada) e
 * "ERP → Macuxi FDV". As entidades de cada uma abrem numa janela (Entidades). Sem tabela Cadastros embaixo.
 */
export default async function Integracao({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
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
        <a className="mx-botao-secundario" href="/plataforma/integracoes">Recarregar</a>
      </>
    );
  }
  const ler = async <T,>(f: () => Promise<T>) => {
    const r = await lerApoio(f);
    if (r.naoAutenticado) redirect(ROTA_ENCERRAR);
    return r;
  };
  const empresa = escolhida ? (await ler(() => lerEmpresa(token, escolhida))).valor : null;
  // as leituras são independentes: vão juntas (a página espera só a mais lenta)
  const [lida, monitor, cadastros, ligacoes, entrada] = empresa
    ? await Promise.all([
        ler(() => lerIntegracaoFdv(token, escolhida)),
        ler(() => lerMonitorFdv(token, escolhida)).then((r) => r.valor),
        ler(() => lerCadastrosFdv(token, escolhida)).then((r) => r.valor),
        ler(() => lerLigacoesFdv(token, escolhida)).then((r) => r.valor),
        ler(() => lerEntrada(token, escolhida)).then((r) => r.valor),
      ])
    : [null, null, null, null, null];
  // a janela Entidades da entrada é por integração (conector): só depois de saber qual é a chave ativa
  const conector = entrada?.credenciais.find((c) => c.revogada_em === null)?.conector_id;
  const entidades = empresa && conector ? (await ler(() => lerEntidadesEntrada(token, escolhida, conector))).valor : null;
  const perfil = eu.superadmin.perfil;
  const operar = perfil !== undefined && permiteAcaoPlataforma(perfil, 'plataforma.integracao_fdv.configurar', eu.matriz);
  const podeZerar = perfil !== undefined && permiteAcaoPlataforma(perfil, 'plataforma.cadastros.zerar', eu.matriz);
  const podeRevogarEntrada = operar && permiteParPlataforma(perfil, { assunto: 'integracao', verbo: 'inativar' }, eu.matriz);
  return (
    <>
      <h1>Integração</h1>
      <div className="faixa-fdv">
        <SeletorEmpresa empresas={empresas} escolhida={empresa ? escolhida : ''} />
      </div>
      {escolhida && !empresa && <p className="erro" role="alert">Não foi possível abrir a empresa escolhida.</p>}
      {empresa && (
        <div className="integracoes">
          <BlocoEntrada key={`e-${escolhida}`} empresaId={empresa.id} entrada={entrada} entidades={entidades} fuso={empresa.fuso} operar={operar} podeRevogar={podeRevogarEntrada} />
          {lida?.valor && <BlocoSaida key={`s-${escolhida}`} empresaId={empresa.id} dados={lida.valor} fuso={empresa.fuso} monitor={monitor} ligacoes={ligacoes} cadastros={cadastros} operar={operar} podeZerar={podeZerar} />}
        </div>
      )}
      {empresa && !lida?.valor && (
        <>
          <p className="erro" role="alert">Não foi possível carregar a integração.</p>
          <CodigoDoErro id={lida?.requestId} />
          <a className="mx-botao-secundario" href={`/plataforma/integracoes?empresa=${escolhida}`}>Recarregar</a>
        </>
      )}
    </>
  );
}
