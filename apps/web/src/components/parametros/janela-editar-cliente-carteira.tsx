'use client';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Perfil } from '@macuxierp/platform-sdk';
import { Abas, AsteriscoObrigatorio, Dialogo, RegiaoErros, ResultadoAcao, useResultado } from '@macuxierp/ui';
import type { ClienteParaEdicaoCarteira, Leitura } from '@/app/(shell)/parametros/carteira/acoes';
import { BlocoEnderecosCliente, CAMPOS_BLOCO_ENDERECO_PRINCIPAL } from '@/components/cadastros/bloco-enderecos-cliente';
import { formularioAlterado, larguraDoCampo } from '@/components/descritor/formulario-generico';
import { SeletorBusca } from '@/components/descritor/seletor-busca';
import { escrever, lerClienteParaEdicaoNaCarteira } from '@/lib/acoes-cliente';
import { fonteComBusca, mapaDeOpcoes, rotuloDoValor } from '@/lib/descritor/busca';
import { errosForaDoFormulario, nomesVisiveis, resultadoSemDuplicar, temErros } from '@/lib/descritor/formulario';
import { aposResposta, chaveParaEnvio, novoEstado, type EstadoChave } from '@/lib/descritor/idempotencia';
import type { CampoFormulario, ErrosFormulario, ValoresFormulario } from '@/lib/descritor/tipos';
import { alternarIsentoNoFormulario, ehIeIsento, ieEstaIsenta, trocarIndIeDestNoFormulario } from '@/lib/ie-isento';
import { resultadoErro } from '@/lib/resultado-acao';
import { EDITAR_CLIENTE } from '@/lib/telas/cadastros';

const CAMPOS_COMERCIAIS: ReadonlySet<string> = new Set([
  'filial_id',
  'vendedor_id',
  'condicao_pagamento_id',
  'tabela_preco_id',
  'limite_credito_centavos',
]);

type AbaClienteId = 'dados' | 'endereco' | 'comercial';

/** Determina em qual aba o primeiro campo com erro está, para foco automático na validação. */
export function abaDoPrimeiroErroCliente(erros: ErrosFormulario): AbaClienteId | null {
  const chaves = Object.keys(erros);
  if (chaves.length === 0) return null;
  for (const k of chaves) {
    if (k.startsWith('end_') || CAMPOS_BLOCO_ENDERECO_PRINCIPAL.has(k)) return 'endereco';
    if (CAMPOS_COMERCIAIS.has(k)) return 'comercial';
    return 'dados';
  }
  return 'dados';
}

export interface ClienteSalvoNaCarteira {
  id: string;
  nome: string;
  uf: string | null;
  vendedorId: string | null;
  valores: ValoresFormulario;
}

export interface PropsJanelaEditarClienteCarteira {
  clienteId: string;
  nomeInicial?: string;
  perfil: Perfil;
  aoFechar: () => void;
  aoSalvar: (salvo: ClienteSalvoNaCarteira) => void;
  lerCliente?: (id: string) => Promise<Leitura<ClienteParaEdicaoCarteira>>;
  escreverCliente?: typeof escrever;
}

/**
 * ERP-UI-07: Editor oficial de cliente em popup (`Dialogo tamanho="grande"`, 960 px) diretamente sobre Parâmetros › Carteira.
 * - Abas oficiais: `Dados cadastrais` · `Endereço` (`BlocoEnderecosCliente` com IBGE) · `Comercial`.
 * - Respeita integralmente as permissões por campo (ex.: `limite_credito_centavos` só com `cadastros.cliente.credito`).
 * - Confirma descarte ("Descartar as alterações?") via `alterado` + `rodape={({ pedirFechar }) => ...}` (Regra F12).
 * - Grava via `PATCH /v1/cadastros/clientes/:id` sem sair da Carteira nem perder vendedor, busca, checkboxes ou rolagem.
 */
