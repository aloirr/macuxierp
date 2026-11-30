/**
 * Parâmetros por seção, gravados pelo módulo dono (ADR 0026; desenho T-0152, seção 3.1).
 *
 * `definirParametros({ secao, esquema, acao, ler, gravar })` devolve as duas rotas do módulo, montadas pela API em
 * `/v1/<módulo>/parametros/<seção>` com a checagem de sempre (RN-CORE-02: perfil, tenant e licença do módulo da `acao`;
 * sem licença, 403 `MODULO_INATIVO`):
 * - `GET`: `{ valores, padroes }`; a chave sem valor gravado cai no `.default()` do contrato (N8 a: o padrão é o
 *   comportamento de hoje) e entra em `padroes`.
 * - `PUT`: corpo `esquema.partial().strict()` (só os campos alterados; campo de outro dono é 400). Grava e audita
 *   `<módulo>.parametro.alterado` só com os campos que mudaram; o PUT idêntico não grava nem audita.
 * O módulo guarda onde quiser no próprio schema (`ler` e `gravar`); a regra de negócio fica no `domain` dele e entra
 * pelo `validar` (422 com o código da RN). Sem evento: quem consome lê na hora do uso.
 */
import { z } from 'zod';
import { moduloDaAcao, type Acao } from './permissoes';
import { definirRota, PluginInvalido, type ContextoRota, type RotaModulo } from './rotas';

type Esquema = z.ZodObject<z.ZodRawShape>;
type Valores<S extends Esquema> = z.output<S>;

/** `{ valores, padroes }` do GET e do PUT. `padroes`: campos sem valor gravado, na ordem do contrato. */
export interface ParametrosDaSecao<V> {
  valores: V;
  padroes: string[];
}

export interface DefinicaoParametros<S extends Esquema> {
  /** Seção da tela, em minúsculas com hífen (`vendas-e-pedido`): vira `/parametros/<seção>`. */
  secao: string;
  /** Contrato da seção (`modules/<m>/contracts`): `z.object` com `.default()` em todo campo. */
  esquema: S;
  /** `<módulo>.parametro.gerir` do módulo dono (administrador). */
  acao: Acao;
  /** Valores gravados da seção, por campo; o campo ausente (ou `undefined`) é o padrão. */
  ler(c: ContextoRota): Promise<Readonly<Record<string, unknown>>>;
  /** Regra de negócio do dono (`domain`), antes de gravar: lança `erros.regra(...)` (422 RN). */
  validar?(c: ContextoRota, novos: Valores<S>, mudados: Partial<Valores<S>>): Promise<void>;
  /** Grava só os campos que mudaram (`mudados`); `novos` é a seção inteira depois da gravação. */
  gravar(c: ContextoRota, mudados: Partial<Valores<S>>, novos: Valores<S>): Promise<void>;
}

const SECAO = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const SUFIXO_ACAO = '.parametro.gerir';

/** Valores da seção com o padrão do contrato onde não há valor gravado. Valor gravado fora do contrato lança (ZodError). */
export function valoresComPadrao<S extends Esquema>(esquema: S, gravados: Readonly<Record<string, unknown>>): ParametrosDaSecao<Valores<S>> {
  const valores: Record<string, unknown> = {};
  const padroes: string[] = [];
  for (const [campo, tipo] of Object.entries(esquema.shape)) {
    const gravado = Object.hasOwn(gravados, campo) ? gravados[campo] : undefined;
    if (gravado === undefined) padroes.push(campo);
    valores[campo] = tipo.parse(gravado);
  }
  return { valores: valores as Valores<S>, padroes };
}

/** JSON com as chaves em ordem: a comparação não depende da ordem das chaves do objeto. */
function canonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonico((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'undefined';
}

/** Só os campos do `pedido` cujo valor difere do atual: `antes` e `depois` da auditoria (e o que se grava). */
export function camposAlterados(
  atuais: Readonly<Record<string, unknown>>,
  pedido: Readonly<Record<string, unknown>>,
): { antes: Record<string, unknown>; depois: Record<string, unknown> } {
  const antes: Record<string, unknown> = {};
  const depois: Record<string, unknown> = {};
  for (const [campo, valor] of Object.entries(pedido)) {
    if (valor === undefined || canonico(atuais[campo]) === canonico(valor)) continue;
    antes[campo] = atuais[campo];
    depois[campo] = valor;
  }
  return { antes, depois };
}

function validarDefinicao(d: DefinicaoParametros<Esquema>): void {
  if (!SECAO.test(d.secao)) throw new PluginInvalido(`parâmetros: seção "${d.secao}" fora do padrão (minúsculas com hífen)`);
  if (!d.acao.endsWith(SUFIXO_ACAO) || d.acao !== `${moduloDaAcao(d.acao)}${SUFIXO_ACAO}`) {
    throw new PluginInvalido(`parâmetros: a ação da seção "${d.secao}" precisa ser <módulo>${SUFIXO_ACAO} (veio "${d.acao}")`);
  }
  const semPadrao = Object.entries(d.esquema.shape).filter(([, t]) => !(t instanceof z.ZodDefault)).map(([c]) => c);
  if (semPadrao.length > 0) throw new PluginInvalido(`parâmetros: campo sem .default() na seção "${d.secao}": ${semPadrao.join(', ')}`);
}

/** As rotas `GET` e `PUT /parametros/<seção>` do módulo dono (ADR 0026). Entram na lista do `definirPlugin` do módulo. */
export function definirParametros<S extends Esquema>(d: DefinicaoParametros<S>): RotaModulo[] {
  validarDefinicao(d as unknown as DefinicaoParametros<Esquema>);
  const caminho = `/parametros/${d.secao}`;
  const auditoria = `${moduloDaAcao(d.acao)}.parametro.alterado`;
  const corpo = d.esquema.partial().strict() as unknown as z.ZodType<Partial<Valores<S>>, z.ZodTypeDef, unknown>;
  const atuais = async (c: ContextoRota) => valoresComPadrao(d.esquema, await d.ler(c));

  const ler = definirRota({ metodo: 'GET', caminho, acao: d.acao, executar: async (c) => ({ corpo: await atuais(c) }) });
  const gravar = definirRota<Partial<Valores<S>>>({
    metodo: 'PUT',
    caminho,
    acao: d.acao,
    corpo,
    executar: async (c, e) => {
      const agora = await atuais(c);
      const { antes, depois } = camposAlterados(agora.valores, e.corpo);
      if (Object.keys(depois).length === 0) return { corpo: agora };
      const mudados = depois as Partial<Valores<S>>;
      const novos = { ...agora.valores, ...mudados } as Valores<S>;
      await d.validar?.(c, novos, mudados);
      await d.gravar(c, mudados, novos);
      await c.auditar({ acao: auditoria, entidade: 'parametro', entidade_id: c.sessao.tenant_id, antes, depois });
      const resposta: ParametrosDaSecao<Valores<S>> = { valores: novos, padroes: agora.padroes.filter((k) => !(k in depois)) };
      return { corpo: resposta };
    },
  });
  return [ler, gravar];
}
