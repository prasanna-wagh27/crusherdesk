import { cn } from "@/lib/utils";

export function LogoGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("size-8", className)} aria-hidden="true">
      <rect width="32" height="32" rx="7.25" fill="#F76B15" />
      <path d="M6.65 6.88 A0.75 0.75 0 0 1 7.3 5.75 L11.17 5.75 A0.75 0.75 0 0 1 11.9 6.31 L14.75 16.96 A0.62 0.62 0 0 1 14.15 17.75 L13.29 17.75 A0.62 0.62 0 0 1 12.75 17.44 Z M19.25 17.44 A0.62 0.62 0 0 1 18.71 17.75 L17.85 17.75 A0.62 0.62 0 0 1 17.25 16.96 L20.1 6.31 A0.75 0.75 0 0 1 20.83 5.75 L24.7 5.75 A0.75 0.75 0 0 1 25.35 6.88 Z" fill="#fff" />
      <circle cx="16" cy="20.5" r="1.38" fill="#FED7AA" />
      <path d="M9.82 25.18 A0.62 0.62 0 0 0 10.26 26.25 L21.74 26.25 A0.62 0.62 0 0 0 22.18 25.18 L20.43 23.43 A0.62 0.62 0 0 0 19.99 23.25 L12.01 23.25 A0.62 0.62 0 0 0 11.57 23.43 Z" fill="#fff" />
    </svg>
  );
}

export function Logo({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LogoGlyph className="size-7" />
      {!compact && (
        <span className="text-[1.3rem] font-bold tracking-[-0.02em] leading-none text-foreground">
          Crusher<span className="text-primary">Desk</span>
        </span>
      )}
    </span>
  );
}
