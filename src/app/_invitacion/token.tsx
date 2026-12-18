"use client";

export function TokenPendienteProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
export function useTokenPendiente(): {
  token: string | null;
  guardar: (t: string) => void;
  limpiar: () => void;
} {
  return { token: null, guardar: () => {}, limpiar: () => {} };
}
