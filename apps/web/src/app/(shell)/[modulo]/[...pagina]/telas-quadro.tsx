import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { fichaEmpresa, quadroEmpresaFiscal } from '@macuxierp/core/web';
import { Empresa, ListaAmbientes, ListaCertificados, ListaPerfisAcesso as ListaPerfisAcessoSchema } from '@macuxierp/core/contracts';
import { ConfiguracaoFilialResposta } from '@macuxierp/faturamento/contracts';
import { urlDaConfiguracaoDaFilial } from '@macuxierp/faturamento/web';
import { pode, type Perfil } from '@macuxierp/platform-sdk';
import { NaoAutenticado, SemPermissao, getValidado } from '@/lib/api';
import { lerEmpresa, lerSituacaoCnpj } from '@/lib/config/api';
import { lerApoio } from '@/lib/config/empresa';
import { mostraEmpresas } from '@/lib/config/menu-config';
import { ROTA_ENCERRAR } from '@/lib/config/sessao';
import { lerSessaoPlataformaOpcional } from '@/lib/config/sessao-opcional';
import { falhaDaTela } from '@/lib/falha-tela';
import { TrocarSenhaPendente } from '@/lib/troca-pendente';
import { RespostaFonte, opcoesDaResposta } from '@/lib/descritor/fontes';
import { cartoesDaBandeira } from '@/lib/telas/bandeira';
import { ambientesComPadrao } from '@/lib/telas/ambiente';
import { BarraRodapeAtualizar } from '@/components/botao-atualizar';
import { ListaPerfisAcesso } from '@/components/core/lista-perfis-acesso';
import { VistaCertificados } from '@/components/core/vista-certificados';
import { VistaAmbienteFiscal, VistaEmpresa, type DadosEmpresaPlataformaVista } from '@/components/core/vistas';
import { VistaBandeira } from '@/components/faturamento/vista-bandeira';

/**
 * Quadros com componente próprio (T-0087, T-0088, P2): perfis de acesso editáveis, ambiente fiscal e bandeira da NF-e simulada por filial.
 * Carregam da API com o token do cookie httpOnly; erro da API vira mensagem fixa, sem dado do registro. A API revalida perfil, tenant e licença.
 */
const FILIAIS = '/v1/cadastros/filiais?limite=200';

/**
 * Nome por filial, lido do cadastros. No ambiente fiscal o nome é só enfeite (sem ele a tela mostra o id curto): falha do cadastros não derruba a
 * tela. Na bandeira a lista é a própria tela (`exigir`): falha do cadastros vira a mensagem fixa. Sessão vencida sempre resolve com redirect.
 */
async function nomesDasFiliais(acesso: string, perfil: Perfil, exigir = false): Promise<Record<string, string>> {
  try {
    const lista = opcoesDaResposta('/v1/cadastros/filiais', await getValidado(FILIAIS, RespostaFonte, acesso, 'filiais', true), perfil);
    return Object.fromEntries(lista.map((o) => [o.valor, o.rotulo]));
  } catch (e) {
    if (exigir || e instanceof NaoAutenticado || e instanceof TrocarSenhaPendente) throw e;
    return {};
  }
}

export async function TelaPerfis({ acesso, perfil, abrirNovo = false }: { acesso: string; perfil: Perfil; abrirNovo?: boolean }) {
  try {
    const r = await getValidado('/v1/core/perfis-acesso?situacao=todos', ListaPerfisAcessoSchema, acesso, 'perfis', true);
    return <ListaPerfisAcesso perfis={r.itens} podeGerir={pode(perfil, 'core.usuario.gerir')} abrirNovoInicial={abrirNovo} />;
  } catch (e) {
    return falhaDaTela(e);
  }
}

export async function TelaAmbienteFiscal({ acesso, perfil }: { acesso: string; perfil: Perfil }) {
  try {
    const [empresa, ambientes, nomes] = await Promise.all([
      getValidado('/v1/core/empresa', Empresa, acesso, 'empresa', true),
      getValidado('/v1/core/ambientes-fiscais', ListaAmbientes, acesso, 'ambientes', true),
      nomesDasFiliais(acesso, perfil),
    ]);
    return (
      <>
        <VistaAmbienteFiscal quadro={quadroEmpresaFiscal(empresa, ambientesComPadrao(ambientes.itens, Object.keys(nomes)), nomes)} />
        <BarraRodapeAtualizar />
      </>
    );
  } catch (e) {
    return falhaDaTela(e);
  }
}

