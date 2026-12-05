import type { Language } from "@crusherdesk/i18n";
import { TranslateIcon } from "@phosphor-icons/react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.tsx";
import { LANGUAGES, languageName, useLang } from "@/lib/i18n.tsx";

/** मराठी / हिंदी / English: each in its own script, so a person can always find their language. */
export function LanguageSwitcher() {
  const { lang, setLang, t } = useLang();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("lang.label")}
        className="inline-flex h-11 items-center gap-2 rounded-xl border border-input bg-card px-3 text-[15px] font-semibold outline-none hover:bg-surface focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <TranslateIcon weight="duotone" className="size-5 text-primary" />
        <span className="hidden sm:inline">{languageName(lang)}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuLabel>{t("lang.label")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={lang} onValueChange={(v) => setLang(v as Language)}>
          {LANGUAGES.map((l) => (
            <DropdownMenuRadioItem key={l} value={l}>
              {languageName(l)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
