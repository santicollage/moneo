import { cn } from "./utils";

export function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    // El `htmlFor` lo pone quien la usa: la etiqueta y el campo se ligan por `id`.
    <label className={cn("block text-base font-medium text-foreground", className)} {...props} />
  );
}
