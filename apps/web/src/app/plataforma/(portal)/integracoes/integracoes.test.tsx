import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LigacoesResposta } from '@macuxierp/integracao-fdv/contracts';
import { ENTIDADES_ENVIO_FDV, EntidadesEntradaPlataforma, IntegracaoFdvPlataforma, LogEntradaPlataforma, MonitorConectorFdv, PortalEntradaLeitura, ResumoCadastrosFdv } from '@macuxierp/platform-sdk';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), redirect: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { linhasEntidadesEntrada, linhasEntidadesSaida, type LinhaEntidade } from '@/lib/config/integracao-tela';
import { BlocoEntrada } from './bloco-entrada';
import { BlocoSaida } from './bloco-saida';
import { EditarIntegracao, validarEnvioEdicao, validarNomeIntegracao } from './editar-integracao';
import { CorpoLogEntradaEntidade } from './log-entrada-entidade';
import { FRASE_REVOGAR, RevogarIntegracao } from './revogar-integracao';
import { JanelaEntidades } from './janela-entidades';

const ID = '11111111-1111-4111-8111-111111111111';
const FUSO = 'America/Manaus';
const dados = (com = true, nome: string | null = null) =>
  IntegracaoFdvPlataforma.parse({
    empresa_id: ID, modulo_licenciado: true, ...(com && nome ? { nome } : {}),
    credencial_id: com ? ID : null, conector_id: com ? 'conta-0042' : null, ambiente: com ? 'producao' : null, chave_prefixo: com ? 'abcd1234' : null, criada_em: com ? '2026-11-23T12:00:00.000Z' : null,
    entidades_habilitadas: com ? ['produto', 'cliente'] : [], limite_registros_lote: com ? 500 : null, ultimo_sinal: null,
    cadastros: ENTIDADES_ENVIO_FDV.map((entidade) => ({ entidade, ligada: com && (entidade === 'produto' || entidade === 'cliente'), ultimo_envio_em: null, falha: null, lote_em_voo: false })),
  });
const monitor = MonitorConectorFdv.parse({ identificador: 'conta-0042', situacao: 'em_dia', versao: '1.4.2', ultimo_sinal_em: '2026-12-01T10:57:00.000Z', fila: { lotes: 0, linhas: 0 }, lido_em: '2026-12-01T10:58:00.000Z' });
const ligacoes = LigacoesResposta.parse({ saida: { contato: { conector_id: 'conta-0042', ambiente: 'producao', chave_prefixo: 'abcd1234', situacao: 'em_dia', ultimo_contato_em: '2026-12-01T10:57:00.000Z' }, contadores: { enviados: 1284, aceitos: 1279 }, envios: [], envios_cortados: false } });
const resumo = ResumoCadastrosFdv.parse({ lido_em: '2026-12-01T10:58:00.000Z', cadastros: [{ entidade: 'produto', ultima_carga_em: '2026-12-01T10:58:00.000Z', lotes: 3, registros: 1284, aceitos: 1279, com_erro: 5, enviando: false }] });
const entrada = PortalEntradaLeitura.parse({
  credenciais: [{ conector_id: 'loja-matriz', prefixo: 'AbCd1234', nome: 'Loja Matriz', criada_em: '2026-11-20T12:00:00.000Z', revogada_em: null, ultimo_uso_em: '2026-12-01T10:50:00.000Z' }],
  ultimo_sinal: { conector_id: 'loja-matriz', em: '2026-12-01T10:50:00.000Z', versao_conector: '1.0.0' },
  lotes: [],
});

