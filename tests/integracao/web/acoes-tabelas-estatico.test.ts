/**
 * T-0159 A2 (v0.3.40), estático e rápido (roda no CI do PR): "Todas as tabelas que tem ações a serem feitas precisam ter o
 * botão ações." (Alexandre, 30/11/2026 ~20h10, Manaus, literal). Varre `apps/web/src` e `modules/<m>/web` e falha se uma
 * célula de tabela (`<td>`, `role="cell"` ou `celula:` de coluna) tiver botão ou link de ação fora do `MenuAcoes`/
 * `AcoesDetalhe`. O link do registro (texto só com dado da linha) não conta. A heurística está em
 * `acoes-tabelas-varredura.ts`; o mesmo critério na tela, no Chromium, fica no e2e `tests/e2e/menu-acoes.mjs`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { celulas, celulasComAcaoSolta, corposDeComponentes, soDadoDaLinha } from './acoes-tabelas-varredura';

const RAIZ = join(__dirname, '../../..');

function fontes(dir: string): string[] {
  const r: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const c = join(dir, e.name);
    if (e.isDirectory()) r.push(...fontes(c));
    else if (/\.(tsx|jsx)$/.test(e.name) && !/\.test\.|\.spec\./.test(e.name)) r.push(c);
  }
  return r;
}

const MODULOS = readdirSync(join(RAIZ, 'modules'), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => join(RAIZ, 'modules', d.name, 'web'))
  .filter((d) => existsSync(d));
const TELAS = [join(RAIZ, 'apps/web/src'), ...MODULOS].flatMap(fontes).map((f) => ({ arquivo: relative(RAIZ, f), texto: readFileSync(f, 'utf8') }));

/** Corpos dos componentes próprios de todas as telas (a célula com `<BotaoLog>` olha o que ele desenha). */
const COMPONENTES = new Map(TELAS.flatMap((t) => [...corposDeComponentes(t.texto)]));

/**
 * Exceções nominais (arquivo + rótulo do elemento, como sai no achado), cada uma com o motivo e a decisão que a aprovou.
 * Hoje nenhuma: os 5 casos da v0.3.39 (Editar solto na Carteira; "Log" e "Corrigir" da Integração FDV; "Remover" da
 * grade de itens do pedido; "Ver erros" do log de cadastro da Plataforma) vão para o `MenuAcoes` na T-0159 (engenheiro-apps).
 * Entrada nova só com decisão do design-de-marca/designer-ux citada no motivo; a exceção que deixar de casar quebra o teste.
 */
const EXCECOES: ReadonlyArray<{ arquivo: string; rotulo: string; motivo: string }> = [
  {
    arquivo: 'apps/web/src/components/licencas/tela-licencas.tsx',
    rotulo: '−',
    motivo:
      'Stepper inline de quantidade de licenças (− / +) em todas as linhas, aprovado pelo Alexandre na simulação Frente H (05/12/2026) com validação de designer-ux e design-de-marca.',
  },
  {
    arquivo: 'apps/web/src/components/licencas/tela-licencas.tsx',
    rotulo: '+',
    motivo:
      'Stepper inline de quantidade de licenças (− / +) em todas as linhas, aprovado pelo Alexandre na simulação Frente H (05/12/2026) com validação de designer-ux e design-de-marca.',
  },
  {
    arquivo: 'apps/web/src/app/plataforma/(portal)/email/tela-email.tsx',
    rotulo: "{u.caixa_ativa ? 'Inativar extensão' : 'Ativar extensão'}",
    motivo:
      'Ação direta única da linha na aba Contas e caixas de Plataforma › E-mail, especificada literalmente pelo Alexandre na T-0238 (09/12/2026) com validação de designer-ux e design-de-marca.',
  },
  {
    arquivo: 'apps/web/src/app/plataforma/(portal)/email/tela-email.tsx',
    rotulo: "{temId ? 'Revalidar' : 'Provisionar DNS'}",
    motivo:
      'Ação direta única da linha na tabela Subdomínios por empresa em Plataforma › E-mail, especificada literalmente pelo Alexandre na T-0238 (09/12/2026) com validação de designer-ux e design-de-marca.',
  },
];

