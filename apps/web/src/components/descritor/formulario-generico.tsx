'use client';
import Link from 'next/link';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { BotoesDoBloco } from './rodape-da-pagina';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import type { Opcao } from '@/lib/descritor/fontes';
import { fonteComBusca, mapaDeOpcoes, rotuloDoValor } from '@/lib/descritor/busca';
import { classeDoFormulario } from '@/lib/descritor/janela';
import { Abas, AsteriscoObrigatorio, FormularioItens, RegiaoErros, ResultadoAcao, useResultado, type ItemLinha } from '@macuxierp/ui';
import { resultadoErro } from '@/lib/resultado-acao';
import { errosForaDoFormulario, nomesVisiveis, resultadoSemDuplicar, temErros } from '@/lib/descritor/formulario';
import { aposResposta, chaveParaEnvio, novoEstado, type EstadoChave } from '@/lib/descritor/idempotencia';
import { telaFormulario } from '@/lib/telas';
import type { Perfil } from '@macuxierp/platform-sdk';
import type { CampoFormulario, ErrosFormulario, ItemFormulario, TelaFormulario, ValoresFormulario } from '@/lib/descritor/tipos';
import { PainelSegredo } from './painel-segredo';
import { useJanela } from './janela-cadastro';
import { SeletorBusca } from './seletor-busca';
import { escrever } from '@/lib/acoes-cliente';
import {
  aplicarEnderecoNoFormulario,
  buscarCepNoCliente,
  camposEnderecoDoCep,
  cepCompleto,
  textoSucessoCep,
  type MapaCamposEndereco,
} from '@/lib/cep';
import {
  alternarIsentoNoFormulario,
  ehIeIsento,
  ieEstaIsenta,
  trocarIndIeDestNoFormulario,
} from '@/lib/ie-isento';
import { BlocoUnidadesProduto, CAMPOS_BLOCO_UNIDADES_PRODUTO } from '@/components/cadastros/bloco-unidades-produto';
import { BlocoEnderecosCliente, CAMPOS_BLOCO_ENDERECO_PRINCIPAL } from '@/components/cadastros/bloco-enderecos-cliente';

/** Endereço em duas linhas de 12 colunas (padrão de mercado): CEP 2 + Logradouro 8 + Número 2; Complemento 3 + Bairro 3 + Município 4 + UF 2. Única fonte da largura dos campos end_*: a regex de larguraDoCampo não decide o endereço. */
export const LARGURA_ENDERECO: Readonly<Record<string, string>> = {
  end_cep: ' campo-curto campo-inicio-linha', end_logradouro: ' campo-8', end_numero: ' campo-curto',
  end_complemento: ' campo-3', end_bairro: ' campo-3', end_municipio_ibge: ' campo-medio', end_uf: ' campo-curto',
};

/** Linha da NF-e da filial: Emite NF-e 4 + Série 4 + Número inicial 4 (fecha 12). Mapa próprio; não passa pela regex de serie/numero. */
export const LARGURA_NFE: Readonly<Record<string, string>> = { nfe_serie: ' campo-medio', nfe_numero_inicial: ' campo-medio' };

/** Largura do campo na grade de 12 colunas do formulário (regra 11): curto (2), 3, médio (4), longo (6, padrão), 8 ou largo (12). */
export function larguraDoCampo(c: { nome: string; tipo: string; colunas?: number; colunasSe?: (v: Readonly<Record<string, string>>) => number; inicioLinha?: boolean }, valores?: Readonly<Record<string, string>>): string {
  const base = larguraBase(c.colunasSe && valores ? { ...c, colunas: c.colunasSe(valores) } : c);
  return c.inicioLinha && !base.includes('campo-inicio-linha') ? `${base} campo-inicio-linha` : base;
}

function larguraBase(c: { nome: string; tipo: string; colunas?: number }): string {
  if (c.colunas) return ` campo-col-${c.colunas}`;
  if (c.nome in LARGURA_ENDERECO) return LARGURA_ENDERECO[c.nome] as string;
  if (c.nome in LARGURA_NFE) return LARGURA_NFE[c.nome] as string;
  if (c.tipo === 'area') return ' campo-largo';
  if (c.tipo === 'data' || c.tipo === 'numero' || /(^|_)(codigo|uf|cep|telefone|numero|serie|ncm|cfop|quantidade|preco|latitude|longitude|municipio_ibge)(_|$)/.test(c.nome)) return ' campo-curto';
  if (c.tipo === 'cadastro' || c.tipo === 'selecao') return ' campo-medio';
  if (/(observacao|endereco|logradouro|descricao)/.test(c.nome)) return ' campo-largo';
  return '';
}

