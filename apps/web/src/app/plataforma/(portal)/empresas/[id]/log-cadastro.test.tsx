import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ErrosLoteFdvPlataforma, LogCadastroFdvPlataforma } from '@macuxierp/platform-sdk';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));

import { csvErrosLog, rotuloDoCampoErro, rotuloDoCodigoErro } from '@/lib/config/operacao-fdv';
import { CorpoErrosLote, CorpoLog, LogCadastro, RodapeErrosLote, RodapeLog, temVerErros } from './log-cadastro';

const LOTE = '22222222-2222-4222-8222-222222222222';
const LOTE2 = '33333333-3333-4333-8333-333333333333';
const log = (extra: Record<string, unknown> = {}) => LogCadastroFdvPlataforma.parse({
  entidade: 'cliente', lido_em: '2026-11-24T20:00:00.000Z', total_erros: 4, motivo: 'erros_por_linha',
  envios: [
    { em: '2026-11-24T19:00:00.000Z', origem: 'ciclo', situacao: 'com_erros', registros: 100, com_erro: 4, id: LOTE, aceitos: 96 },
    { em: '2026-11-24T18:00:00.000Z', origem: 'zerar', situacao: 'enviando', registros: 7, com_erro: 0, id: LOTE2, aceitos: null },
  ],
  erros: [{ codigo: 'cnpj_invalido', campo: 'documento', quantidade: 3 }],
  ...extra,
});

