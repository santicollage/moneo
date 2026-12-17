import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

// Superficies de estado con su texto: nunca un color suelto (los pares los comprueba la prueba de contraste).
const variantes = cva("rounded-[var(--radius-control)] border px-3 py-2 text-base", {
  variants: {
    variant: {
      default: "border-border bg-info-surface text-foreground",
      destructive: "border-destructive bg-danger-surface text-danger-foreground",
      warning: "border-warning bg-warning-surface text-warning-foreground",
      success: "border-success-foreground bg-success-surface text-success-foreground",
    },
  },
  defaultVariants: { variant: "default" },
});

export function Alert({
  className,
  variant,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof variantes>) {
  return <div className={cn(variantes({ variant }), className)} {...props} />;
}
