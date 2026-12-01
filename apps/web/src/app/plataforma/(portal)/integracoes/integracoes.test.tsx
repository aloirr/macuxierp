import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LigacoesResposta } from '@macuxierp/integracao-fdv/contracts';
import { ENTIDADES_ENVIO_FDV, IntegracaoFdvPlataforma, MonitorConectorFdv, PortalEntradaLeitura, ResumoCadastrosFdv } from '@macuxierp/platform-sdk';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), redirect: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { linhasEntidadesSaida, SITUACOES_ENTIDADE, type LinhaEntidade } from '@/lib/config/integracao-tela';
import { BlocoEntrada } from './bloco-entrada';
import { BlocoSaida } from './bloco-saida';
import { EditarIntegracao, validarNomeIntegracao } from './editar-integracao';
import { JanelaEntidades } from './janela-entidades';

const ID = '11111111-1111-4111-8111-111111111111';
const FUSO = 'America/Manaus';
const dados = (com = true) =>
  IntegracaoFdvPlataforma.parse({
    empresa_id: ID, modulo_licenciado: true,
    credencial_id: com ? ID : null, conector_id: com ? 'conta-0042' : null, ambiente: com ? 'producao' : null, chave_prefixo: com ? 'abcd1234' : null, criada_em: com ? '2026-11-23T12:00:00.000Z' : null,
    entidades_habilitadas: com ? ['produto', 'cliente'] : [], limite_registros_lote: com ? 500 : null, ultimo_sinal: null,
    cadastros: ENTIDADES_ENVIO_FDV.map((entidade) => ({ entidade, ligada: com && (entidade === 'produto' || entidade === 'cliente'), ultimo_envio_em: null, falha: null, lote_em_voo: false })),
  });
const monitor = MonitorConectorFdv.parse({ identificador: 'conta-0042', situacao: 'em_dia', versao: '1.4.2', ultimo_sinal_em: '2026-12-01T10:57:00.000Z', fila: { lotes: 0, linhas: 0 }, lido_em: '2026-12-01T10:58:00.000Z' });
const ligacoes = LigacoesResposta.parse({ saida: { contato: { conector_id: 'conta-0042', ambiente: 'producao', chave_prefixo: 'abcd1234', situacao: 'em_dia', ultimo_contato_em: '2026-12-01T10:57:00.000Z' }, contadores: { enviados: 1284, aceitos: 1279 }, envios: [], envios_cortados: false } });
const resumo = ResumoCadastrosFdv.parse({ lido_em: '2026-12-01T10:58:00.000Z', cadastros: [{ entidade: 'produto', ultima_carga_em: '2026-12-01T10:58:00.000Z', lotes: 3, registros: 1284, aceitos: 1279, com_erro: 5, enviando: false }] });
const entrada = PortalEntradaLeitura.parse({
  credenciais: [{ conector_id: 'loja-matriz', prefixo: 'AbCd1234', criada_em: '2026-11-20T12:00:00.000Z', revogada_em: null }],
  ultimo_sinal: { conector_id: 'loja-matriz', em: '2026-12-01T10:50:00.000Z', versao_conector: '1.0.0' },
  lotes: [],
});

