'use client';
import { useCallback, useEffect, useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { EmpresaPlataforma, Plano } from '@macuxierp/platform-sdk';
import { Dialogo, DialogoMotivo, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { lerEmpresaPlataformaAcao, situacaoAcao } from '@/lib/acoes-cliente';
import { codigoExibido, lugarDaEmpresa } from '@/lib/config/empresa';
import type { FormFicha } from '@/lib/config/ficha-edicao';
import { validarMotivo } from '@/lib/config/formularios';
import { resultadoErro } from '@/lib/resultado-acao';
import type { EmpresaPlataformaAberta } from './acoes';
import { FormularioEmpresa, type ControleRodapeNovaEmpresa } from './nova/formulario';
import { FichaReceita } from './[id]/ficha-receita';
import { CampoCnpj, TrocaCnpj } from './[id]/troca-cnpj';

const AVISO_DADO_PESSOAL = 'Não escreva dado pessoal no motivo.';

/**
 * T-0240 (ERP-UI-05 evoluído): Popup "Nova empresa" em `Dialogo tamanho="grande"` (960 px no desktop;
 * folha tela cheia com cabeçalho Azul noite e `← Voltar` 44 px em <= 640 px) diretamente sobre a lista de empresas.
 * - Assistente de 3 etapas (Dados e Endereço · Plano e Licenças · Administrador), sem código manual do FDV.
 * - Barra única no rodapé: principal (`Continuar` / `Criar empresa`) à esquerda; `Etapa anterior` e `Cancelar` à direita.
 */
export function JanelaCriarEmpresa({
  chaveInicial,
  planos = [],
  podeUsarPiloto = false,
  aoFechar,
  aoCriar,
  acaoCriar,
  acaoCriarComPlano,
  acaoConsultarCnpj,
}: {
  chaveInicial: string;
  planos?: readonly Plano[];
  podeUsarPiloto?: boolean;
  aoFechar: () => void;
  aoCriar: (empresa: EmpresaPlataforma) => void;
  acaoCriar?: Parameters<typeof FormularioEmpresa>[0]['acaoCriar'];
  acaoCriarComPlano?: Parameters<typeof FormularioEmpresa>[0]['acaoCriarComPlano'];
  acaoConsultarCnpj?: Parameters<typeof FormularioEmpresa>[0]['acaoConsultarCnpj'];
}) {
  const idForm = useId();
  const [alterado, setAlterado] = useState(false);
  const [pendente, setPendente] = useState(false);
  const [rodapeCtrl, setRodapeCtrl] = useState<ControleRodapeNovaEmpresa | null>(null);

  const etapaAtual = rodapeCtrl?.etapa ?? 1;

  return (
    <Dialogo
      titulo="Nova empresa"
      tamanho="grande"
      alterado={alterado}
      aoFechar={aoFechar}
      rodape={({ pedirFechar }) => (
        <div className="rodape-janela-wizard">
          <div className="rodape-wizard-esquerda">
            {etapaAtual < 3 ? (
              <button
                className="mx-botao"
                type="button"
                disabled={pendente}
                onClick={() => rodapeCtrl?.avancar()}
              >
                Continuar
              </button>
            ) : (
              <button className="mx-botao" type="submit" form={idForm} disabled={pendente}>
                {pendente ? 'Criando empresa…' : 'Criar empresa'}
              </button>
            )}
          </div>
          <div className="rodape-wizard-direita">
            {etapaAtual > 1 && (
              <button
                className="mx-botao-secundario"
                type="button"
                disabled={pendente}
                onClick={() => rodapeCtrl?.voltar()}
              >
                Etapa anterior
              </button>
            )}
            <button
              className="mx-botao-secundario"
              type="button"
              disabled={pendente}
              onClick={pedirFechar}
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
    >
      <FormularioEmpresa
        chaveInicial={chaveInicial}
        planos={planos}
        podeUsarPiloto={podeUsarPiloto}
        emJanela
        idForm={idForm}
        aoAlterar={setAlterado}
        aoMudarPendente={setPendente}
        aoAtualizarRodape={setRodapeCtrl}
        aoCriar={aoCriar}
        acaoCriar={acaoCriar}
        acaoCriarComPlano={acaoCriarComPlano}
        acaoConsultarCnpj={acaoConsultarCnpj}
      />
    </Dialogo>
  );
}

/**
 * ERP-UI-06: Popup "Editar empresa" em `Dialogo tamanho="grande"` (960 px) sobre a lista da Plataforma.
 * - Cabeçalho: `Editar empresa · <nome> (<codigo>)`.
 * - ISOLAMENTO DE CONTEXTO: lê e grava EXCLUSIVAMENTE por rotas administrativas `/v1/plataforma/empresas/:id`
 *   com `empresaId` explícito (`mx_config`), SEM NUNCA trocar a empresa ativa do operador (`mx_acesso` / `mx_filial`).
 * - Confirma descarte ("Descartar as alterações?") via `alterado` + `pedirFechar`.
 */
export function JanelaEditarEmpresa({
  empresaId,
  empresaResumo,
  dadosIniciais = null,
  aoFechar,
  aoSalvarNaLista,
  lerEmpresaAcao = lerEmpresaPlataformaAcao,
  acaoSituacao = situacaoAcao,
}: {
  empresaId: string;
  empresaResumo?: EmpresaPlataforma;
  dadosIniciais?: EmpresaPlataformaAberta | null;
  aoFechar: () => void;
  aoSalvarNaLista: (atualizada: EmpresaPlataforma, aviso: string, fecharPopup?: boolean) => void;
  lerEmpresaAcao?: typeof lerEmpresaPlataformaAcao;
  acaoSituacao?: typeof situacaoAcao;
}) {
  const router = useRouter();
  const inicialCorresponde = dadosIniciais?.empresa.id === empresaId ? dadosIniciais : null;
  const [dados, setDados] = useState<EmpresaPlataformaAberta | null>(inicialCorresponde);
  const [carregando, setCarregando] = useState(!inicialCorresponde);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  const [alterado, setAlterado] = useState(false);
  const [rodapeAlvo, setRodapeAlvo] = useState<HTMLElement | null>(null);
  const [confirmandoSituacao, setConfirmandoSituacao] = useState(false);
  const [chaveSituacao, setChaveSituacao] = useState(() => crypto.randomUUID());
  const [pendenteSituacao, iniciarSituacao] = useTransition();
  const [resultadoSituacao, chaveResultadoSituacao, mostrarSituacao, limparSituacao] = useResultado();

  useEffect(() => {
    if (dadosIniciais?.empresa.id === empresaId) {
      setDados(dadosIniciais);
      setCarregando(false);
      setErroCarga(null);
      return;
    }
    let ativo = true;
    setCarregando(true);
    setErroCarga(null);
    setDados(null);
    void lerEmpresaAcao(empresaId).then((r) => {
      if (!ativo) return;
      setCarregando(false);
      if (!r.ok) {
        setErroCarga(r.erro || 'Não foi possível carregar a empresa.');
        return;
      }
      setDados(r.valor);
    });
    return () => {
      ativo = false;
    };
  }, [empresaId, dadosIniciais, lerEmpresaAcao]);

  const empresaExibida = dados?.empresa ?? empresaResumo ?? null;
  const titulo = empresaExibida
    ? `Editar empresa · ${empresaExibida.nome} (${codigoExibido(empresaExibida)})`
    : 'Editar empresa';

  const aoSalvarFicha = useCallback(
    ({ form }: { form: FormFicha; camposAlterados: string[] }) => {
      if (!dados) return;
      const atualizada: EmpresaPlataforma = {
        ...dados.empresa,
        razao_social: form.razao_social.trim() || dados.empresa.razao_social,
        uf: form.uf.trim().toUpperCase() || dados.empresa.uf,
      };
      setAlterado(false);
      aoSalvarNaLista(atualizada, 'Empresa salva.', true);
    },
    [dados, aoSalvarNaLista],
  );

  const aoTrocarCnpj = useCallback(
    (cnpjNovo: string) => {
      if (!dados) return;
      const atualizada: EmpresaPlataforma = { ...dados.empresa, cnpj: cnpjNovo };
      setDados((d) => (d ? { ...d, empresa: atualizada } : d));
      aoSalvarNaLista(atualizada, 'CNPJ trocado.', false);
    },
    [dados, aoSalvarNaLista],
  );

  const confirmarSituacao = (motivo: string) => {
    if (!dados) return;
    const suspender = dados.empresa.situacao === 'ativo';
    setConfirmandoSituacao(false);
    limparSituacao();
    iniciarSituacao(async () => {
      const r = await acaoSituacao(dados.empresa.id, suspender ? 'suspenso' : 'ativo', motivo, chaveSituacao);
      if (r.ok || r.chaveNova) setChaveSituacao(crypto.randomUUID());
      if (!r.ok) {
        mostrarSituacao(resultadoErro(r.erro || r.campos.motivo || 'Não foi possível concluir. Tente de novo.'));
        return;
      }
      const novaSituacao = suspender ? 'suspenso' : 'ativo';
      const atualizada: EmpresaPlataforma = { ...dados.empresa, situacao: novaSituacao };
      setDados((d) => (d ? { ...d, empresa: atualizada } : d));
      aoSalvarNaLista(atualizada, suspender ? 'Empresa suspensa.' : 'Empresa reativada.', false);
      router.refresh();
    });
  };

  const empresa = dados?.empresa ?? null;
  const podeAlterarSituacao = Boolean(empresa && empresa.situacao !== 'encerrado');
  const suspender = empresa?.situacao === 'ativo';

  return (
    <Dialogo
      titulo={titulo}
      tamanho="grande"
      alterado={alterado}
      aoFechar={aoFechar}
      rodape={({ pedirFechar }) =>
        empresa ? (
          <div className="rodape-janela-empresa">
            <div ref={setRodapeAlvo} className="rodape-alvo" />
            <button type="button" className="mx-botao-secundario" onClick={pedirFechar}>
              Cancelar
            </button>
            {podeAlterarSituacao && (
              <button
                type="button"
                className={suspender ? 'mx-botao-destrutivo rodape-suspender' : 'mx-botao-secundario rodape-suspender'}
                disabled={pendenteSituacao}
                onClick={() => {
                  limparSituacao();
                  setConfirmandoSituacao(true);
                }}
              >
                {suspender ? 'Suspender empresa' : 'Reativar empresa'}
              </button>
            )}
          </div>
        ) : (
          <button type="button" className="mx-botao-secundario" onClick={pedirFechar}>
            Fechar
          </button>
        )
      }
    >
      {carregando && <p className="apoio" role="status">Carregando dados da empresa…</p>}
      {erroCarga && <p className="erro" role="alert">{erroCarga}</p>}
      {empresa && (
        <div className="grade-empresa grade-empresa-janela">
          <FichaReceita
            key={empresa.id}
            empresaId={empresa.id}
            ficha={dados?.ficha ?? null}
            razaoEmpresa={empresa.razao_social ?? null}
            lugar={lugarDaEmpresa(empresa, dados?.ficha ?? null)}
            fuso={empresa.fuso}
            editavel={empresa.situacao !== 'encerrado'}
            cnpj={<CampoCnpj empresa={empresa} situacao={dados?.cnpj ?? null} />}
            acaoCnpj={<TrocaCnpj empresa={empresa} situacao={dados?.cnpj ?? null} aoTrocar={aoTrocarCnpj} />}
            rodapeAlvo={rodapeAlvo}
            emJanela
            aoMudarAlterado={setAlterado}
            aoSalvarSucesso={aoSalvarFicha}
          />
          {resultadoSituacao && <ResultadoAcao resultado={resultadoSituacao} chave={chaveResultadoSituacao} />}
          {confirmandoSituacao && (
            <DialogoMotivo
              titulo={`${suspender ? 'Suspender' : 'Reativar'} ${empresa.nome}?`}
              textoObrigatorio
              rotuloTexto="Motivo"
              aviso={suspender ? `Os usuários da empresa deixam de entrar. ${AVISO_DADO_PESSOAL}` : AVISO_DADO_PESSOAL}
              validar={(r) => validarMotivo(r.texto)}
              rotuloConfirmar={suspender ? 'Suspender' : 'Reativar'}
              rotuloFechar={suspender ? 'Manter ativa' : 'Cancelar'}
              destrutivo={suspender}
              aoConfirmar={(r) => confirmarSituacao(r.texto.trim())}
              aoCancelar={() => setConfirmandoSituacao(false)}
            />
          )}
        </div>
      )}
    </Dialogo>
  );
}