describe('T-0166: bloco ERP → Macuxi FDV', () => {
  const h = renderToStaticMarkup(<BlocoSaida empresaId={ID} dados={dados()} fuso={FUSO} monitor={monitor} ligacoes={ligacoes} cadastros={resumo} operar podeZerar />);
  it('ficha com Código, Ambiente, Último contato, Enviados, Aceitos e a chave só mascarada (sem Ligado a redundante, RD-2837)', () => {
    for (const t of ['conta-0042', 'Macuxi FDV', 'Enviados', 'Aceitos', '1.279', 'Começa com abcd1234']) expect(h).toContain(t);
    expect(h).not.toContain('<dt>Ligado a</dt>');
    expect(h).not.toMatch(/Copiar|Ver chave/);
  });
  it('uma barra no rodapé do bloco: ações à esquerda; Zerar pedidos e Revogar (vermelhos) à direita', () => {
    expect(h.match(/class="barra-acoes barra-bloco"/g)).toHaveLength(1);
    expect(h).toMatch(/barra-bloco"><button[^>]*class="mx-botao"[^>]*>Entidades<\/button><button[^>]*>Editar<\/button><button[^>]*>Testar conexão<\/button><button[^>]*>Trocar chave<\/button><button[^>]*botao-perigo-contorno botao-direita[^>]*>Zerar pedidos…<\/button><button[^>]*botao-perigo-contorno[^>]*>Revogar<\/button><\/div>/);
  });
  it('Analista (IN3): Entidades e Testar conexão; sem Editar, Trocar chave, Zerar pedidos nem Revogar', () => {
    const a = renderToStaticMarkup(<BlocoSaida empresaId={ID} dados={dados()} fuso={FUSO} monitor={monitor} ligacoes={ligacoes} cadastros={resumo} operar={false} podeZerar={false} />);
    expect(a).toContain('Entidades');
    expect(a).toContain('Testar conexão');
    for (const t of ['Trocar chave', 'Editar', 'Zerar pedidos', 'Revogar']) expect(a).not.toContain(t);
  });
  it('matriz personalizada separa editar integração de zerar pedidos; sem podeZerar, Revogar leva botao-direita (🟡6)', () => {
    const edita = renderToStaticMarkup(<BlocoSaida empresaId={ID} dados={dados()} fuso={FUSO} operar podeZerar={false} />);
    expect(edita).toContain('Editar');
    expect(edita).not.toContain('Zerar pedidos');
    expect(edita).toMatch(/class="mx-botao-secundario botao-perigo-contorno botao-direita"[^>]*>Revogar<\/button>/);
    const zera = renderToStaticMarkup(<BlocoSaida empresaId={ID} dados={dados()} fuso={FUSO} operar={false} podeZerar />);
    expect(zera).toContain('Zerar pedidos');
    expect(zera).not.toContain('Editar');
    const leitura = renderToStaticMarkup(<BlocoSaida empresaId={ID} dados={dados(false)} fuso={FUSO} operar={false} podeZerar={false} />);
    expect(leitura).toContain('Sem chave configurada.');
    expect(leitura).not.toContain('Salvar chave');
  });
  it('Nome editável na ficha sempre aparece (padrão "ERP → Macuxi FDV" ou o salvo pela API); Editar abre a janela só com o clique', () => {
    expect(h).toContain('<dt>Nome</dt><dd>ERP → Macuxi FDV</dd>');
    const c = renderToStaticMarkup(<BlocoSaida empresaId={ID} dados={dados(true, 'Conta matriz')} fuso={FUSO} monitor={monitor} operar podeZerar />);
    expect(c).toContain('<dt>Nome</dt><dd>Conta matriz</dd>');
    expect(c).not.toContain('Editar integração');
  });
  it('sem chave salva: o formulário de sempre', () => {
    const s = renderToStaticMarkup(<BlocoSaida empresaId={ID} dados={dados(false)} fuso={FUSO} operar podeZerar />);
    expect(s).toContain('Salvar chave');
    expect(s).not.toContain('Entidades');
  });
  it('v0.3.46 (I1): múltiplas saídas e botão + Nova integração no rodapé', async () => {
    const { PainelIntegracoesRest } = await import('./painel-integracoes-rest');
    const dMulti = IntegracaoFdvPlataforma.parse({
      ...dados(true, 'FDV 1'),
      credenciais: [
        { id: ID, conector_id: 'conta-0042', ambiente: 'producao', chave_prefixo: 'abcd1234', nome: 'FDV 1', criada_em: '2026-11-23T12:00:00.000Z', ultimo_uso_em: null, entidades_habilitadas: ['produto'], limite_registros_lote: 500 },
        { id: '99999999-9999-4999-8999-999999999999', conector_id: 'conta-0099', ambiente: 'teste', chave_prefixo: 'efgh5678', nome: null, criada_em: '2026-12-01T12:00:00.000Z', ultimo_uso_em: null, entidades_habilitadas: ['cliente'], limite_registros_lote: 1000 },
      ],
    });
    const s2 = renderToStaticMarkup(<BlocoSaida empresaId={ID} dados={dMulti} credencial={dMulti.credenciais![1]} fuso={FUSO} operar podeZerar={false} />);
    expect(s2).toContain('conta-0099');
    expect(s2).toContain('<dt>Nome</dt><dd>ERP → Macuxi FDV</dd>');
    expect(s2).toContain('Começa com efgh5678');
    const rodape = renderToStaticMarkup(
      <PainelIntegracoesRest
        empresaId={ID}
        empresaNome="Empresa Teste"
        fuso={FUSO}
        credenciaisIniciais={[]}
        podeEditar
        podeRevogar
      />,
    );
    expect(rodape).toContain('rodape-pagina');
    expect(rodape).toContain('>+ Nova integração</button>');
  });
});

describe('T-0166: bloco Sistema do cliente → ERP', () => {
  it('só existe com chave de entrada; com ela, Entidades, Editar, Testar conexão, Trocar chave e Revogar à direita; o Nome vem da API ou padrão', () => {
    expect(renderToStaticMarkup(<BlocoEntrada empresaId={ID} entrada={null} entidades={null} fuso={FUSO} operar podeRevogar />)).toBe('');
    const h = renderToStaticMarkup(<BlocoEntrada empresaId={ID} entrada={entrada} entidades={null} fuso={FUSO} operar podeRevogar />);
    expect(h).toContain('loja-matriz');
    expect(h).toContain('<dt>Nome</dt><dd>Loja Matriz</dd>');
    expect(h).toContain('Começa com AbCd1234');
    expect(h).toMatch(/barra-bloco"><button[^>]*>Entidades<\/button><button[^>]*>Editar<\/button><button[^>]*>Testar conexão<\/button><button[^>]*>Trocar chave<\/button><button[^>]*botao-direita[^>]*>Revogar<\/button><\/div>/);
    expect(h).not.toContain('Enviados');
    const multiEntrada = PortalEntradaLeitura.parse({
      credenciais: [
        { conector_id: 'ent-1', prefixo: '1111aaaa', nome: null, criada_em: '2026-11-20T12:00:00.000Z', revogada_em: null, ultimo_uso_em: null },
        { conector_id: 'ent-2', prefixo: '2222bbbb', nome: 'ERP Filial', criada_em: '2026-11-25T12:00:00.000Z', revogada_em: null, ultimo_uso_em: null },
      ],
      ultimo_sinal: null,
      lotes: [],
    });
    const b1 = renderToStaticMarkup(<BlocoEntrada empresaId={ID} entrada={multiEntrada} conectorId="ent-1" entidades={null} fuso={FUSO} operar podeRevogar />);
    expect(b1).toContain('ent-1');
    expect(b1).toContain('<dt>Nome</dt><dd>Sistema do cliente → ERP</dd>');
    expect(b1).not.toContain('ent-2');
  });
  it('sem permissão de revogar, oculta apenas o botão Revogar', () => {
    const h = renderToStaticMarkup(<BlocoEntrada empresaId={ID} entrada={entrada} entidades={null} fuso={FUSO} operar podeRevogar={false} />);
    expect(h).toContain('Editar');
    expect(h).not.toContain('>Revogar<');
  });
  it('IN1: a chave só aparece mascarada no bloco (sem 👁 nem Copiar); IN3: o Analista não edita, não troca nem revoga', () => {
    const h = renderToStaticMarkup(<BlocoEntrada empresaId={ID} entrada={entrada} entidades={null} fuso={FUSO} operar={false} podeRevogar={false} />);
    expect(h).not.toMatch(/Copiar|Ver chave|👁/);
    for (const t of ['Editar', 'Trocar chave', 'Revogar']) expect(h).not.toContain(t);
    expect(h).toContain('Testar conexão');
  });
});

describe('T-0166: Revogar (padrão de confirmação destrutiva do Zerar)', () => {
  const h = renderToStaticMarkup(<RevogarIntegracao titulo="Revogar a chave do Macuxi FDV" texto="A chave atual deixa de funcionar agora. Para voltar a enviar, salve uma chave nova." idEnvio="x" revogar={async () => ({ ok: true, valor: null })} aoSucesso={() => undefined} aoFechar={() => undefined} />);
  it('título, uma frase (RD-2836 sem "conector"), "Digite REVOGAR para confirmar", Cancelar à esquerda e Revogar desligado à direita', () => {
    expect(h).toContain('Revogar a chave do Macuxi FDV');
    expect(h).toContain('A chave atual deixa de funcionar agora. Para voltar a enviar, salve uma chave nova.');
    expect(h).not.toMatch(/conector/i);
    expect(h).toContain(`Digite <strong class="frase-confirmar">${FRASE_REVOGAR}</strong> para confirmar`);
    expect(h.indexOf('>Cancelar<')).toBeLessThan(h.indexOf('mx-botao-destrutivo'));
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>Revogar<\/button>/);
    expect(h).not.toContain('✕');
  });
});

describe('T-0166: log da entrada pela rota nova', () => {
  const envio = (o: object) => ({ id: '22222222-2222-4222-8222-222222222222', em: '2026-12-01T10:58:00.000Z', estado: 'concluido_com_erros', registros: 50, aceitos: 47, com_erro: 3, erro_codigo: null, concluido_em: '2026-12-01T10:59:00.000Z', ...o });
  const log = LogEntradaPlataforma.parse({ envios: [envio({}), envio({ id: '33333333-3333-4333-8333-333333333333', estado: 'falhou', aceitos: null, com_erro: 0, erro_codigo: 'payload_invalido' })] });
  it('um lote por linha com Situação, Aceitos e "Ver erros" só no lote com erro por linha', () => {
    const h = renderToStaticMarkup(<CorpoLogEntradaEntidade envios={log.envios} fuso={FUSO} aoVerErros={() => undefined} />);
    for (const t of ['Quando', 'Situação', 'Registros', 'Aceitos', 'Com erro', '01/12/2026 06:58', 'Falhou']) expect(h).toContain(t);
    expect(h.match(/aria-label="Ações de lote de/g)).toHaveLength(1);
  });
  it('sem lotes: "Nenhum envio ainda."', () => {
    expect(renderToStaticMarkup(<CorpoLogEntradaEntidade envios={[]} fuso={FUSO} />)).toContain('Nenhum envio ainda.');
  });
});

describe('T-0166: janela Entidades da entrada (leitura agregada)', () => {
  const leitura = EntidadesEntradaPlataforma.parse({
    lido_em: '2026-12-01T10:58:00.000Z', conector_id: 'loja-matriz', credencial_ativa: true,
    entidades: [{ entidade: 'produto', ultima_carga_em: '2026-12-01T10:00:00.000Z', lotes: 2, registros: 50, aceitos: 47, com_erro: 3, recebendo: false, ultimo_lote: null }],
  });
  it('linhas da leitura, sem Reprocessar nem Reenviar tudo (quem envia é o cliente)', () => {
    const linhas = linhasEntidadesEntrada(leitura, FUSO);
    const h = renderToStaticMarkup(<JanelaEntidades titulo="Entidades · Sistema do cliente → ERP" linhas={linhas} fuso={FUSO} operar={false} podeZerar={false} aoAcionar={() => undefined} aoFechar={() => undefined} />);
    expect(h).toContain('47 de 50');
    expect(h).toContain('Árvore do catálogo');
    expect(h).not.toMatch(/Reprocessar|Reenviar tudo|Desligar/);
  });
});

describe('T-0166: janela Entidades', () => {
  const linhas: LinhaEntidade[] = linhasEntidadesSaida(
    [
      { entidade: 'produto', rotulo: 'Produtos', ligada: true, ultimoEnvio: '', falha: null, proximaTentativa: null, pausada: false, loteEmVoo: false, ultimaCarga: '', situacao: { texto: '', tom: 'neutro' }, linhas: '1.279 de 1.284', comErro: '' },
      { entidade: 'preco', rotulo: 'Tabelas de preço', ligada: true, ultimoEnvio: '', falha: { motivo: 'Pausado: chave trocada.', acao: '' }, proximaTentativa: null, pausada: true, loteEmVoo: false, ultimaCarga: '', situacao: { texto: '', tom: 'neutro' }, linhas: '—', comErro: '' },
      { entidade: 'estoque', rotulo: 'Estoque', ligada: true, ultimoEnvio: '', falha: null, proximaTentativa: null, pausada: false, loteEmVoo: true, ultimaCarga: '', situacao: { texto: '', tom: 'neutro' }, linhas: '—', comErro: '' },
    ] as never,
    { cadastros: [{ entidade: 'produto', ultima_carga_em: '2026-12-01T10:58:00.000Z', lotes: 3, registros: 1284, aceitos: 1279, com_erro: 12 }, { entidade: 'preco', ultima_carga_em: '2026-12-01T10:00:00.000Z', lotes: 1, registros: 0, aceitos: 0, com_erro: 0, envio_parado_motivo: 'credencial' }] },
    FUSO,
  );
  const h = renderToStaticMarkup(<JanelaEntidades titulo="Entidades · ERP → Macuxi FDV" linhas={linhas} fuso={FUSO} operar podeZerar aoAcionar={() => undefined} aoFechar={() => undefined} />);
  it('colunas: Entidade, Situação, Última carga, Lotes, Registros, Com erro, Ações', () => {
    const cab = [...h.matchAll(/<th [^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(cab).toEqual(['Entidade', 'Situação', 'Última carga', 'Lotes', 'Registros', 'Com erro', 'Ações']);
  });
  it('selos: Com erro (12), Envio parado (com o motivo sob o nome) e Enviando… como selo', () => {
    expect(h).toContain('Com erro');
    expect(h).toContain('Envio parado');
    expect(h).toContain('Enviando…');
    expect(h.match(/Chave recusada/g)).toHaveLength(1);
    expect(h).not.toMatch(/\d+ lotes?\b/);
  });
  it('rodapé: Fechar, ↻ Atualizar e "Atualizado às hh:mm", numa barra só', () => {
    expect(h).toMatch(/barra-acoes"><button[^>]*>Fechar<\/button><button[^>]*>↻ Atualizar<\/button><span[^>]*data-testid="atualizado-as"[^>]*>Atualizado às \d{2}:\d{2}<\/span><\/div>/);
  });
  it('Tabela escalonada, Transportadoras e Rotas: "Ainda não integrado", neutro e sem o menu Ações', () => {
    const nova = linhas.filter((l) => l.naoIntegrada);
    expect(nova.map((l) => l.rotulo)).toEqual(['Tabela escalonada', 'Transportadoras', 'Rotas']);
    expect(h.match(/Ainda não integrado/g)).toHaveLength(3);
    expect(h.match(/Aguardando 1ª nota/g)).toHaveLength(2);
    for (const nome of ['Tabela escalonada', 'Transportadoras', 'Rotas', 'Títulos', 'Notas']) {
      expect(h).not.toContain(`aria-label="Ações de ${nome}"`);
    }
    expect(h).toContain('aria-label="Ações de Produtos"');
  });
  it('só há "Com erro" onde a coluna é maior que zero e sucesso ("Em dia") sai em texto limpo sem badge verde decorativo (SYS-07)', () => {
    expect(linhas.filter((l) => l.situacao.texto === 'Com erro').map((l) => l.id)).toEqual(['produto']);
    const linhaEmDia: LinhaEntidade = {
      ...linhas[0]!,
      id: 'cliente',
      rotulo: 'Clientes',
      situacao: { texto: 'Em dia', tom: 'sucesso' },
      motivo: null,
    };
    const hOk = renderToStaticMarkup(
      <JanelaEntidades titulo="Entidades · Em dia" linhas={[linhaEmDia]} fuso={FUSO} operar podeZerar aoAcionar={() => undefined} aoFechar={() => undefined} />,
    );
    expect(hOk).toContain('<span class="situacao-ativa-texto">Em dia</span>');
    expect(hOk).not.toContain('selo-ativo');
  });
});

describe('T-0166: Editar integração', () => {
  it('Código só leitura (texto), Nome editável; Salvar e Cancelar juntos', () => {
    const h = renderToStaticMarkup(<EditarIntegracao codigo="loja-matriz" nome="Loja Matriz" salvar={async () => ({ ok: true })} aoFechar={() => undefined} />);
    expect(h).toContain('loja-matriz');
    expect(h).not.toMatch(/<input[^>]*value="loja-matriz"/);
    expect(h).toMatch(/<input[^>]*name="nome"[^>]*value="Loja Matriz"|<input[^>]*value="Loja Matriz"[^>]*name="nome"/);
    expect(h).toMatch(/>Salvar<\/button><button[^>]*>Cancelar<\/button>/);
    expect(h).not.toContain('Registros por lote');
  });
  it('no FDV entra "Registros por lote" (campo curto) com o valor atual', () => {
    const h = renderToStaticMarkup(<EditarIntegracao codigo="conta-0042" nome="Conta" limite={500} salvar={async () => ({ ok: true })} aoFechar={() => undefined} />);
    expect(h).toContain('Registros por lote');
    expect(h).toMatch(/name="limite_registros_lote"[^>]*value="500"|value="500"[^>]*name="limite_registros_lote"/);
  });
  it('valida o nome (inclui controle) e permite salvar lote no FDV mesmo com nome vazio (🔴4)', () => {
    expect(validarNomeIntegracao('  ')).toMatchObject({ ok: false });
    expect(validarNomeIntegracao(' Loja ')).toEqual({ ok: true, valor: 'Loja' });
    expect(validarNomeIntegracao('Loja\x00Matriz')).toMatchObject({ ok: false });
    expect(validarNomeIntegracao('Loja\nMatriz')).toMatchObject({ ok: false });
    expect(validarNomeIntegracao('x'.repeat(81))).toMatchObject({ ok: false });
    expect(validarEnvioEdicao({ nomeOriginal: '', nomeAtual: '', limiteAtual: '250', comLimite: true })).toEqual({ ok: true, nome: '', limite: 250 });
    expect(validarEnvioEdicao({ nomeOriginal: 'Conta', nomeAtual: '  ', limiteAtual: '250', comLimite: true })).toMatchObject({ ok: false });
    expect(validarEnvioEdicao({ nomeOriginal: '', nomeAtual: 'Loja\nX', limiteAtual: '', comLimite: false })).toMatchObject({ ok: false });
    expect(validarEnvioEdicao({ nomeOriginal: '', nomeAtual: ' Loja ', limiteAtual: '', comLimite: false })).toEqual({ ok: true, nome: 'Loja' });
  });
});