describe('T-0166: bloco ERP → Macuxi FDV', () => {
  const h = renderToStaticMarkup(<BlocoSaida empresaId={ID} dados={dados()} fuso={FUSO} monitor={monitor} ligacoes={ligacoes} cadastros={resumo} operar />);
  it('ficha com Código, Ambiente, Ligado a, Último contato, Enviados, Aceitos e a chave só mascarada', () => {
    for (const t of ['conta-0042', 'Macuxi FDV', 'Enviados', 'Aceitos', '1.279', 'Começa com abcd1234']) expect(h).toContain(t);
    expect(h).not.toMatch(/Copiar|Ver chave/);
  });
  it('uma barra no rodapé do bloco: Entidades (principal), Testar conexão, Trocar chave; o Revogar do FDV fica para o lote (b)', () => {
    expect(h.match(/class="barra-acoes barra-bloco"/g)).toHaveLength(1);
    expect(h).toMatch(/barra-bloco"><button[^>]*class="mx-botao"[^>]*>Entidades<\/button><button[^>]*>Testar conexão<\/button><button[^>]*>Trocar chave<\/button><\/div>/);
    expect(h).not.toContain('Revogar');
  });
  it('Analista: sem Trocar chave; mantém Entidades e Testar conexão (IN3)', () => {
    const a = renderToStaticMarkup(<BlocoSaida empresaId={ID} dados={dados()} fuso={FUSO} monitor={monitor} ligacoes={ligacoes} cadastros={resumo} operar={false} />);
    expect(a).toContain('Entidades');
    expect(a).toContain('Testar conexão');
    expect(a).not.toContain('Trocar chave');
  });
  it('sem Nome e sem editar: sem Editar, sem campo Nome; com os dois: mostra', () => {
    expect(h).not.toMatch(/>Editar</);
    expect(h).not.toContain('<dt>Nome</dt>');
    const c = renderToStaticMarkup(<BlocoSaida empresaId={ID} dados={dados()} fuso={FUSO} monitor={monitor} operar nome="Conta matriz" editar={async () => ({ ok: true })} />);
    expect(c).toContain('<dt>Nome</dt><dd>Conta matriz</dd>');
    expect(c).toMatch(/>Editar</);
  });
  it('sem chave salva: o formulário de sempre', () => {
    const s = renderToStaticMarkup(<BlocoSaida empresaId={ID} dados={dados(false)} fuso={FUSO} operar />);
    expect(s).toContain('Salvar chave');
    expect(s).not.toContain('Entidades');
  });
});

describe('T-0166: bloco Sistema do cliente → ERP', () => {
  const cargas = null;
  it('só existe com chave de entrada; com ela, Entidades, Testar conexão, Trocar chave e Revogar à direita', () => {
    expect(renderToStaticMarkup(<BlocoEntrada empresaId={ID} entrada={null} cargas={null} fuso={FUSO} operar />)).toBe('');
    const h = renderToStaticMarkup(<BlocoEntrada empresaId={ID} entrada={entrada} cargas={cargas} fuso={FUSO} operar />);
    expect(h).toContain('loja-matriz');
    expect(h).toContain('Começa com AbCd1234');
    expect(h).toMatch(/barra-bloco"><button[^>]*>Entidades<\/button><button[^>]*>Testar conexão<\/button><button[^>]*>Trocar chave<\/button><button[^>]*botao-direita[^>]*>Revogar chave<\/button><\/div>/);
    expect(h).not.toContain('Enviados');
  });
});

describe('T-0166: janela Entidades', () => {
  const linhas: LinhaEntidade[] = linhasEntidadesSaida(
    [
      { entidade: 'produto', rotulo: 'Produtos', ligada: true, ultimoEnvio: '', falha: null, proximaTentativa: null, pausada: false, loteEmVoo: false, ultimaCarga: '', situacao: { texto: '', tom: 'neutro' }, linhas: '1.279 de 1.284', comErro: '' },
      { entidade: 'preco', rotulo: 'Tabelas de preço', ligada: true, ultimoEnvio: '', falha: { motivo: 'Pausado: chave trocada.', acao: '' }, proximaTentativa: null, pausada: true, loteEmVoo: false, ultimaCarga: '', situacao: { texto: '', tom: 'neutro' }, linhas: '—', comErro: '' },
      { entidade: 'estoque', rotulo: 'Estoque', ligada: true, ultimoEnvio: '', falha: null, proximaTentativa: null, pausada: false, loteEmVoo: true, ultimaCarga: '', situacao: { texto: '', tom: 'neutro' }, linhas: '—', comErro: '' },
    ] as never,
    { cadastros: [{ entidade: 'produto', ultima_carga_em: '2026-12-01T10:58:00.000Z', lotes: 3, com_erro: 12 }, { entidade: 'preco', ultima_carga_em: '2026-12-01T10:00:00.000Z', lotes: 1, com_erro: 0 }] },
    FUSO,
  );
  const h = renderToStaticMarkup(<JanelaEntidades titulo="Entidades · ERP → Macuxi FDV" linhas={linhas} fuso={FUSO} operar aoAcionar={() => undefined} aoFechar={() => undefined} />);
  it('colunas: Entidade, Situação, Última carga, Lotes, Registros, Com erro, Ações', () => {
    const cab = [...h.matchAll(/<th [^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(cab).toEqual(['Entidade', 'Situação', 'Última carga', 'Lotes', 'Registros', 'Com erro', 'Ações']);
  });
  it('selos: Com erro (12), Envio parado (com o motivo sob o nome) e Enviando… como selo', () => {
    expect(h).toContain('Com erro');
    expect(h).toContain('Envio parado');
    expect(h).toContain('Enviando…');
    expect(h.match(/Pausado: chave trocada\./g)).toHaveLength(1);
    expect(h).not.toMatch(/\d+ lotes?\b/);
  });
  it('rodapé: Fechar, ↻ Atualizar e "Atualizado às hh:mm", numa barra só', () => {
    expect(h).toMatch(/barra-acoes"><button[^>]*>Fechar<\/button><button[^>]*>↻ Atualizar<\/button><span[^>]*data-testid="atualizado-as"[^>]*>Atualizado às \d{2}:\d{2}<\/span><\/div>/);
  });
  it('só há "Com erro" onde a coluna é maior que zero', () => {
    expect(linhas.filter((l) => l.situacao === SITUACOES_ENTIDADE.comErro).map((l) => l.id)).toEqual(['produto']);
  });
});

describe('T-0166: Editar integração', () => {
  it('Código só leitura (texto), Nome editável; Salvar e Cancelar juntos', () => {
    const h = renderToStaticMarkup(<EditarIntegracao codigo="loja-matriz" nome="Loja Matriz" salvar={async () => ({ ok: true })} aoFechar={() => undefined} />);
    expect(h).toContain('loja-matriz');
    expect(h).not.toMatch(/<input[^>]*value="loja-matriz"/);
    expect(h).toMatch(/<input[^>]*name="nome"[^>]*value="Loja Matriz"|<input[^>]*value="Loja Matriz"[^>]*name="nome"/);
    expect(h).toMatch(/>Salvar<\/button><button[^>]*>Cancelar<\/button>/);
  });
  it('valida o nome', () => {
    expect(validarNomeIntegracao('  ')).toMatchObject({ ok: false });
    expect(validarNomeIntegracao(' Loja ')).toEqual({ ok: true, valor: 'Loja' });
    expect(validarNomeIntegracao('x'.repeat(81))).toMatchObject({ ok: false });
  });
});
