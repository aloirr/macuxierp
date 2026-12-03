'use client';
import { MSG_SEM_LICENCA } from '@macuxierp/integracao-fdv/contracts';
import { Dialogo, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useId, useReducer, useState, useTransition } from 'react';
import { gerarChaveEntradaAcao, salvarCredencialFdvAcao } from '@/lib/acoes-cliente';
import { estadoDaChave, reduzirChave, validarConectorId } from '@/lib/config/entrada';
import { AJUDA_CODIGO_LIVRE } from '@/lib/config/entrada-textos';
import { AMBIENTES_FDV } from '@/lib/config/integracao-fdv';
import { NOME_PADRAO_ENTRADA, NOME_PADRAO_SAIDA } from '@/lib/config/ligacoes';
import { RETORNOS_FDV, textoDaFalha } from '@/lib/config/operacao-fdv';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import { DialogoChave } from '../empresas/[id]/ligacao-entrada';
import { LIMITE_NOME_INTEGRACAO, validarNomeIntegracao } from './editar-integracao';

type Sentido = 'entrada' | 'saida';

/**
 * Botão "+ Nova integração" (rodapé da tela Integração, Regra 12) + diálogo único para criar tanto nova entrada
 * ("Sistema do cliente → ERP") quanto nova saída ("ERP → Macuxi FDV") na empresa ativa (v0.3.46, I1).
 */
