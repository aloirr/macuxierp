import { ErrosLoteEntradaPlataforma } from '@macuxierp/cadastros/contracts';
import { CAMINHOS_ENTRADA_PLATAFORMA, CredencialEntradaCriada, CredencialEntradaRenomeada, EntidadeEntrada, EntidadesEntradaPlataforma, LogEntradaPlataforma, PADRAO_UUID, PortalEntradaLeitura, type CriarCredencialEntrada, type RenomearCredencialEntrada } from '@macuxierp/platform-sdk';
import { ErroPlataforma } from './erros';
import { chamar, idEmpresa, recusar, validado } from './api';

/**
 * Cliente das rotas do portal da entrada (T-0057, contrato `CAMINHOS_ENTRADA_PLATAFORMA` do SDK), sob `/v1/plataforma`. Só no servidor.
 * A chave devolvida pelo POST vai só à resposta da ação: não é logada nem guardada. O POST não é idempotente (cada um gera
 * chave nova e invalida a anterior): por isso sem Idempotency-Key e sem repetição automática.
 */
const rota = (modelo: string, id: string) => modelo.replace(':id', idEmpresa(id));

/**
 * GET em literal (igual ao `CAMINHOS_ENTRADA_PLATAFORMA.ler`, conferido no teste) para a fumaça das telas (T-0065) achar
 * a rota sozinha; o POST e o DELETE seguem pelo contrato.
 */
export async function lerEntrada(token: string, id: string): Promise<PortalEntradaLeitura> {
  return validado(await chamar('GET', `/empresas/${idEmpresa(id)}/entrada`, { token }), PortalEntradaLeitura);
}

/** Cria ou troca a chave do conector. */
export async function criarCredencialEntrada(token: string, id: string, corpo: CriarCredencialEntrada): Promise<CredencialEntradaCriada> {
  return validado(await chamar('POST', rota(CAMINHOS_ENTRADA_PLATAFORMA.credencial, id), { token, corpo }), CredencialEntradaCriada);
}

/** `DELETE ...?conector_id=`: 200 `CredencialEntradaRevogada` (E3); a tela não usa o corpo e relê a leitura. */
export async function revogarCredencialEntrada(token: string, id: string, conectorId: string): Promise<void> {
  const r = await chamar('DELETE', `${rota(CAMINHOS_ENTRADA_PLATAFORMA.credencial, id)}?conector_id=${encodeURIComponent(conectorId)}`, { token });
  if (!r.ok) return recusar(r);
}

/** Modelo da rota (T-0161; o SDK ainda não a nomeia): dois parâmetros, o `:id` da empresa e o `:lote` (UUID). */
const CAMINHO_LOTE_ERROS_ENTRADA = '/empresas/:id/entrada/lotes/:lote/erros';

/** "Ver erros" de um lote da entrada (T-0161): `GET .../entrada/lotes/:lote/erros`; o registro já vem mascarado da API. O lote só entra no caminho como UUID. */
export async function lerErrosLoteEntrada(token: string, id: string, lote: string): Promise<ErrosLoteEntradaPlataforma> {
  if (!PADRAO_UUID.test(lote)) throw new ErroPlataforma(400, 'VALIDACAO');
  return validado(await chamar('GET', rota(CAMINHO_LOTE_ERROS_ENTRADA, id).replace(':lote', lote), { token }), ErrosLoteEntradaPlataforma);
}

/** `PUT .../entrada/credencial/nome` (T-0166): renomeia a integração; sem credencial ativa do conector, 404. */
export async function renomearCredencialEntrada(token: string, id: string, corpo: RenomearCredencialEntrada): Promise<CredencialEntradaRenomeada> {
  return validado(await chamar('PUT', rota(CAMINHOS_ENTRADA_PLATAFORMA.nome, id), { token, corpo }), CredencialEntradaRenomeada);
}

/** `GET .../entrada/entidades?conector_id=` (T-0166): a janela Entidades da entrada, uma linha por entidade. */
export async function lerEntidadesEntrada(token: string, id: string, conectorId: string): Promise<EntidadesEntradaPlataforma> {
  return validado(await chamar('GET', `${rota(CAMINHOS_ENTRADA_PLATAFORMA.entidades, id)}?conector_id=${encodeURIComponent(conectorId)}`, { token }), EntidadesEntradaPlataforma);
}

/** `GET .../entrada/entidades/:entidade/log?conector_id=` (T-0166): os 20 lotes mais novos da entidade, só contagens. */
export async function lerLogEntrada(token: string, id: string, conectorId: string, entidade: string): Promise<LogEntradaPlataforma> {
  const e = EntidadeEntrada.safeParse(entidade);
  if (!e.success) throw new ErroPlataforma(400, 'VALIDACAO');
  return validado(await chamar('GET', `${rota(CAMINHOS_ENTRADA_PLATAFORMA.log, id).replace(':entidade', e.data)}?conector_id=${encodeURIComponent(conectorId)}`, { token }), LogEntradaPlataforma);
}
