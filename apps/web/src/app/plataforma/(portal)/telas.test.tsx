import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EmpresaPlataforma } from '@macuxierp/platform-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/plataforma', useRouter: () => ({ push: vi.fn() }), redirect: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { acumularPagina } from '@macuxierp/ui/paginacao';
import { lugarDaEmpresa, textoCriadaEm } from '@/lib/config/empresa';
import { FormularioEmpresa } from './empresas/nova/formulario';
import { ListaEmpresas } from './lista-empresas';
import { AcessoIndisponivel } from './acesso-indisponivel';
import { FichaReceita } from './empresas/[id]/ficha-receita';
import { PainelEmpresa } from './empresas/[id]/painel';

const base = { tem_fdv: false, fuso: 'America/Manaus', created_at: '2026-11-23T12:00:00.000Z', updated_at: '2026-11-23T12:00:00.000Z' };
const lic = (...a: string[]) => ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv'].map((modulo) => ({ modulo, ativo: modulo === 'core' || a.includes(modulo), valido_ate: null })) as EmpresaPlataforma['modulos'];
const acme: EmpresaPlataforma = { ...base, codigo: 'AM2808', id: '11111111-1111-4111-8111-111111111111', slug: 'acme', nome: 'Acme Ltda', situacao: 'ativo', modulos: lic('cadastros', 'fiscal'), primeiro_admin: { id: '22222222-2222-4222-8222-222222222222', ativo: true, bloqueado: false } };
const beta: EmpresaPlataforma = { ...acme, codigo: null, id: '33333333-3333-4333-8333-333333333333', slug: 'beta', nome: 'Beta SA', situacao: 'suspenso', modulos: lic(), primeiro_admin: null };
const chaves = { situacao: 'k3' };

describe('lista de empresas', () => {
  const h = renderToStaticMarkup(<ListaEmpresas empresas={[acme, beta]} vazio="Nenhuma empresa ainda. Crie a primeira." />);
  it('colunas da lista de empresas sem Macuxi FDV (T-0170: Empresa, Código, CNPJ, Situação, Módulos, Criada em, Ações), linha com rótulo "Abrir empresa <código>"', () => {
    expect([...h.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1])).toEqual(['Empresa', 'Código', 'CNPJ', 'Situação', 'Módulos', 'Criada em', 'Ações']);
    expect(h).toContain('AM2808'); expect(h).not.toContain('class="codigo"'); // o código é texto; o link é o nome
    expect(h).toContain('Abrir empresa AM2808');
    expect(h).toMatch(/<a [^>]*href="\/plataforma\?editar=11111111-1111-4111-8111-111111111111"[^>]*>Acme Ltda<\/a>/);
    expect(h).toContain('tabela-rolavel com-sinal-rolagem');
    expect(h).not.toContain('>acme<');
    expect(readFileSync(join(__dirname, '../../globals.css'), 'utf8')).toMatch(/\.tabela-rolavel\.com-sinal-rolagem \{[^}]*local/);
    expect(h).toContain('Abrir empresa BETA');
  });
  it('situação em texto (não só cor) e módulos ligados sem o core', () => {
    expect(h).toContain('Ativo');
    expect(h).toContain('Suspenso');
    expect(h).toContain('Cadastros · Fiscal'); // separados por " · ", como a 124 A
    expect(h).toContain('title="Cadastros · Fiscal"');
    expect(h).toContain('aria-label="Cadastros · Fiscal"');
    expect(h).toContain('>2 módulos<');
    expect(renderToStaticMarkup(<ListaEmpresas empresas={[{ ...acme, modulos: lic('fiscal') }]} vazio="" />)).toContain('>1 módulo<');
    expect(h).toMatch(/<td[^>]*><span>0 módulos<\/span><\/td>/);
    expect(readFileSync(join(__dirname, '../../globals.css'), 'utf8')).toMatch(/@media \(max-width: 480px\) \{ \.modulos-lista \{ display: none; \} \.modulos-resumo \{ display: inline; \} \}/);
    expect(h).not.toContain('referencia');
  });
  it('124 A e RD-2360 a RD-2363: um título só com a contagem, a busca única na mesma linha, sem botão, e "+ Novo" (sem nome acessível próprio) abaixo da tabela', () => {
    expect(h.match(/<h1>/g)).toHaveLength(1);
    expect(h).toContain('<h1>Empresas <span class="contagem">· 2</span></h1>');
    expect(h.indexOf('class="busca-lista"')).toBeLessThan(h.indexOf('<table'));
    expect(h.match(/type="search"/g)).toHaveLength(1);
    expect(h).toContain('placeholder="Buscar por código ou nome"');
    expect(h).not.toMatch(/>Buscar<\/button>|Nova empresa|Buscar por código</);
    expect(h.indexOf('>+ Novo</a>')).toBeGreaterThan(h.indexOf('</table>'));
    expect(h).toMatch(/class="barra-acoes barra-rodape-lista"><a class="mx-botao" href="\/plataforma\?novo=1">\+ Novo<\/a><button[^>]*data-botao-atualizar=""[^>]*>Atualizar<\/button><\/div>/);
    const css = readFileSync(join(__dirname, '../../globals.css'), 'utf8');
    expect(css).toContain('.titulo-lista h1 { grid-column: span 8;');
    expect(css).toContain('.titulo-lista .busca-lista { grid-column: span 4;');
  });
  it('vazio mostra o texto da spec', () => {
    expect(renderToStaticMarkup(<ListaEmpresas empresas={[]} vazio="Nenhuma empresa com esse código. Limpe a busca." />)).toContain('Nenhuma empresa com esse código. Limpe a busca.');
  });
});

