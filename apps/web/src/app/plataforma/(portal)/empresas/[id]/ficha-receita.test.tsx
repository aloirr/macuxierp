import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FichaReceitaPlanaMascarada } from '@macuxierp/core/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), redirect: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { estadoDaFicha, origemDaConsulta, textoCnae } from '@/lib/config/ficha';
import { FichaReceita } from './ficha-receita';

const ID = '11111111-1111-4111-8111-111111111111';
const ficha = FichaReceitaPlanaMascarada.parse({
  razao_social: 'Comércio Fictício Ltda', nome_fantasia: 'Ficticia', ie: '123456789', logradouro: 'Rua A', numero: '10', complemento: null, bairro: 'Centro', cep: '69000000', municipio_ibge: '1302603', uf: 'AM',
  email_mascarado: 'ma****@exemplo.com.br', telefone_mascarado: '(92) ****-1234', cnae_principal: '4711302', regime_receita: 'simples', situacao_cadastral: 'Ativa', situacao_cadastral_data: '2020-01-31',
  data_abertura: '2020-01-31', natureza_juridica: 'Sociedade Empresária Limitada', porte: 'Demais', cnae_secundarios: ['4712100', '4781400'], receita_fonte: 'fonte-ficticia', receita_consultada_em: '2026-11-24T16:00:00.000Z',
});
const toda = Object.fromEntries(Object.keys(ficha).map((k) => [k, null])) as unknown as typeof ficha;
const render = (f: typeof ficha | null = ficha, editavel = true, razao: string | null = 'Razão da Empresa Fictícia', lugar: string | null = 'Manaus/AM') =>
  renderToStaticMarkup(<FichaReceita empresaId={ID} ficha={f} razaoEmpresa={razao} lugar={lugar} fuso="America/Manaus" editavel={editavel} />);
const valorDe = (h: string, campo: string) => new RegExp(`name="${campo}"[^>]*value="([^"]*)"|value="([^"]*)"[^>]*name="${campo}"`).exec(h)?.slice(1).find((v) => v !== undefined);

