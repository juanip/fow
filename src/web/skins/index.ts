import { cartographer } from "./cartographer.ts";
import type { Skin } from "./skin.ts";

/** Every Skin there is. A new Skin is a module of its own, registered here. */
export const SKINS: readonly Skin[] = [cartographer];

export const DEFAULT_SKIN: Skin = cartographer;

/** Dresses the interface in the Skin: its CSS custom properties, and the colour of the browser around the app. */
export function applyToInterface(skin: Skin, document: Document): void {
  for (const [property, value] of Object.entries<string>({ ...skin.interface })) {
    document.documentElement.style.setProperty(property, value);
  }
  let themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!themeColor) {
    themeColor = document.createElement("meta");
    themeColor.name = "theme-color";
    document.head.append(themeColor);
  }
  themeColor.content = skin.themeColor;
}
