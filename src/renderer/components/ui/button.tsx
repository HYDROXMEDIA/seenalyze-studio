import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { Children, type ComponentProps, type ReactNode } from "react";
import { SwapLabel } from "@/components/SwapLabel";
import { groupLabelRuns } from "@/lib/swap-label";
import { cn } from "@/lib/utils";

// Colour, glow, label swap and press scale are styled in styles.css (`[data-slot="button"]`), keyed by the
// data-variant and data-size attributes below, so every button gets the same motion.
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground shadow-xs hover:bg-primary/90",
        destructive: "bg-red-600 text-white shadow-xs hover:bg-red-700",
        live: "bg-live text-white shadow-xs hover:bg-live/90",
        outline: "border bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:bg-input/30 dark:hover:bg-input/50",
        secondary: "bg-secondary text-secondary-foreground shadow-xs hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 gap-1.5 px-3",
        lg: "h-10 px-6",
        icon: "size-9",
        "icon-sm": "size-7 rounded-md",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

/** Text children become swap labels; icons, spinners and other elements stay as they are. */
function withSwapLabels(children: ReactNode): ReactNode {
  const runs = groupLabelRuns<ReactNode>(Children.toArray(children));
  if (!runs.some((run) => run.kind === "label")) return children;
  return runs.map((run, index) => (run.kind === "label" ? <SwapLabel key={`${index}:${run.text}`} text={run.text} /> : run.node));
}

export function Button({
  className,
  variant,
  size,
  asChild = false,
  children,
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      data-slot="button"
      data-variant={variant ?? "default"}
      data-size={size ?? "default"}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    >
      {asChild ? children : withSwapLabels(children)}
    </Comp>
  );
}