describe('Ficha da Receita editável na aba Empresa (Simulação Enxuta v4 — RN-CORE-16)', () => {
  it('zero cartão dentro de cartão, títulos fora dos cartões, Dados da Receita em leitura pura dt/dd e Salvar começa desligado', () => {
    const h = render();
    expect(h).toContain('<section class="ficha-editavel"');
    expect(h).not.toContain('class="bloco bloco-largo ficha-editavel"');
    for (const t of ['Identificação', 'Endereço', 'Atividades (CNAE)', 'Contato', 'Dados da Receita']) {
      expect(h).toContain(`class="titulo-secao-ficha">${t}</h3>`);
    }
    // 4 fieldsets editáveis + 1 cartão de leitura pura dt/dd (Dados da Receita, zero inputs desabilitados)
    expect(h.match(/<fieldset/g)).toHaveLength(4);
    expect(h).toContain('class="dados-receita-leitura"');
    expect(h).not.toContain('name="situacao_cadastral"');
    expect(h).not.toContain('name="data_abertura"');
    expect(h).not.toContain('name="natureza_juridica"');
    expect(h).toContain('<dt>Situação</dt><dd>Ativa</dd>');
    expect(h).toContain('<dt>Abertura</dt><dd class="num-tabular">31/01/2020</dd>');
    expect(h).toContain('<dt>Natureza jurídica</dt><dd>Sociedade Empresária Limitada</dd>');
    expect(h).toContain('Consultada em 24/11/2026 12:00');

    expect(valorDe(h, 'razao_social')).toBe('Comércio Fictício Ltda');
    expect(valorDe(h, 'ie')).toBe('123456789');
    expect(valorDe(h, 'cep')).toBe('69000000');
    expect(h).not.toContain('type="date"');
    expect(h.indexOf('id="rotulo-cnpj"')).toBe(-1); // sem o nó do CNPJ (vem do painel)
    expect([...h.matchAll(/<h3 id="h-ficha-([a-z]+)"/g)].map((m) => m[1])).toEqual(['identificacao', 'endereco', 'atividades', 'contato', 'situacao']);
    expect(h).toContain('class="secao-ficha cartao-12"');
    expect(h).toContain('class="secao-ficha cartao-7"');
    expect(h).toContain('class="secao-ficha cartao-5"');
    expect(h).toContain('class="campo-ie-linha"');
    expect(h).toContain('id="ficha-ie-isento"');
    expect(h).toMatch(/<option value="DEMAIS" selected="">Demais \(Médio \/ Grande porte\)<\/option>/);
    expect(h).toMatch(/<option value="simples" selected="">Simples Nacional<\/option>/);
    expect(h).toContain('4712-1/00\n4781-4/00</textarea>');
    expect(h).toMatch(/<button class="mx-botao"[^>]*disabled=""[^>]*>Salvar<\/button>/);
    expect(h).toContain('>Atualizar pela Receita</button>');
    expect(h).toMatch(/<button class="mx-botao-secundario"[^>]*disabled=""[^>]*>Descartar<\/button>/);
  });

  it('grade de 12 colunas: Identificação (6+4+2 e 4+4+4); Endereço (3+7+2 e 3+3+3+2+1); Atividades com labels curtos Principal/Secundários', () => {
    const h = render();
    const classe = (c: string) => new RegExp(`<div class="campo([^"]*)"><label for="ficha-${c}"`).exec(h)?.[1] ?? null;
    expect(classe('razao_social')).toBe(' campo-col-6');
    expect(classe('nome_fantasia')).toBe(' campo-col-4');
    expect(classe('ie')).toBe(' campo-col-4');
    expect(classe('porte')).toBe(' campo-col-4');
    expect(classe('regime_receita')).toBe(' campo-col-4');
    expect(classe('cep')).toBe(' campo-col-3');
    expect(classe('logradouro')).toBe(' campo-col-7');
    expect(classe('numero')).toBe(' campo-col-2');
    expect(classe('complemento')).toBe(' campo-col-3');
    expect(classe('bairro')).toBe(' campo-col-3');
    expect(classe('municipio_ibge')).toBe(' campo-col-2 campo-mono');
    expect(classe('uf')).toBe(' campo-col-1');
    // Município (3 col) exibe apenas o nome da cidade sem "Manaus/AM" duplicado sob o IBGE
    expect(h).toContain('<span class="rotulo-campo" id="rotulo-municipio">Município</span><p class="valor-leitura-campo" aria-labelledby="rotulo-municipio">Manaus</p>');
    expect(h).not.toContain('Manaus/AM');
    // Labels curtos em Atividades (CNAE)
    expect(h).toContain('<label for="ficha-cnae_principal" class="rotulo-campo">Principal</label>');
    expect(h).toContain('<label for="ficha-cnae_secundarios" class="rotulo-campo">Secundários</label>');
    expect(h).not.toContain('>CNAE principal<');
    expect(h).not.toContain('>CNAE secundários<');
  });

  it('IE Isento exibe travessão sem repetir ISENTO; Porte nunca mostra badge verde Veio da Receita; MEI trava Regime em Simples Nacional (SIMEI)', () => {
    const padrao = render();
    expect(padrao).not.toContain('Veio da Receita');
    expect(padrao).not.toMatch(/id="ficha-ie-isento"[^>]*checked=""/);

    const isenta = render({ ...ficha, ie: 'ISENTO' });
    expect(isenta).toMatch(/id="ficha-ie-isento"[^>]*checked=""/);
    expect(isenta).toMatch(/id="ficha-ie"[^>]*placeholder="—"/);
    expect(isenta).toMatch(/id="ficha-ie"[^>]*disabled=""/);
    expect(valorDe(isenta, 'ie')).toBe('');

    const mei = render({ ...ficha, porte: 'MEI', regime_receita: 'mei' });
    expect(mei).toContain('Simples Nacional (SIMEI)');
    expect(mei).toMatch(/id="ficha-regime_receita"[^>]*disabled=""/);
    expect(mei).not.toContain('>MEI</option>');
  });

  it('RD-2373: sem o placeholder "Vazio mantém o salvo" e sem as dicas de quantidade', () => {
    const h = render();
    expect(h).not.toContain('Vazio mantém o salvo');
    expect(h).not.toMatch(/[78] números\./);
    expect(h).not.toContain('<span class="dica-campo">dd/mm/aaaa</span>');
    expect(h).toContain('>Dados da Receita</h3>');
    expect(h).not.toContain('Situação na Receita');
  });

  it('rótulo de campo com classe própria (destaque), asterisco obrigatório em Razão social e Número e ligado ao campo pelo id', () => {
    const h = render();
    expect(h).toMatch(/<label for="ficha-razao_social" class="rotulo-campo">Razão social<span class="mx-obrigatorio-ast" aria-hidden="true">\*?<\/span><\/label>/);
    expect(h).toMatch(/id="ficha-razao_social"[^>]*required=""/);
    expect(h).toMatch(/<label for="ficha-numero" class="rotulo-campo">Número<span class="mx-obrigatorio-ast" aria-hidden="true">\*?<\/span><\/label>/);
    expect(h).toMatch(/id="ficha-numero"[^>]*required=""/);
  });

  it('36 A: um retorno por ação: o da prévia da Receita antes dos campos; o do "Salvar", depois da barra de botões', () => {
    const h = render();
    const retornos = [...h.matchAll(/data-resultado-acao/g)].map((m) => m.index);
    expect(retornos).toHaveLength(2);
    const atualizar = h.indexOf('>Atualizar pela Receita</button>');
    const salvar = h.indexOf('>Salvar</button>');
    expect(atualizar).toBeGreaterThan(h.lastIndexOf('</fieldset>'));
    expect(retornos[0]).toBeLessThan(h.indexOf('<fieldset'));
    expect(salvar).toBeGreaterThan(h.lastIndexOf('</fieldset>'));
    expect(retornos[1]).toBeGreaterThan(salvar);
    expect(h).not.toMatch(/class="erro"/);
  });

  it('e-mail e telefone: o campo começa vazio (vazio mantém) e o salvo aparece mascarado, com um Mostrar por campo', () => {
    const h = render();
    expect(valorDe(h, 'email')).toBe('');
    expect(valorDe(h, 'telefone')).toBe('');
    expect(h).toContain('ma****@exemplo.com.br');
    expect(h).toContain('(92) ****-1234');
    expect(h.match(/>Mostrar</g)).toHaveLength(2);
    expect(h).not.toContain('Revelar');
    expect(render({ ...ficha, email_mascarado: null, telefone_mascarado: null })).not.toContain('Mostrar');
  });

  it('a razão social vem da ficha; sem ela, a da empresa', () => {
    expect(valorDe(render({ ...ficha, razao_social: undefined }), 'razao_social')).toBe('Razão da Empresa Fictícia');
  });

  it('sem consulta: estado vazio na leitura de Dados da Receita e inputs vazios; empresa encerrada desliga tudo', () => {
    const h = render(null);
    expect(h).toContain('Ainda não consultada.');
    expect(valorDe(h, 'logradouro')).toBe('');
    expect(h).not.toContain('value="—"');
    const enc = render(ficha, false);
    expect(enc).toMatch(/<button[^>]*disabled=""[^>]*>Atualizar pela Receita</);
    expect(enc).toMatch(/name="razao_social"[^>]*disabled=""|disabled=""[^>]*name="razao_social"/);
  });

  it('CNAE: a descrição oficial aparece sob o campo enquanto o código é o salvo; sem descrição, só a dica', () => {
    const h = render({ ...ficha, cnae_principal_descricao: 'COMÉRCIO VAREJISTA', cnae_secundarios_descritos: [{ codigo: '4712100', descricao: 'MINIMERCADOS' }, { codigo: '4781400', descricao: null }] });
    expect(h).toContain('COMÉRCIO VAREJISTA</span>');
    expect(valorDe(h, 'cnae_principal')).toBe('4711-3/02');
    expect(h).toContain('<li>4712-1/00 · MINIMERCADOS</li>');
    expect(h).not.toContain('<li>4781-4/00</li>');
    expect(h).not.toContain('>4712100');
    expect(textoCnae('123', 'X')).toBe('123 · X');
  });

  it('três estados da ficha e a consulta no fuso da empresa', () => {
    const consultada = { ...toda, receita_fonte: 'x', receita_consultada_em: '2026-11-24T16:00:00.000Z', cnae_secundarios: [], cnae_secundarios_descritos: [] };
    expect(estadoDaFicha(null)).toBe('nunca');
    expect(estadoDaFicha({ ...ficha, receita_consultada_em: null })).toBe('nunca');
    expect(estadoDaFicha(consultada)).toBe('sem_dados');
    expect(estadoDaFicha({ ...consultada, municipio_nome: 'Manaus' })).toBe('com_dados');
    expect(estadoDaFicha(ficha)).toBe('com_dados');
    expect(origemDaConsulta(ficha, 'America/Manaus')).toContain('12:00');
    expect(origemDaConsulta({ ...ficha, receita_consultada_em: null }, 'America/Manaus')).toBeNull();
  });

  it('o componente não grava valor em armazenamento nem em log', () => {
    for (const arq of [join(__dirname, 'ficha-receita.tsx'), join(__dirname, '../../../../../components/revelar-mascarado.tsx')]) {
      expect(readFileSync(arq, 'utf8')).not.toMatch(/localStorage|sessionStorage|console\.|document\.cookie/);
    }
  });

  it('botão Buscar CEP fica ao lado do campo cep: habilitado com 8 dígitos e desabilitado sem 8 dígitos ou quando encerrada', () => {
    const h = render();
    expect(h).toContain('class="campo-cep-linha"');
    expect(h).toMatch(/<button type="button" class="mx-botao-secundario botao-buscar-cep">Buscar CEP<\/button>/);
    const incompleto = render({ ...ficha, cep: '6900' });
    expect(incompleto).toMatch(/<button type="button" class="mx-botao-secundario botao-buscar-cep" disabled="">Buscar CEP<\/button>/);
    const encerrada = render(ficha, false);
    expect(encerrada).toMatch(/<button type="button" class="mx-botao-secundario botao-buscar-cep" disabled="">Buscar CEP<\/button>/);
  });
});
