// The unit picker on the brass calculator. Same shadcn dropdown as the app (apps/web
// components/ui/dropdown-menu.tsx): Radix DropdownMenu with a radio group and a check on the chosen
// item, styled in site.css (.select-*) because the site has no Tailwind. The value lives in a hidden
// input, so the calculator script reads it like any other form field.
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useRef, useState } from "react";

interface Props {
  name: string;
  labelId: string;
  options: { value: string; label: string }[];
  defaultValue: string;
}

export default function UnitSelect({ name, labelId, options, defaultValue }: Props) {
  const [value, setValue] = useState(defaultValue);
  const input = useRef<HTMLInputElement>(null);
  const valueId = `${labelId}-value`;

  // Tell the calculator the unit changed, the same way a typed number does.
  const choose = (next: string) => {
    setValue(next);
    if (input.current) {
      input.current.value = next;
      input.current.dispatchEvent(new Event("input", { bubbles: true }));
    }
  };

  const current = options.find((o) => o.value === value) ?? options[0];

  return (
    <>
      <input ref={input} type="hidden" name={name} value={value} readOnly />
      <DropdownMenu.Root>
        <DropdownMenu.Trigger className="select-trigger" aria-labelledby={`${labelId} ${valueId}`}>
          <span id={valueId}>{current?.label}</span>
          <svg viewBox="0 0 256 256" aria-hidden="true">
            <path d="m213.66 101.66-80 80a8 8 0 0 1-11.32 0l-80-80a8 8 0 0 1 11.32-11.32L128 164.69l74.34-74.35a8 8 0 0 1 11.32 11.32Z" />
          </svg>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="select-content" sideOffset={6} align="end">
            <DropdownMenu.RadioGroup value={value} onValueChange={choose}>
              {options.map((o) => (
                <DropdownMenu.RadioItem key={o.value} value={o.value} className="select-item">
                  {o.label}
                  <span className="select-check">
                    <DropdownMenu.ItemIndicator>
                      <svg viewBox="0 0 256 256" aria-hidden="true">
                        <path d="m232.49 80.49-128 128a12 12 0 0 1-17 0l-56-56a12 12 0 1 1 17-17L96 183 215.51 63.51a12 12 0 0 1 17 17Z" />
                      </svg>
                    </DropdownMenu.ItemIndicator>
                  </span>
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </>
  );
}
