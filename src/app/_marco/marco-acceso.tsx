import { DESCRIPCION } from "./textos";

/**
 * Marco de las páginas de acceso (entrar, registro, recuperar, confirmar, restablecer, empezar): arriba la tarjeta
 * azul noche con grano y «Moneo»; debajo, el contenido en una tarjeta marfil sin grano. «Moneo» es un <p>, no un
 * título: cada página conserva su único h1.
 */
export function MarcoAcceso({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative isolate min-h-dvh">
      <div className="cielo" aria-hidden="true" />
      <main className="mx-auto flex w-full max-w-md flex-col gap-4 px-4 py-8">
        <div className="grain rounded-[var(--radius)] bg-nav p-6 text-nav-foreground">
          <p className="font-display text-[40px] leading-none tracking-[-0.02em] text-primary-foreground">
            Moneo
          </p>
          <p className="mt-2 text-base">{DESCRIPCION}</p>
        </div>
        <div className="rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground">
          {children}
        </div>
      </main>
    </div>
  );
}