describe('portal na casca única (T-0159 + Fase ERP-1C)', () => {
  const casca = readFileSync(join(__dirname, '../../(shell)/casca.tsx'), 'utf8');
  const layout = readFileSync(join(__dirname, 'layout.tsx'), 'utf8');
  it('o layout do portal compõe a casca única do BKO e mantém a guarda; NavConfig, TopoPlataforma e CascaSoPlataforma saíram', () => {
    expect(layout).toMatch(/<Casca\s+plataforma=/);
    expect(layout).toMatch(/tokenConfig[\s\S]*euPlataforma/);
    expect(layout).not.toMatch(/NavConfig|TopoPlataforma/);
    expect(casca).not.toContain('CascaSoPlataforma');
  });
  it('o selo "Plataforma" só aparece com sessão de plataforma (sem trocar a cor do cabeçalho)', () => {
    expect(casca).toContain('{dadosPlataforma && <SeloPlataforma />}');
    expect(casca).not.toContain('topo-plataforma');
  });
});

describe('empresa: ficha e situação (Fase ERP-1D: sem duplicar Usuários nem Licenças)', () => {
  it('módulos, plano e usuários não duplicam na ficha cadastral (moram em Empresa › Licenças e Acesso › Usuários)', () => {
    const h = renderToStaticMarkup(<PainelEmpresa empresa={beta} chaves={chaves} />);
    expect(beta.modulos.some((m) => m.modulo === 'core')).toBe(true); // a API devolve o core
    expect(h).not.toContain('id="h-modulos"');
    expect(h).not.toContain('id="h-plano"');
    expect(h).not.toContain('id="h-usuarios"');
    expect(h).toContain('id="h-ficha"');
  });

  it('Config v4 + ERP-1D: o Suspender empresa fica no rodapé fixo da página, em vermelho, sem BlocoUsuarios duplicado', () => {
    const h = renderToStaticMarkup(<PainelEmpresa empresa={acme} chaves={chaves} />);
    expect(h).not.toContain('1º administrador');
    expect(h).not.toContain('Criar administrador');
    expect(h).not.toContain('Entrar como');
    expect(h).not.toContain('id="h-usuarios"');
    const rodape = h.slice(h.indexOf('class="rodape-pagina"'));
    expect(rodape).toMatch(/class="mx-botao-destrutivo rodape-suspender"[^>]*>Suspender empresa</);
    expect(h).not.toContain('id="h-situacao"'); // RD-2368: sem o bloco Situação
    expect(h.indexOf('id="h-ficha"')).toBeLessThan(h.indexOf('class="rodape-pagina"'));
    expect(renderToStaticMarkup(<PainelEmpresa empresa={beta} chaves={chaves} />)).toContain('>Reativar empresa<');
  });
  it('nenhum diálogo aberto de saída; cada ação destrutiva usa o DialogoMotivo da spec', () => {
    expect(renderToStaticMarkup(<PainelEmpresa empresa={acme} chaves={chaves} />)).not.toContain('role="dialog"');
    const fonte = readFileSync(join(__dirname, 'empresas/[id]/painel.tsx'), 'utf8');
    for (const t of ["'Manter ativa'", 'Não escreva dado pessoal no motivo', 'Os usuários da empresa deixam de entrar']) {
      expect(fonte).toContain(t);
    }
    expect(fonte).not.toMatch(/localStorage|sessionStorage|console\./);
  });
});