/**
 * Empresa › Dados cadastrais unificada (T-0125 + Fase ERP-1D):
 * - Com sessão de plataforma e permissão `plataforma.empresas`: carrega Ficha completa da Receita + controles de plataforma
 *   (Trocar CNPJ, Suspender/Reativar empresa) junto com o Ambiente fiscal;
 * - Usuário comum do BKO: ficha editável do core (`core.empresa.editar`) + Ambiente fiscal na mesma página.
 */
export async function TelaEmpresa({ acesso, perfil, criada = false }: { acesso: string; perfil: Perfil; criada?: boolean }) {
  try {
    const [empresa, ambientes, nomes, plat] = await Promise.all([
      getValidado('/v1/core/empresa', Empresa, acesso, 'empresa', true),
      getValidado('/v1/core/ambientes-fiscais', ListaAmbientes, acesso, 'ambientes', true),
      nomesDasFiliais(acesso, perfil),
      lerSessaoPlataformaOpcional(),
    ]);
    const ficha = fichaEmpresa(empresa, ambientesComPadrao(ambientes.itens, Object.keys(nomes)), nomes);
    const podePlataformaEmpresas = Boolean(plat && mostraEmpresas(plat.eu.permissoes));
    let dadosPlataforma: DadosEmpresaPlataformaVista | undefined;
    if (podePlataformaEmpresas && plat) {
      const empresaId = plat.eu.empresa_ativa?.id ?? empresa.id;
      const empLida = await lerApoio(() => lerEmpresa(plat.token, empresaId));
      if (empLida.naoAutenticado) redirect(ROTA_ENCERRAR);
      if (empLida.valor) {
        const emp = empLida.valor;
        const cnpjLido = emp.cnpj ? await lerApoio(() => lerSituacaoCnpj(plat.token, empresaId)) : { valor: null, naoAutenticado: false };
        if (cnpjLido.naoAutenticado) redirect(ROTA_ENCERRAR);
        dadosPlataforma = {
          empresa: emp,
          ficha: emp.ficha,
          cnpj: cnpjLido.valor,
          chaveSituacao: randomUUID(),
          criada,
        };
      }
    }
    return (
      <VistaEmpresa
        key={dadosPlataforma?.empresa.id ?? empresa.id}
        ficha={ficha}
        empresa={empresa}
        editavel={pode(perfil, 'core.empresa.editar')}
        plataforma={dadosPlataforma}
      />
    );
  } catch (e) {
    return falhaDaTela(e);
  }
}

export async function TelaBandeira({ acesso, perfil, rota, rotaDaPagina }: { acesso: string; perfil: Perfil; rota: string; rotaDaPagina: string }) {
  try {
    const nomes = await nomesDasFiliais(acesso, perfil, true);
    const filiais = Object.entries(nomes).map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    // Uma leitura por filial; a que falhar (fora sessão e permissão) só deixa o cartão dela com aviso.
    const lidas = await Promise.all(filiais.map(async (f) => {
      try {
        return [f.id, await getValidado(urlDaConfiguracaoDaFilial(f.id), ConfiguracaoFilialResposta, acesso, 'configuracao', true)] as const;
      } catch (e) {
        if (e instanceof NaoAutenticado || e instanceof TrocarSenhaPendente || e instanceof SemPermissao) throw e;
        return [f.id, null] as const;
      }
    }));
    return (
      <>
        <VistaBandeira cartoes={cartoesDaBandeira(perfil, filiais, Object.fromEntries(lidas))} rota={rota} rotaDaPagina={rotaDaPagina} />
        <BarraRodapeAtualizar />
      </>
    );
  } catch (e) {
    return falhaDaTela(e);
  }
}

/** Certificado A1 (T-0082 / RF-CORE-04): lista certificados instalados por filial e permite envio `.pfx`/`.p12`. */
export async function TelaCertificados({ acesso, perfil, fuso }: { acesso: string; perfil: Perfil; fuso: string }) {
  try {
    const [lista, nomes] = await Promise.all([
      getValidado('/v1/core/certificados', ListaCertificados, acesso, 'certificados', true),
      nomesDasFiliais(acesso, perfil),
    ]);
    const filiais = Object.entries(nomes)
      .map(([id, nome]) => ({ id, nome }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    return (
      <VistaCertificados
        certificadosIniciais={lista.itens}
        filiais={filiais}
        fuso={fuso}
        podeEnviar={pode(perfil, 'core.certificado.gerir')}
      />
    );
  } catch (e) {
    return falhaDaTela(e);
  }
}
