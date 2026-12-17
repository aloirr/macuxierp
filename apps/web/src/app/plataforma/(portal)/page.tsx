import type { Metadata } from 'next';
import { permiteParPlataforma, type Plano } from '@macuxierp/platform-sdk';
import { lerEmpresa, lerSituacaoCnpj, listarEmpresas, listarPlanosPlataforma } from '@/lib/config/api';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { ConfigIndisponivel, ConfigNaoAutenticado } from '@/lib/config/erros';
import { exigirPermissaoConfig } from '@/lib/config/permissao';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { UUID_COMPLETO } from '@/lib/uuid';
import { redirect } from 'next/navigation';
import type { EmpresaPlataformaAberta } from './empresas/acoes';
import { ListaEmpresas } from './lista-empresas';

export const metadata: Metadata = { title: 'Empresas' };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function Empresas({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const busca = (um(sp.busca) ?? '').trim().slice(0, 80);
  const novo = um(sp.novo) === '1';
  const editarBruto = (um(sp.editar) ?? '').trim();
  const editarId = UUID_COMPLETO.test(editarBruto) ? editarBruto : null;
  const token = await exigirTokenConfig();
  const eu = await exigirPermissaoConfig('plataforma.empresas', token); // a Consulta de equipe não tem Empresas: vai ao Acesso

  let pagina;
  try {
    pagina = await listarEmpresas(token, { busca: busca || undefined });
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    const href = busca ? `/plataforma?busca=${encodeURIComponent(busca)}` : '/plataforma';
    return (
      <>
        <h1>Empresas</h1>
        <p className="erro">Não foi possível carregar a lista de empresas.</p>
        <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
        <a className="mx-botao-secundario" href={href}>Recarregar</a>
      </>
    );
  }

  // T-0240: carrega catálogo oficial de planos (sem bloquear se planos desligado) e usa perfil já lido em `eu`.
  let planos: Plano[] = [];
  try {
    planos = await listarPlanosPlataforma(token);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    planos = [];
  }
  const podeUsarPiloto = eu.superadmin.perfil === 'superadmin';
  const podeInativarEmpresa = eu.superadmin.perfil
    ? permiteParPlataforma(eu.superadmin.perfil, { assunto: 'empresas', verbo: 'inativar' }, eu.matriz)
    : false;

  // ERP-UI-06: leitura isolada para `?editar=<id>` direto na URL, apenas com `mx_config` (sem trocar empresa ativa).
  let editarInicial: EmpresaPlataformaAberta | null = null;
  if (editarId) {
    try {
      const { ficha, ...empresa } = await lerEmpresa(token, editarId);
      let cnpj = null;
      try {
        cnpj = await lerSituacaoCnpj(token, editarId);
      } catch (e) {
        if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
        cnpj = null;
      }
      editarInicial = { empresa, ficha, cnpj };
    } catch (e) {
      if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
      editarInicial = null;
    }
  }

  const vazio = busca ? 'Nenhuma empresa com esse nome ou código. Limpe a busca.' : 'Nenhuma empresa ainda. Crie a primeira.';
  return (
    <ListaEmpresas
      key={busca}
      empresas={pagina.itens}
      vazio={vazio}
      proximo={pagina.proximo_cursor}
      busca={busca}
      planos={planos}
      podeUsarPiloto={podeUsarPiloto}
      podeInativarEmpresa={podeInativarEmpresa}
      novoInicial={novo}
      editarInicialId={editarId}
      editarInicial={editarInicial}
    />
  );
}