describe('empresa: Ficha com o CNPJ (Simulação Enxuta v4)', () => {
  const completa = { ...acme, razao_social: 'Acme Comércio Ltda', cnpj: '12345678000195', cidade: 'Manaus', uf: 'AM', primeiro_admin: acme.primeiro_admin };
  it('empresa completa: a Ficha (sem cartão dentro de cartão) traz a razão social, o CNPJ formatado e o município; sem cartão "Dados da empresa"', () => {
    const h = renderToStaticMarkup(<PainelEmpresa empresa={completa} chaves={chaves} cnpj={{ permitida: true }} />);
    expect(h).not.toContain('Dados da empresa');
    expect(h).toContain('class="ficha-editavel"');
    expect(h).not.toContain('class="bloco bloco-largo ficha-editavel"');
    expect(h).toContain('value="Acme Comércio Ltda"');
    expect(h).toContain('12.345.678/0001-95');
    expect(h).not.toContain('class="barra-acoes rodape-cartao"'); // no SSR com portal pendente não vaza barra para dentro de h-ficha
    expect(h).toContain('>Manaus</p>');
    expect(h).not.toContain('Manaus/AM');
  });
  it('a ficha da empresa começa em leitura, com Editar e Suspender empresa no rodapé', () => {
    const textos = (t: string) => [...t.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
    // Isolada (sem rodapeAlvo), FichaReceita renderiza a barra no rodapé do cartão com os 4 botões na ordem oficial
    const fichaHtml = renderToStaticMarkup(
      <FichaReceita
        empresaId={completa.id}
        ficha={null}
        razaoEmpresa={completa.razao_social}
        fuso={completa.fuso}
        editavel
        acaoCnpj={<button type="button">Trocar CNPJ</button>}
      />,
    );
    const barra = fichaHtml.slice(fichaHtml.indexOf('class="barra-acoes rodape-cartao"'));
    expect(textos(barra.slice(0, barra.indexOf('</div>')))).toEqual(['Salvar', 'Atualizar pela Receita', 'Descartar', 'Trocar CNPJ']);
    const campos = fichaHtml.slice(fichaHtml.indexOf('id="h-ficha"'), fichaHtml.indexOf('class="barra-acoes rodape-cartao"'));
    expect(campos).not.toMatch(/>(Trocar CNPJ|Atualizar pela Receita)<\/button>/);
    const h = renderToStaticMarkup(<PainelEmpresa empresa={completa} chaves={chaves} cnpj={{ permitida: true }} />);
    expect(textos(h.slice(h.indexOf('class="rodape-pagina"')))).toEqual(['Editar', 'Suspender empresa']);
    expect(h).toMatch(/id="ficha-razao_social"[^>]*disabled/);
    expect(h).not.toContain('>Salvar</button>');
    const encerrada = renderToStaticMarkup(<PainelEmpresa empresa={{ ...completa, situacao: 'encerrado' }} chaves={chaves} />);
    expect(encerrada).not.toContain('>Editar</button>');
    const css = readFileSync(join(__dirname, '../../globals.css'), 'utf8');
    expect(css).toContain('.rodape-pagina .rodape-suspender { margin-left: auto; }');
  });
  it('CNPJ bloqueado (RN-CORE-16): sem o botão e com o motivo que a API devolveu; sem a leitura, fica fechado', () => {
    const msg = 'O CNPJ não pode ser trocado: a empresa já tem NF-e autorizada em produção';
    const h = renderToStaticMarkup(<PainelEmpresa empresa={completa} chaves={chaves} cnpj={{ permitida: false, motivo: 'nfe_autorizada_producao', mensagem: msg }} />);
    expect(h).not.toContain('Trocar CNPJ');
    expect(h).toContain(`${msg}.`);
    const sem = renderToStaticMarkup(<PainelEmpresa empresa={completa} chaves={chaves} />);
    expect(sem).not.toContain('Trocar CNPJ');
    expect(sem).toContain('Não foi possível verificar as notas agora; tente de novo.');
  });
  it('sem CNPJ: "—" e nenhuma troca; sem máscara, sem o "Mostrar" do e-mail', () => {
    const h = renderToStaticMarkup(<PainelEmpresa empresa={acme} chaves={chaves} />);
    expect(h).toContain('<p class="valor-cnpj" aria-labelledby="rotulo-cnpj">—</p>');
    expect(h).not.toContain('Trocar CNPJ');
    expect(h).not.toContain('Mostrar');
  });
  it('Cidade/UF: o cadastro manda; sem ele, a ficha da Receita (nome do município ou só a UF); criada em, no fuso', () => {
    const semLugar = { cidade: null, uf: null };
    const f = { municipio_ibge: '1302603', uf: 'AM' };
    expect(lugarDaEmpresa(semLugar, f)).toBe('AM');
    expect(lugarDaEmpresa({ ...semLugar, cidade: 'Manaus' }, f)).toBe('Manaus/AM');
    expect(lugarDaEmpresa(semLugar, { uf: null })).toBeNull();
    expect(lugarDaEmpresa(semLugar, { ...f, municipio_nome: 'Manaus' })).toBe('Manaus/AM');
    expect(lugarDaEmpresa({ ...semLugar, cidade: 'Parintins' }, { ...f, municipio_nome: 'Manaus' })).toBe('Parintins/AM');
    expect(textoCriadaEm(acme)).toBe('Criada em 23/11/2026 08:00');
  });
});

describe('CSS do portal: reaproveita .conteudo e .topo (1024 px e tela pequena)', () => {
  const css = readFileSync(join(__dirname, '../../globals.css'), 'utf8');
  const casca = readFileSync(join(__dirname, '../../(shell)/casca.tsx'), 'utf8');
  it('o conteúdo usa .conteudo, que já tem os @media de 801 a 1100 px e de até 800 px', () => {
    expect(casca).toContain('className="conteudo"');
    expect(css).not.toContain('conteudo-plataforma');
    expect(css).toMatch(/@media \(min-width: 801px\) and \(max-width: 1100px\)[^\n]*\.conteudo \{ padding: 24px; \}/);
    expect(css).toMatch(/@media \(max-width: 800px\)[^\n]*\.conteudo \{ padding: 16px; \}/);
  });
  it('o topo é .topo com .topo-plataforma só trocando o fundo grafite e a cor dos links', () => {
    expect(renderToStaticMarkup(<AcessoIndisponivel />)).toContain('class="topo topo-plataforma mx-fundo-escuro"'); // a tela fora da casca
    const regras = css.split('\n').filter((l) => l.startsWith('.topo-plataforma'));
    expect(regras.join('\n')).toMatch(/background: var\(--mx-cor-grafite\)/);
    expect(regras.join('\n')).not.toMatch(/display: flex|padding:/);
  });
});

describe('ajustes de marca e componentes do #309', () => {
  const css = readFileSync(join(__dirname, '../../globals.css'), 'utf8');
  it('CSS: área de proteção da C (24 px), senha em 20 px/600 monoespaçada, títulos de cartão, borda de tabela e foco padrão', () => {
    expect(css).toMatch(/\.cartao-plataforma \.marca-login \{ margin: 0 0 24px; \}/);
    expect(css).toMatch(/\.senha-provisoria \{[^}]*font-size: var\(--mx-tamanho-grande\);[^}]*font-weight: 600/);
    expect(css).toMatch(/\.codigo, \.senha-provisoria \{ font-family: var\(--mx-fonte-codigo\)/);
    expect(css).toMatch(/\.frase-confirmar \{[^}]*font-family: var\(--mx-fonte-codigo\);[^}]*font-weight: var\(--mx-peso-rotulo-campo\);[^}]*color: var\(--mx-cor-grafite\);[^}]*background: var\(--mx-cor-nevoa\);[^}]*border: 1px solid var\(--mx-cor-borda-tabela\);[^}]*box-decoration-break: clone/);
    expect(css).not.toMatch(/\.frase-confirmar \{[^}]*nowrap/);
    expect(css).toMatch(/\.segredo \{[^}]*font-family: var\(--mx-fonte-codigo\)/);
    expect(css).not.toContain('ui-monospace, monospace');
    expect(readFileSync(join(__dirname, '../../../components/frase-confirmacao.tsx'), 'utf8')).toContain('className="frase-confirmar"');
    expect(css).toMatch(/\.bloco h2 \{ font-size: var\(--mx-tamanho-titulo-cartao\)/);
    expect(css).not.toContain('.painel-senha'); // o painel da senha do 1º administrador saiu na Config v4
    expect(css).not.toMatch(/outline:\s*none/);
  });
  it('Desligar módulo usa DialogoMotivo semTexto (sem Observação)', () => {
    const licencasFonte = readFileSync(join(__dirname, '../../../components/licencas/tela-licencas.tsx'), 'utf8');
    expect(licencasFonte.match(/semTexto/g)).toHaveLength(1);
    expect(licencasFonte).not.toContain('rotuloTexto="Observação"');
  });
  it('lista de empresas: "Carregar mais" só com próximo cursor, sem link ?cursor=', () => {
    const com = renderToStaticMarkup(<ListaEmpresas empresas={[acme]} vazio="" proximo="33333333-3333-4333-8333-333333333333" />);
    expect(com).toContain('Carregar mais');
    expect(com).not.toContain('cursor=');
    expect(renderToStaticMarkup(<ListaEmpresas empresas={[acme]} vazio="" />)).not.toContain('Carregar mais');
    expect(readFileSync(join(__dirname, 'page.tsx'), 'utf8')).not.toContain('cursor=');
  });
  it('a página nova acumula sem duplicar', () => {
    const r = acumularPagina([acme], [{ ...acme, nome: 'Acme 2' }, beta], (e) => e.id);
    expect(r.map((e) => e.slug)).toEqual(['acme', 'beta']);
    expect(r[0]?.nome).toBe('Acme 2');
  });
});

describe('formulário Criar empresa', () => {
  const h = renderToStaticMarkup(<FormularioEmpresa chaveInicial="k" />);
  it('T-0240: 3 etapas sem campo manual Código do FDV, com CNPJ, Receita, CEP e Subdomínio', () => {
    expect(h).not.toContain('Código do FDV');
    expect(h).not.toContain('name="codigo"');
    expect(h).toContain('Consultar Receita');
    expect(h).toContain('Buscar CEP');
    expect(h).toContain('.macuxifdv.com.br');
    expect(h).toContain('Dados e Endereço');
    expect(h).toContain('Plano e Licenças');
    expect(h).toContain('Administrador');
  });
  it('o form nunca é GET, nem antes da hidratação (nada de dado na URL)', () => {
    expect(h).toMatch(/<form [^>]*method="post"/);
    expect(h).not.toMatch(/method="get"/i);
  });
});
