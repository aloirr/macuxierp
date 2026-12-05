import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { definirEmpresaAtivaPlataforma, lerEmpresa } from '@/lib/config/api';
import { listarCredenciaisApiRest } from '@/lib/config/api-rest-api';
import { permiteAcaoPlataforma } from '@macuxierp/platform-sdk';
import { lerApoio } from '@/lib/config/empresa';
import { UUID_COMPLETO } from '@/lib/uuid';
import { ConfigNaoAutenticado } from '@/lib/config/erros';
import { exigirPermissaoConfig } from '@/lib/config/permissao';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { PainelIntegracoesRest } from './painel-integracoes-rest';

export const metadata: Metadata = { title: 'Integração' };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Plataforma › Integração (T-0170 — Integração Padrão API REST v1 e Webhooks, sem Hub FDV legado):
 * - A empresa vem da caixinha lateral (`eu.empresa_ativa`); `?empresa=<uuid>` persiste em `ultima_empresa_id` e redireciona.
 * - Exibe exclusivamente as credenciais da API REST Padrão (`/v1/plataforma/empresas/:id/integracoes/*`) para conectar
 *   ao banco do cliente e a qualquer sistema externo ou força de vendas.
 */
export default async function Integracao({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const pedida = um(sp.empresa);
  const token = await exigirTokenConfig();
  const eu = await exigirPermissaoConfig('plataforma.integracoes', token);

  if (pedida) {
    if (!UUID_COMPLETO.test(pedida)) {
      return (
        <>
          <h1>Integração</h1>
          <p className="erro" role="alert">Não foi possível abrir a empresa escolhida.</p>
        </>
      );
    }
    try {
      await definirEmpresaAtivaPlataforma(token, pedida);
    } catch (e) {
      if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
      return (
        <>
          <h1>Integração</h1>
          <p className="erro" role="alert">Não foi possível abrir a empresa escolhida.</p>
        </>
      );
    }
    redirect('/plataforma/integracoes');
  }

  const escolhida = eu.empresa_ativa?.id ?? '';
  if (!escolhida) {
    return (
      <>
        <h1>Integração</h1>
        <p className="apoio">Nenhuma empresa cadastrada ainda.</p>
      </>
    );
  }

  const ler = async <T,>(f: () => Promise<T>) => {
    const r = await lerApoio(f);
    if (r.naoAutenticado) redirect(ROTA_ENCERRAR);
    return r;
  };

  const empresa = (await ler(() => lerEmpresa(token, escolhida))).valor;
  if (!empresa) {
    return (
      <>
        <h1>Integração</h1>
        <p className="erro" role="alert">Não foi possível abrir a empresa escolhida.</p>
      </>
    );
  }

  const credenciaisRestLida = await ler(() => listarCredenciaisApiRest(token, escolhida));
  const perfil = eu.superadmin.perfil;
  const podeEditarRest = perfil !== undefined && permiteAcaoPlataforma(perfil, 'plataforma.api.credencial.criar', eu.matriz);
  const podeRevogarRest = perfil !== undefined && permiteAcaoPlataforma(perfil, 'plataforma.api.credencial.revogar', eu.matriz);

  return (
    <PainelIntegracoesRest
      empresaId={empresa.id}
      empresaNome={empresa.nome}
      empresaCodigo={empresa.codigo}
      fuso={empresa.fuso}
      credenciaisIniciais={credenciaisRestLida.valor?.itens ?? []}
      podeEditar={podeEditarRest}
      podeRevogar={podeRevogarRest}
      erroInicial={credenciaisRestLida.valor ? null : 'Não foi possível carregar as integrações REST agora.'}
    />
  );
}