export function BotaoNovaIntegracao({
  empresaId,
  moduloFdvLicenciado,
}: {
  empresaId: string;
  moduloFdvLicenciado: boolean;
}) {
  const router = useRouter();
  const idForm = useId();
  const [aberto, setAberto] = useState(false);
  const [sentido, setSentido] = useState<Sentido>('entrada');
  const [codigo, setCodigo] = useState('');
  const [nome, setNome] = useState('');
  const [ambiente, setAmbiente] = useState('teste');
  const [chaveSaida, setChaveSaida] = useState('');
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [pendente, iniciar] = useTransition();
  const [chaveGerada, despacharChave] = useReducer(reduzirChave, undefined, estadoDaChave);
  const [rPagina, kPagina, mostrarPagina, limparPagina] = useResultado();
  const [rModal, kModal, mostrarModal, limparModal] = useResultado();

  const limparCampos = () => {
    setCodigo('');
    setNome('');
    setAmbiente('teste');
    setChaveSaida('');
    setCampos({});
    limparModal();
  };

  const abrir = () => {
    limparCampos();
    limparPagina();
    setSentido('entrada');
    setAberto(true);
  };

  const enviar = () => {
    setCampos({});
    limparModal();
    const errosLocais: Record<string, string> = {};
    const nomeTrim = nome.trim();
    if (nomeTrim !== '') {
      const vn = validarNomeIntegracao(nomeTrim);
      if (!vn.ok) errosLocais.nome = vn.erro;
    }
    if (sentido === 'entrada') {
      const vc = validarConectorId(codigo);
      if (!vc.ok) errosLocais.conector_id = vc.erro;
      if (Object.keys(errosLocais).length > 0) return setCampos(errosLocais);
      iniciar(async () => {
        const r = await gerarChaveEntradaAcao(empresaId, codigo, nomeTrim || undefined);
        if (!r.ok) {
          if (Object.keys(r.campos).length > 0) setCampos(r.campos);
          else mostrarModal(resultadoErro(r.erro || 'Não foi possível criar a integração.'));
          return;
        }
        setAberto(false);
        limparCampos();
        despacharChave({ tipo: 'gerada', chave: r.valor.chave });
        router.refresh();
      });
      return;
    }
    if (!moduloFdvLicenciado) return;
    if (codigo.trim() === '') errosLocais.conector_id = 'Informe o código.';
    if (chaveSaida.trim() === '') errosLocais.chave = 'Informe a chave.';
    if (Object.keys(errosLocais).length > 0) return setCampos(errosLocais);
    iniciar(async () => {
      const r = await salvarCredencialFdvAcao(empresaId, {
        conector_id: codigo,
        ambiente,
        chave: chaveSaida,
        ...(nomeTrim ? { nome: nomeTrim } : {}),
        anterior_id: null,
      });
      if (!r.ok) {
        if (Object.keys(r.campos).length > 0) setCampos(r.campos);
        else mostrarModal(resultadoErro(textoDaFalha(r.erro, true)));
        return;
      }
      setAberto(false);
      limparCampos();
      mostrarPagina(resultadoSucesso(RETORNOS_FDV.chaveSalva));
      router.refresh();
    });
  };

  const bloqueadoCriar = pendente || (sentido === 'saida' && !moduloFdvLicenciado);

  return (
    <>
      <div className="rodape-pagina rodape-estatico">
        <button type="button" className="mx-botao" onClick={abrir}>
          + Nova integração
        </button>
        <ResultadoAcao resultado={rPagina} chave={kPagina} />
      </div>
      {aberto && (
        <Dialogo
          titulo="Nova integração"
          tamanho="media"
          aoFechar={() => setAberto(false)}
          rodape={
            <div className="barra-acoes">
              <button type="submit" form={idForm} className="mx-botao" disabled={bloqueadoCriar}>
                Criar
              </button>
              <button type="button" className="mx-botao-secundario" onClick={() => setAberto(false)}>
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
            <label className={`campo ${sentido === 'saida' ? 'campo-col-4' : 'campo-col-6'}`}>
              <span>Sentido</span>
              <select
                name="sentido"
                value={sentido}
                onChange={(ev) => {
                  setSentido(ev.target.value as Sentido);
                  setCampos({});
                  limparModal();
                }}
              >
                <option value="entrada">{NOME_PADRAO_ENTRADA}</option>
                <option value="saida">{NOME_PADRAO_SAIDA}</option>
              </select>
            </label>
            <label className={`campo ${sentido === 'saida' ? 'campo-col-4' : 'campo-col-6'}`}>
              <span>Código</span>
              <input
                name="conector_id"
                value={codigo}
                maxLength={sentido === 'entrada' ? 100 : 64}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={campos.conector_id ? true : undefined}
                onChange={(ev) => setCodigo(ev.target.value)}
              />
              {campos.conector_id ? (
                <small className="erro-campo" role="alert">
                  {campos.conector_id}
                </small>
              ) : (
                sentido === 'entrada' && <small className="apoio">{AJUDA_CODIGO_LIVRE}</small>
              )}
            </label>
            {sentido === 'saida' && (
              <label className="campo campo-col-4">
                <span>Ambiente</span>
                <select name="ambiente" value={ambiente} onChange={(ev) => setAmbiente(ev.target.value)}>
                  {AMBIENTES_FDV.map(([v, r]) => (
                    <option key={v} value={v}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className={`campo ${sentido === 'saida' ? 'campo-col-6' : 'campo-largo'}`}>
              <span>Nome</span>
              <input
                name="nome"
                value={nome}
                placeholder={sentido === 'entrada' ? NOME_PADRAO_ENTRADA : NOME_PADRAO_SAIDA}
                maxLength={LIMITE_NOME_INTEGRACAO + 20}
                autoComplete="off"
                aria-invalid={campos.nome ? true : undefined}
                onChange={(ev) => setNome(ev.target.value)}
              />
              {campos.nome && (
                <small className="erro-campo" role="alert">
                  {campos.nome}
                </small>
              )}
            </label>
            {sentido === 'saida' && !moduloFdvLicenciado && (
              <p className="faixa-aviso" role="status">
                {MSG_SEM_LICENCA}
              </p>
            )}
            {sentido === 'saida' && (
              <label className="campo campo-col-6">
                <span>Chave</span>
                <input
                  name="chave"
                  type="password"
                  value={chaveSaida}
                  maxLength={512}
                  autoComplete="new-password"
                  spellCheck={false}
                  aria-invalid={campos.chave ? true : undefined}
                  onChange={(ev) => setChaveSaida(ev.target.value)}
                />
                {campos.chave && (
                  <small className="erro-campo" role="alert">
                    {campos.chave}
                  </small>
                )}
              </label>
            )}
          </form>
          <ResultadoAcao resultado={rModal} chave={kModal} />
        </Dialogo>
      )}
      {chaveGerada.chave && <DialogoChave estado={chaveGerada} aoAcionar={despacharChave} />}
    </>
  );
}
