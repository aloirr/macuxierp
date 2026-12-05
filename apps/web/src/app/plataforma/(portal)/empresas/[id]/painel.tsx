'use client';
import type { FichaReceitaPlanaMascarada, FilialConfig, SituacaoTrocaCnpj, UsuarioConfig } from '@macuxierp/core/contracts';
import type { EmpresaPlataforma } from '@macuxierp/platform-sdk';
import { DialogoMotivo, RegiaoErros, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useState, useTransition } from 'react';
import { lugarDaEmpresa } from '@/lib/config/empresa';
import { resultadoErro } from '@/lib/resultado-acao';
import { validarMotivo } from '@/lib/config/formularios';
import { situacaoAcao } from '@/lib/acoes-cliente';
import { FichaReceita } from './ficha-receita';
import { CampoCnpj, TrocaCnpj } from './troca-cnpj';
import { BlocoUsuarios } from './usuarios';

export interface ChavesPainel {
  situacao: string;
}

interface Comum {
  empresa: EmpresaPlataforma;
  aoErro: (tem: boolean) => void;
}
/**
 * Empresa › Dados cadastrais (`/plataforma/empresas/[id]`, regras 11 e 12): Ficha da Receita em grade de 12 colunas
 * (Identificação, Endereço, Atividades + Contato = 7+5, Dados da Receita) e Usuários na largura toda abaixo.
 * Módulos e Plano moram na tela dedicada `Empresa › Licenças` (`/plataforma/licencas`).
 * O rodapé da página é uma barra fixa (RD-2368, RD-2370): à esquerda Salvar, Atualizar pela Receita, Descartar e Trocar CNPJ;
 * à direita, em vermelho, Suspender empresa.
 */
export function PainelEmpresa({
  empresa,
  chaves,
  ficha = null,
  cnpj = null,
  usuarios = null,
  filiais = null,
  planosAtivos = false,
}: {
  empresa: EmpresaPlataforma;
  chaves: ChavesPainel;
  ficha?: FichaReceitaPlanaMascarada | null;
  cnpj?: SituacaoTrocaCnpj | null;
  usuarios?: UsuarioConfig[] | null;
  filiais?: FilialConfig[] | null;
  planosAtivos?: boolean;
}) {
  const [temErro, setTemErro] = useState(false);
  const [rodape, setRodape] = useState<HTMLElement | null>(null);
  return (
    <>
      <RegiaoErros temErro={temErro} />
      <div className="grade-empresa">
        <FichaReceita
          empresaId={empresa.id}
          ficha={ficha}
          razaoEmpresa={empresa.razao_social ?? null}
          lugar={lugarDaEmpresa(empresa, ficha)}
          fuso={empresa.fuso}
          editavel={empresa.situacao !== 'encerrado'}
          cnpj={<CampoCnpj empresa={empresa} situacao={cnpj} />}
          acaoCnpj={<TrocaCnpj empresa={empresa} situacao={cnpj} />}
          rodapeAlvo={rodape}
        />
        <BlocoUsuarios empresaId={empresa.id} itens={usuarios} filiais={filiais} fuso={empresa.fuso} editavel={empresa.situacao !== 'encerrado'} planosAtivos={planosAtivos} />
      </div>
      <div className="rodape-pagina">
        <div ref={setRodape} className="rodape-alvo" />
        <SuspenderEmpresa empresa={empresa} chave={chaves.situacao} aoErro={setTemErro} />
      </div>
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
