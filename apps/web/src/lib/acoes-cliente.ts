import { comVersao } from './acao-versao';
import {
  alterarModulosAcao as alterarModulosBruta,
  consultarCnpjPlataformaAcao as consultarCnpjPlataformaBruta,
  criarEmpresaAcao as criarEmpresaBruta,
  criarEmpresaComPlanoAcao as criarEmpresaComPlanoBruta,
  definirEmpresaAtivaAcao as definirEmpresaAtivaBruta,
  lerEmpresaPlataformaAcao as lerEmpresaPlataformaBruta,
  maisEmpresasAcao as maisEmpresasBruta,
  redefinirSenhaAdminAcao as redefinirSenhaAdminBruta,
  situacaoAcao as situacaoBruta,
} from '@/app/plataforma/(portal)/empresas/acoes';
import { criarUsuarioAcao as criarUsuarioBruta, editarUsuarioAcao as editarUsuarioBruta, excluirUsuarioAcao as excluirUsuarioBruta, inativarUsuarioAcao as inativarUsuarioBruta, reativarUsuarioAcao as reativarUsuarioBruta, redefinirSenhaUsuarioAcao as redefinirSenhaUsuarioBruta, enviarSenhaTemporariaUsuarioAcao as enviarSenhaTemporariaUsuarioBruta } from '@/app/plataforma/(portal)/empresas/acoes-usuarios';
import { gerarChaveEntradaAcao as gerarChaveBruta, lerEntradaAcao as lerEntradaBruta, lerEntidadesEntradaAcao as lerEntidadesEntradaBruta, lerErrosLoteEntradaAcao as lerErrosLoteEntradaBruta, lerLogEntradaAcao as lerLogEntradaBruta, renomearEntradaAcao as renomearEntradaBruta, revogarChaveEntradaAcao as revogarChaveBruta } from '@/app/plataforma/(portal)/empresas/acoes-entrada';
import { copiarChaveEntradaAcao as copiarChaveEntradaBruta, copiarChaveFdvAcao as copiarChaveFdvBruta } from '@/app/plataforma/(portal)/empresas/acoes-copiar-chave';
import { previaReceitaAcao as previaReceitaBruta, revelarContatoAcao as revelarContatoBruta, salvarFichaAcao as salvarFichaBruta, trocarCnpjAcao as trocarCnpjBruta } from '@/app/plataforma/(portal)/empresas/acoes-ficha';
import { cargaCompletaFdvAcao as cargaCompletaBruta, configurarFdvAcao as configurarFdvBruta, lerErrosLoteFdvAcao as lerErrosLoteBruta, lerLigacoesFdvAcao as lerLigacoesBruta, lerLogFdvAcao as lerLogFdvAcaoBruta, lerMonitorFdvAcao as lerMonitorBruta, renomearFdvAcao as renomearFdvBruta, reprocessarFdvAcao as reprocessarBruta, retomarFdvAcao as retomarBruta, revogarFdvAcao as revogarFdvBruta, salvarCredencialFdvAcao as salvarCredencialBruta, testarConexaoFdvAcao as testarConexaoBruta } from '@/app/plataforma/(portal)/empresas/acoes-integracao-fdv';
import { criarEquipeAcao as criarEquipeBruta, editarEquipeAcao as editarEquipeBruta, enviarSenhaTemporariaAcao as enviarSenhaTemporariaBruta, situacaoEquipeAcao as situacaoEquipeBruta } from '@/app/plataforma/(portal)/acesso/acoes';
import { editarPerfilAcao as editarPerfilBruta } from '@/app/plataforma/(portal)/perfis/acoes';
import { trocarSenhaAcao as trocarSenhaConfigBruta } from '@/app/plataforma/senha/acoes';
import {
  ativarTotpAcao as ativarTotpBruta,
  confirmarSegundoFatorAcao as confirmarSegundoFatorBruta,
  iniciarCadastroTotpAcao as iniciarCadastroTotpBruta,
} from '@/app/plataforma/segundo-fator/acoes';
import {
  marcarIsencaoLicencaAcao as marcarIsencaoLicencaBruta,
  trocarPlanoAcao as trocarPlanoBruta,
} from '@/app/plataforma/(portal)/empresas/acoes-planos';
import { entrarConfigAction as entrarConfigBruta } from '@/app/(shell)/entrar-config';
import { ler as lerBruta, escrever as escreverBruta } from '@/app/(shell)/[modulo]/[...pagina]/acoes';
import { lerLogFdv as lerLogFdvBruta } from '@/app/(shell)/[modulo]/[...pagina]/acoes-log-fdv';
import { buscarOpcoes as buscarOpcoesBruta } from '@/app/(shell)/[modulo]/[...pagina]/acoes-busca';
import { consultarEsqueciAction as consultarEsqueciBruta, pedirEsqueciAction as pedirEsqueciBruta } from '@/app/login/esqueci';
import { trocarSenhaBkoAction as trocarSenhaBkoBruta } from '@/app/senha/acoes';
import { salvarFotoPerfilBkoAcao as salvarFotoPerfilBkoBruta } from '@/app/(shell)/perfil/acoes';
import { salvarEmpresaBkoAcao as salvarEmpresaBkoBruta } from '@/app/(shell)/empresa/acoes';
import { enviarCertificadoBkoAcao as enviarCertificadoBkoBruta } from '@/app/(shell)/empresa/certificado-acoes';
import { alterarAssinaturaBkoAcao as alterarAssinaturaBkoBruta } from '@/app/(shell)/empresa/licencas/acoes';
import { salvarFotoPerfilPlataformaAcao as salvarFotoPerfilPlataformaBruta } from '@/app/plataforma/(portal)/perfil/acoes';
import { listarNotificacoesAcao as listarNotificacoesBruta, marcarLidaAcao as marcarLidaBruta, marcarTodasLidasAcao as marcarTodasLidasBruta } from '@/app/(shell)/notificacoes-acoes';
import { listarPublicacoesAcao as listarPublicacoesBruta, publicarNotificacaoAcao as publicarNotificacaoBruta, retirarNotificacaoAcao as retirarNotificacaoBruta } from '@/app/plataforma/(portal)/notificacoes/acoes';
import { salvarParametros as salvarParametrosBruta } from '@/app/(shell)/parametros/[secao]/acoes';
import { lerClienteParaEdicaoNaCarteira as lerClienteParaEdicaoNaCarteiraBruta, lerClientesDaCarteira as lerClientesCarteiraBruta, lerClientesParaAcrescentar as lerClientesAcrescentarBruta, lerHistoricoDaCarteira as lerHistoricoBruta, lerResumoDaCarteira as lerResumoBruta, lerVendedores as lerVendedoresBruta, mexerNaCarteira as mexerNaCarteiraBruta } from '@/app/(shell)/parametros/carteira/acoes';
import {
  copiarChaveApiRestAcao as copiarChaveApiRestBruta,
  criarCredencialApiRestAcao as criarCredencialApiRestBruta,
  criarWebhookApiRestAcao as criarWebhookApiRestBruta,
  editarCredencialApiRestAcao as editarCredencialApiRestBruta,
  editarWebhookApiRestAcao as editarWebhookApiRestBruta,
  lerCredenciaisApiRestAcao as lerCredenciaisApiRestBruta,
  listarDlqWebhookApiRestAcao as listarDlqWebhookApiRestBruta,
  listarWebhooksApiRestAcao as listarWebhooksApiRestBruta,
  reprocessarDlqWebhookApiRestAcao as reprocessarDlqWebhookApiRestBruta,
  revogarCredencialApiRestAcao as revogarCredencialApiRestBruta,
  rotacionarCredencialApiRestAcao as rotacionarCredencialApiRestBruta,
  rotacionarSegredoWebhookApiRestAcao as rotacionarSegredoWebhookApiRestBruta,
  testarWebhookApiRestAcao as testarWebhookApiRestBruta,
} from '@/app/plataforma/(portal)/integracoes/acoes-api-rest';

