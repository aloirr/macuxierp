import type { EmpresaPlataforma } from '@macuxierp/platform-sdk';

const SELOS_EXCECAO = { suspenso: ['selo-aviso', 'Suspenso'], encerrado: ['selo-inativo', 'Encerrado'] } as const;

/** Selo só na exceção (SYS-07): "Ativo" aparece como texto limpo; "Suspenso" e "Encerrado" ganham selo com texto. */
export function SeloSituacao({ situacao }: { situacao: EmpresaPlataforma['situacao'] }) {
  if (situacao === 'ativo') return <span className="situacao-ativa-texto">Ativo</span>;
  const [classe, texto] = SELOS_EXCECAO[situacao];
  return <span className={`selo ${classe}`}>{texto}</span>;
}