/** Regra pura: detecta se algum valor ou linha de item mudou em relação ao estado inicial do formulário. */
export function formularioAlterado(
  inicial: ValoresFormulario,
  atual: ValoresFormulario,
  itensIniciais: readonly ItemLinha[] = [],
  itensAtuais: readonly ItemLinha[] = [],
): boolean {
  const chaves = new Set([...Object.keys(inicial), ...Object.keys(atual)]);
  for (const k of chaves) {
    if ((inicial[k] ?? '') !== (atual[k] ?? '')) return true;
  }
  if (itensIniciais.length !== itensAtuais.length) return true;
  for (let i = 0; i < itensAtuais.length; i++) {
    const a = itensAtuais[i];
    const b = itensIniciais[i];
    if (!a || !b) return true;
    if (
      (a.produtoId ?? '') !== (b.produtoId ?? '')
      || a.quantidade !== b.quantidade
      || a.precoUnitarioCentavos !== b.precoUnitarioCentavos
      || a.descontoCentavos !== b.descontoCentavos
    ) return true;
  }
  return false;
}

/**
 * Seletor de opções (cadastro ou lista fixa) com o estilo de campo. Cadastro grande (produto, cliente) usa a busca com sugestões (T-0150) em vez da lista de 200;
 * o valor gravado que a lista não traz mostra o nome (consulta por id) ou "removido", nunca o UUID.
 */
