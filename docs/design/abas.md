# Abas (T-0147, A3 a)

Formulário de cadastro em abas, no ERP (BKO e /config) e, por cópia da regra, no FDV. Regra de marca: [docs/marca/padrao-cadastro.md](../marca/padrao-cadastro.md) §2.6 e §2.7. Padrão de cadastro: [padrao-cadastro.md](padrao-cadastro.md).

```tsx
import { Abas } from '@macuxierp/ui';   // e o shell importa '@macuxierp/ui/botoes.css'

<Abas
  rotulo="Produto"                          // aria-label da lista de abas
  abas={[
    { id: 'geral', rotulo: 'Dados gerais', conteudo: <CamposGerais /> },
    { id: 'fiscal', rotulo: 'Fiscal', conteudo: <CamposFiscais /> },
  ]}
  ativa={aba}                               // opcional: com ela o componente é controlado
  aoMudar={(id) => setAba(id)}              // opcional: chamado em clique e teclado
/>
```

Sem `ativa`, o componente guarda a escolha e abre na primeira aba. `ativa` com id inexistente cai na primeira. Sem abas, nada é renderizado.

## Quando usar
Regra de uso (quantos grupos, aba quase vazia, painel na grade, botões no rodapé): [padrao-cadastro.md §6 "Quando usar"](padrao-cadastro.md).

## Comportamento
- Todos os painéis ficam montados; o inativo só ganha `hidden`. O que foi digitado não se perde ao trocar de aba e o submit do `<form>` leva os campos de todas as abas. Os botões das abas são `type="button"` (não enviam o formulário).
- WAI-ARIA: `role=tablist/tab/tabpanel`, `aria-selected`, `aria-controls`, `aria-labelledby`. Só a aba ativa entra no Tab (`tabindex` 0; as outras -1).
- Teclado: ← e → andam e dão a volta; Home e End vão às pontas; a aba escolhida já fica ativa e com o foco.
- Erro de validação em aba oculta: o formulário avisa no rodapé ou no resumo de erros e leva o usuário à aba do campo (use `ativa`/`aoMudar` para abrir a aba do primeiro erro). `hidden` não valida campo nativo, então a validação é do Zod/domínio.

## Marca
Cores, pesos, sublinhado e alvo: [docs/marca/padrao-cadastro.md §3](../marca/padrao-cadastro.md). O foco visível e o alvo de 44 px no celular saem de `.mx-aba` em `botoes.css` (gerado de `estilos.ts`).
