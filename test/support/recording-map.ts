import type * as maplibregl from "maplibre-gl";
import type { View } from "../../src/web/view.ts";

/** Something the map was given: data for a source, a layer's filter or a layout property. */
export type Given =
  | { kind: "data"; source: string; value: unknown }
  | { kind: "filter"; layer: string; value: unknown }
  | { kind: "layout"; layer: string; name: string; value: unknown };

/** A move of the map's camera that the map was asked for: a glide, or a jump, with the camera options given. */
export type CameraMoveAsked = { kind: "ease" | "jump" } & maplibregl.CameraOptions;

/** What the wheel or the pinch zoom the map around: its centre, or the pointer. */
export type ZoomsAround = "center" | "pointer";

/** A layer drawn at a point of the screen, as a tap finds it. */
export interface DrawnAt {
  layer: string;
  x: number;
  y: number;
}

/**
 * A fake MapLibre map that records what it is given: the data of each source, the filter of each layer, the layout
 * properties, and everything in the order given; and, not among those, the state of each feature, the paint
 * properties and the images it holds. It shows `view`, fires its events when the test does, with what the test gives
 * them, asks for an image it lacks when the test says so, and has loaded its style, and the tiles in view, when the
 * test says so. It records where its camera was asked to go, and around what the wheel and the pinch zoom it, and is
 * moving, and has layers drawn at points of the screen, when the test says so.
 */
export class RecordingMap {
  /** The data last given to each source, by source. */
  readonly data = new Map<string, unknown>();
  /** The filter last given to each layer, by layer. */
  readonly filters = new Map<string, unknown>();
  /** The layout properties last given to each layer, by layer. */
  readonly layouts = new Map<string, Record<string, unknown>>();
  /** The state last given to each feature, by source and by feature id: what `removeFeatureState` drops, it drops. */
  readonly featureStates = new Map<string, Map<string | number, Record<string, unknown>>>();
  /** The paint properties last given to each layer, by layer. */
  readonly paints = new Map<string, Record<string, unknown>>();
  /** The images the map holds, by name, as last added or updated. */
  readonly images = new Map<string, ImageData>();
  /** Everything the map was given, in order. */
  readonly given: Given[] = [];
  /** What the map shows. */
  view: View = { west: -1, south: -1, east: 1, north: 1, zoom: 8 };
  /** How many times the map was asked what it shows. */
  viewsRead = 0;
  /** Whether the map has loaded its style, and whether tiles in view are still loading. */
  styleLoaded = false;
  tilesLoading = false;
  /** Whether the map is moving: a gesture, a glide or a flight. */
  moving = false;
  /** Where the map's camera was asked to go, in order. */
  readonly cameraMoves: CameraMoveAsked[] = [];
  /**
   * Around what the wheel and the pinch zoom the map, as last enabled: its centre, or the pointer. The wheel's handler,
   * as MapLibre's, keeps the options it was first enabled with until it is disabled.
   */
  wheelZoomsAround: ZoomsAround = "pointer";
  pinchZoomsAround: ZoomsAround = "pointer";
  /** The layers drawn at points of the screen, which a query of what is drawn in a box finds. */
  drawn: DrawnAt[] = [];
  /** What the map asks when a layer shows an image it doesn't hold, as last set. */
  private imageResolver: ((id: string) => void) | null = null;
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();
  private readonly onceListeners = new Map<string, ((event: unknown) => void)[]>();

  /** The map, as MapLibre's code takes it. */
  readonly map: maplibregl.Map;

