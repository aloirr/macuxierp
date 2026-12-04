import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { codigoExibido, destinoErroEmpresa, lerApoio, textoCriadaEm } from '@/lib/config/empresa';
import { euPlataforma, lerAssinaturaPlataforma, lerEmpresa, lerSituacaoCnpj, listarFiliais, listarPlanosPlataforma, listarUsuarios } from '@/lib/config/api';
import { lerCargas } from '@/lib/config/cargas-api';
import { lerEntrada } from '@/lib/config/entrada-api';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { ConfigNaoAutenticado } from '@/lib/config/erros';
import { exigirPermissaoConfig } from '@/lib/config/permissao';
import { exigirTokenConfig, ROTA_ENCERRAR, ROTA_SENHA } from '@/lib/config/sessao';
import { MANIFESTOS } from '@/lib/manifestos';
import { SeloSituacao } from '../../selo-situacao';
import { AbaIntegracao } from './aba-integracao';
import { PainelEmpresa } from './painel';

export const metadata: Metadata = { title: 'Empresa' };

export default async function Empresa({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ criada?: string; aba?: string }> }) {
  const { id } = await params;
  const { criada, aba } = await searchParams;
  // Config v4: duas abas, Empresa e Integrações. 'dados' e 'cargas' (nomes antigos) abrem Integrações, que agora traz os cadastros.
  const naIntegracao = aba === 'integracao' || aba === 'dados' || aba === 'cargas';
  const token = await exigirTokenConfig();
  await exigirPermissaoConfig('plataforma.empresas', token);
  let empresa;
  try {
    empresa = await lerEmpresa(token, id);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    const d = destinoErroEmpresa(e);
    if (d.tipo === 'senha') redirect(ROTA_SENHA);
    const naoAchou = d.naoAchou;
    return (
      <>
        <h1>Empresa</h1>
        <p className="erro">{d.texto}</p>
        <CodigoDoErro id={d.requestId} />
        <a className="mx-botao-secundario" href={naoAchou ? '/plataforma' : `/plataforma/empresas/${encodeURIComponent(id)}`}>{naoAchou ? 'Voltar às empresas' : 'Recarregar'}</a>
      </>
    );
  }
  /** Leitura de apoio da aba: sessão vencida encerra; qualquer outra falha deixa a aba seguir sem o dado, cada uma com o id da própria falha. */
  const ler = async <T,>(f: () => Promise<T>) => {
    const r = await lerApoio(f);
    if (r.naoAutenticado) redirect(ROTA_ENCERRAR);
    return r;
  };
  // T-0140: a aba só tem o sistema do cliente → ERP (a ficha da chave, os lotes e os cadastros recebidos); o FDV mora em Integrações > Macuxi FDV
  const entrada = naIntegracao ? (await ler(() => lerEntrada(token, id))).valor : null;
  const cargas = naIntegracao ? (await ler(() => lerCargas(token, id))).valor : null;
  // RN-CORE-16: a aba Empresa sabe antes se o CNPJ pode ser trocado (sem a leitura, a troca fica fechada)
  const situacaoCnpj = !naIntegracao && empresa.cnpj ? (await ler(() => lerSituacaoCnpj(token, id))).valor : null;
  // Usuários da empresa (v0.3.29): a lista já vem com `acoes` e `ultimo_admin_ativo`; falha na leitura deixa o bloco com "Recarregar"
  const usuarios = !naIntegracao ? (await ler(() => listarUsuarios(token, id))).valor?.itens ?? null : null;
  // T-0130: as filiais da empresa para o campo Filiais do formulário de usuário; sem a leitura, o campo avisa e o resto segue
  const filiais = !naIntegracao ? (await ler(() => listarFiliais(token, id))).valor?.itens ?? null : null;
  // T-0054 (ADR 0022 §7): só consulta planos e assinatura quando a API sinalizar `planos_ativos: true`.
  const eu = !naIntegracao ? (await ler(() => euPlataforma(token))).valor : null;
  const planosAtivos = eu?.planos_ativos === true;
  const assinatura = planosAtivos ? (await ler(() => lerAssinaturaPlataforma(token, id))).valor : null;
  const planos = planosAtivos ? (await ler(() => listarPlanosPlataforma(token))).valor ?? [] : [];
  const base = `/plataforma/empresas/${encodeURIComponent(id)}`;
  const deps = MANIFESTOS.map((m) => ({ id: m.id, depende: m.depende }));
  return (
    <>
      <p className="apoio"><a href="/plataforma">Empresas</a></p>
      <div className="titulo-selo">
        <h1>{empresa.nome}</h1>
        <SeloSituacao situacao={empresa.situacao} />
      </div>
      <p className="apoio">Código: {codigoExibido(empresa)} · {textoCriadaEm(empresa)}</p>
      {criada === '1' && <p className="faixa-aviso" role="status">Empresa criada. Ligue os módulos e crie o 1º administrador.</p>}
      <nav className="abas-texto" aria-label="Abas da empresa">
        <a href={base} aria-current={naIntegracao ? undefined : 'page'}>Empresa</a>
        <a href={`${base}?aba=integracao`} aria-current={naIntegracao ? 'page' : undefined}>Integrações</a>
      </nav>
      {naIntegracao ? (
        <AbaIntegracao empresaId={empresa.id} fuso={empresa.fuso} entrada={entrada} cargas={cargas} />
      ) : (
        <PainelEmpresa
          empresa={empresa}
          ficha={empresa.ficha}
          cnpj={situacaoCnpj}
          deps={deps}
          usuarios={usuarios}
          filiais={filiais}
          planosAtivos={planosAtivos}
          assinatura={assinatura}
          planos={planos}
          chaves={{ situacao: randomUUID() }}
        />
      )}
    </>
  );
}
