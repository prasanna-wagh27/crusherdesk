"use client";
import { useEffect } from "react";
import data from "@locales/mr.data.json";
import mr from "@locales/mr.json";
import { useLang } from "@/lib/i18n";

/*
 * Seeded demo data (customer names, places, sites, notes) lives in the
 * store in English. While Marathi is selected this layer shows the Marathi
 * form of those names in the page. It is also a safety net: any English
 * phrase that has an exact Marathi entry is translated even if a screen
 * forgot to call t(). English text is remembered per node and restored
 * when the person switches back.
 */
const DATA = data as Record<string, string>;
const UI = mr as Record<string, string>;

const names = Object.keys(DATA).sort((a, b) => b.length - a.length);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NAME_RE = names.length
  ? new RegExp(`(?<![A-Za-z])(?:${names.map(escape).join("|")})(?![A-Za-z])`, "g")
  : null;

/** Edit-history lines saved with seeded trips, e.g. "Qty 1.88 → 1.65 brass". */
const PATTERNS: [RegExp, string][] = [
  [/^Qty (.+) → (.+) brass$/, "प्रमाण $1 → $2 ब्रास"],
  [/^Qty (.+) → (.+) ton$/, "प्रमाण $1 → $2 टन"],
  [/^Rate (.+) → (.+)$/, "दर $1 → $2"],
];

function toMarathi(text: string): string {
  const key = text.trim();
  if (!key || !/[A-Za-z]/.test(key)) return text;
  const exact = DATA[key] ?? UI[key];
  if (exact) return text.replace(key, exact);
  for (const [re, to] of PATTERNS) if (re.test(key)) return text.replace(key, key.replace(re, to));
  return NAME_RE ? text.replace(NAME_RE, (m) => DATA[m] ?? m) : text;
}

const ATTRS = ["placeholder", "aria-label", "title"];
type Saved = { en: string; mr: string };
const textSaved = new WeakMap<Node, Saved>();
const attrSaved = new WeakMap<Element, Record<string, Saved>>();

function translateText(node: Text) {
  const cur = node.data;
  const saved = textSaved.get(node);
  if (saved && saved.mr === cur) return;
  const out = toMarathi(cur);
  if (out !== cur) {
    textSaved.set(node, { en: cur, mr: out });
    node.data = out;
  } else if (saved) textSaved.delete(node);
}

function translateAttrs(el: Element) {
  for (const a of ATTRS) {
    const cur = el.getAttribute(a);
    if (!cur) continue;
    const map = attrSaved.get(el) ?? {};
    if (map[a]?.mr === cur) continue;
    const out = toMarathi(cur);
    if (out !== cur) {
      map[a] = { en: cur, mr: out };
      attrSaved.set(el, map);
      el.setAttribute(a, out);
    }
  }
}

function sweep(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) return translateText(root as Text);
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  if (el.closest("[data-no-translate]")) return;
  translateAttrs(el);
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n = w.nextNode();
  while (n) {
    if (n.nodeType === Node.TEXT_NODE) {
      const p = n.parentElement;
      if (p && p.tagName !== "SCRIPT" && p.tagName !== "STYLE") translateText(n as Text);
    } else translateAttrs(n as Element);
    n = w.nextNode();
  }
}

function restore(root: Node) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n = w.nextNode();
  while (n) {
    if (n.nodeType === Node.TEXT_NODE) {
      const s = textSaved.get(n);
      if (s && (n as Text).data === s.mr) (n as Text).data = s.en;
      textSaved.delete(n);
    } else {
      const el = n as Element;
      const map = attrSaved.get(el);
      if (map) {
        for (const [a, s] of Object.entries(map)) if (el.getAttribute(a) === s.mr) el.setAttribute(a, s.en);
        attrSaved.delete(el);
      }
    }
    n = w.nextNode();
  }
}

export function DataLocalizer() {
  const lang = useLang();
  useEffect(() => {
    if (lang !== "mr") {
      restore(document.body);
      return;
    }
    sweep(document.body);
    const mo = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "characterData") sweep(r.target);
        else if (r.type === "attributes") translateAttrs(r.target as Element);
        else for (const added of r.addedNodes) sweep(added);
      }
    });
    mo.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRS,
    });
    return () => mo.disconnect();
  }, [lang]);
  return null;
}