const ehExcecao = (arquivo: string, rotulo: string) => EXCECOES.some((e) => e.arquivo === arquivo && e.rotulo === rotulo);

function achadosDe(arquivos = TELAS): string[] {
  return arquivos.flatMap(({ arquivo, texto }) =>
    celulasComAcaoSolta(texto, COMPONENTES)
      .filter((a) => !ehExcecao(arquivo, a.rotulo))
      .map((a) => `${arquivo}:${a.linha}: <${a.elemento}> "${a.rotulo}" solto na célula (use o MenuAcoes: principal ou item do "Ações ▾")`),
  );
}

const um = (texto: string) => celulasComAcaoSolta(texto).map((a) => `${a.elemento}:${a.rotulo}`);

describe('T-0159 A2: tabela com ação tem o botão "Ações" (estático)', () => {
  it('lê as telas e acha as células (a varredura não está vazia)', () => {
    expect(TELAS.length).toBeGreaterThan(20);
    expect(TELAS.reduce((n, t) => n + celulas(t.texto).length, 0)).toBeGreaterThan(50);
  });

  it('nenhum botão ou link de ação solto em célula de tabela fora do MenuAcoes/AcoesDetalhe', () => {
    expect(achadosDe()).toEqual([]);
  });

  it('Contas da Plataforma mantém Editar no menu da última coluna, mesmo sendo a única ação (T-0173, #1751)', () => {
    const arquivo = 'apps/web/src/app/plataforma/(portal)/contas/tela-contas.tsx';
    const texto = TELAS.find((t) => t.arquivo === arquivo)?.texto ?? '';
    const ultima = celulas(texto).map(([inicio, fim]) => texto.slice(inicio, fim)).at(-1);
    expect(ultima, arquivo).toMatch(/<MenuAcoes\b[^]*?\bacoes\s*=\s*\{[^]*?\brotulo\s*:\s*['"]Editar['"]/);
    expect(achadosDe([{ arquivo, texto: '<td><button>Editar</button></td>' }])).toHaveLength(1);
  });

  it('cada exceção existe e ainda casa (exceção morta sai da lista)', () => {
    for (const e of EXCECOES) {
      const t = TELAS.find((x) => x.arquivo === e.arquivo);
      expect(t, e.arquivo).toBeDefined();
      expect(celulasComAcaoSolta(t!.texto, COMPONENTES).some((a) => a.rotulo === e.rotulo), `${e.arquivo} "${e.rotulo}"`).toBe(true);
      expect(e.motivo.length).toBeGreaterThan(20);
    }
  });
});

describe('T-0159 A2: regra da varredura (casos dos 5 achados da v0.3.39 e o que é permitido)', () => {
  it('<td> com link "Editar" com cara de botão ao lado do MenuAcoes é achado (Carteira)', () => {
    const t = `<td className="col-acoes"><span>{podeEditar && <Link className="mx-botao-secundario" href={\`/x?editar=\${c.id}\`}>{TEXTOS.editar}</Link>}
      <MenuAcoes rotuloLinha={c.nome} acoes={[{ chave: 'r', rotulo: 'Retirar', aoAcionar: () => setAlvo({ ids: [c.id] }) }]} /></span></td>`;
    expect(um(t)).toEqual(['Link:{TEXTOS.editar}']);
  });

  it('coluna `celula:` com componente próprio: conta o que ele desenha ("Log" da Integração FDV)', () => {
    const celula = `colunas.push({ id: 'log', titulo: 'Log', celula: (l) => <BotaoLog entidade={l.entidade} fuso={fuso} /> });`;
    expect(um(celula)).toHaveLength(1); // Botao... sem o corpo à vista
    const solto = `export function BotaoLog({ entidade }: P) {\n  return <button type="button" className="mx-botao-secundario" onClick={abrir}>Log</button>;\n}\n`;
    expect(um(solto + celula)).toEqual(['BotaoLog:']);
    const comMenu = `export function BotaoLog({ entidade }: P) {\n  const [a, setA] = useState(false);\n  return <><MenuAcoes rotuloLinha={R[entidade]} acoes={[{ chave: 'log', rotulo: 'Visualizar log', aoAcionar: () => setA(true) }]} />{a && <Janela />}</>;\n}\n`;
    expect(um(comMenu + celula)).toEqual([]);
    expect(um(`const Selo = ({ s }: P) => <span className="selo">{s}</span>;\n<td><Selo s={l.s} /></td>`)).toEqual([]);
  });

  it('coluna `celula:` com link de rótulo constante é achado ("Corrigir")', () => {
    const t = `{ id: c.id, titulo: c.titulo, celula: (l) => (l.corrigirHref ? <a href={l.corrigirHref}>{ROTULO_CORRIGIR}</a> : <span className="apoio">—</span>) }`;
    expect(um(t)).toEqual(['a:{ROTULO_CORRIGIR}']);
  });

  it('coluna `celula:` com <button> condicional é achado ("Ver erros")', () => {
    const t = `{ id: 'acoes', titulo: 'Ações', celula: (e) => (ok(e) ? <button type="button" className="link-linha" onClick={() => ver(e)}>Ver erros</button> : null) },`;
    expect(um(t)).toEqual(['button:Ver erros']);
  });

  it('grade com role="cell" e <button> é achado ("Remover" do item do pedido)', () => {
    const t = `<span className="i-1" role="cell"><button type="button" className="link-linha" onClick={() => remover(i.chave)}>Remover</button></span>`;
    expect(um(t)).toEqual(['button:Remover']);
  });

  it('<a> com rótulo literal em <td> é achado, mesmo sem classe de botão', () => {
    expect(um(`<td><a href="/x">Abrir</a></td>`)).toEqual(['a:Abrir']);
  });

  it('permitido: MenuAcoes (com principal e setas no aoAcionar) e AcoesDetalhe com `menu` na célula; sem `menu` é fileira', () => {
    expect(um(`<td className="col-acoes"><MenuAcoes rotuloLinha={e.nome} principal={{ rotulo: 'Editar', aoAcionar: () => router.push(\`/e/\${e.id}\`) }} acoes={[]} /></td>`)).toEqual([]);
    expect(um(`<td><AcoesDetalhe acoes={l.acoes} rota={rota} origem="linha" menu comPrincipal /></td>`)).toEqual([]);
    expect(um(`<td><AcoesDetalhe acoes={l.acoes} rota={rota} compacta /></td>`)).toEqual(['AcoesDetalhe:sem menu']);
    expect(um(`{ id: 'a', titulo: 'Ações', celula: (l) => <MenuAcoes rotuloLinha={l.rotulo} {...menuDaLinha(l)} /> },`)).toEqual([]);
  });

  it('permitido: link do registro com texto só de dado da linha; com cara de botão, não', () => {
    expect(um(`<td><Link href={\`/plataforma/empresas/\${e.id}\`} className="link-nome" onClick={(ev) => ev.stopPropagation()}>{e.nome}</Link></td>`)).toEqual([]);
    expect(um(`{ id: 'n', titulo: 'Nome', celula: (n) => <a href={n.link}>{n.titulo}</a> },`)).toEqual([]);
    expect(um(`<td><Link className="mx-botao-secundario" href={\`/e/\${e.id}\`}>{e.nome}</Link></td>`)).toHaveLength(1);
    expect(soDadoDaLinha(`{c.codigo ?? '—'}`)).toBe(true);
    expect(soDadoDaLinha(`{ROTULO_CORRIGIR}`)).toBe(false);
    expect(soDadoDaLinha(`Editar`)).toBe(false);
  });

  it('fora de célula não conta (barra do rodapé do bloco)', () => {
    expect(um(`<div className="barra"><button type="button" className="mx-botao">Salvar</button></div><td>{c.nome}</td>`)).toEqual([]);
  });
});