import {
  lerSubdominioUsuarioAcao as lerSubdominioUsuarioBruta,
  verificarIdentidadeUsuarioAcao as verificarIdentidadeUsuarioBruta,
  liberarAcessoUsuarioAcao as liberarAcessoUsuarioBruta,
} from '@/components/usuarios/acoes-identidade';

/**
 * ÚNICA porta das Server Actions chamadas por componente de cliente (BKO e /config): cada uma passa por `comVersao`
 * (lib/acao-versao.ts), que trata a action de um build anterior (recarga única e aviso). O login (`entrarAction`) usa
 * `chamarAcao` direto no formulário, que guarda só o e-mail antes da recarga. Os botões Sair são `<form action>` de componente de servidor e ficam de fora. Importe daqui, não do arquivo `'use server'`.
 */
export const consultarEsqueciAction = comVersao(() => consultarEsqueciBruta);
export const pedirEsqueciAction = comVersao(() => pedirEsqueciBruta);
export const lerLogFdv = comVersao(() => lerLogFdvBruta);
export const ler = comVersao(() => lerBruta);
export const escrever = comVersao(() => escreverBruta);
export const lerSubdominioUsuarioAcao = comVersao(() => lerSubdominioUsuarioBruta);
export const verificarIdentidadeUsuarioAcao = comVersao(() => verificarIdentidadeUsuarioBruta);
export const liberarAcessoUsuarioAcao = comVersao(() => liberarAcessoUsuarioBruta);
export const buscarOpcoes = comVersao(() => buscarOpcoesBruta);
export const entrarConfigAction = comVersao(() => entrarConfigBruta);
export const salvarParametros = comVersao(() => salvarParametrosBruta);
export const lerVendedores = comVersao(() => lerVendedoresBruta);
export const lerClientesDaCarteira = comVersao(() => lerClientesCarteiraBruta);
export const lerClientesParaAcrescentar = comVersao(() => lerClientesAcrescentarBruta);
export const lerResumoDaCarteira = comVersao(() => lerResumoBruta);
export const lerHistoricoDaCarteira = comVersao(() => lerHistoricoBruta);
export const mexerNaCarteira = comVersao(() => mexerNaCarteiraBruta);
export const lerClienteParaEdicaoNaCarteira = comVersao(() => lerClienteParaEdicaoNaCarteiraBruta);
export const trocarSenhaBkoAction = comVersao(() => trocarSenhaBkoBruta);
export const trocarSenhaAcao = comVersao(() => trocarSenhaConfigBruta);
export const salvarFotoPerfilBkoAcao = comVersao(() => salvarFotoPerfilBkoBruta);
export const salvarEmpresaBkoAcao = comVersao(() => salvarEmpresaBkoBruta);
export const enviarCertificadoBkoAcao = comVersao(() => enviarCertificadoBkoBruta);
export const salvarFotoPerfilPlataformaAcao = comVersao(() => salvarFotoPerfilPlataformaBruta);

