import { cn } from "@/lib/utils";

export function LogoGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("size-8", className)} aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#CC4A0A" />
      <path d="M8 6.5 13.8 17.6M24 6.5 18.2 17.6" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" />
      <circle cx="16" cy="20.6" r="1.6" fill="#FED7AA" />
      <path d="m8.6 26.2 2-3.4h3.6l1.7 3.4z" fill="#fff" />
      <path d="m16.6 26.2 1.6-2.7h3.3l1.9 2.7z" fill="#FED7AA" />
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