  constructor() {
    // MapLibre enables the wheel as it creates the map.
    let wheelEnabled = true;
    const give = (given: Given) => {
      this.given.push(given);
    };
    const fake = {
      getSource: (source: string) => ({
        setData: (value: unknown) => {
          this.data.set(source, value);
          give({ kind: "data", source, value });
          return Promise.resolve();
        },
      }),
      setFilter: (layer: string, value: unknown) => {
        this.filters.set(layer, value);
        give({ kind: "filter", layer, value });
      },
      setLayoutProperty: (layer: string, name: string, value: unknown) => {
        this.layouts.set(layer, { ...this.layouts.get(layer), [name]: value });
        give({ kind: "layout", layer, name, value });
      },
      setFeatureState: ({ source, id }: { source: string; id: string | number }, state: Record<string, unknown>) => {
        const states = this.featureStates.get(source) ?? new Map<string | number, Record<string, unknown>>();
        states.set(id, { ...states.get(id), ...state });
        this.featureStates.set(source, states);
      },
      removeFeatureState: ({ source }: { source: string }) => {
        this.featureStates.delete(source);
      },
      setPaintProperty: (layer: string, name: string, value: unknown) => {
        this.paints.set(layer, { ...this.paints.get(layer), [name]: value });
      },
      hasImage: (id: string) => this.images.has(id),
      addImage: (id: string, image: ImageData) => {
        this.images.set(id, image);
      },
      updateImage: (id: string, image: ImageData) => {
        this.images.set(id, image);
      },
      setMissingStyleImageResolver: (resolver: (id: string) => void) => {
        this.imageResolver = resolver;
      },
      getBounds: () => {
        this.viewsRead++;
        const { west, south, east, north } = this.view;
        return { getWest: () => west, getSouth: () => south, getEast: () => east, getNorth: () => north };
      },
      getZoom: () => this.view.zoom,
      // As MapLibre's: loaded once the style and every tile in view are.
      isStyleLoaded: () => this.styleLoaded && !this.tilesLoading,
      isMoving: () => this.moving,
      easeTo: (options: maplibregl.CameraOptions) => {
        this.cameraMoves.push({ kind: "ease", ...options });
      },
      jumpTo: (options: maplibregl.CameraOptions) => {
        this.cameraMoves.push({ kind: "jump", ...options });
      },
      scrollZoom: {
        enable: (options?: { around?: "center" }) => {
          if (wheelEnabled) return;
          wheelEnabled = true;
          this.wheelZoomsAround = options?.around ?? "pointer";
        },
        disable: () => {
          wheelEnabled = false;
        },
      },
      touchZoomRotate: {
        enable: (options?: { around?: "center" }) => {
          this.pinchZoomsAround = options?.around ?? "pointer";
        },
      },
      // Every layer the map may query is there once the style is.
      getLayer: (id: string) => (this.styleLoaded ? { id } : undefined),
      queryRenderedFeatures: (
        [[west, north], [east, south]]: [[number, number], [number, number]],
        { layers }: { layers: string[] },
      ) =>
        this.drawn.filter(
          (drawn) => layers.includes(drawn.layer) && drawn.x >= west && drawn.x <= east && drawn.y >= north && drawn.y <= south,
        ),
      on: (type: string, listener: (event: unknown) => void) => {
        const listening = this.listeners.get(type) ?? new Set();
        listening.add(listener);
        this.listeners.set(type, listening);
        return fake;
      },
      once: (type: string, listener: (event: unknown) => void) => {
        this.onceListeners.set(type, [...(this.onceListeners.get(type) ?? []), listener]);
        return fake;
      },
    };
    this.map = fake as unknown as maplibregl.Map;
  }

  /** Fires the map's event `type`, as MapLibre would, carrying `data`: the user's original event, a point tapped. */
  fire(type: string, data: Record<string, unknown> = {}): void {
    const event = { type, target: this.map, ...data };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    const once = this.onceListeners.get(type) ?? [];
    this.onceListeners.delete(type);
    for (const listener of once) listener(event);
  }

  /** Asks for the image `id`, as the map does when a layer shows an image it doesn't hold. */
  askImage(id: string): void {
    this.imageResolver?.(id);
  }

  /** Loads the map's style, firing its "load" event. */
  load(): void {
    this.styleLoaded = true;
    this.fire("load");
  }

  /** Moves the map to `view`, firing the events of a move. */
  moveTo(view: View): void {
    this.view = view;
    this.fire("movestart");
    this.fire("move");
    this.fire("moveend");
  }
}

/** A fake map that records what it is given, with its pieces at hand. */
export function recordingMap(): RecordingMap {
  return new RecordingMap();
}