export function JanelaEditarClienteCarteira({
  clienteId,
  nomeInicial,
  perfil,
  aoFechar,
  aoSalvar,
  lerCliente = lerClienteParaEdicaoNaCarteira,
  escreverCliente = escrever,
}: PropsJanelaEditarClienteCarteira) {
  const idForm = useId();
  const [carregando, setCarregando] = useState(true);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  const [dados, setDados] = useState<ClienteParaEdicaoCarteira | null>(null);
  const [abaAtiva, setAbaAtiva] = useState<AbaClienteId>('dados');
  const [valores, setValores] = useState<ValoresFormulario>({});
  const [rotulos, setRotulos] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [erros, setErros] = useState<ErrosFormulario>({});
  const [ocupado, setOcupado] = useState(false);
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const chave = useRef<EstadoChave | null>(null);
  const ieAnteriorRef = useRef('');

  useEffect(() => {
    let ativo = true;
    setCarregando(true);
    setErroCarga(null);
    setDados(null);
    setErros({});
    limpar();
    chave.current = null;
    setAbaAtiva('dados');
    void lerCliente(clienteId).then((r) => {
      if (!ativo) return;
      setCarregando(false);
      if (!r.ok) {
        setErroCarga(r.mensagem);
        return;
      }
      setDados(r.dados);
      setValores(r.dados.valores);
      setRotulos(mapaDeOpcoes(Object.values(r.dados.opcoes).flat()));
      ieAnteriorRef.current = ehIeIsento(r.dados.valores.ie) ? '' : (r.dados.valores.ie ?? '');
    });
    return () => {
      ativo = false;
    };
  }, [clienteId, lerCliente, limpar]);

  const campos = useMemo<readonly CampoFormulario[]>(
    () => EDITAR_CLIENTE.camposDoPerfil?.(perfil) ?? EDITAR_CLIENTE.campos,
    [perfil],
  );

  const temLimiteCredito = campos.some((c) => c.nome === 'limite_credito_centavos');
  const camposDados = useMemo(
    () => campos.filter((c) => !CAMPOS_COMERCIAIS.has(c.nome) && !CAMPOS_BLOCO_ENDERECO_PRINCIPAL.has(c.nome)),
    [campos],
  );
  const camposComerciais = useMemo(
    () => campos.filter((c) => CAMPOS_COMERCIAIS.has(c.nome)),
    [campos],
  );

  const estaAlterado = Boolean(dados && formularioAlterado(dados.valores, valores));
  const temIndIeDest = campos.some((c) => c.nome === 'ind_ie_dest');
  const temCampoIe = campos.some((c) => c.nome === 'ie');
  const nomeExibido = valores.nome_fantasia?.trim() || valores.razao_social?.trim() || nomeInicial?.trim() || '';
  const titulo = nomeExibido ? `Editar cliente · ${nomeExibido}` : 'Editar cliente';

  const lembrar = (v: string, r: string) => setRotulos((m) => new Map(m).set(v, r));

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
    if (erros[nome]) {
      setErros((e) => {
        const n = { ...e };
        delete n[nome];
        return n;
      });
    }
  };

  const visiveisAtual = useMemo(() => {
    const lista = [...nomesVisiveis(campos, valores)];
    for (const p of ['end', 'end_cob', 'end_ent']) {
      for (const s of ['cep', 'logradouro', 'numero', 'complemento', 'bairro', 'uf', 'codigo_uf', 'municipio_ibge']) {
        const k = `${p}_${s}`;
        if (!lista.includes(k)) lista.push(k);
      }
    }
    return lista;
  }, [campos, valores]);

  const orfaos = errosForaDoFormulario(erros, visiveisAtual, false);

  const larguraAjustada = (c: CampoFormulario): string => {
    // MENOS É MAIS: preencher 12 colunas horizontalmente sem coluna vazia em cada aba
    if (c.nome === 'email_nfe') return ' campo-col-12';
    if (c.nome === 'filial_id' || c.nome === 'vendedor_id') return ' campo-col-6';
    if (c.nome === 'condicao_pagamento_id' || c.nome === 'tabela_preco_id') {
      return temLimiteCredito ? ' campo-col-4' : ' campo-col-6';
    }
    if (c.nome === 'limite_credito_centavos') return ' campo-col-4';
    return larguraDoCampo(c, valores);
  };

  const renderizarCampo = (c: CampoFormulario) => {
    const id = `carteira-cli-${c.nome}`;
    const largura = larguraAjustada(c);
    if (c.tipo === 'cadastro' || c.tipo === 'selecao') {
      const lista =
        c.tipo === 'cadastro'
          ? (dados?.opcoes[c.nome] ?? [])
          : (c.opcoes ?? []).map((o) => ({ valor: o.valor, rotulo: o.rotulo }));
      const valor = valores[c.nome] ?? '';
      const erro = erros[c.nome];
      const descreve = erro ? `${id}-erro` : undefined;
      return (
        <label key={c.nome} className={`campo${largura}`} htmlFor={id}>
          <span>{c.rotulo}{c.obrigatorio ? <AsteriscoObrigatorio /> : null}</span>
          {c.tipo === 'cadastro' && c.fonte && fonteComBusca(c.fonte) ? (
            <SeletorBusca
              id={id}
              fonte={c.fonte}
              rotulo={c.rotulo}
              valor={valor}
              rotuloDoValor={rotuloDoValor(c.fonte, valor, rotulos, dados?.falhou ?? false)}
              obrigatorio={Boolean(c.obrigatorio)}
              invalido={Boolean(erro)}
              descritoPor={descreve}
              aoEscolher={(v, r) => {
                if (v !== '') lembrar(v, r);
                trocar(c.nome, v);
              }}
            />
          ) : (
            <select
              id={id}
              value={valor}
              required={Boolean(c.obrigatorio)}
              aria-required={c.obrigatorio || undefined}
              disabled={ocupado}
              onChange={(e) => trocar(c.nome, e.target.value)}
              aria-invalid={erro ? true : undefined}
              aria-describedby={descreve}
            >
              <option value="">{c.nome === 'porte' ? 'Selecione...' : 'Selecione'}</option>
              {valor !== '' && !lista.some((o) => o.valor === valor) && (
                <option value={valor}>{rotuloDoValor(c.fonte ?? '', valor, rotulos, dados?.falhou ?? false)}</option>
              )}
              {lista.map((o) => (
                <option key={o.valor} value={o.valor}>{o.rotulo}</option>
              ))}
            </select>
          )}
          {erro && <span id={`${id}-erro`} className="erro-campo">{erro}</span>}
        </label>
      );
    }

    if (c.nome === 'ie' && temIndIeDest) {
      const isento = ieEstaIsenta(valores, temIndIeDest);
      const ieObrigatorio = Boolean(c.obrigatorio) && !isento;
      return (
        <div key={c.nome} className={`campo${largura}`}>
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

    return (
      <label key={c.nome} className={`campo${largura}`} htmlFor={id}>
        <span>{c.rotulo}{c.obrigatorio ? <AsteriscoObrigatorio /> : null}</span>
        <input
          id={id}
          type={c.tipo === 'data' ? 'date' : 'text'}
          placeholder={c.marcador}
          lang="pt-BR"
          required={Boolean(c.obrigatorio)}
          aria-required={c.obrigatorio || undefined}
          inputMode={c.tipo === 'numero' ? 'decimal' : undefined}
          value={valores[c.nome] ?? ''}
          disabled={ocupado}
          onChange={(e) => trocar(c.nome, e.target.value)}
          aria-invalid={erros[c.nome] ? true : undefined}
          aria-describedby={erros[c.nome] ? `${id}-erro` : undefined}
        />
        {c.ajuda && <small className="apoio">{c.ajuda}</small>}
        {erros[c.nome] && <span id={`${id}-erro`} className="erro-campo">{erros[c.nome]}</span>}
      </label>
    );
  };

  async function enviar(ev: React.FormEvent) {
    ev.preventDefault();
    if (!dados || !EDITAR_CLIENTE.edicao || ocupado) return;
    limpar();
    const valoresEnvio =
      temIndIeDest && temCampoIe && ieEstaIsenta(valores, true)
        ? { ...valores, ie: 'ISENTO', ind_ie_dest: '2' }
        : valores;
    const e = EDITAR_CLIENTE.validar(valoresEnvio, [], perfil);
    setErros(e);
    if (temErros(e)) {
      const abaErro = abaDoPrimeiroErroCliente(e);
      if (abaErro && abaErro !== abaAtiva) setAbaAtiva(abaErro);
      return;
    }
    const patch = EDITAR_CLIENTE.edicao.montarPatch(valoresEnvio, dados.original, perfil);
    if (patch === null) {
      mostrar(resultadoErro('Nada foi alterado.'));
      return;
    }
    setOcupado(true);
    const estado = chaveParaEnvio(chave.current ?? novoEstado(EDITAR_CLIENTE.novaChave), patch, EDITAR_CLIENTE.novaChave);
    chave.current = estado;
    const r = await escreverCliente({
      metodo: EDITAR_CLIENTE.edicao.metodo ?? 'PATCH',
      caminho: `${EDITAR_CLIENTE.api}/${dados.id}`,
      corpo: patch,
      idempotencia: estado.chave,
    });
    chave.current = aposResposta(estado, Boolean(r.definitivo));
    setOcupado(false);
    if (r.ok) {
      aoSalvar({
        id: dados.id,
        nome: valoresEnvio.nome_fantasia?.trim() || valoresEnvio.razao_social?.trim() || nomeInicial || '',
        uf: valoresEnvio.end_uf?.trim().toUpperCase() || null,
        vendedorId: valoresEnvio.vendedor_id?.trim() || null,
        valores: valoresEnvio,
      });
      return;
    }
    const errosApi = r.campos ?? {};
    setErros(errosApi);
    const abaErroApi = abaDoPrimeiroErroCliente(errosApi);
    if (abaErroApi && abaErroApi !== abaAtiva) setAbaAtiva(abaErroApi);
    mostrar(resultadoErro(r.mensagem));
  }

  return (
    <Dialogo
      titulo={titulo}
      tamanho="grande"
      alterado={estaAlterado}
      aoFechar={aoFechar}
      rodape={({ pedirFechar }) =>
        dados ? (
          <>
            <button className="mx-botao" type="submit" form={idForm} disabled={ocupado}>
              {ocupado ? 'Enviando…' : EDITAR_CLIENTE.enviar}
            </button>
            <button className="mx-botao-secundario" type="button" disabled={ocupado} onClick={pedirFechar}>
              Cancelar
            </button>
          </>
        ) : (
          <button className="mx-botao-secundario" type="button" onClick={pedirFechar}>
            Fechar
          </button>
        )
      }
    >
      {carregando && <p className="apoio" role="status">Carregando dados do cliente…</p>}
      {erroCarga && <p className="erro" role="alert">{erroCarga}</p>}
      {dados && (
        <form id={idForm} className="formulario-cliente-abas" onSubmit={(ev) => void enviar(ev)} noValidate aria-busy={ocupado}>
          <RegiaoErros temErro={temErros(erros) || resultado !== null} />
          {orfaos.length > 0 && <ResultadoAcao resultado={resultadoErro(orfaos.join(' '))} chave={chaveResultado} />}
          <Abas
            rotulo="Seções do cliente"
            ativa={abaAtiva}
            aoMudar={(id) => setAbaAtiva(id as AbaClienteId)}
            abas={[
              {
                id: 'dados',
                rotulo: 'Dados cadastrais',
                conteudo: (
                  <div className="formulario formulario-aba">
                    {camposDados.filter((c) => !c.mostrarSe || c.mostrarSe(valores)).map(renderizarCampo)}
                  </div>
                ),
              },
              {
                id: 'endereco',
                rotulo: 'Endereço',
                conteudo: (
                  <div className="formulario formulario-aba">
                    <BlocoEnderecosCliente valores={valores} erros={erros} ocupado={ocupado} onPatch={aplicarPatchValores} />
                  </div>
                ),
              },
              {
                id: 'comercial',
                rotulo: 'Comercial',
                conteudo: (
                  <div className="formulario formulario-aba">
                    {camposComerciais.filter((c) => !c.mostrarSe || c.mostrarSe(valores)).map(renderizarCampo)}
                  </div>
                ),
              },
            ]}
          />
          <ResultadoAcao resultado={resultadoSemDuplicar(resultado, orfaos)} chave={chaveResultado} />
        </form>
      )}
    </Dialogo>
  );
}
