/**
 * Regras puras do checkbox "Isento" de Inscrição Estadual (IE) nos formulários do Superadmin e do BKO.
 * Sem dependência de alias `@/` para compatibilidade com `pnpm typecheck:tests`.
 */

/** Verdadeiro quando o texto da IE representa isenção ("ISENTO", case-insensitive). */
export function ehIeIsento(ie: string | null | undefined): boolean {
  return String(ie ?? '').trim().toUpperCase() === 'ISENTO';
}

/**
 * Verdadeiro quando o checkbox "Isento" deve aparecer marcado:
 * - IE igual a "ISENTO" (case-insensitive); ou
 * - Em formulários com `ind_ie_dest` (Clientes), quando `ind_ie_dest === '2'`.
 */
export function ieEstaIsenta(valores: Readonly<Record<string, string>>, temIndIeDest: boolean): boolean {
  return ehIeIsento(valores.ie) || (temIndIeDest && valores.ind_ie_dest === '2');
}

/**
 * Alterna o checkbox "Isento" no formulário:
 * - Ao marcar: guarda a IE anterior (se não for ISENTO), preenche `ie = 'ISENTO'` e, quando há `ind_ie_dest`, sincroniza `ind_ie_dest = '2'`.
 * - Ao desmarcar: restaura a IE anterior (ou vazio) e, quando `ind_ie_dest === '2'`, ajusta para `'1'`.
 */
export function alternarIsentoNoFormulario(
  valores: Readonly<Record<string, string>>,
  marcar: boolean,
  ieAnterior: string,
  temIndIeDest: boolean,
): { proximo: Record<string, string>; novaIeAnterior: string } {
  const atualIe = valores.ie ?? '';
  if (marcar) {
    const guardada = !ehIeIsento(atualIe) && atualIe.trim() !== '' ? atualIe : ieAnterior;
    return {
      proximo: {
        ...valores,
        ie: 'ISENTO',
        ...(temIndIeDest ? { ind_ie_dest: '2' } : {}),
      },
      novaIeAnterior: ehIeIsento(guardada) ? '' : guardada,
    };
  }
  const restaurada = ehIeIsento(ieAnterior) ? '' : ieAnterior;
  return {
    proximo: {
      ...valores,
      ie: restaurada,
      ...(temIndIeDest && valores.ind_ie_dest === '2' ? { ind_ie_dest: '1' } : {}),
    },
    novaIeAnterior: restaurada,
  };
}

/**
 * Sincroniza `ie` quando a pessoa troca manualmente o campo `ind_ie_dest` no cadastro de clientes:
 * - `'2'` (Contribuinte isento): guarda a IE anterior e preenche `ie = 'ISENTO'` (marcando o checkbox).
 * - `'1'` (Contribuinte ICMS): se estava `'ISENTO'` (ou vindo de `'2'`), restaura a IE anterior ou vazio.
 * - `'9'` (Não contribuinte): se estava `'ISENTO'`, limpa para vazio.
 */
export function trocarIndIeDestNoFormulario(
  valores: Readonly<Record<string, string>>,
  novoInd: string,
  ieAnterior: string,
): { proximo: Record<string, string>; novaIeAnterior: string } {
  const atualIe = valores.ie ?? '';
  if (novoInd === '2') {
    const guardada = !ehIeIsento(atualIe) && atualIe.trim() !== '' ? atualIe : ieAnterior;
    return {
      proximo: { ...valores, ind_ie_dest: '2', ie: 'ISENTO' },
      novaIeAnterior: ehIeIsento(guardada) ? '' : guardada,
    };
  }
  if (novoInd === '1') {
    const restaurada = ehIeIsento(ieAnterior) ? '' : ieAnterior;
    const proxIe = ehIeIsento(atualIe) || valores.ind_ie_dest === '2' ? restaurada : atualIe;
    return {
      proximo: { ...valores, ind_ie_dest: '1', ie: proxIe },
      novaIeAnterior: ehIeIsento(proxIe) ? '' : proxIe,
    };
  }
  if (novoInd === '9') {
    const proxIe = ehIeIsento(atualIe) ? '' : atualIe;
    return {
      proximo: { ...valores, ind_ie_dest: '9', ie: proxIe },
      novaIeAnterior: ehIeIsento(ieAnterior) ? '' : ieAnterior,
    };
  }
  return {
    proximo: { ...valores, ind_ie_dest: novoInd },
    novaIeAnterior: ieAnterior,
  };
}