function SeletorOpcoes({ id, rotulo, largura = '', valor, opcoes, onChange, erro, obrigatorio, fonte, rotulos, lembrar, falhou, rotuloVazio = 'Selecione' }: { id: string; rotulo: string; largura?: string; valor: string; opcoes: readonly Opcao[]; onChange: (v: string) => void; erro?: string; obrigatorio?: boolean; fonte?: string; rotulos: ReadonlyMap<string, string>; lembrar: (v: string, r: string) => void; falhou: boolean; rotuloVazio?: string }) {
  const descreve = erro ? `${id}-erro` : undefined;
  return (
    <label className={`campo${largura}`} htmlFor={id}>
      <span>{rotulo}{obrigatorio ? <AsteriscoObrigatorio /> : null}</span>
      {fonte && fonteComBusca(fonte) ? (
        <SeletorBusca id={id} fonte={fonte} rotulo={rotulo} valor={valor} rotuloDoValor={rotuloDoValor(fonte, valor, rotulos, falhou)} obrigatorio={Boolean(obrigatorio)} invalido={Boolean(erro)} descritoPor={descreve}
          aoEscolher={(v, r) => { if (v !== '') lembrar(v, r); onChange(v); }} />
      ) : (
        <select id={id} value={valor} required={Boolean(obrigatorio)} aria-required={obrigatorio || undefined} onChange={(e) => onChange(e.target.value)} aria-invalid={erro ? true : undefined} aria-describedby={descreve}>
          <option value="">{rotuloVazio}</option>
          {valor !== '' && !opcoes.some((o) => o.valor === valor) && <option value={valor}>{rotuloDoValor(fonte ?? '', valor, rotulos, falhou)}</option>}
          {opcoes.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
        </select>
      )}
      {erro && <span id={`${id}-erro`} className="erro-campo">{erro}</span>}
    </label>
  );
}

/** Formulário genérico: campos do descritor, seletores lidos do cadastros (opções vêm do servidor) e itens. A API revalida. */
export function FormularioGenerico({ rota, opcoes, produtos, falhou = false, errosIniciais, perfil, campos, aberto, copia, de, somenteLeitura = false }: { /** Valores do registro de origem (Duplicar, `?de=`), já sem os campos únicos; `de` é o id da origem e entra na `key`: trocar de origem remonta o formulário. */ copia?: ValoresFormulario; de?: string; somenteLeitura?: boolean; rota: string; opcoes: Readonly<Record<string, readonly Opcao[]>>; produtos: readonly Opcao[]; /** A consulta por id dos valores gravados falhou: o rótulo ausente diz que não carregou, não que foi removido. */ falhou?: boolean; errosIniciais?: ErrosFormulario; perfil?: Perfil; campos?: readonly CampoFormulario[]; aberto?: Aberto }) {
  const tela = telaFormulario(rota);
  return tela ? <Formulario key={aberto?.versao ?? (de ? `de-${de}` : 'novo')} tela={tela} opcoes={opcoes} produtos={produtos} falhou={falhou} errosIniciais={errosIniciais} perfil={perfil} campos={perfil && tela.camposDoPerfil ? tela.camposDoPerfil(perfil) : (campos ?? tela.campos)} aberto={aberto} copia={copia} somenteLeitura={somenteLeitura} /> : <p className="erro" role="alert">Formulário não encontrado.</p>;
}

/** Registro aberto na edição: valores iniciais, o original (para o diff do PATCH) e o id. */
export interface Aberto { valores: ValoresFormulario; original: unknown; id: string; /** `If-Match` do PUT. */ versao?: string; itens?: readonly ItemFormulario[] }

/**
 * Barra de botões do formulário: uma só, no rodapé (regra 12). Dentro da janela do cadastro (T-0147) vai para o rodapé da janela, que fica sempre à vista
 * fora da rolagem; antes de montar e sem JavaScript, fica no fim do formulário, como na página.
 */
function BarraDoFormulario({ children }: { children: ReactNode }) {
  const rodape = useJanela()?.rodape;
  return rodape ? createPortal(children, rodape) : <BotoesDoBloco>{children}</BotoesDoBloco>;
}

/** Cancelar (e Voltar, só leitura): na janela é um link para a lista, que também funciona sem JS e fecha passando pela guarda de `alterado` (igual ao X, ← Voltar e Esc); na página, o destino do formulário. */
function SairDoFormulario({ rotulo, destino }: { rotulo: string; destino: string }) {
  const janela = useJanela();
  if (!janela) return <Link className="mx-botao-secundario" href={destino}>{rotulo}</Link>;
  return <Link className="mx-botao-secundario" href={janela.urlDaLista} replace scroll={false} onClick={(e) => { e.preventDefault(); janela.pedirFechar(); }}>{rotulo}</Link>;
}

const CAMPOS_COMERCIAIS = new Set(['filial_id', 'vendedor_id', 'condicao_pagamento_id', 'tabela_preco_id', 'limite_credito_centavos']);
const CAMPOS_FISCAIS = new Set(['ncm', 'cest', 'origem', 'grupo_tributacao', 'producao_propria']);
const NOMES_DE_CADASTRO: Readonly<Record<string, string>> = {
  '/v1/cadastros/clientes': 'razao_social',
  '/v1/cadastros/produtos': 'descricao',
  '/v1/cadastros/filiais': 'razao_social',
  '/v1/cadastros/condicoes-pagamento': 'descricao',
};

function Formulario({ tela, opcoes, produtos, falhou, errosIniciais, perfil, campos, aberto, copia, somenteLeitura }: { copia?: ValoresFormulario; somenteLeitura: boolean; tela: TelaFormulario; opcoes: Readonly<Record<string, readonly Opcao[]>>; produtos: readonly Opcao[]; falhou: boolean; errosIniciais?: ErrosFormulario; perfil?: Perfil; campos: readonly CampoFormulario[]; aberto?: Aberto }) {
  const router = useRouter();
  const janela = useJanela();
  const idForm = useId();
  const valoresIniciais = useMemo<ValoresFormulario>(() => aberto?.valores ?? copia ?? {}, [aberto?.valores, copia]);
  const [valores, setValores] = useState<ValoresFormulario>(valoresIniciais);
  // Rótulos conhecidos (valor → nome): os das opções carregadas e os que a pessoa escolhe na busca. O UUID nunca vai à tela.
  const [rotulos, setRotulos] = useState<ReadonlyMap<string, string>>(() => mapaDeOpcoes([...Object.values(opcoes).flat(), ...produtos]));
  const lembrar = (v: string, r: string) => setRotulos((m) => new Map(m).set(v, r));
  const itensIniciais = useMemo<ItemLinha[]>(() => {
    const t = tela.itens;
    if (!t) return [];
    const doRegistro = aberto?.itens && t.daTexto ? aberto.itens.map((i, n) => (t.daTexto as NonNullable<typeof t.daTexto>)(i, `item-${n + 1}`)) : [];
    return doRegistro.length > 0 ? doRegistro : [t.novoItem('item-1')];
  }, [tela.itens, aberto?.itens]);
  const [itens, setItens] = useState<ItemLinha[]>(itensIniciais);
  const [recarregar, setRecarregar] = useState(false); // a versão do registro ficou velha: a barra oferece recarregar
  const [erros, setErros] = useState<ErrosFormulario>(errosIniciais ?? {});
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const [ocupado, setOcupado] = useState(false);
  const [buscandoCep, setBuscandoCep] = useState<string | null>(null);
  const [retornoCep, setRetornoCep] = useState<Readonly<Record<string, { tom: 'ok' | 'erro'; texto: string }>>>({});
  const [segredo, setSegredo] = useState<{ valor: string; destino: string } | null>(null);
  const estaAlterado = !somenteLeitura && !segredo && formularioAlterado(valoresIniciais, valores, itensIniciais, itens);
  useEffect(() => {
    if (!janela) return;
    janela.marcarAlterado(estaAlterado);
    return () => janela.marcarAlterado(false);
  }, [estaAlterado, janela]);
  const chave = useRef<EstadoChave | null>(null); // uma Idempotency-Key por formulário aberto: reenvio do mesmo corpo não duplica
  const temIndIeDest = campos.some((c) => c.nome === 'ind_ie_dest');
  const temCampoIe = campos.some((c) => c.nome === 'ie');
  const temBlocoUnidades = campos.some((c) => c.nome === 'caixa_master_unidade') && campos.some((c) => c.nome === 'unidade_comercial');
  const ehFormularioCliente = tela.api === '/v1/cadastros/clientes';
  const definirNome = janela?.nomeDoRegistro;
  const atributoNome = NOMES_DE_CADASTRO[tela.api];
  const nome = atributoNome ? aberto?.valores[atributoNome] : undefined;
  useEffect(() => {
    if (!nome || !definirNome) return;
    definirNome(nome);
    return () => definirNome('');
  }, [nome, definirNome]);

  const abaDoCampo = (campo: string) => {
    if (ehFormularioCliente) {
      if (campo.startsWith('end_')) return 'endereco';
      if (CAMPOS_COMERCIAIS.has(campo)) return 'comercial';
    }
    if (temBlocoUnidades) {
      if (CAMPOS_BLOCO_UNIDADES_PRODUTO.has(campo)) return 'unidades';
      if (CAMPOS_FISCAIS.has(campo)) return 'fiscal';
    }
    return 'dados';
  };
  const [aba, mudarAba] = useState(() => abaDoCampo(Object.keys(erros)[0] ?? ''));
  const mostrarErros = (novos: ErrosFormulario) => {
    setErros(novos);
    const primeiro = Object.keys(novos).find((k) => novos[k]);
    if (primeiro) mudarAba(abaDoCampo(primeiro));
  };
  const ieAnteriorRef = useRef<string>(ehIeIsento(valores.ie) ? '' : (valores.ie ?? ''));

  const visiveisAtual: string[] = [...nomesVisiveis(campos, valores)];
  if (ehFormularioCliente) {
    for (const p of ['end', 'end_cob', 'end_ent']) {
      for (const s of ['cep', 'logradouro', 'numero', 'complemento', 'bairro', 'uf', 'codigo_uf', 'municipio_ibge']) {
        const k = `${p}_${s}`;
        if (!visiveisAtual.includes(k)) visiveisAtual.push(k);
      }
    }
  }
  // Erro de um campo que não está no formulário (ex.: cliente_ids): sobe ao topo, no lugar do "Dados inválidos" genérico.
  const orfaos = errosForaDoFormulario(erros, visiveisAtual, Boolean(tela.itens));
  const foraDosItens = Object.keys(erros).some((k) => !k.startsWith('itens.'));
  const destinoAoSair = aberto && tela.edicao?.voltarPara ? tela.edicao.voltarPara(aberto.id) : tela.voltar;
  const aplicarPatchValores = (patch: Record<string, string>) => {
    setValores((x) => ({ ...x, ...patch }));
  };
  const trocar = (nome: string, v: string) => {
    if (nome === 'ind_ie_dest' && temCampoIe) {
      setValores((x) => {
        const { proximo, novaIeAnterior } = trocarIndIeDestNoFormulario(x, v, ieAnteriorRef.current);
        ieAnteriorRef.current = novaIeAnterior;
        return proximo;
      });
    } else {
      if (nome === 'ie' && !ehIeIsento(v)) ieAnteriorRef.current = v;
      setValores((x) => ({ ...x, [nome]: v }));
    }
    if (retornoCep[nome]) {
      setRetornoCep((r) => {
        const n = { ...r };
        delete n[nome];
        return n;
      });
    }
  };

  async function consultarEnderecoCep(nomeCampo: string, mapa: MapaCamposEndereco) {
    const valorCep = valores[nomeCampo] ?? '';
    if (ocupado || somenteLeitura || buscandoCep === nomeCampo || !cepCompleto(valorCep)) return;
    setBuscandoCep(nomeCampo);
    setRetornoCep((r) => {
      const n = { ...r };
      delete n[nomeCampo];
      return n;
    });
    const r = await buscarCepNoCliente(valorCep);
    setBuscandoCep(null);
    if (!r.ok) {
      setRetornoCep((atual) => ({ ...atual, [nomeCampo]: { tom: 'erro', texto: r.erro } }));
      return;
    }
    const { proximo, alterados } = aplicarEnderecoNoFormulario(valores, mapa, r.endereco);
    setValores(proximo);
    if (alterados.length > 0) {
      setErros((e) => {
        const n = { ...e };
        for (const c of alterados) delete n[c];
        return n;
      });
    }
    setRetornoCep((atual) => ({ ...atual, [nomeCampo]: { tom: 'ok', texto: textoSucessoCep(r.endereco) } }));
  }

  async function enviar(ev: React.FormEvent) {
    ev.preventDefault();
    limpar();
    const valoresEnvio =
      temIndIeDest && temCampoIe && ieEstaIsenta(valores, true)
        ? { ...valores, ie: 'ISENTO', ind_ie_dest: '2' }
        : valores;
    const linhas = itens.map((i) => tela.itens?.paraTexto(i) ?? { produto_id: '', quantidade: '', preco: '' });
    const e = tela.validar(valoresEnvio, linhas, perfil);
    mostrarErros(e);
    if (temErros(e)) return;
    // Edição: só o que mudou vai no PATCH; sem mudança não há o que enviar.
    const completo = tela.edicao?.metodo === 'PUT'; // PUT leva o corpo inteiro; PATCH, só o que mudou
    const patch = tela.edicao && !completo && aberto && perfil ? tela.edicao.montarPatch(valoresEnvio, aberto.original, perfil) : undefined;
    if (tela.edicao && !completo && patch === null) return mostrar(resultadoErro('Nada foi alterado.'));
    setOcupado(true);
    setRecarregar(false);
    const corpo = tela.edicao && !completo ? patch : tela.montar(valoresEnvio, linhas, perfil);
    const estado = chaveParaEnvio(chave.current ?? novoEstado(tela.novaChave), corpo, tela.novaChave);
    chave.current = estado;
    const r = await escrever({ metodo: tela.edicao && aberto ? (tela.edicao.metodo ?? 'PATCH') : 'POST', caminho: tela.edicao && aberto ? `${tela.api}/${aberto.id}` : tela.api, corpo, idempotencia: estado.chave, ...(completo && aberto?.versao ? { versao: aberto.versao } : {}) });
    chave.current = aposResposta(estado, Boolean(r.definitivo));
    setOcupado(false);
    // Senha provisória (RN-CORE-10): aparece uma vez; a tela só segue depois que a pessoa a anotar.
    if (r.ok && r.segredo) return setSegredo({ valor: r.segredo, destino: r.id ? tela.depois(r.id) : tela.voltar });
    if (r.ok && janela) { janela.marcarAlterado(false); return janela.salvou(); } // dentro da janela: fecha, atualiza a lista e avisa (não vai a outra página)
    if (r.ok && r.id) return router.push(tela.depois(r.id));
    if (r.ok) return router.push(tela.voltar);
    mostrarErros(r.campos ?? {});
    const falha = tela.edicao?.falha?.(r);
    if (falha?.recarregar) setRecarregar(true);
    mostrar(resultadoErro(falha?.mensagem ?? r.mensagem));
  }

  if (somenteLeitura) {
    // T-0129: perfil sem a ação `editar` da página (paginaEditavel). Dado só de leitura vira texto, não caixa de campo; sem enviar.
    const visiveis = campos.filter((c) => !c.mostrarSe || c.mostrarSe(valores));
    const texto = (c: CampoFormulario): string => {
      const v = valores[c.nome] ?? '';
      if (c.tipo === 'cadastro') return rotuloDoValor(c.fonte ?? '', v, rotulos, falhou);
      if (c.tipo === 'selecao') return (c.opcoes ?? []).find((o) => o.valor === v)?.rotulo ?? v;
      return v;
    };
    return (
      <div className="formulario formulario-leitura">
        <dl className="dados">
          {visiveis.map((c) => <div key={c.nome} className={c.tipo === 'area' ? 'dado-linha-inteira' : undefined}><dt>{c.rotulo}</dt><dd>{texto(c) || '—'}</dd></div>)}
        </dl>
        {tela.itens && <Itens tela={tela.itens} itens={itens} rotulos={rotulos} lembrar={lembrar} falhou={falhou} onChange={setItens} erros={{}} temErroExterno={false} desabilitado />}
        <BarraDoFormulario>
          <SairDoFormulario rotulo={janela ? 'Fechar' : 'Voltar'} destino={destinoAoSair} />
        </BarraDoFormulario>
      </div>
    );
  }

  const renderizar = (c: CampoFormulario) => {
    if (temBlocoUnidades && CAMPOS_BLOCO_UNIDADES_PRODUTO.has(c.nome)) {
      if (c.nome !== 'unidade_comercial') return null;
      return <BlocoUnidadesProduto key="__unidades_produto" valores={valores} erros={erros} ocupado={ocupado} onChange={trocar} />;
    }
    if (ehFormularioCliente && CAMPOS_BLOCO_ENDERECO_PRINCIPAL.has(c.nome)) {
      return null;
    }
    const id = `campo-${c.nome}`;
    if (c.tipo === 'cadastro' || c.tipo === 'selecao') {
      const lista = c.tipo === 'cadastro' ? (opcoes[c.nome] ?? []) : (c.opcoes ?? []).map((o) => ({ valor: o.valor, rotulo: o.rotulo }));
      return <SeletorOpcoes key={c.nome} largura={larguraDoCampo(c, valores)} id={id} rotulo={c.rotulo} valor={valores[c.nome] ?? ''} opcoes={lista} onChange={(v) => trocar(c.nome, v)} erro={erros[c.nome]} obrigatorio={c.obrigatorio} {...(c.tipo === 'cadastro' && c.fonte ? { fonte: c.fonte } : {})} rotulos={rotulos} lembrar={lembrar} falhou={falhou} rotuloVazio={c.nome === 'porte' ? 'Selecione...' : 'Selecione'} />;
    }
    if (c.nome === 'ie' && temIndIeDest) {
      const isento = ieEstaIsenta(valores, temIndIeDest);
      const ieObrigatorio = Boolean(c.obrigatorio) && !isento;
      return (
        <div key={c.nome} className={`campo${larguraDoCampo(c, valores)}`}>
          <label className="rotulo-campo-ie" htmlFor={id}>{c.rotulo}{ieObrigatorio ? <AsteriscoObrigatorio /> : null}</label>
          <div className="campo-ie-linha">
            <input
              id={id}
              type="text"
              placeholder={isento ? '—' : c.marcador}
              lang="pt-BR"
              required={ieObrigatorio}
              aria-required={ieObrigatorio || undefined}
              value={isento ? '' : (valores[c.nome] ?? '')}
              disabled={ocupado || isento}
              onChange={(e) => trocar(c.nome, e.target.value)}
              aria-invalid={erros[c.nome] ? true : undefined}
              aria-describedby={erros[c.nome] ? `${id}-erro` : undefined}
            />
            <label className="checkbox-isento" htmlFor={`${id}-isento`}>
              <input
                id={`${id}-isento`}
                className="mx-checkbox"
                type="checkbox"
                checked={isento}
                disabled={ocupado}
                onChange={(e) => {
                  setValores((x) => {
                    const { proximo, novaIeAnterior } = alternarIsentoNoFormulario(x, e.target.checked, ieAnteriorRef.current, temIndIeDest);
                    ieAnteriorRef.current = novaIeAnterior;
                    return proximo;
                  });
                }}
              />
              <span>Isento</span>
            </label>
          </div>
          {c.ajuda && <small className="apoio">{c.ajuda}</small>}
          {erros[c.nome] && <span id={`${id}-erro`} className="erro-campo">{erros[c.nome]}</span>}
        </div>
      );
    }
    const mapaCep = c.tipo === 'texto' ? camposEnderecoDoCep(c.nome, visiveisAtual) : null;
    if (mapaCep) {
      const avisoCep = retornoCep[c.nome];
      return (
        <div key={c.nome} className={`campo${larguraDoCampo(c, valores)}`}>
          <label className="rotulo-campo-cep" htmlFor={id}>{c.rotulo}{c.obrigatorio ? <AsteriscoObrigatorio /> : null}</label>
          <div className="campo-cep-linha">
            <input
              id={id}
              type="text"
              placeholder={c.marcador}
              lang="pt-BR"
              required={Boolean(c.obrigatorio)}
              aria-required={c.obrigatorio || undefined}
              value={valores[c.nome] ?? ''}
              onChange={(e) => trocar(c.nome, e.target.value)}
              aria-invalid={erros[c.nome] ? true : undefined}
              aria-describedby={erros[c.nome] ? `${id}-erro` : undefined}
            />
            <button
              type="button"
              className="mx-botao-secundario botao-buscar-cep"
              disabled={ocupado || somenteLeitura || buscandoCep === c.nome || !cepCompleto(valores[c.nome])}
              onClick={() => void consultarEnderecoCep(c.nome, mapaCep)}
            >
              {buscandoCep === c.nome ? 'Buscando…' : 'Buscar CEP'}
            </button>
          </div>
          {avisoCep && <span className={`retorno-cep retorno-cep--${avisoCep.tom}`} role="status">{avisoCep.texto}</span>}
          {c.ajuda && <small className="apoio">{c.ajuda}</small>}
          {erros[c.nome] && <span id={`${id}-erro`} className="erro-campo">{erros[c.nome]}</span>}
        </div>
      );
    }
    return (
      <label key={c.nome} className={`campo${larguraDoCampo(c, valores)}`} htmlFor={id}>
        <span>{c.rotulo}{c.obrigatorio ? <AsteriscoObrigatorio /> : null}</span>
        {c.tipo === 'area' ? <textarea id={id} rows={3} required={Boolean(c.obrigatorio)} aria-required={c.obrigatorio || undefined} value={valores[c.nome] ?? ''} onChange={(e) => trocar(c.nome, e.target.value)} aria-invalid={erros[c.nome] ? true : undefined} aria-describedby={erros[c.nome] ? `${id}-erro` : undefined} /> : <input id={id} type={c.tipo === 'data' ? 'date' : 'text'} placeholder={c.marcador} lang="pt-BR" required={Boolean(c.obrigatorio)} aria-required={c.obrigatorio || undefined} inputMode={c.tipo === 'numero' ? 'decimal' : undefined} value={valores[c.nome] ?? ''} onChange={(e) => trocar(c.nome, e.target.value)} aria-invalid={erros[c.nome] ? true : undefined} aria-describedby={erros[c.nome] ? `${id}-erro` : undefined} />}
        {c.ajuda && <small className="apoio">{c.ajuda}</small>}
        {erros[c.nome] && <span id={`${id}-erro`} className="erro-campo">{erros[c.nome]}</span>}
      </label>
    );
  };
  const visiveis = campos.filter((c) => !c.mostrarSe || c.mostrarSe(valores));
  const painel = (id: string, rotulo: string) => ({
    id,
    rotulo,
    conteudo: (
      <div className={classeDoFormulario(tela)}>
        {visiveis.filter((c) => abaDoCampo(c.nome) === id).map(renderizar)}
        {id === 'endereco' && <BlocoEnderecosCliente valores={valores} erros={erros} ocupado={ocupado} onPatch={aplicarPatchValores} />}
      </div>
    ),
  });
  const abas = ehFormularioCliente || temBlocoUnidades ? [
    painel('dados', 'Dados cadastrais'),
    ...(ehFormularioCliente
      ? [painel('endereco', 'Endereço'), ...(visiveis.some((c) => CAMPOS_COMERCIAIS.has(c.nome)) ? [painel('comercial', 'Comercial')] : [])]
      : [painel('unidades', 'Unidades'), ...(visiveis.some((c) => CAMPOS_FISCAIS.has(c.nome)) ? [painel('fiscal', 'Fiscal')] : [])]),
  ] : null;
  return (
    <form id={idForm} className={classeDoFormulario(tela)} onSubmit={(ev) => void enviar(ev)} noValidate aria-busy={ocupado}>
      {!tela.itens && <RegiaoErros temErro={temErros(erros) || resultado !== null} />}
      {orfaos.length > 0 && <div style={{ gridColumn: '1 / -1' }}><ResultadoAcao resultado={resultadoErro(orfaos.join(' '))} chave={chaveResultado} /></div>}
      {abas ? <Abas rotulo={ehFormularioCliente ? 'Cliente' : 'Produto'} abas={abas} ativa={aba} aoMudar={mudarAba} /> : visiveis.map(renderizar)}
      {tela.itens && <Itens tela={tela.itens} itens={itens} rotulos={rotulos} lembrar={lembrar} falhou={falhou} onChange={setItens} erros={erros} temErroExterno={foraDosItens || resultado !== null} />}
      {tela.itens?.totalTexto && <p className="total-pedido" aria-live="polite">Total do pedido: <span data-testid="total-pedido">{tela.itens.totalTexto(itens.map((i) => tela.itens?.paraTexto(i) ?? { produto_id: '', quantidade: '', preco: '' }))}</span></p>}
      <BarraDoFormulario>
        <button className="mx-botao" type="submit" form={idForm} disabled={ocupado}>{ocupado ? 'Enviando…' : tela.enviar}</button>
        {recarregar && <button className="mx-botao-secundario" type="button" onClick={() => router.refresh()}>{tela.edicao?.rotuloRecarregar ?? 'Recarregar'}</button>}
        <SairDoFormulario rotulo="Cancelar" destino={destinoAoSair} />
      </BarraDoFormulario>
      {/* 36 A: o retorno do envio fica logo abaixo da fila do botão Enviar */}
      <ResultadoAcao resultado={resultadoSemDuplicar(resultado, orfaos)} chave={chaveResultado} />
      {segredo && <PainelSegredo titulo="Senha provisória" rotulo="Entregue esta senha à pessoa:" valor={segredo.valor} aviso={tela.avisoSegredo ?? ''} aoFechar={() => { const d = segredo.destino; setSegredo(null); router.push(d); }} />}
    </form>
  );
}

/** Itens do pedido na `FormularioItens` da ui: erros do módulo (`itens.N.campo`) viram mensagem da linha. */
function Itens({ tela, itens, rotulos, lembrar, falhou, onChange, erros, temErroExterno, desabilitado = false }: { rotulos: ReadonlyMap<string, string>; lembrar: (v: string, r: string) => void; falhou: boolean; desabilitado?: boolean; tela: NonNullable<TelaFormulario['itens']>; itens: ItemLinha[]; onChange: (i: ItemLinha[]) => void; erros: ErrosFormulario; temErroExterno: boolean }) {
  const porLinha: Record<string, string> = {};
  for (const [k, m] of Object.entries(erros)) {
    const n = /^itens\.(\d+)\./.exec(k)?.[1];
    const linha = n === undefined ? undefined : itens[Number(n)];
    if (linha) porLinha[linha.chave] = porLinha[linha.chave] ? `${porLinha[linha.chave]}; ${m}` : m;
  }
  for (const l of itens) {
    const e = tela.erroItem?.(l);
    if (e) porLinha[l.chave] = porLinha[l.chave] ? `${porLinha[l.chave]}; ${e}` : e;
  }
  return (
    <div style={{ margin: "0 0 16px" }}>
      {erros.itens && <p className="erro" role="alert">{erros.itens}</p>}
      <FormularioItens
        temErroExterno={temErroExterno}
        desabilitado={desabilitado}
        itens={itens}
        aoMudar={onChange}
        novoItem={tela.novoItem}
        calcularTotal={tela.calcularTotal}
        formatarCentavos={tela.formatarCentavos}
        erros={porLinha}
        legenda="Itens do pedido"
        renderSeletorProduto={({ valor, aoEscolher, rotulo, desabilitado }) => (
          <SeletorBusca fonte={tela.fonte} rotulo={rotulo} valor={valor ?? ''} desabilitado={desabilitado} rotuloDoValor={rotuloDoValor(tela.fonte, valor ?? '', rotulos, falhou)}
            aoEscolher={(v, r) => { if (v !== '') lembrar(v, r); aoEscolher(v || null); }} />
        )}
      />
    </div>
  );
}
