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
- Mais de 2 grupos de campos: abas. Até 2: uma página só, na grade de 12 colunas.
- Aba com menos de 6 campos junta-se à vizinha (nada de aba quase vazia).
- Cada painel preenche a largura (grade de 12 colunas). Rótulo da aba inteiro, sem sigla nem ícone sozinho.
- Cancelar e Salvar ficam no rodapé da página, iguais em todas as abas; **não** vão dentro do painel.

## Comportamento
- Todos os painéis ficam montados; o inativo só ganha `hidden`. O que foi digitado não se perde ao trocar de aba e o submit do `<form>` leva os campos de todas as abas. Os botões das abas são `type="button"` (não enviam o formulário).
- WAI-ARIA: `role=tablist/tab/tabpanel`, `aria-selected`, `aria-controls`, `aria-labelledby`. Só a aba ativa entra no Tab (`tabindex` 0; as outras -1).
- Teclado: ← e → andam e dão a volta; Home e End vão às pontas; a aba escolhida já fica ativa e com o foco.
- Erro de validação em aba oculta: o formulário avisa no rodapé ou no resumo de erros e leva o usuário à aba do campo (use `ativa`/`aoMudar` para abrir a aba do primeiro erro). `hidden` não valida campo nativo, então a validação é do Zod/domínio.

## Marca (tokens, sem hex)
| Parte | Token |
|---|---|
| Aba ativa | texto `azulNoite` #1E3350, peso `aba-ativa` 600, sublinhado de 3 px em `solLaranja` #C2540A |
| Aba inativa | `textoSecundario` #4A5562, peso 400, sublinhado transparente (a altura não muda) |
| Linha sob as abas | `bordaTabela`, 1 px |
| Foco visível | contorno de 2 px em `azulNoite` (`.mx-aba:focus-visible`, em `botoes.css`) |
| Alvo | altura do campo (34 px); 44 px no celular (`.mx-aba`, `max-width: 640px`) |

O laranja só aparece no sublinhado: não vira texto nem fundo. A diferença entre ativa e inativa nunca é só cor: peso e sublinhado mudam juntos.
