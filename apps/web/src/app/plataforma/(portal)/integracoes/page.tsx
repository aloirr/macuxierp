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
import { BotaoNovaIntegracao } from './nova-integracao';

export const metadata: Metadata = { title: 'Integração' };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Plataforma › Integração (v0.3.46, I1 + caixinha lateral de empresa):
 * - A empresa vem da caixinha lateral (`eu.empresa_ativa`); se chegar `?empresa=<uuid>` (ex.: link da ficha da empresa),
 *   persiste em `ultima_empresa_id` e redireciona para `/plataforma/integracoes` limpa.
 * - Lista TODAS as integrações ativas da empresa (múltiplas entradas "Sistema do cliente → ERP" e múltiplas saídas "ERP → Macuxi FDV").
 * - Rodapé da página com "+ Nova integração" (Regra 12).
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
  const [lida, monitor, cadastros, ligacoes, entrada] = empresa
    ? await Promise.all([
        ler(() => lerIntegracaoFdv(token, escolhida)),
        ler(() => lerMonitorFdv(token, escolhida)).then((r) => r.valor),
        ler(() => lerCadastrosFdv(token, escolhida)).then((r) => r.valor),
        ler(() => lerLigacoesFdv(token, escolhida)).then((r) => r.valor),
        ler(() => lerEntrada(token, escolhida)).then((r) => r.valor),
      ])
    : [null, null, null, null, null];

  const entradasAtivas = (entrada?.credenciais ?? []).filter((c) => c.revogada_em === null);
  const entidadesPorConector = new Map<string, EntidadesEntradaPlataforma | null>();
  if (empresa && entradasAtivas.length > 0) {
    const pares = await Promise.all(
      entradasAtivas.map(async (c) => [c.conector_id, (await ler(() => lerEntidadesEntrada(token, escolhida, c.conector_id))).valor] as const),
    );
    for (const [k, v] of pares) entidadesPorConector.set(k, v);
  }

  const fdv = lida?.valor ?? null;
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
  const operar = perfil !== undefined && permiteAcaoPlataforma(perfil, 'plataforma.integracao_fdv.configurar', eu.matriz);
  const podeZerar = perfil !== undefined && permiteAcaoPlataforma(perfil, 'plataforma.cadastros.zerar', eu.matriz);
  const podeRevogarEntrada = operar && permiteParPlataforma(perfil, { assunto: 'integracao', verbo: 'editar' }, eu.matriz);

  return (
    <>
      <h1>Integração</h1>
      {!empresa && <p className="erro" role="alert">Não foi possível abrir a empresa escolhida.</p>}
      {empresa && (
        <div className="integracoes">
          {entradasAtivas.map((c) => (
            <BlocoEntrada
              key={`e-${escolhida}-${c.conector_id}`}
              empresaId={empresa.id}
              entrada={entrada}
              conectorId={c.conector_id}
              entidades={entidadesPorConector.get(c.conector_id) ?? null}
              fuso={empresa.fuso}
              operar={operar}
              podeRevogar={podeRevogarEntrada}
            />
          ))}
          {fdv && saidasAtivas.length > 0 &&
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
                operar={operar}
                podeZerar={podeZerar}
              />
            ))}
          {fdv && saidasAtivas.length === 0 && (
            <BlocoSaida
              key={`s-${escolhida}-nova`}
              empresaId={empresa.id}
              dados={fdv}
              fuso={empresa.fuso}
              monitor={monitor}
              ligacoes={ligacoes}
              cadastros={cadastros}
              operar={operar}
              podeZerar={podeZerar}
            />
          )}
        </div>
      )}
      {empresa && !fdv && (
        <>
          <p className="erro" role="alert">Não foi possível carregar a integração.</p>
          <CodigoDoErro id={lida?.requestId} />
          <a className="mx-botao-secundario" href="/plataforma/integracoes">Recarregar</a>
        </>
      )}
      {empresa && operar && <BotaoNovaIntegracao empresaId={empresa.id} moduloFdvLicenciado={fdv?.modulo_licenciado ?? false} />}
    </>
  );
}
