import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LigacoesResposta } from '@macuxierp/integracao-fdv/contracts';
import { ENTIDADES_ENVIO_FDV, IntegracaoFdvPlataforma, MonitorConectorFdv, ResumoCadastrosFdv } from '@macuxierp/platform-sdk';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), redirect: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { ROTULO_DESTINO_FDV } from '@/lib/config/ligacoes';
import { PainelFdv } from './painel-fdv';
import { DialogoTrocarChaveFdv } from './ligacao-saida';

const ID = '11111111-1111-4111-8111-111111111111';
const ENT: readonly string[] = ENTIDADES_ENVIO_FDV;
const dados = (extra: Record<string, unknown> = {}, com = true) =>
  IntegracaoFdvPlataforma.parse({
    empresa_id: ID, modulo_licenciado: true,
    credencial_id: com ? ID : null, conector_id: com ? 'erp-1' : null, ambiente: com ? 'teste' : null, chave_prefixo: com ? 'abcd1234' : null, criada_em: com ? '2026-11-23T12:00:00.000Z' : null,
    entidades_habilitadas: com ? ['produto', 'cliente'] : [], limite_registros_lote: com ? 500 : null, ultimo_sinal: null,
    cadastros: ENT.map((entidade) => ({ entidade, ligada: com && (entidade === 'produto' || entidade === 'cliente'), ultimo_envio_em: null, falha: null, lote_em_voo: false })),
    ...extra,
  });
const monitor = (extra: Record<string, unknown> = {}) =>
  MonitorConectorFdv.parse({ identificador: 'erp-1', situacao: 'em_dia', versao: '1.4.2', ultimo_sinal_em: '2026-11-24T19:59:00.000Z', fila: { lotes: 2, linhas: 340 }, lido_em: '2026-11-24T18:39:00.000Z', ...extra });
const render = (d = dados(), m: MonitorConectorFdv | null = null) => renderToStaticMarkup(<PainelFdv empresaId={ID} dados={d} fuso="America/Manaus" monitor={m} />);

describe('T-0145a: Integração do Macuxi FDV (dois blocos da empresa escolhida)', () => {
  it('"Chave da API e status" no topo e "Cadastros" embaixo, cada um com a sua tabela ou ficha; nada do sistema do cliente', () => {
    const h = render(dados(), monitor());
    expect(h.match(/<section class="bloco ligacao"/g)).toHaveLength(1);
    expect(h.match(/<section class="bloco cadastros-fdv"/g)).toHaveLength(1);
    expect(h).toContain('<h2 id="h-ligacao-saida">Chave da API e status</h2>');
    expect(h).toContain('<h2 id="h-cadastros-fdv">Cadastros</h2>');
    expect(h.indexOf('id="h-ligacao-saida"')).toBeLessThan(h.indexOf('id="h-cadastros-fdv"'));
    expect(h).toMatch(/<caption[^>]*>Cadastros<\/caption>/);
    for (const fora of ['h-ligacao-entrada', 'Cadastros recebidos', 'Cadastros enviados', 'Envios do sistema do cliente ao ERP', 'Envios ao Macuxi FDV', 'h-envios-saida', 'Monitor', 'Conexão com o Macuxi FDV', 'Integração via API', 'form-lote', 'campo-com-botao', 'ERP <span class="seta"']) expect(h).not.toContain(fora);
    const tabela = h.slice(h.indexOf('<table'), h.indexOf('</table>'));
    expect(tabela).not.toMatch(/>(Com erro|Falha|Último envio)</);
    expect(tabela).toContain('>Última carga<');
  });
  it('uma barra por bloco (regra 12): Testar conexão e Trocar chave em cima; Salvar, Atualizar e Zerar pedidos (à direita) embaixo', () => {
    const h = render(dados(), monitor());
    expect(h.match(/class="barra-acoes barra-bloco"/g)).toHaveLength(2);
    expect(h).not.toContain('barra-destino');
    const cima = h.slice(h.indexOf('id="h-ligacao-saida"'), h.indexOf('id="h-cadastros-fdv"'));
    expect(cima).toMatch(/<div class="barra-acoes barra-bloco"><button[^>]*>Testar conexão<\/button><button[^>]*>Trocar chave<\/button><\/div>/);
    expect(cima).not.toMatch(/>(Salvar|Atualizar|Zerar pedidos…)<\/button>/);
    const baixo = h.slice(h.indexOf('id="h-cadastros-fdv"'));
    expect(baixo).toMatch(/<div class="barra-acoes barra-bloco"><button[^>]*>Salvar<\/button><button[^>]*>Atualizar<\/button><span[^>]*data-testid="atualizado-as"[^>]*>[^<]*<\/span><button[^>]*botao-direita[^>]*>Zerar pedidos…<\/button><\/div>/);
    expect(baixo).not.toMatch(/>(Testar conexão|Trocar chave)</);
  });
  it('os nomes dos cadastros são os da carga do cliente (Tabelas de preço, Unidades (opcional)) e Salvar é o botão principal', () => {
    const h = render(dados(), monitor());
    expect(h).toContain('Tabelas de preço');
    expect(h).toContain('Unidades (opcional)');
    expect(h).not.toMatch(/>Preços<|Unidades do produto/);
  });
});

