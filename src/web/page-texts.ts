import type { Texts } from "./i18n/texts.ts";

/**
 * Writes the texts into the page, where its elements ask for them by key: `data-text` for the text itself,
 * `data-label` for its accessible name, `data-title` for its tooltip, and `data-rich-list` for a list with one item per
 * rich text of a list of them. The page's language becomes the texts' locale.
 */
export function showTexts(document: Document, texts: Texts): void {
  document.documentElement.lang = texts.locale;
  for (const element of document.querySelectorAll<HTMLElement>("[data-text]")) {
    element.textContent = text(texts, element.dataset.text);
  }
  for (const element of document.querySelectorAll<HTMLElement>("[data-label]")) {
    element.setAttribute("aria-label", text(texts, element.dataset.label));
  }
  for (const element of document.querySelectorAll<HTMLElement>("[data-title]")) {
    element.title = text(texts, element.dataset.title);
  }
  for (const list of document.querySelectorAll<HTMLElement>("[data-rich-list]")) {
    list.replaceChildren(
      ...textList(texts, list.dataset.richList).map((item) => {
        const li = document.createElement("li");
        li.append(...richText(document, item));
        return li;
      }),
    );
  }
}

function text(texts: Texts, key = ""): string {
  const value: unknown = key in texts ? texts[key as keyof Texts] : undefined;
  if (typeof value !== "string") throw new Error(`No text "${key}"`);
  return value;
}

function textList(texts: Texts, key = ""): string[] {
  const value: unknown = key in texts ? texts[key as keyof Texts] : undefined;
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) throw new Error(`No texts "${key}"`);
  return value;
}

/** A rich text's words alone, without its marks, as a screen reader is told them. */
export function plainText(rich: string): string {
  return rich.replace(/[*`]/g, "");
}

/** A rich text's nodes: words in `*…*` emphasised and in `` `…` `` as code, the rest as it is. */
export function richText(document: Document, rich: string): Node[] {
  return rich
    .split(/(\*[^*]+\*|`[^`]+`)/)
    .filter((part) => part !== "")
    .map((part) => {
      const tag = part.startsWith("*") ? "em" : part.startsWith("`") ? "code" : null;
      if (!tag) return document.createTextNode(part);
      const element = document.createElement(tag);
      element.textContent = part.slice(1, -1);
      return element;
    });
}
