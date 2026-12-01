import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CADASTROS_CARGA_PORTAL, ValidarCargaPlataformaResposta, type EfeitoSubstituir as SdkEfeito } from '@macuxierp/platform-sdk';
import { acoesDaCarga } from '@/lib/config/integracao-fdv';
import { AVISO_LIMITE_FDV } from '@/lib/config/cargas';
import { EMP, conferencia as conferenciaBruta, situacoes } from '@/lib/config/cargas-fixtures';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), redirect: vi.fn() }));

import { LogEntrada } from './log-cadastro';
import { AbaDados, EfeitoSubstituir, ImportarCarga, LEGENDA_RECEBIDOS, PainelConferencia, rotuloArquivo } from './aba-dados';

const dados = situacoes({ filial: { situacao: 'carregado', quantidade: 1 }, produto: { situacao: 'com_erro', erros: 2 } });
const aba = (d: typeof dados | null = dados) => renderToStaticMarkup(<AbaDados empresaId={EMP} dados={d} fuso="America/Manaus" />);
const conf = ValidarCargaPlataformaResposta.parse(conferenciaBruta({ com_erro: 2, linhas: [
  { linha: 21, motivo: 'O NCM 4202.22.10 exige CEST: preencha a coluna cest.', acao: 'Preencha a coluna cest.' },
  { linha: null, motivo: 'Cabeçalho inválido.', acao: 'Baixe o modelo.' },
] }));

describe('aba Dados (T-0058, T-0086)', () => {
  it('36 A: o retorno das ações da tabela fica logo abaixo dela; nada de aviso ou erro no topo', () => {
    const h = aba();
    const fim = h.indexOf('</table>');
    expect(h.indexOf('data-resultado-acao')).toBeGreaterThan(fim);
    expect(h.slice(0, h.indexOf('<table'))).not.toMatch(/faixa-aviso|class="erro"/);
  });
  it('T-0161 (regra T-0157): uma coluna por campo — Cadastro, Situação, Última carga, Registros, Com erro, Ações — e um "Ações ▾" por linha', () => {
    const h = aba();
    const cabecalho = [...h.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, '').trim());
    expect(cabecalho).toEqual(['Cadastro', 'Situação', 'Última carga', 'Registros', 'Com erro', 'Ações']);
    expect(h).not.toContain('carga-sob-nome'); // nada de "Última carga · N registros" dentro da célula Cadastro
    expect(h).not.toContain(' · 1 registro');
    const filiais = h.slice(h.indexOf('>Filiais<'), h.indexOf('</tr>', h.indexOf('>Filiais<')));
    expect(filiais).toContain('>23/11/2026 14:39<');
    expect(filiais).toMatch(/>1</);
    expect(h).not.toContain('>Origem<');
    expect(h).not.toContain('>Modelo<'); // o Modelo vai para o menu "Ações" (T-0099)
    expect(h).toMatch(/color:var\(--mx-cor-verde-sucesso\)[^"]*"[^>]*>Carregado<\/span>/);
    expect(h).toMatch(/color:var\(--mx-cor-aviso-texto\)[^"]*"[^>]*>2 com erro<\/span>/);
    expect(h.match(/aria-haspopup="menu"/g)).toHaveLength(CADASTROS_CARGA_PORTAL.length);
    expect(h).not.toMatch(/>Importar<\/button>/);
    expect(h.match(/aria-label="Ações de Produtos"/g)).toHaveLength(1);
    expect(h).not.toContain('barra-acoes');
    expect(h.indexOf('Filiais')).toBeLessThan(h.indexOf('Produtos'));
  });
  it('sai da tela: Zerar dados, lista de cargas antiga e "Cargas" no título', () => {
    const h = aba();
    expect(h).not.toContain('>Dados<');
    expect(h).toContain('aria-label="Ações de '); // o gatilho da linha, com ou sem a seta ▾
    expect(h).not.toContain('Zerar');
    expect(h).not.toContain('lista-cargas');
    expect(h).not.toContain('>Cargas<');
    expect(h).not.toContain('role="dialog"');
  });
  it('o Importar fica sempre ligado; "Unidades (opcional)" sem ponto', () => {
    const h = aba();
    expect(h).not.toMatch(/<button[^>]*disabled=""[^>]*>Importar</);
    expect(h).toContain('Unidades (opcional)');
    expect(h).not.toContain('(opcional).');
  });
  it('T-0161: bloco "Cadastros" com a legenda "Cadastros recebidos"; Última carga, Registros e Com erro do lote mais recente', () => {
    const h = aba();
    expect(h).toMatch(/<h2 id="h-cadastros-entrada">Cadastros<\/h2>/);
    expect(h).toMatch(new RegExp(`<caption[^>]*>${LEGENDA_RECEBIDOS}</caption>`));
    const lote = { lote_id: EMP, entidade: 'produto', modo: 'delta', status: 'concluido_com_erros', recebidos: 40, com_erro: 2, recebido_em: '2026-11-27T14:00:00.000Z', concluido_em: null };
    const com = renderToStaticMarkup(<AbaDados empresaId={EMP} dados={dados} fuso="America/Manaus" entrada={{ credenciais: [], ultimo_sinal: null, lotes: [lote] } as never} />);
    const produtos = com.slice(com.indexOf('>Produtos<'), com.indexOf('</tr>', com.indexOf('>Produtos<')));
    expect(produtos).toContain('>27/11/2026 10:00<');
    expect(produtos).toMatch(/>40</);
    expect(produtos).toMatch(/>2</);
    expect(com).not.toContain('role="dialog"'); // o log só abre pelo menu
  });
  it('T-0161: "Visualizar log" do cadastro na janela da T-0145a: Quando, Registros e Com erro, do mais novo ao mais antigo', () => {
    const lote = (recebido_em: string, recebidos: number, com_erro: number) => ({ lote_id: EMP, entidade: 'produto', modo: 'delta', status: 'concluido', recebidos, com_erro, recebido_em, concluido_em: null }) as const;
    const h = renderToStaticMarkup(<LogEntrada empresaId={EMP} lotes={[lote('2026-11-27T14:00:00.000Z', 40, 2), lote('2026-11-26T14:00:00.000Z', 10, 0)]} rotulo="Produtos" fuso="America/Manaus" aoFechar={() => undefined} />);
    expect(h).toContain('Visualizar log: Produtos');
    const cabecalho = [...h.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, '').trim());
    expect(cabecalho).toEqual(['Quando', 'Registros', 'Com erro', 'Ações']);
    expect(h).toContain('<strong class="erro-numero">2</strong>');
    expect(h.indexOf('27/11/2026 10:00')).toBeLessThan(h.indexOf('26/11/2026 10:00'));
    expect(renderToStaticMarkup(<LogEntrada empresaId={EMP} lotes={[]} rotulo="Produtos" fuso="America/Manaus" aoFechar={() => undefined} />)).toContain('Nenhum envio ainda.');
  });
  it('sem dados da API: erro com o link "Recarregar" para a aba Dados (RD-2317)', () => {
    const h = aba(null);
    expect(h).toContain('Não foi possível carregar os dados');
    expect(h).toContain('>Recarregar</a>');
    expect(h).not.toContain('Tentar de novo');
    expect(h).toContain('?aba=integracao');
  });
});