describe('bloco "Chave da API e status" (o Monitor vira a Situação)', () => {
  it('com chave: selo da Situação no título e ficha com Código, Ambiente, Ligado a Macuxi FDV, Último contato e Chave', () => {
    const h = render(dados(), monitor());
    const saida = h.slice(h.indexOf('id="h-ligacao-saida"'));
    for (const dt of ['Último contato', 'Ligado a', 'Código', 'Chave', 'Ambiente']) expect(saida).toContain(`<dt>${dt}</dt>`);
    expect(saida).not.toContain('<dt>Situação</dt>');
    expect(saida).toContain(`<dd>${ROTULO_DESTINO_FDV}</dd>`);
    expect(saida).toContain('>Em dia<'); // o selo com o texto; as regras da ficha ficam em ligacoes.test.ts
    for (const fora of ['Identificador', 'Versão', 'Criada em', 'Último sinal', '1.4.2', 'name="chave"']) expect(saida).not.toContain(fora);
    expect(saida).toContain('>Trocar chave</button>');
    expect(saida).toContain('>Testar conexão</button>');
    expect(saida).not.toContain('role="dialog"');
  });
  it('sem chave: sem ficha, só o formulário Código / Chave / Ambiente e "Salvar chave"; nenhum erro antes de agir', () => {
    const h = render(dados({}, false));
    const saida = h.slice(h.indexOf('id="h-ligacao-saida"'));
    expect(saida).not.toContain('<dl');
    for (const r of ['Código', 'Chave', 'Ambiente']) expect(saida).toContain(`<span>${r}</span>`);
    expect(saida).toMatch(/<input(?=[^>]*name="chave")(?=[^>]*type="password")[^>]*>/);
    expect(saida).not.toMatch(/name="chave"[^>]*value=/);
    expect(saida).toMatch(/>Salvar chave<\/button>/);
    expect(saida).not.toContain('Testar conexão');
    expect(saida).not.toContain('Nenhuma chave salva');
    expect(saida).not.toMatch(/erro-campo|aria-invalid/);
  });
  it('sem a licença do módulo: o aviso no topo desta ligação (não acima das duas) e as escritas desabilitadas', () => {
    const h = render(dados({ modulo_licenciado: false }));
    const aviso = h.indexOf('Integração FDV sem licença nesta empresa. Ligue o módulo na aba Empresa.');
    expect(aviso).toBeGreaterThan(h.indexOf('id="h-ligacao-saida"'));
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>Trocar chave/);
  });
  it('36 A: os retornos de Trocar chave e Testar conexão vêm logo depois da fila de botões', () => {
    const h = render(dados(), monitor());
    const fim = '>Trocar chave</button></div>';
    const fila = h.indexOf(fim);
    expect(fila).toBeGreaterThan(0);
    expect(h.indexOf('data-resultado-acao', fila)).toBe(fila + fim.length + '<div '.length);
  });
});

