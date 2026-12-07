import { permiteAcaoPlataforma } from '@macuxierp/platform-sdk';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { PainelIntegracoesRest } from '@/app/plataforma/(portal)/integracoes/painel-integracoes-rest';
import { lerEmpresa } from '@/lib/config/api';
import { listarCredenciaisApiRest } from '@/lib/config/api-rest-api';
import { lerApoio } from '@/lib/config/empresa';
import { mostraIntegracoes } from '@/lib/config/menu-config';
import { ROTA_ENCERRAR } from '@/lib/config/sessao';
import { lerSessaoPlataformaOpcional } from '@/lib/config/sessao-opcional';
import { MANIFESTOS } from '@/lib/manifestos';
import { montarMenu, resolverPagina } from '@/lib/menu';
import { COOKIE_ACESSO, contexto } from '@/lib/sessao';
import { TelaIntegracaoFdv } from '../../[modulo]/[...pagina]/tela-integracao-fdv';
import { AbasIntegracao } from './abas-integracao';

export const metadata: Metadata = { title: 'Integração' };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Empresa › Integração unificada (`/empresa/integracao`, Fase ERP-1D):
 * - Aba `API`: com sessão de plataforma + permissão `plataforma.integracoes`, renderiza o `PainelIntegracoesRest` completo
 *   (chaves REST v1, escopos, webhooks, DLQ, modal Endpoints e Guia PDF); para usuário BKO comum, mantém orientação limpa.
 * - Aba `Conector`: renderiza `TelaIntegracaoFdv` quando o módulo `integracao-fdv` está licenciado e visível ao perfil.
 * - Sem módulo `integracao-fdv` e sem permissão `plataforma.integracoes`: 404.
 */
export default async function Integracao({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [sp, { eu }, plat, jar] = await Promise.all([
    searchParams,
    contexto(),
    lerSessaoPlataformaOpcional(),
    cookies(),
  ]);
  const perfil = eu.usuario.perfil;
  const acesso = jar.get(COOKIE_ACESSO)?.value ?? '';
  const temModuloFdv = Boolean(
    resolverPagina(montarMenu(eu.modulos, MANIFESTOS, perfil), '/integracao-fdv/integracao-fdv', perfil),
  );
  const podePlataformaIntegracoes = Boolean(plat && mostraIntegracoes(plat.eu.permissoes));

  if (!temModuloFdv && !podePlataformaIntegracoes) notFound();

  let conteudoApi: ReactNode;
  if (podePlataformaIntegracoes && plat) {
    const empresaId = plat.eu.empresa_ativa?.id ?? eu.empresa.id;
    const ler = async <T,>(f: () => Promise<T>) => {
      const r = await lerApoio(f);
      if (r.naoAutenticado) redirect(ROTA_ENCERRAR);
      return r;
    };
    const empresa = (await ler(() => lerEmpresa(plat.token, empresaId))).valor;
    if (!empresa) {
      conteudoApi = (
        <section className="bloco">
          <p className="erro" role="alert">Não foi possível abrir a empresa escolhida.</p>
        </section>
      );
    } else {
      const credenciaisRestLida = await ler(() => listarCredenciaisApiRest(plat.token, empresa.id));
      const perfilPlat = plat.eu.superadmin.perfil;
      const podeEditarRest = perfilPlat !== undefined && permiteAcaoPlataforma(perfilPlat, 'plataforma.api.credencial.criar', plat.eu.matriz);
      const podeRevogarRest = perfilPlat !== undefined && permiteAcaoPlataforma(perfilPlat, 'plataforma.api.credencial.revogar', plat.eu.matriz);
      conteudoApi = (
        <PainelIntegracoesRest
          key={empresa.id}
          embutido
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
  }

  const conteudoConector = temModuloFdv ? (
    <TelaIntegracaoFdv acesso={acesso} fuso={eu.empresa.fuso} perfil={perfil} />
  ) : (
    <section className="bloco" aria-labelledby="h-conector-indisponivel">
      <h2 id="h-conector-indisponivel">Conector FDV</h2>
      <p className="apoio">O módulo Integração FDV não está licenciado para esta empresa.</p>
    </section>
  );

  return (
    <>
      <h1>Integração</h1>
      <AbasIntegracao
        rota="/empresa/integracao"
        ativa={um(sp.aba)}
        padrao={podePlataformaIntegracoes ? 'api' : undefined}
        api={conteudoApi}
        conector={conteudoConector}
      />
    </>
  );
}
