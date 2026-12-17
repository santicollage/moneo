"use client";

import { Input as InputBase } from "@base-ui/react/input";
import { cn } from "./utils";

// Texto de 16 px como mínimo (en móvil, menos hace que el navegador acerque la pantalla al enfocar).
export function Input({ className, ...props }: React.ComponentProps<typeof InputBase>) {
  return (
    <InputBase
      className={cn(
        "h-12 w-full min-w-0 rounded-[var(--radius-control)] border border-input bg-field px-3 text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring disabled:bg-muted disabled:text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}