describe('diálogo "Trocar chave" da força de vendas', () => {
  const dialogo = (campos: Record<string, string> = {}) => renderToStaticMarkup(<DialogoTrocarChaveFdv campos={campos} ambiente="teste" aoConfirmar={() => undefined} aoCancelar={() => undefined} />);
  it('Nova chave e Ambiente (o código fica fixo), aviso fixo e confirmação destrutiva', () => {
    const h = dialogo();
    expect(h).toContain('role="dialog"');
    expect(h).toContain(`Trocar a chave do ${ROTULO_DESTINO_FDV}?`);
    expect(h).toContain('A chave atual deixa de funcionar agora. Quem usa a chave antiga fica sem enviar até receber a nova.');
    expect(h).toContain('<span>Nova chave</span>');
    expect(h).toContain('<span>Ambiente</span>');
    expect(h).not.toContain('name="conector_id"');
    expect(h).toMatch(/data-destrutivo="true"[^>]*>Trocar chave<\/button>/);
    expect(h).toContain('>Cancelar</button>');
    expect(h).not.toMatch(/erro-campo|aria-invalid/);
  });
  it('o erro de campo aparece dentro do diálogo, embaixo do campo, só depois de confirmar', () => {
    const h = dialogo({ chave: 'A chave não confere.' });
    expect(h).toMatch(/<input(?=[^>]*name="chave")(?=[^>]*aria-invalid="true")[^>]*>/);
    expect(h).toMatch(/<\/label><p id="[^"]+" class="erro-campo" role="alert">A chave não confere\.<\/p>/);
  });
});

