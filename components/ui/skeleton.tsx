import { cn } from "@/lib/utils"

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      // Not `bg-muted` — that token is oklch(0.97), all but identical to the
      // #F5F6F8 page background, so any skeleton outside a white card vanished.
      // The border tone reads clearly on both surfaces.
      className={cn("animate-pulse rounded-md bg-[#E4E1DA]", className)}
      {...props}
    />
  )
}

export { Skeleton }
