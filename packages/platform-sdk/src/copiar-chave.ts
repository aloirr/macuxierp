/**
 * "Copiar chave" das chaves de integração do `/config` (ADR 0024, T-0143, RN-CORE-42): contratos comuns às duas rotas
 * `POST .../credencial/copiar` (Sistema do cliente → ERP, a `/entrada`; ERP → Macuxi FDV). As duas declaram
 * `confirmarSenha: true` (ver `confirmar-senha.ts`), não têm `Idempotency-Key` e respondem com `no-store`.
 */
import { z } from 'zod';
import { erros, type ErroApi } from './erros';

/** Código da regra (doc 03): só o perfil Administração copia, depois de confirmar a própria senha. */
export const RN_COPIAR_CHAVE = 'RN-CORE-42';

/** Texto do 422 da chave criada antes da regra (o banco não tem o cifrado dela). */
export const MENSAGEM_TROQUE_PARA_COPIAR = 'Troque uma vez para poder copiar depois.';

/** 422 `RN-CORE-42`: a chave ativa foi criada antes da regra e não pode ser copiada; trocar resolve. */
export const erroChaveSemCopia = (): ErroApi => erros.regra(RN_COPIAR_CHAVE, MENSAGEM_TROQUE_PARA_COPIAR);

/** Resposta das rotas de copiar: só a chave em claro (o resto a tela já tem pela leitura). Nunca guardada. */
export const ChaveIntegracaoCopiada = z.object({ chave: z.string().min(1).max(512) }).strict();
export type ChaveIntegracaoCopiada = z.infer<typeof ChaveIntegracaoCopiada>;
