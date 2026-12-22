import type { Metadata, Viewport } from "next";
import { ProveedorAvisos } from "./_avisos/proveedor";
import { Proveedor } from "./_cliente/proveedor";
import { TokenPendienteProvider } from "./_invitacion/token";
import { bricolage } from "./_fuentes/bricolage";
import { DESCRIPCION } from "./_marco/textos";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Moneo", template: "%s · Moneo" },
  description: DESCRIPCION,
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className={bricolage.variable}>
      <body>
        <ProveedorAvisos>
          <Proveedor>
            <TokenPendienteProvider>{children}</TokenPendienteProvider>
          </Proveedor>
        </ProveedorAvisos>
      </body>
    </html>
  );
}