describe('CSS das ligações (docs/design/integracao-duas-ligacoes)', () => {
  const css = readFileSync(join(__dirname, '../../../../globals.css'), 'utf8');
  it('telas horizontais (R-20261127-110345): 2 colunas, 1 só no celular; seta em texto-secundario; /config na largura toda; rótulo da ficha em destaque', () => {
    expect(css).toMatch(/\.ligacoes \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: 16px; align-items: start; \}/);
    expect(css).toMatch(/@media \(max-width: 767px\) \{ \.ligacoes \{ grid-template-columns: minmax\(0, 1fr\); \} \}/);
    expect(css).not.toMatch(/\.grade-cartoes|\.cartao-campos|\.cartao-largo|\.campo-ficha|\.form-lote|\.campo-com-botao|\.campos-linha|width: 280px|min\(280px/); // regras 11 e 12: tudo na grade de 12 e nas barras
    expect(css).toMatch(/\.ligacao h2 \.seta, \.direcao h2 \.seta \{ color: var\(--mx-cor-texto-secundario\); font-weight: 400; \}/);
    expect(css).not.toMatch(/\.conteudo \{[^}]*max-width/); // T-0121: sem teto no contêiner, o /config e o BKO preenchem a largura
    expect(css).toMatch(/\.ligacao \.ficha dt \{[^}]*color: var\(--mx-cor-rotulo-destaque\); text-transform: uppercase;/);
  });
  it('T-0145a: a tabela Cadastros em 390 sobe a carga e as linhas para sob o nome; o log ocupa a tela; "Ver erros" é link de linha', () => {
    expect(css).toMatch(/@media \(max-width: 640px\) \{\n {2}\.tabela-cadastros-fdv th:nth-child\(2\), \.tabela-cadastros-fdv td:nth-child\(2\), \.tabela-cadastros-fdv th:nth-child\(4\), \.tabela-cadastros-fdv td:nth-child\(4\) \{ display: none; \}/);
    expect(css).toMatch(/\.tabela-cadastros-fdv \.carga-sob-nome \{ display: block;/);
    expect(css).toMatch(/\[role="dialog"\]:has\(\.corpo-log\) \{ padding: 16px !important; width: 100vw !important;[^}]*height: 100dvh !important;/);
    expect(css).toMatch(/^\.link-linha \{[^}]*color: var\(--mx-cor-azul-noite\);/m);
    expect(css).toMatch(/\.cadastros-fdv > h2/);
    expect(css).not.toMatch(/\.tabela-cadastros-fdv[^{]*\{[^}]*(width|height): \d+px/); // regra 11: sem largura nem altura fixa na tela
  });
  it('.so-leitor não tem mais dois sentidos: a camada clicável ganhou nome próprio', () => {
    expect(css.match(/^\.so-leitor\s*\{/gm) ?? []).toHaveLength(1);
    expect(css).toMatch(/^\.sr-only[\s,{]/m);
  });
});

describe('T-0131 (C-6) e T-0145a: contadores, cabeçalho do Contato e Atualizar da Integração com o Macuxi FDV', () => {
  const lida = (extra: Record<string, unknown> = {}) =>
    LigacoesResposta.parse({ saida: { contato: { conector_id: 'erp-9', ambiente: 'producao', chave_prefixo: 'zz99zz99', situacao: 'em_dia', ultimo_contato_em: '2026-11-24T19:59:00.000Z' }, contadores: { enviados: 12345, aceitos: 12000 }, envios: [], envios_cortados: false, ...extra } });
  const cadastros = ResumoCadastrosFdv.parse({
    lido_em: '2026-11-30T18:00:00.000Z',
    cadastros: ENT.map((entidade) => ({ entidade, ultima_carga_em: entidade === 'produto' ? '2026-11-30T17:55:00.000Z' : null, lotes: entidade === 'produto' ? 2 : 0, registros: entidade === 'produto' ? 600 : 0, aceitos: entidade === 'produto' ? 590 : 0, com_erro: 0, enviando: false })),
  });
  const renderLida = (l: LigacoesResposta | null, c: ResumoCadastrosFdv | null = cadastros) => renderToStaticMarkup(<PainelFdv empresaId={ID} dados={dados()} fuso="America/Manaus" monitor={monitor()} ligacoes={l} cadastros={c} />);

  it('um único Atualizar, na barra do bloco Cadastros, com "Atualizado às" ao lado (a barra antiga saiu junto com a tabela de envios)', () => {
    const h = renderLida(lida());
    expect(h.match(/>Atualizar<\/button>/g)).toHaveLength(1);
    expect(h).toMatch(/<button[^>]*>Atualizar<\/button><span class="apoio" data-testid="atualizado-as"[^>]*>Atualizado às 14:39<\/span>/);
    expect(h.indexOf('>Atualizar</button>')).toBeGreaterThan(h.indexOf('id="h-cadastros-fdv"'));
  });
  it('sem Monitor, o "Atualizado às" vem da leitura dos cadastros; sem nenhum dos dois, sem texto', () => {
    const semMonitor = renderToStaticMarkup(<PainelFdv empresaId={ID} dados={dados()} fuso="America/Manaus" monitor={null} cadastros={cadastros} />);
    expect(semMonitor).toContain('Atualizado às 14:00');
    expect(renderToStaticMarkup(<PainelFdv empresaId={ID} dados={dados()} fuso="America/Manaus" />)).not.toContain('atualizado-as');
  });
  it('T-0140 R1 e R3: Registros por lote é campo de 2 colunas e os nomes são os da carga', () => {
    const h = renderLida(lida());
    expect(h).toContain('<span>Registros por lote</span>');
    expect(h).toMatch(/class="campo campo-2"/);
    expect(h).not.toMatch(/>Preços</);
  });
  it('Enviados e Aceitos lado a lado, em número pt-BR, e nenhum "Gravados"', () => {
    const h = renderLida(lida());
    expect(h).toMatch(/<dt>Enviados<\/dt><dd class="numero">12\.345<\/dd>/);
    expect(h).toMatch(/<dt>Aceitos<\/dt><dd class="numero">12\.000<\/dd>/);
    expect(h).not.toContain('Gravados');
  });
  it('o cabeçalho do Contato vem da leitura, em texto (sem caixa de campo)', () => {
    const h = renderLida(lida());
    expect(h).toContain('erp-9');
    expect(h).toContain('Começa com zz99zz99');
    expect(h).not.toMatch(/<input[^>]*value="erp-9"/);
  });
  it('a tabela Cadastros mostra a última carga e as linhas "aceitas de total" vindas da leitura dos cadastros', () => {
    const h = renderLida(lida());
    expect(h).toContain('30/11/2026 13:55 · 2 lotes');
    expect(h).toContain('590 de 600');
  });
  it('a tabela de envios saiu: nem com envios na leitura das ligações, nem com o aviso de cortado', () => {
    const envio = { id: '00000000-0000-4000-8000-000000000001', entidade: 'produto', estado: 'concluido', registros: 101, aceitos: 101, com_erro: 0, enviado_em: '2026-11-21T12:00:00.000Z', concluido_em: '2026-11-21T12:00:05.000Z' };
    const h = renderLida(lida({ envios: [envio], envios_cortados: true }));
    expect(h).not.toContain('Envios ao Macuxi FDV');
    expect(h).not.toContain('Mostrando os');
    expect(h.match(/<table/g)).toHaveLength(1);
  });
  it('sem a leitura das ligações ou dos cadastros, a tela segue (sem contadores; tabela com traços)', () => {
    const sem = renderLida(null, null);
    expect(sem).not.toContain('Enviados</dt>');
    expect(sem).toContain('id="h-cadastros-fdv"');
    expect(sem).toContain('Produtos');
  });
});
