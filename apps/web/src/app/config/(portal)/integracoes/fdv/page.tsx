import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { listarEmpresas } from '@/lib/config/api';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { ConfigIndisponivel, ConfigNaoAutenticado } from '@/lib/config/erros';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';

export const metadata: Metadata = { title: 'Integração e acesso · Macuxi FDV' };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Integrações > Macuxi FDV > Integração e acesso (T-0140). Entrada do menu: escolhe a empresa e abre a aba Integrações da ficha, que
 * hoje guarda o monitor, a chave e as tabelas do FDV. Sem API nova: só a lista de empresas que a Config já lê.
 */
export default async function IntegracaoFdv({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const escolhida = um(sp.empresa);
  if (escolhida && UUID.test(escolhida)) redirect(`/config/empresas/${escolhida}?aba=integracao`);
  const token = await exigirTokenConfig();
  let empresas;
  try {
    empresas = (await listarEmpresas(token)).itens;
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    return (
      <>
        <h1>Integração e acesso</h1>
        <p className="erro" role="alert">Não foi possível carregar as empresas.</p>
        <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
        <a className="mx-botao-secundario" href="/config/integracoes/fdv">Recarregar</a>
      </>
    );
  }
  return (
    <>
      <h1>Integração e acesso</h1>
      <p className="apoio">Macuxi FDV</p>
      <form method="get" action="/config/integracoes/fdv" className="bloco">
        <div className="formulario">
          <div className="campo campo-medio">
            <label htmlFor="empresa-fdv">Empresa</label>
            <select id="empresa-fdv" name="empresa" required defaultValue="">
              <option value="" disabled>Escolha a empresa</option>
              {empresas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
          </div>
        </div>
        <div className="barra-acoes">
          <button type="submit" className="mx-botao-secundario">Abrir integração</button>
        </div>
      </form>
    </>
  );
}
