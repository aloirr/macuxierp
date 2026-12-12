'use client';
import type { FichaReceitaPlanaMascarada, SituacaoTrocaCnpj } from '@macuxierp/core/contracts';
import type { EmpresaPlataforma } from '@macuxierp/platform-sdk';
import { Dialogo, DialogoMotivo, RegiaoErros, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useRef, useState, useTransition, type ReactNode } from 'react';
import { lugarDaEmpresa } from '@/lib/config/empresa';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import { textoSalvo } from '@/lib/config/ficha-edicao';
import { validarMotivo } from '@/lib/config/formularios';
import { situacaoAcao } from '@/lib/acoes-cliente';
import { FichaReceita } from './ficha-receita';
import { CampoCnpj, TrocaCnpj } from './troca-cnpj';

export interface ChavesPainel {
  situacao: string;
}

interface Comum {
  empresa: EmpresaPlataforma;
  aoErro: (tem: boolean) => void;
}
/**
 * Empresa › Dados cadastrais unificada (`/empresa/dados-cadastrais`, Fase ERP-1D, regras 11 e 12):
 * Ficha completa da Receita em grade de 12 colunas (Identificação, Endereço, Atividades + Contato, Dados da Receita)
 * e Ambiente fiscal abaixo (sem duplicar Usuários, que já mora em `/acesso/usuarios`, nem Licenças, em `/empresa/licencas`).
 * A página mantém o registro em consulta. À esquerda, Editar abre a ficha em janela;
 * à direita, em vermelho, Suspender empresa / Reativar empresa.
 */
export function PainelEmpresa({
  empresa,
  chaves,
  ficha = null,
  cnpj = null,
  ambiente = null,
}: {
  empresa: EmpresaPlataforma;
  chaves: ChavesPainel;
  ficha?: FichaReceitaPlanaMascarada | null;
  cnpj?: SituacaoTrocaCnpj | null;
  ambiente?: ReactNode;
}) {
  const [temErro, setTemErro] = useState(false);
  const [rodape, setRodape] = useState<HTMLElement | null>(null);
  const [alterado, setAlterado] = useState(false);
  const [resultado, chave, mostrar, limpar] = useResultado();
  const origem = useRef<HTMLDivElement>(null);
  const [altura, setAltura] = useState<number | null>(null);
  const aberto = altura !== null && empresa.situacao !== 'encerrado';
  const fechar = () => {
    setAlterado(false);
    setAltura(null);
  };
  // Uma única instância mantém os IDs dos campos únicos e separa consulta e rascunho.
  const registro = (
    <FichaReceita
      key={empresa.updated_at}
      empresaId={empresa.id}
      ficha={ficha}
      razaoEmpresa={empresa.razao_social ?? null}
      lugar={lugarDaEmpresa(empresa, ficha)}
      fuso={empresa.fuso}
      editavel={aberto}
      cnpj={<CampoCnpj empresa={empresa} situacao={cnpj} />}
      acaoCnpj={<TrocaCnpj empresa={empresa} situacao={cnpj} />}
      rodapeAlvo={aberto ? rodape : null}
      emJanela={aberto}
      aoMudarAlterado={setAlterado}
      aoSalvarSucesso={({ camposAlterados }) => {
        mostrar(resultadoSucesso(textoSalvo(camposAlterados)));
        fechar();
      }}
    />
  );
  return (
    <>
      <RegiaoErros temErro={temErro} />
      <div className="grade-empresa">
        <div ref={origem} style={{ minHeight: aberto ? altura : undefined }}>
          {aberto ? <p>{empresa.razao_social || empresa.nome}</p> : registro}
        </div>
        {ambiente}
      </div>
      <div className="rodape-pagina">
        {empresa.situacao !== 'encerrado' && (
          <button className="mx-botao" type="button" onClick={() => {
            limpar();
            setAltura(origem.current?.offsetHeight ?? 0);
          }}>Editar</button>
        )}
        <ResultadoAcao resultado={resultado} chave={chave} />
        <SuspenderEmpresa empresa={empresa} chave={chaves.situacao} aoErro={setTemErro} />
      </div>
      {aberto && (
        <Dialogo
          titulo={'Editar empresa · ' + (empresa.razao_social || empresa.nome)}
          tamanho="grande"
          alterado={alterado}
          aoFechar={fechar}
          rodape={({ pedirFechar }) => (
            <div className="rodape-janela-empresa">
              <div ref={setRodape} className="rodape-alvo" />
              <button type="button" className="mx-botao-secundario" onClick={pedirFechar}>Cancelar</button>
            </div>
          )}
        >
          <div className="grade-empresa grade-empresa-janela">{registro}</div>
        </Dialogo>
      )}
    </>
  );
}

const AVISO_DADO_PESSOAL = 'Não escreva dado pessoal no motivo.';

/**
 * "Suspender empresa" / "Reativar empresa" no rodapé da página (Simulação Enxuta v4, regra 12): à direita da barra, em vermelho quando suspende,
 * separado dos botões da Ficha. Pede motivo (sem dado pessoal) e confirma; o retorno aparece logo acima da barra.
 */
function SuspenderEmpresa({ empresa, chave, aoErro }: Comum & { chave: string }) {
  const [aberto, setAberto] = useState(false);
  const [chaveAtual, setChave] = useState(chave);
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const [pendente, iniciar] = useTransition();
  const suspender = empresa.situacao === 'ativo';
  if (empresa.situacao === 'encerrado') return null; // o selo do título já diz "Encerrado"
  const confirmar = (motivo: string) => {
    setAberto(false);
    iniciar(async () => {
      const r = await situacaoAcao(empresa.id, suspender ? 'suspenso' : 'ativo', motivo, chaveAtual);
      const texto = r.ok ? '' : r.erro || r.campos.motivo || '';
      if (texto) mostrar(resultadoErro(texto));
      else limpar();
      aoErro(!r.ok);
      if (r.ok || r.chaveNova) setChave(crypto.randomUUID());
    });
  };
  return (
    <>
      <button className={suspender ? 'mx-botao-destrutivo rodape-suspender' : 'mx-botao-secundario rodape-suspender'} type="button" disabled={pendente} onClick={() => setAberto(true)}>{suspender ? 'Suspender empresa' : 'Reativar empresa'}</button>
      {(resultado || aberto) && (
        <div className="rodape-retorno">
          <ResultadoAcao resultado={resultado} chave={chaveResultado} />
          {aberto && (
            <DialogoMotivo
              titulo={`${suspender ? 'Suspender' : 'Reativar'} ${empresa.nome}?`}
              textoObrigatorio
              rotuloTexto="Motivo"
              aviso={suspender ? `Os usuários da empresa deixam de entrar. ${AVISO_DADO_PESSOAL}` : AVISO_DADO_PESSOAL}
              validar={(r) => validarMotivo(r.texto)}
              rotuloConfirmar={suspender ? 'Suspender' : 'Reativar'}
              rotuloFechar={suspender ? 'Manter ativa' : 'Cancelar'}
              destrutivo={suspender}
              aoConfirmar={(r) => confirmar(r.texto.trim())}
              aoCancelar={() => setAberto(false)}
            />
          )}
        </div>
      )}
    </>
  );
}
