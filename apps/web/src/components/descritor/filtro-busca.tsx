'use client';
/** Filtro de lista com busca (T-0150): cliente ou produto no lugar do seletor de 200 opções. O valor vai por campo oculto (GET) e aplica o filtro ao escolher. */
import { useContext, useEffect, useRef, useState } from 'react';
import { AplicarFiltros } from './filtros-lista';
import { SeletorBusca } from './seletor-busca';

export function FiltroBusca({ nome, fonte, rotulo, valorInicial, rotuloInicial }: { nome: string; fonte: string; rotulo: string; valorInicial: string; rotuloInicial: string }) {
  const aplicar = useContext(AplicarFiltros);
  const [escolhido, setEscolhido] = useState({ valor: valorInicial, rotulo: rotuloInicial });
  const ultimo = useRef(valorInicial);
  // A URL mudou por fora (Limpar filtros, voltar): o campo acompanha sem reaplicar.
  useEffect(() => {
    if (valorInicial === ultimo.current) return;
    ultimo.current = valorInicial;
    setEscolhido({ valor: valorInicial, rotulo: rotuloInicial });
  }, [valorInicial, rotuloInicial]);
  // Escolha da pessoa: aplica o filtro (o campo oculto já está com o valor novo quando o efeito roda).
  useEffect(() => {
    if (escolhido.valor === ultimo.current) return;
    ultimo.current = escolhido.valor;
    aplicar();
  }, [escolhido.valor, aplicar]);
  return <SeletorBusca fonte={fonte} nome={nome} rotulo={rotulo} valor={escolhido.valor} rotuloDoValor={escolhido.rotulo} aoEscolher={(valor, r) => setEscolhido({ valor, rotulo: r })} />;
}