describe('T-0137: o bloco do cliente tem só Modelo e Importar (o reenvio ao FDV saiu daqui)', () => {
  it('as ações do cadastro são Importar (principal) e Modelo; nada de Carga completa, nem aviso, nem confirmação', () => {
    const a = acoesDaCarga();
    // T-0161: "Visualizar log" é o 1º item, como no bloco do FDV (T-0145a).
    expect(a.principal).toMatchObject({ chave: 'log', rotulo: 'Visualizar log' });
    expect(a.menu.map((x) => x.chave)).toEqual(['importar', 'modelo']);
    const h = aba();
    expect(h).not.toMatch(/Carga completa|Reenviar tudo|Enviando…/);
    expect(h).not.toContain('role="dialog"');
    expect(h).not.toContain('pode demorar');
  });
});

describe('janela Importar', () => {
  const h = renderToStaticMarkup(<ImportarCarga empresaId={EMP} cadastro="produto" aoFechar={() => undefined} aoGravar={() => undefined} />);
  it('título, Escolher arquivo, Cancelar; Substituir tudo (secundário em erro) e Adicionar (primário, à direita) desligados', () => {
    expect(h).toContain('Importar Produtos');
    expect(h).toContain('Escolher arquivo');
    expect(h).toMatch(/type="file"[^>]*accept="\.csv,text\/csv"/);
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>Substituir tudo<\/button>/);
    expect(h).toMatch(/class="mx-botao-secundario botao-perigo-contorno"[^>]*>Substituir tudo/);
    expect(h).toMatch(/class="mx-botao"[^>]*disabled=""[^>]*>Adicionar<\/button>/);
    expect(h.indexOf('Cancelar')).toBeLessThan(h.indexOf('Substituir tudo'));
    expect(h.indexOf('Substituir tudo')).toBeLessThan(h.indexOf('>Adicionar<'));
    expect(h).not.toMatch(/>Gravar/);
    // Estoque (substituir_permitido false no SDK): só Cancelar e Adicionar, sem "Substituir tudo".
    const e = renderToStaticMarkup(<ImportarCarga empresaId={EMP} cadastro="estoque" aoFechar={() => undefined} aoGravar={() => undefined} />);
    expect(e).toContain('Importar Estoque');
    expect(e).not.toContain('Substituir tudo');
    expect(e).toContain('Cancelar');
    expect(e).toMatch(/class="mx-botao"[^>]*disabled=""[^>]*>Adicionar<\/button>/);
    expect(h).toContain('role="dialog"');
    expect(h).toContain('aria-modal="true"');
    expect(h).not.toContain('Baixar erros');
    expect(h).not.toContain('Vai inativar');
    expect(h).not.toContain('Acima de 30%');
  });
  it('conferência: duas caixas, lista "Linha N: motivo" sem repetir a ação, e Baixar erros', () => {
    const p = renderToStaticMarkup(<PainelConferencia conferencia={conf} aoBaixar={() => undefined} />);
    expect(p).toMatch(/>44<\/span><span>prontas para gravar<\/span>/);
    expect(p).toMatch(/>2<\/span><span>com erro \(ficam de fora\)<\/span>/);
    expect(p).toContain('<b>Linha 21:</b> O NCM 4202.22.10 exige CEST: preencha a coluna cest.</li>');
    expect(p).toContain('<b>Arquivo:</b> Cabeçalho inválido. Baixe o modelo.');
    expect(p).toContain('Baixar erros');
    expect(p).not.toContain('Vai inativar');
    expect(p).not.toContain('Acima de 30%');
  });
  it('nome do arquivo com a contagem de linhas (prontas + com erro) depois da conferência', () => {
    expect(rotuloArquivo('clientes.csv', null)).toBe('clientes.csv');
    expect(rotuloArquivo('clientes.csv', { ...conf, prontas: 132, com_erro: 2 })).toBe('clientes.csv · 134 linhas');
    expect(rotuloArquivo('a.csv', { ...conf, prontas: 1, com_erro: 0 })).toBe('a.csv · 1 linha');
  });
  it('efeito do Substituir tudo por cadastro; acima de 30% traz o aviso do FDV', () => {
    const p = renderToStaticMarkup(<EfeitoSubstituir cadastro="produto" efeito={{ total: 266, a_inativar: 120, percentual: (120 * 100) / 266, acima_limite_fdv: true }} />);
    expect(p).toContain('Vai inativar 120 de 266 produtos (45%).');
    expect(p).toContain(AVISO_LIMITE_FDV);
    const abaixo = renderToStaticMarkup(<EfeitoSubstituir cadastro="produto" efeito={{ total: 266, a_inativar: 10, percentual: (10 * 100) / 266, acima_limite_fdv: false }} />);
    expect(abaixo).toContain('Vai inativar 10 de 266 produtos (4%).');
    expect(abaixo).not.toContain('Acima de 30%');
  });
  it('sem erros: sem lista e sem Baixar erros', () => {
    const p = renderToStaticMarkup(<PainelConferencia conferencia={{ ...conf, com_erro: 0, linhas: [] }} aoBaixar={() => undefined} />);
    expect(p).toMatch(/>0<\/span><span>com erro \(ficam de fora\)<\/span>/);
    expect(p).not.toContain('lista-problemas');
    expect(p).not.toContain('Baixar erros');
  });
});

describe('endereços inativados (T-0070)', () => {
  const efeito: SdkEfeito = { total: 40, a_inativar: 12, percentual: 30, acima_limite_fdv: false, enderecos_a_inativar: 5 };
  it('a confirmação do Substituir tudo de clientes mostra "e 5 endereços"', () => {
    expect(renderToStaticMarkup(<EfeitoSubstituir cadastro="cliente" efeito={efeito} />)).toContain('Vai inativar 12 de 40 clientes (30%) e 5 endereços.');
  });
});

describe('T-0161: cadastros recebidos no celular (390)', () => {
  it('nenhuma coluna some; o Cadastro fica fixo à esquerda e o resto rola', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const css = readFileSync(join(__dirname, '../../../../globals.css'), 'utf8');
    expect(css).not.toMatch(/\.tabela-dados th:nth-child\(\d\)[^{]*\{ display: none; \}/);
    expect(css).toMatch(/\.tabela-dados th:first-child, \.tabela-dados td:first-child \{ position: sticky; left: 0;/);
  });
});