export const copiarChaveEntradaAcao = comVersao(() => copiarChaveEntradaBruta);
export const copiarChaveFdvAcao = comVersao(() => copiarChaveFdvBruta);

export const listarNotificacoesAcao = comVersao(() => listarNotificacoesBruta);
export const marcarLidaAcao = comVersao(() => marcarLidaBruta);
export const marcarTodasLidasAcao = comVersao(() => marcarTodasLidasBruta);
export const listarPublicacoesAcao = comVersao(() => listarPublicacoesBruta);
export const publicarNotificacaoAcao = comVersao(() => publicarNotificacaoBruta);
export const retirarNotificacaoAcao = comVersao(() => retirarNotificacaoBruta);

export const criarEquipeAcao = comVersao(() => criarEquipeBruta);
export const editarEquipeAcao = comVersao(() => editarEquipeBruta);
export const situacaoEquipeAcao = comVersao(() => situacaoEquipeBruta);
export const enviarSenhaTemporariaAcao = comVersao(() => enviarSenhaTemporariaBruta);
export const editarPerfilAcao = comVersao(() => editarPerfilBruta);

export const criarEmpresaAcao = comVersao(() => criarEmpresaBruta);
export const consultarCnpjPlataformaAcao = comVersao(() => consultarCnpjPlataformaBruta);
export const criarEmpresaComPlanoAcao = comVersao(() => criarEmpresaComPlanoBruta);
export const lerEmpresaPlataformaAcao = comVersao(() => lerEmpresaPlataformaBruta);
export const alterarModulosAcao = comVersao(() => alterarModulosBruta);
export const situacaoAcao = comVersao(() => situacaoBruta);
export const redefinirSenhaAdminAcao = comVersao(() => redefinirSenhaAdminBruta);
export const maisEmpresasAcao = comVersao(() => maisEmpresasBruta);
export const definirEmpresaAtivaAcao = comVersao(() => definirEmpresaAtivaBruta);

