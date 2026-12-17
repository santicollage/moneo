"use client";

import { Button as BotonBase } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

// Un solo botón menta (`default`) por pantalla: el de la acción principal. Los demás, `outline` o `ghost`.
// Desactivado: fondo `muted` y texto `muted-foreground`, no solo opacidad.
const variantes = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full text-base font-semibold outline-none transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring data-disabled:pointer-events-none data-disabled:bg-muted data-disabled:text-muted-foreground data-disabled:border-transparent",
  {
    variants: {
      variant: {
        default: "bg-highlight text-highlight-foreground hover:brightness-95",
        outline: "border border-input bg-field text-foreground hover:bg-muted",
        ghost: "text-foreground hover:bg-muted",
        destructive: "bg-destructive text-primary-foreground hover:brightness-95",
        link: "rounded-sm text-foreground underline underline-offset-4",
      },
      size: {
        default: "h-12 px-6",
        sm: "h-11 px-4",
        icon: "size-11",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export type PropsBoton = React.ComponentProps<typeof BotonBase> & VariantProps<typeof variantes>;

export function Button({ className, variant, size, ...props }: PropsBoton) {
  return <BotonBase className={cn(variantes({ variant, size }), className)} {...props} />;
}

export { variantes as variantesBoton };
