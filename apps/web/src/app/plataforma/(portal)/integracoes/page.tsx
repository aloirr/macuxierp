import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import {
  definirEmpresaAtivaPlataforma,
  lerCadastrosFdv,
  lerEmpresa,
  lerIntegracaoFdv,
  lerLigacoesFdv,
  lerMonitorFdv,
} from '@/lib/config/api';
import { listarCredenciaisApiRest } from '@/lib/config/api-rest-api';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import {
  permiteAcaoPlataforma,
  permiteParPlataforma,
  type CredencialSaidaFdv,
  type EntidadesEntradaPlataforma,
} from '@macuxierp/platform-sdk';
import { lerEntidadesEntrada, lerEntrada } from '@/lib/config/entrada-api';
import { lerApoio } from '@/lib/config/empresa';
import { UUID_COMPLETO } from '@/lib/uuid';
import { ConfigNaoAutenticado } from '@/lib/config/erros';
import { exigirPermissaoConfig } from '@/lib/config/permissao';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { BlocoEntrada } from './bloco-entrada';
import { BlocoSaida } from './bloco-saida';
import { PainelIntegracoesRest } from './painel-integracoes-rest';

export const metadata: Metadata = { title: 'Integração' };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Plataforma › Integração (T-0168 Fase 4 — API REST v1 e Webhooks + transição legada Hub FDV):
 * - A empresa vem da caixinha lateral (`eu.empresa_ativa`); `?empresa=<uuid>` persiste em `ultima_empresa_id` e redireciona.
 * - Exibe as credenciais da API REST Central (`/v1/plataforma/empresas/:id/integracoes/*`) na grade principal,
 *   sem campo "Sentido" e com barra única de ações no rodapé de cada cartão e da página.
 * - Mantém operacional e claramente separada a seção "Conexão legada (Hub FDV)" quando a empresa ainda usa a ponte legada.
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

  const [credenciaisRestLida, lidaFdv, monitor, cadastros, ligacoes, entrada] = await Promise.all([
    ler(() => listarCredenciaisApiRest(token, escolhida)),
    ler(() => lerIntegracaoFdv(token, escolhida)),
    ler(() => lerMonitorFdv(token, escolhida)).then((r) => r.valor),
    ler(() => lerCadastrosFdv(token, escolhida)).then((r) => r.valor),
    ler(() => lerLigacoesFdv(token, escolhida)).then((r) => r.valor),
    ler(() => lerEntrada(token, escolhida)).then((r) => r.valor),
  ]);

  const entradasAtivas = (entrada?.credenciais ?? []).filter((c) => c.revogada_em === null);
  const entidadesPorConector = new Map<string, EntidadesEntradaPlataforma | null>();
  if (entradasAtivas.length > 0) {
    const pares = await Promise.all(
      entradasAtivas.map(async (c) => [c.conector_id, (await ler(() => lerEntidadesEntrada(token, escolhida, c.conector_id))).valor] as const),
    );
    for (const [k, v] of pares) entidadesPorConector.set(k, v);
  }

  const fdv = lidaFdv.valor;
  const saidasAtivas: CredencialSaidaFdv[] = fdv
    ? fdv.credenciais && fdv.credenciais.length > 0
      ? fdv.credenciais
      : fdv.credencial_id && fdv.conector_id && fdv.ambiente && fdv.chave_prefixo && fdv.criada_em
        ? [
            {
              id: fdv.credencial_id,
              conector_id: fdv.conector_id,
              ambiente: fdv.ambiente,
              chave_prefixo: fdv.chave_prefixo,
              nome: fdv.nome ?? null,
              criada_em: fdv.criada_em,
              ultimo_uso_em: null,
              entidades_habilitadas: fdv.entidades_habilitadas,
              limite_registros_lote: fdv.limite_registros_lote ?? 5000,
            },
          ]
        : []
    : [];

  const perfil = eu.superadmin.perfil;
  const operarLegado = perfil !== undefined && permiteAcaoPlataforma(perfil, 'plataforma.integracao_fdv.configurar', eu.matriz);
  const podeZerarLegado = perfil !== undefined && permiteAcaoPlataforma(perfil, 'plataforma.cadastros.zerar', eu.matriz);
  const podeRevogarEntrada = operarLegado && permiteParPlataforma(perfil, { assunto: 'integracao', verbo: 'editar' }, eu.matriz);

  const podeEditarRest = perfil !== undefined && permiteAcaoPlataforma(perfil, 'plataforma.api.credencial.criar', eu.matriz);
  const podeRevogarRest = perfil !== undefined && permiteAcaoPlataforma(perfil, 'plataforma.api.credencial.revogar', eu.matriz);

  const temConexaoLegada = entradasAtivas.length > 0 || saidasAtivas.length > 0;

  const secaoLegada = temConexaoLegada ? (
    <section className="secao-legada" aria-labelledby="titulo-legada">
      <div className="secao-legada-cab">
        <h2 id="titulo-legada" className="secao-legada-titulo">Conexão legada (Hub FDV)</h2>
        <span className="selo selo-aviso">Legado em transição</span>
      </div>
      <div className="integracoes">
        {entradasAtivas.map((c) => (
          <BlocoEntrada
            key={`e-${escolhida}-${c.conector_id}`}
            empresaId={empresa.id}
            entrada={entrada}
            conectorId={c.conector_id}
            entidades={entidadesPorConector.get(c.conector_id) ?? null}
            fuso={empresa.fuso}
            operar={operarLegado}
            podeRevogar={podeRevogarEntrada}
          />
        ))}
        {fdv &&
          saidasAtivas.map((s) => (
            <BlocoSaida
              key={`s-${escolhida}-${s.id}`}
              empresaId={empresa.id}
              dados={fdv}
              credencial={s}
              fuso={empresa.fuso}
              monitor={monitor}
              ligacoes={ligacoes}
              cadastros={cadastros}
              operar={operarLegado}
              podeZerar={podeZerarLegado}
            />
          ))}
      </div>
    </section>
  ) : !fdv && !credenciaisRestLida.valor ? (
    <section className="secao-legada" aria-labelledby="titulo-legada">
      <div className="secao-legada-cab">
        <h2 id="titulo-legada" className="secao-legada-titulo">Conexão legada (Hub FDV)</h2>
      </div>
      <p className="erro" role="alert">Não foi possível carregar a integração legada.</p>
      <CodigoDoErro id={lidaFdv.requestId} />
      <a className="mx-botao-secundario" href="/plataforma/integracoes">Recarregar</a>
    </section>
  ) : null;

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
      secaoLegada={secaoLegada}
    />
  );
}
