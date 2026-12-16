import * as maplibregl from "maplibre-gl";
import type { Texts } from "./i18n/texts.ts";

/** MapLibre's own controls on the map: the zoom buttons (which the Skin styles) and the attribution. */
export interface MapControls {
  /** Has MapLibre speak the texts' language. */
  localize(texts: Texts): void;
}

/**
 * Adds the zoom buttons and the attribution to a map made with `attributionControl: false`. The interface has its own
 * compass. MapLibre writes its texts only as it adds a control, so localizing adds them again.
 */
export function setUpMapControls(map: maplibregl.Map): MapControls {
  const add = () => {
    const controls = [new maplibregl.NavigationControl({ showCompass: false }), new maplibregl.AttributionControl()];
    for (const control of controls) map.addControl(control);
    return controls;
  };
  let controls = add();

  return {
    localize(texts) {
      // The table MapLibre reads its texts from: the map's `locale` option, patched now.
      Object.assign(map._locale, texts.mapControls);
      map.getCanvas().setAttribute("aria-label", texts.mapControls["Map.Title"]);
      for (const control of controls) map.removeControl(control);
      controls = add();
    },
  };
}
