import { ConfirmarSenhaEntrada } from '@macuxierp/platform-sdk';
import { chamar, idEmpresa, validado } from './api';
import { SEM_CACHE, comSessao, falha, guardaPost, idValido } from './cargas-rotas';
import { ERRO_SENHA_ERRADA, textoEspera } from './copiar-chave-textos';
import {
  CAMINHOS_API_EXCLUIR_EMPRESA,
  CODIGOS_ERRO_EXCLUIR_EMPRESA_WEB,
  ExcluirEmpresaRespostaWeb,
  MENSAGENS_EXCLUIR_EMPRESA_WEB,
  PreviaExcluirEmpresaWeb,
} from './empresa-excluir';
import {
  ConfigContaBloqueada,
  ConfigMuitasTentativas,
  ConfigSemPermissao,
  EMPRESA_NAO_ENCONTRADA,
  ErroPlataforma,
  SEM_PERMISSAO,
} from './erros';

const MAX_CODIGO_CONFIRMACAO = 64;
const MENSAGEM_CONTA_BLOQUEADA = 'Sua conta está temporariamente bloqueada. Tente novamente mais tarde.';

const caminhoApi = (chave: keyof typeof CAMINHOS_API_EXCLUIR_EMPRESA, id: string) =>
  CAMINHOS_API_EXCLUIR_EMPRESA[chave].replace(':id', idEmpresa(id));

function respostaErroExclusao(e: unknown): Response | null {
  if (e instanceof ConfigSemPermissao) return falha(SEM_PERMISSAO, 403);
  if (e instanceof ConfigContaBloqueada) return falha(MENSAGEM_CONTA_BLOQUEADA, 423);
  if (e instanceof ConfigMuitasTentativas) {
    return falha(textoEspera(e.esperaS ?? null), 429, { codigo: 'MUITAS_TENTATIVAS' });
  }
  if (e instanceof ErroPlataforma) {
    if (e.status === 404) return falha(EMPRESA_NAO_ENCONTRADA, 404);
    if (e.status === 400 && e.campos.senha) {
      return falha(ERRO_SENHA_ERRADA, 400, { campos: { senha: ERRO_SENHA_ERRADA } });
    }
    if (
      e.codigo === CODIGOS_ERRO_EXCLUIR_EMPRESA_WEB.codigoConfirmacaoInvalido ||
      (e.status === 400 && e.campos.codigo_confirmacao)
    ) {
      return falha(MENSAGENS_EXCLUIR_EMPRESA_WEB.codigoInvalido, 400, {
        codigo: CODIGOS_ERRO_EXCLUIR_EMPRESA_WEB.codigoConfirmacaoInvalido,
        campos: { codigo_confirmacao: MENSAGENS_EXCLUIR_EMPRESA_WEB.codigoInvalido },
      });
    }
    if (e.codigo === CODIGOS_ERRO_EXCLUIR_EMPRESA_WEB.producaoFiscal) {
      return falha(MENSAGENS_EXCLUIR_EMPRESA_WEB.travaFiscal, 422, {
        codigo: CODIGOS_ERRO_EXCLUIR_EMPRESA_WEB.producaoFiscal,
      });
    }
    if (e.codigo === CODIGOS_ERRO_EXCLUIR_EMPRESA_WEB.empresaSistema) {
      return falha(MENSAGENS_EXCLUIR_EMPRESA_WEB.empresaSistema, 422, {
        codigo: CODIGOS_ERRO_EXCLUIR_EMPRESA_WEB.empresaSistema,
      });
    }
  }
  return null;
}

/** `GET /plataforma/empresas/:id/excluir/previa`: leitura da trava fiscal e contagens (no-store). */
export async function tratarPreviaExcluirEmpresa(req: Request, id: string): Promise<Response> {
  if (req.method !== 'GET') return falha('Método não permitido.', 405);
  if (!idValido(id)) return falha('Não encontrado.', 404);
  return comSessao(req, async (token) => {
    try {
      const previa = await validado(await chamar('GET', caminhoApi('previa', id), { token }), PreviaExcluirEmpresaWeb);
      return Response.json({ ok: true, previa }, { headers: SEM_CACHE });
    } catch (e) {
      const tratada = respostaErroExclusao(e);
      if (tratada) return tratada;
      throw e;
    }
  });
}

/** `POST /plataforma/empresas/:id/excluir`: exige `{ codigo_confirmacao, senha }`, repassa à API sem logar senha. */
export async function tratarExcluirEmpresa(req: Request, id: string): Promise<Response> {
  const barrada = guardaPost(req, id);
  if (barrada) return barrada;
  return comSessao(req, async (token) => {
    const bruto = (await req.json().catch(() => null)) as { codigo_confirmacao?: unknown; senha?: unknown } | null;
    const codigo = typeof bruto?.codigo_confirmacao === 'string' ? bruto.codigo_confirmacao.trim() : '';
    const senhaLida = ConfirmarSenhaEntrada.safeParse({ senha: bruto?.senha });
    if (!codigo || codigo.length > MAX_CODIGO_CONFIRMACAO) {
      return falha(MENSAGENS_EXCLUIR_EMPRESA_WEB.codigoInvalido, 400, {
        codigo: CODIGOS_ERRO_EXCLUIR_EMPRESA_WEB.codigoConfirmacaoInvalido,
        campos: { codigo_confirmacao: MENSAGENS_EXCLUIR_EMPRESA_WEB.codigoInvalido },
      });
    }
    if (!senhaLida.success) {
      return falha(ERRO_SENHA_ERRADA, 400, { campos: { senha: ERRO_SENHA_ERRADA } });
    }
    try {
      const exclusao = await validado(
        await chamar('POST', caminhoApi('excluir', id), {
          token,
          corpo: { codigo_confirmacao: codigo, senha: senhaLida.data.senha },
        }),
        ExcluirEmpresaRespostaWeb,
      );
      return Response.json({ ok: true, exclusao }, { headers: SEM_CACHE });
    } catch (e) {
      const tratada = respostaErroExclusao(e);
      if (tratada) return tratada;
      throw e;
    }
  });
}