export const criarUsuarioAcao = comVersao(() => criarUsuarioBruta);
export const editarUsuarioAcao = comVersao(() => editarUsuarioBruta);
export const redefinirSenhaUsuarioAcao = comVersao(() => redefinirSenhaUsuarioBruta);
export const enviarSenhaTemporariaUsuarioAcao = comVersao(() => enviarSenhaTemporariaUsuarioBruta);
export const inativarUsuarioAcao = comVersao(() => inativarUsuarioBruta);
export const reativarUsuarioAcao = comVersao(() => reativarUsuarioBruta);
export const excluirUsuarioAcao = comVersao(() => excluirUsuarioBruta);

export const gerarChaveEntradaAcao = comVersao(() => gerarChaveBruta);
export const lerErrosLoteEntradaAcao = comVersao(() => lerErrosLoteEntradaBruta);
export const revogarChaveEntradaAcao = comVersao(() => revogarChaveBruta);

export const previaReceitaAcao = comVersao(() => previaReceitaBruta);
export const salvarFichaAcao = comVersao(() => salvarFichaBruta);
export const trocarCnpjAcao = comVersao(() => trocarCnpjBruta);
export const revelarContatoAcao = comVersao(() => revelarContatoBruta);

export const salvarCredencialFdvAcao = comVersao(() => salvarCredencialBruta);
export const testarConexaoFdvAcao = comVersao(() => testarConexaoBruta);
export const configurarFdvAcao = comVersao(() => configurarFdvBruta);
export const cargaCompletaFdvAcao = comVersao(() => cargaCompletaBruta);
export const reprocessarFdvAcao = comVersao(() => reprocessarBruta);
export const lerMonitorFdvAcao = comVersao(() => lerMonitorBruta);
export const lerLogFdvAcao = comVersao(() => lerLogFdvAcaoBruta);
export const lerErrosLoteFdvAcao = comVersao(() => lerErrosLoteBruta);
export const retomarFdvAcao = comVersao(() => retomarBruta);
export const lerLigacoesFdvAcao = comVersao(() => lerLigacoesBruta);
export const lerEntradaAcao = comVersao(() => lerEntradaBruta);
export const lerEntidadesEntradaAcao = comVersao(() => lerEntidadesEntradaBruta);
export const lerLogEntradaAcao = comVersao(() => lerLogEntradaBruta);
export const renomearEntradaAcao = comVersao(() => renomearEntradaBruta);
export const renomearFdvAcao = comVersao(() => renomearFdvBruta);
export const revogarFdvAcao = comVersao(() => revogarFdvBruta);

export const lerCredenciaisApiRestAcao = comVersao(() => lerCredenciaisApiRestBruta);
export const criarCredencialApiRestAcao = comVersao(() => criarCredencialApiRestBruta);
export const editarCredencialApiRestAcao = comVersao(() => editarCredencialApiRestBruta);
export const rotacionarCredencialApiRestAcao = comVersao(() => rotacionarCredencialApiRestBruta);
export const revogarCredencialApiRestAcao = comVersao(() => revogarCredencialApiRestBruta);
export const copiarChaveApiRestAcao = comVersao(() => copiarChaveApiRestBruta);
export const listarWebhooksApiRestAcao = comVersao(() => listarWebhooksApiRestBruta);
export const criarWebhookApiRestAcao = comVersao(() => criarWebhookApiRestBruta);
export const editarWebhookApiRestAcao = comVersao(() => editarWebhookApiRestBruta);
export const rotacionarSegredoWebhookApiRestAcao = comVersao(() => rotacionarSegredoWebhookApiRestBruta);
export const testarWebhookApiRestAcao = comVersao(() => testarWebhookApiRestBruta);
export const listarDlqWebhookApiRestAcao = comVersao(() => listarDlqWebhookApiRestBruta);
export const reprocessarDlqWebhookApiRestAcao = comVersao(() => reprocessarDlqWebhookApiRestBruta);

export const iniciarCadastroTotpAcao = comVersao(() => iniciarCadastroTotpBruta);
export const ativarTotpAcao = comVersao(() => ativarTotpBruta);
export const confirmarSegundoFatorAcao = comVersao(() => confirmarSegundoFatorBruta);
export const trocarPlanoAcao = comVersao(() => trocarPlanoBruta);
export const alterarAssinaturaBkoAcao = comVersao(() => alterarAssinaturaBkoBruta);
export const marcarIsencaoLicencaAcao = comVersao(() => marcarIsencaoLicencaBruta);