describe('Visualizar log do /config (T-0086, T-0145a)', () => {
  it('a tabela dos lotes: Quando · Situação · Registros · Aceitos · Com erro · Ações, com Aceitos "—" sem resposta do Hub', () => {
    const h = renderToStaticMarkup(<CorpoLog log={log()} fuso="America/Manaus" entidade="cliente" />);
    const envios = h.slice(h.indexOf('Envios recentes</caption>') - 400, h.indexOf('</table>'));
    const ths = [...envios.matchAll(/<th [^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(ths).toEqual(['Quando', 'Situação', 'Registros', 'Aceitos', 'Com erro', 'Ações']);
    expect(envios).toContain('>96<');
    expect(envios).toMatch(/>—<\/td>/); // o lote em voo ainda não tem aceitos
  });
  it('"Ver erros" só na linha com erro (e com o id do lote); o botão leva o nome do lote para o leitor de tela', () => {
    const h = renderToStaticMarkup(<CorpoLog log={log()} fuso="America/Manaus" entidade="cliente" aoVerErros={() => undefined} />);
    expect(h.match(/aria-haspopup="menu"/g)).toHaveLength(1); // "Ações ▾" só na linha com erro (T-0159 A2); o "Ver erros" mora no menu
    expect(h).toContain('aria-label="Ações de lote de 24/11/2026 15:00"');
    expect(h).not.toContain('class="link-linha"'); // nada de botão solto (regra 12)
    const semId = log({ envios: [{ em: '2026-11-24T19:00:00.000Z', origem: 'ciclo', situacao: 'com_erros', registros: 100, com_erro: 4 }] });
    expect(renderToStaticMarkup(<CorpoLog log={semId} fuso="America/Manaus" entidade="cliente" aoVerErros={() => undefined} />)).not.toContain('aria-haspopup');
    const semErro = log({ envios: [{ em: '2026-11-24T19:00:00.000Z', origem: 'ciclo', situacao: 'concluido', registros: 100, com_erro: 0, id: LOTE, aceitos: 100 }] });
    expect(renderToStaticMarkup(<CorpoLog log={semErro} fuso="America/Manaus" entidade="cliente" aoVerErros={() => undefined} />)).not.toContain('aria-haspopup');
    expect(temVerErros(log().envios[0]!)).toBe(true);
    expect(temVerErros(log().envios[1]!)).toBe(false);
  });
  it('código e campo humanizados de forma genérica; os códigos crus (cnpj_invalido, razao_social) ficam só no CSV', () => {
    const h = renderToStaticMarkup(<CorpoLog log={log({ erros: [{ codigo: 'cnpj_invalido', campo: 'documento', quantidade: 3 }, { codigo: 'campo_obrigatorio', campo: 'razao_social', quantidade: 1 }] })} fuso="America/Manaus" entidade="cliente" />);
    expect(h).toContain('CNPJ inválido');
    expect(h).toContain('Documento');
    expect(h).toContain('Razão social');
    expect(h).not.toContain('cnpj_invalido');
    expect(h).not.toContain('razao_social');
    expect(h).not.toContain('class="codigo"');
    const csv = csvErrosLog({ erros: [{ codigo: 'cnpj_invalido', campo: 'documento', quantidade: 3 }] });
    expect(csv).toContain('cnpj_invalido;documento;3');
  });
  it('código e campo aparecem legíveis, sem sublinhado', () => {
    expect(rotuloDoCodigoErro('ncm_ausente')).toBe('NCM ausente');
    expect(rotuloDoCodigoErro('limite_estourado')).toBe('Limite estourado');
    expect(rotuloDoCampoErro(null)).toBe('—');
    expect(rotuloDoCampoErro('itens[0].ncm')).toBe('Itens 0 NCM');
  });
  it('os rótulos saem acentuados (campo inválido, campo obrigatório, referência ausente, preço) e o que não está no mapa cai no humanizado', () => {
    expect(rotuloDoCodigoErro('campo_invalido')).toBe('Campo inválido');
    expect(rotuloDoCodigoErro('campo_obrigatorio')).toBe('Campo obrigatório');
    expect(rotuloDoCodigoErro('referencia_ausente')).toBe('Referência ausente');
    expect(rotuloDoCampoErro('preco')).toBe('Preço');
    expect(rotuloDoCampoErro('descricao')).toBe('Descrição');
    expect(rotuloDoCodigoErro('algo_novo_do_hub')).toBe('Algo novo do hub');
  });
  it('só contagens e rótulos; envios com origem e situação em texto', () => {
    const h = renderToStaticMarkup(<CorpoLog log={log()} fuso="America/Manaus" entidade="cliente" />);
    expect(h).toContain('Erros abertos: 4');
    expect(h).not.toContain('Há registros com erro neste cadastro.');
    expect(h).not.toContain('O Log do /config');
    expect(h).toContain('Zerar (inativação)'); // a origem só aparece sob a data quando não é o ciclo normal
    expect(h).not.toContain('Ciclo normal');
    expect(h).not.toContain('>Origem<');
    expect(h).toContain('Enviando…');
    expect(h).toContain('24/11/2026 15:00');
    expect(h).toContain('Mais 1 erro não aparece aqui.');
    expect(h).not.toContain('external_id');
    expect(h).not.toContain('nome_curto');
  });
  it('a faixa mostra o motivo do cadastro, menos o de erros por linha (a tabela já mostra)', () => {
    expect(renderToStaticMarkup(<CorpoLog log={log({ motivo: 'lote_falhou' })} fuso="America/Manaus" entidade="cliente" />)).toContain('O último envio falhou.');
  });
  it('🟡 marca: "O último envio falhou." é caixa de erro (alerta); os outros motivos seguem em aviso; o selo Com erro é erro', () => {
    const falhou = renderToStaticMarkup(<CorpoLog log={log({ motivo: 'lote_falhou', envios: [{ em: '2026-11-24T19:00:00.000Z', origem: 'ciclo', situacao: 'falhou', registros: 10, com_erro: 0 }] })} fuso="America/Manaus" entidade="cliente" />);
    expect(falhou).toMatch(/<p class="faixa-erro" role="alert">O último envio falhou\.<\/p>/);
    expect(falhou).toMatch(/<span class="selo selo-erro">Com erro<\/span>/);
    const licenca = renderToStaticMarkup(<CorpoLog log={log({ motivo: 'licenca_erp' })} fuso="America/Manaus" entidade="cliente" />);
    expect(licenca).toMatch(/<p class="faixa-aviso" role="status">/);
    expect(licenca).not.toContain('faixa-erro');
  });
  it('cabe na janela: corpo encolhível, as duas tabelas rolam sozinhas e o rodapé quebra linha', () => {
    const h = renderToStaticMarkup(<CorpoLog log={log()} fuso="America/Manaus" entidade="cliente" />);
    expect(h).toContain('class="corpo-log"');
    expect(h.match(/class="tabela-rolavel/g)).toHaveLength(2);
    expect(renderToStaticMarkup(<RodapeLog log={log()} entidade="cliente" aoFechar={() => undefined} />)).toContain('class="rodape-log"');
  });
  it('sem envios e sem erros: mensagens vazias', () => {
    const h = renderToStaticMarkup(<CorpoLog log={log({ envios: [], erros: [], total_erros: 0, motivo: null })} fuso="America/Manaus" entidade="cliente" />);
    expect(h).toContain('Nenhum envio ainda.');
    expect(h).toContain('Nenhum erro aberto.');
  });
  it('RD-2320/2333: "Mais N…" sem mandar ao BKO e sem repetir "não estão listados"', () => {
    const h = renderToStaticMarkup(<CorpoLog log={log({ erros: [], total_erros: 3 })} fuso="America/Manaus" entidade="cliente" />);
    expect(h).toContain('Mais 3 erros não aparecem aqui.');
    expect(h).not.toContain('Veja todos');
    expect(h).not.toContain('não estão listados');
    expect(h).not.toContain('Nenhum erro aberto.');
  });
  it('rodapé: link do BKO só com o caminho e "Baixar erros (.csv)" só com erros listados', () => {
    const com = renderToStaticMarkup(<RodapeLog log={log()} entidade="cliente" aoFechar={() => undefined} />);
    expect(com).toContain('href="/integracao-fdv/integracao-fdv"');
    expect(com).toContain('Abrir no BKO da empresa');
    expect(com).toContain('Baixar erros (.csv)');
    const sem = renderToStaticMarkup(<RodapeLog log={log({ erros: [], total_erros: 0 })} entidade="cliente" aoFechar={() => undefined} />);
    expect(sem).not.toContain('Baixar erros');
    expect(renderToStaticMarkup(<RodapeLog log={null} entidade="cliente" aoFechar={() => undefined} />)).not.toContain('Baixar erros');
  });
  it('a janela abre carregando, com o título do cadastro', () => {
    const h = renderToStaticMarkup(<LogCadastro empresaId="11111111-1111-4111-8111-111111111111" entidade="cliente" rotulo="Clientes" fuso="America/Manaus" aoFechar={() => undefined} />);
    expect(h).toContain('Visualizar log: Clientes');
    expect(h).toContain('Carregando…');
    expect(h).toContain('Abrir no BKO da empresa');
  });
});

describe('"Ver erros" na mesma janela (T-0145a)', () => {
  const erros = (extra: Record<string, unknown> = {}) => ErrosLoteFdvPlataforma.parse({
    lote_id: LOTE, entidade: 'cliente', em: '2026-11-24T19:00:00.000Z', registros: 100, com_erro: 4, total_erros: 2,
    erros: [{ registro: '***1234', codigo: 'cnpj_invalido', campo: 'documento' }, { registro: 'CLI-0007', codigo: 'campo_obrigatorio', campo: 'razao_social' }],
    ...extra,
  });
  const corpo = (r: Parameters<typeof CorpoErrosLote>[0]['r']) => renderToStaticMarkup(<CorpoErrosLote r={r} fuso="America/Manaus" entidade="cliente" />);
  it('resumo do lote e a tabela Registro · Campo · Erro, com o motivo em português e o registro já mascarado', () => {
    const h = corpo({ ok: true, valor: erros() });
    expect(h).toContain('Lote de 24/11/2026 15:00');
    expect(h).toContain('100 registros · 4 com erro');
    expect([...h.matchAll(/<th [^>]*>([^<]*)</g)].map((m) => m[1])).toEqual(['Registro', 'Campo', 'Erro']);
    for (const t of ['***1234', 'CLI-0007', 'Documento', 'Razão social', 'CNPJ inválido', 'Campo obrigatório']) expect(h).toContain(t);
    expect(h).not.toContain('cnpj_invalido');
    expect(h).not.toContain('razao_social');
    expect(h).toContain('class="tabela-rolavel');
    expect(h).not.toContain('Mais ');
  });
  it('registro e campo ausentes viram "—"; erros além dos listados avisam quantos faltam', () => {
    const h = corpo({ ok: true, valor: erros({ total_erros: 5, erros: [{ registro: null, codigo: 'cnpj_invalido', campo: null }] }) });
    expect(h.match(/>—</g)).toHaveLength(2);
    expect(h).toContain('Mais 4 erros não aparecem aqui.');
  });
  it('estados: carregando, falha (mensagem da API ou a padrão) e lote sem erros', () => {
    expect(corpo(null)).toContain('Carregando…');
    expect(corpo({ ok: false, erro: 'Lote não encontrado.', campos: {}, chaveNova: false })).toMatch(/<p class="erro" role="alert">Lote não encontrado\.<\/p>/);
    expect(corpo({ ok: false, erro: '', campos: {}, chaveNova: false })).toContain('Não foi possível carregar os erros do lote. Tente de novo.');
    const vazio = corpo({ ok: true, valor: erros({ total_erros: 0, com_erro: 0, erros: [] }) });
    expect(vazio).toContain('Nenhum erro neste lote.');
    expect(vazio).not.toContain('<table');
  });
  it('rodapé: "← Voltar ao log" à esquerda e Fechar; nada de Baixar nem BKO nesta vista (uma barra só)', () => {
    const h = renderToStaticMarkup(<RodapeErrosLote aoVoltar={() => undefined} aoFechar={() => undefined} />);
    expect(h).toMatch(/<div class="rodape-log"><button[^>]*botao-esquerda[^>]*>← Voltar ao log<\/button><button[^>]*>Fechar<\/button><\/div>/);
    expect(h).not.toMatch(/Baixar|BKO/);
  });
  it('CSS: o rodapé ocupa a largura (Voltar à esquerda, Fechar à direita) e no celular cada envio vira um cartão com o "Ver erros" dentro', () => {
    const css = readFileSync(join(__dirname, '../../../../globals.css'), 'utf8');
    expect(css).toMatch(/\.rodape-log \{[^}]*flex: 1 1 100%;/);
    expect(css).toMatch(/\.rodape-log \.botao-direita \{ margin-left: auto; \}/);
    expect(css).toMatch(/\.tabela-lotes-log tr \{ display: grid;/);
    expect(css).toMatch(/\.tabela-lotes-log td:nth-child\(6\) \{ grid-column: 1 \/ -1; \}/);
    expect(css).toMatch(/\.casca-plataforma \.bloco\.cadastros-fdv \{ border: 0;/);
  });
  it('o contrato recusa nome e valor de campo: só registro, código e campo', () => {
    expect(Object.keys(erros().erros[0]!).sort()).toEqual(['campo', 'codigo', 'registro']);
  });
});

