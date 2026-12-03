'use client';
import { useRouter } from 'next/navigation';

/** Seletor de empresa da tela Integração: a troca vai pela URL (`?empresa=`), sem botão. */
export function SeletorEmpresa({ empresas, escolhida }: { empresas: readonly { id: string; nome: string }[]; escolhida: string }) {
  const router = useRouter();
  return (
    <label className="campo campo-largo">
      <span>Empresa</span>
      <select value={escolhida} onChange={(e) => router.push(e.target.value ? `/plataforma/integracoes?empresa=${encodeURIComponent(e.target.value)}` : '/plataforma/integracoes')}>
        <option value="">Escolha a empresa</option>
        {empresas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
      </select>
    </label>
  );
}
