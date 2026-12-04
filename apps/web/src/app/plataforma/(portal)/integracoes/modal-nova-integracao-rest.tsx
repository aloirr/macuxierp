'use client';
import type { EscopoApiRest } from '@macuxierp/platform-sdk/api-v1';
import type { CredencialApiRestComWebhooks, CredencialApiRestCriada } from '@macuxierp/platform-sdk/portal-api-rest';
import { Dialogo, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useId, useState, useTransition } from 'react';
import { criarCredencialApiRestAcao, editarCredencialApiRestAcao } from '@/lib/acoes-cliente';
import {
  PLACEHOLDER_CODIGO_CONECTOR,
  PLACEHOLDER_NOME_SOFTWARE,
  aplicarPresetEscopos,
  gerarSlugConector,
  validarEdicaoCredencialApiRest,
  validarNovaCredencialApiRest,
} from '@/lib/config/api-rest';
import { resultadoErro } from '@/lib/resultado-acao';
import { MatrizEscoposRest } from './matriz-escopos-rest';

/**
 * Modal "Nova integração" e "Editar integração" (960 px, `tamanho="grande"`):
 * - Zero campo "Sentido";
 * - Nome do software obrigatório (ex.: "Macuxi FDV, WinThor, Simulador") + Código identificador;
 * - Matriz dos 14 recursos em grade equilibrada (7+7) com atalhos oficiais.
 */
export function ModalNovaIntegracaoRest({
  empresaId,
  credencialInicial,
  aoCriar,
  aoEditar,
  aoFechar,
}: {
  empresaId: string;
  credencialInicial?: CredencialApiRestComWebhooks | null;
  aoCriar?: (criada: CredencialApiRestCriada) => void;
  aoEditar?: () => void;
  aoFechar: () => void;
}) {
  const editando = Boolean(credencialInicial);
  const idForm = useId();
  const [nome, setNome] = useState(credencialInicial?.nome ?? '');
  const [codigo, setCodigo] = useState(credencialInicial?.conector_id ?? '');
  const [codigoEditado, setCodigoEditado] = useState(editando);
  const [escopos, setEscopos] = useState<EscopoApiRest[]>(
    credencialInicial ? [...credencialInicial.escopos] : aplicarPresetEscopos('bi_somente_leitura'),
  );
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [pendente, iniciar] = useTransition();
  const [retorno, chaveRetorno, mostrarRetorno, limparRetorno] = useResultado();

  const alterarNome = (valor: string) => {
    setNome(valor);
    if (!editando && !codigoEditado) {
      setCodigo(gerarSlugConector(valor));
    }
  };

  const alterarCodigo = (valor: string) => {
    setCodigo(valor);
    setCodigoEditado(valor.trim() !== '');
  };

  const enviar = () => {
    setCampos({});
    limparRetorno();

    if (editando && credencialInicial) {
      const v = validarEdicaoCredencialApiRest({ nome, escopos });
      if (!v.ok) return setCampos(v.campos);
      iniciar(async () => {
        const r = await editarCredencialApiRestAcao(empresaId, credencialInicial.id, v.dados);
        if (!r.ok) {
          if (Object.keys(r.campos).length > 0) setCampos(r.campos);
          if (r.erro) mostrarRetorno(resultadoErro(r.erro));
          return;
        }
        aoEditar?.();
      });
      return;
    }

    const v = validarNovaCredencialApiRest({ nome, conector_id: codigo, escopos });
    if (!v.ok) return setCampos(v.campos);

    iniciar(async () => {
      const r = await criarCredencialApiRestAcao(empresaId, v.dados);
      if (!r.ok) {
        if (Object.keys(r.campos).length > 0) setCampos(r.campos);
        if (r.erro) mostrarRetorno(resultadoErro(r.erro));
        return;
      }
      aoCriar?.(r.valor);
    });
  };

  return (
    <Dialogo
      titulo={editando ? `Editar integração · ${credencialInicial?.nome}` : 'Nova integração'}
      tamanho="grande"
      aoFechar={aoFechar}
      rodape={
        <div className="barra-acoes">
          <button type="submit" form={idForm} className="mx-botao" disabled={pendente}>
            {pendente
              ? editando
                ? 'Salvando…'
                : 'Gerando chave…'
              : editando
                ? 'Salvar'
                : 'Gerar chave'}
          </button>
          <button type="button" className="mx-botao-secundario" onClick={aoFechar}>
            Cancelar
          </button>
        </div>
      }
    >
      <form
        id={idForm}
        noValidate
        className="formulario"
        onSubmit={(ev) => {
          ev.preventDefault();
          enviar();
        }}
      >
        <label className="campo campo-col-7">
          <span>Nome do software *</span>
          <input
            name="nome"
            type="text"
            value={nome}
            placeholder={PLACEHOLDER_NOME_SOFTWARE}
            maxLength={80}
            autoComplete="off"
            aria-invalid={campos.nome ? true : undefined}
            onChange={(ev) => alterarNome(ev.target.value)}
          />
          {campos.nome && (
            <small className="erro-campo" role="alert">
              {campos.nome}
            </small>
          )}
        </label>

        {editando ? (
          <div className="campo campo-col-5">
            <span>Código identificador</span>
            <p className="valor-leitura mono-rest">{codigo}</p>
          </div>
        ) : (
          <label className="campo campo-col-5">
            <span>Código identificador *</span>
            <input
              name="conector_id"
              type="text"
              className="mono-rest"
              value={codigo}
              placeholder={PLACEHOLDER_CODIGO_CONECTOR}
              maxLength={100}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={campos.conector_id ? true : undefined}
              onChange={(ev) => alterarCodigo(ev.target.value)}
            />
            {campos.conector_id && (
              <small className="erro-campo" role="alert">
                {campos.conector_id}
              </small>
            )}
          </label>
        )}
      </form>

      <div className="secao-divisoria-rest">
        <MatrizEscoposRest
          prefixo={editando ? 'editar' : 'nova'}
          escopos={escopos}
          aoAlterar={setEscopos}
          layout="equilibrado"
          erro={campos.escopos}
        />
      </div>

      <ResultadoAcao resultado={retorno} chave={chaveRetorno} />
    </Dialogo>
  );
}
