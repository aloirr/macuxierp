/** Padrão de UUID (texto de regex) compartilhado: lista fechada de downloads e caminhos de escrita declarados. */
export const UUID_PADRAO = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';

/** UUID inteiro (sem sobra antes nem depois): a validação dos ids que chegam pela URL. */
export const UUID_COMPLETO = new RegExp(`^${UUID_PADRAO}$`);
