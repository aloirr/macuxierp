import { GET as consultarCepRota } from '@/app/api/cep/route';

export const dynamic = 'force-dynamic';

/** Espelho sob /plataforma para sessões só-de-plataforma cujo cookie mx_config tem path /plataforma. */
export const GET = consultarCepRota;
