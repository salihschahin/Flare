import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  ArrowRightLeft,
  Camera,
  ChevronDown,
  ClipboardPaste,
  Compass,
  Crosshair,
  Layers,
  RefreshCw,
  Route,
  Shield,
  X,
} from 'lucide-react';
import { PopoverMenu } from '../../components/PopoverMenu';
import { useApp } from '../../state/AppContext';
import type { Vec3 } from '../../types/tarkov';
import { evaluateItemEconomy, formatRubles } from '../../utils/economyEngine';
import {
  boundsToLatLngBounds,
  computePlayerMarkerRotation,
  createTarkovCRS,
  getCanonicalMapEntity,
  getCanonicalMapKey,
  getInteractiveMapConfig,
  getInteractiveMapConfigs,
  getMapCenterWorldCoords,
  getVariantMapIds,
  guessMapsContainingPoint,
  worldToLatLng,
  type InteractiveMapConfig,
} from '../../utils/mapProjection';
import { parseTarkovScreenshotFilename } from '../../utils/screenshotParser';
import {
  buildDeduplicatedQuestSpots,
  clusterQuestSpotsByScreenDistance,
  groupBossSpawnMarkers,
} from '../../utils/questMapMarkers';
import {
  BOSS_SKULL_SVG,
  classifyExtract,
  EXTRACT_LEGEND_ITEMS,
} from '../../utils/mapIcons';
import {
  detectFloorForPosition,
  isPositionOnActiveFloor,
} from '../../utils/floorMatcher';
import { computeOptimalRaidRoute } from '../../utils/raidRouteSolver';
import { ExtractsTransitsDrawer } from './ExtractsTransitsDrawer';
import { RaidPrepPanel } from './RaidPrepPanel';

type MarkerLayerKey =
  | 'extractPmc'
  | 'extractScav'
  | 'transits'
  | 'activeQuests'
  | 'allQuests'
  | 'locks'
  | 'bosses'
  | 'spawns'
  | 'labels'
  | 'playerPin';

const DEFAULT_LAYERS: Record<MarkerLayerKey, boolean> = {
  extractPmc: true,
  extractScav: false,
  transits: true,
  activeQuests: true,
  allQuests: false,
  locks: false,
  bosses: true,
  spawns: false,
  labels: true,
  playerPin: true,
};

const RAID_PREP_LAYERS: Record<MarkerLayerKey, boolean> = {
  extractPmc: true,
  extractScav: false,
  transits: true,
  activeQuests: true,
  allQuests: false,
  locks: false,
  bosses: true,
  spawns: false,
  labels: true,
  playerPin: true,
};

const MAP_DISPLAY_ORDER = [
  'customs',
  'woods',
  'ground-zero',
  'shoreline',
  'interchange',
  'reserve',
  'lighthouse',
  'streets-of-tarkov',
  'factory',
  'the-lab',
  'the-labyrinth',
  'terminal',
  'icebreaker',
];

const svgTextCache = new Map<string, string>();
async function fetchSvgText(url: string): Promise<string> {
  const cached = svgTextCache.get(url);
  if (cached) return cached;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch SVG (${res.status}): ${url}`);
  const text = await res.text();
  if (!text.includes('<svg')) throw new Error(`Invalid SVG payload: ${url}`);
  svgTextCache.set(url, text);
  return text;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function MapsView() {
  const {
    bundle,
    profile,
    taskStatuses,
    feeOptions,
    activePin,
    recentPins,
    pushPin,
    clearActivePin,
    loadLatestScreenshots,
    syncTasksFromEftLogs,
    mapDeepLink,
    clearMapDeepLink,
    showToast,
  } = useApp();

  const [selectedMapKey, setSelectedMapKey] = useState<string>('customs');
  const [mapStyle, setMapStyle] = useState<'tile' | 'svg'>('svg');
  const [activeFloor, setActiveFloor] = useState<string>('BASE');
  const [layers, setLayers] = useState<Record<MarkerLayerKey, boolean>>(DEFAULT_LAYERS);
  const [questFilterMode, setQuestFilterMode] = useState<'active_only' | 'available' | 'all'>('active_only');
  const [routeEnabled, setRouteEnabled] = useState<boolean>(false);
  const [syncingLogs, setSyncingLogs] = useState<boolean>(false);
  const [raidPrepOpen, setRaidPrepOpen] = useState<boolean>(true);
  const [extractsDrawerOpen, setExtractsDrawerOpen] = useState<boolean>(false);
  const [pasteModalOpen, setPasteModalOpen] = useState<boolean>(false);
  const [pasteInput, setPasteInput] = useState<string>('');
  const [layerMenuOpen, setLayerMenuOpen] = useState<boolean>(false);
  const [zoomVersion, setZoomVersion] = useState<number>(0);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletMapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.Layer | null>(null);
  const floorOverlayRef = useRef<L.Layer | null>(null);
  const svgElementRef = useRef<SVGSVGElement | null>(null);
  const markerGroupsRef = useRef<Partial<Record<MarkerLayerKey, L.LayerGroup>>>({});
  const highlightLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);

  const allConfigs = useMemo(() => {
    const cfgs = getInteractiveMapConfigs();
    return [...cfgs].sort((a, b) => {
      const ia = MAP_DISPLAY_ORDER.indexOf(a.key);
      const ib = MAP_DISPLAY_ORDER.indexOf(b.key);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }, []);

  const mapConfig: InteractiveMapConfig | undefined = useMemo(
    () => getInteractiveMapConfig(selectedMapKey) ?? allConfigs[0],
    [selectedMapKey, allConfigs]
  );

  const mapEntity = useMemo(
    () => (bundle && mapConfig ? getCanonicalMapEntity(mapConfig.key, bundle.maps) : undefined),
    [bundle, mapConfig]
  );

  const variantMapIds = useMemo(
    () => (bundle && mapConfig ? getVariantMapIds(mapConfig.key, bundle.maps) : new Set<string>()),
    [bundle, mapConfig]
  );

  // Choose available base style automatically when switching maps
  useEffect(() => {
    if (!mapConfig) return;
    setActiveFloor('BASE');
    if (mapStyle === 'tile' && !mapConfig.tilePath && mapConfig.svgPath) {
      setMapStyle('svg');
    } else if (mapStyle === 'svg' && !mapConfig.svgPath && mapConfig.tilePath) {
      setMapStyle('tile');
    } else if (mapConfig.tilePath && !mapConfig.svgPath) {
      setMapStyle('tile');
    }
  }, [mapConfig?.key]);

  const pendingFocusPosRef = useRef<Vec3 | null>(null);

  // Handle cross-module deep link navigation to map
  useEffect(() => {
    if (!mapDeepLink) return;
    const canonical = getCanonicalMapKey(mapDeepLink.mapKey);
    if (getInteractiveMapConfig(canonical)) {
      if (canonical !== selectedMapKey) {
        if (mapDeepLink.position) pendingFocusPosRef.current = mapDeepLink.position;
        setSelectedMapKey(canonical);
      } else if (mapDeepLink.position) {
        setTimeout(() => {
          focusPosition(mapDeepLink.position!, mapDeepLink.objectiveId);
        }, 120);
      }
    }
    clearMapDeepLink();
  }, [mapDeepLink?.nonce]);

  const activeTasksOnMap = useMemo(() => {
    if (!bundle) return [];
    return bundle.tasks.filter((t) => {
      if (taskStatuses[t.id] !== 'available') return false;
      if (t.mapId && variantMapIds.has(t.mapId)) return true;
      return t.objectives.some(
        (o) =>
          o.zones.some((z) => variantMapIds.has(z.mapId)) ||
          o.mapIds.some((id) => variantMapIds.has(id))
      );
    });
  }, [bundle, taskStatuses, variantMapIds]);

  const focusPosition = useCallback((pos: Vec3, _objectiveId?: string) => {
    const map = leafletMapRef.current;
    const hl = highlightLayerRef.current;
    if (!map) return;
    const ll = worldToLatLng(pos);
    map.flyTo(ll, Math.max(map.getZoom(), (map.getMinZoom() + map.getMaxZoom()) / 2 + 0.5), {
      duration: 0.45,
    });
    if (hl) {
      hl.clearLayers();
      const ring = L.circleMarker(ll, {
        radius: 18,
        color: '#d2af78',
        weight: 2.5,
        fillColor: '#d2af78',
        fillOpacity: 0.12,
      });
      ring.addTo(hl);
      setTimeout(() => hl.clearLayers(), 4500);
    }
  }, []);

  // Initialize / recreate Leaflet map instance when mapConfig changes
  useEffect(() => {
    if (!mapContainerRef.current || !mapConfig) return;

    if (leafletMapRef.current) {
      leafletMapRef.current.remove();
      leafletMapRef.current = null;
      baseLayerRef.current = null;
      svgElementRef.current = null;
      markerGroupsRef.current = {};
    }

    const bounds = boundsToLatLngBounds(mapConfig.bounds);
    const crs = createTarkovCRS(mapConfig);
    const minZoom = mapConfig.minZoom ?? 1;
    const maxZoom = mapConfig.maxZoom ?? 5;

    const map = L.map(mapContainerRef.current, {
      crs,
      minZoom: minZoom - 1,
      maxZoom: maxZoom + 1.5,
      zoomSnap: 0.25,
      wheelPxPerZoomLevel: 90,
      attributionControl: false,
      zoomControl: true,
    });

    map.fitBounds(bounds, { padding: [24, 24] });

    const onZoomEnd = () => {
      setZoomVersion((v) => v + 1);
    };
    map.on('zoomend', onZoomEnd);

    const groups: Partial<Record<MarkerLayerKey, L.LayerGroup>> = {};
    (Object.keys(DEFAULT_LAYERS) as MarkerLayerKey[]).forEach((k) => {
      groups[k] = L.layerGroup().addTo(map);
    });
    markerGroupsRef.current = groups;
    highlightLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    leafletMapRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(mapContainerRef.current);

    let pendingTimer: number | null = null;
    if (pendingFocusPosRef.current) {
      const targetPos = pendingFocusPosRef.current;
      pendingFocusPosRef.current = null;
      pendingTimer = window.setTimeout(() => {
        focusPosition(targetPos);
      }, 180);
    }

    return () => {
      if (pendingTimer !== null) window.clearTimeout(pendingTimer);
      resizeObserver.disconnect();
      map.off('zoomend', onZoomEnd);
      map.remove();
      leafletMapRef.current = null;
      baseLayerRef.current = null;
      floorOverlayRef.current = null;
      svgElementRef.current = null;
      markerGroupsRef.current = {};
      routeLayerRef.current = null;
    };
  }, [mapConfig?.key]);

  // Manage base layer (Tiles vs Vector SVG) + blurred base context with crisp active floor overlay
  useEffect(() => {
    const map = leafletMapRef.current;
    if (!map || !mapConfig) return;

    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
      baseLayerRef.current = null;
      svgElementRef.current = null;
    }
    if (floorOverlayRef.current) {
      map.removeLayer(floorOverlayRef.current);
      floorOverlayRef.current = null;
    }

    const floorObj = activeFloor !== 'BASE' ? mapConfig.layers?.find((l) => l.name === activeFloor) : undefined;
    const isSubFloor = Boolean(floorObj);

    const useTiles =
      (mapStyle === 'tile' && Boolean(mapConfig.tilePath)) ||
      (!mapConfig.svgPath && Boolean(mapConfig.tilePath));

    let cancelled = false;

    if (useTiles) {
      const baseTileLayer = L.tileLayer(mapConfig.tilePath!, {
        tileSize: mapConfig.tileSize ?? 256,
        bounds: boundsToLatLngBounds(mapConfig.bounds),
        minNativeZoom: mapConfig.minZoom ?? 1,
        maxNativeZoom: mapConfig.maxZoom ?? 5,
        minZoom: (mapConfig.minZoom ?? 1) - 1,
        maxZoom: (mapConfig.maxZoom ?? 5) + 1.5,
        errorTileUrl: '',
        zIndex: 1,
        className: isSubFloor ? 'tarkov-base-dimmed' : '',
      });
      baseTileLayer.addTo(map);
      baseTileLayer.bringToBack();
      baseLayerRef.current = baseTileLayer;

      // Overlay selected floor sharply above the blurred satellite base
      if (isSubFloor && floorObj) {
        if (floorObj.tilePath) {
          const floorTileLayer = L.tileLayer(floorObj.tilePath, {
            tileSize: mapConfig.tileSize ?? 256,
            bounds: boundsToLatLngBounds(mapConfig.bounds),
            minNativeZoom: mapConfig.minZoom ?? 1,
            maxNativeZoom: mapConfig.maxZoom ?? 5,
            minZoom: (mapConfig.minZoom ?? 1) - 1,
            maxZoom: (mapConfig.maxZoom ?? 5) + 1.5,
            errorTileUrl: '',
            zIndex: 2,
          });
          floorTileLayer.addTo(map);
          floorTileLayer.bringToFront();
          floorOverlayRef.current = floorTileLayer;
        } else if (floorObj.svgLayer && mapConfig.svgPath) {
          const svgBounds = boundsToLatLngBounds(mapConfig.svgBounds ?? mapConfig.bounds);
          const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
          svgEl.classList.add('tarkov-svg-map');
          fetchSvgText(mapConfig.svgPath)
            .then((svgText) => {
              if (cancelled) return;
              svgEl.innerHTML = svgText;
              const innerSvg = svgEl.children[0];
              if (innerSvg) {
                const vb = innerSvg.getAttribute('viewBox');
                if (vb) svgEl.setAttribute('viewBox', vb);
                const groups = Array.from(innerSvg.children).filter(
                  (c) => c.nodeName === 'g' && c.id
                ) as SVGGElement[];
                for (const g of groups) {
                  if (g.id === floorObj.svgLayer) {
                    g.classList.remove('hidden-layer');
                    g.classList.add('active-floor-layer');
                    innerSvg.appendChild(g);
                  } else {
                    g.classList.add('hidden-layer');
                  }
                }
              }
            })
            .catch(() => {});
          const overlay = L.svgOverlay(svgEl, svgBounds, { interactive: false, zIndex: 2 });
          overlay.addTo(map);
          overlay.bringToFront();
          floorOverlayRef.current = overlay;
        }
      }

      return () => {
        cancelled = true;
      };
    }

    if (mapConfig.svgPath) {
      const svgBounds = boundsToLatLngBounds(mapConfig.svgBounds ?? mapConfig.bounds);
      const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      svgEl.classList.add('tarkov-svg-map');
      if (isSubFloor) {
        svgEl.classList.add('tarkov-svg-floor-active');
      }
      svgElementRef.current = svgEl;

      fetchSvgText(mapConfig.svgPath)
        .then((svgText) => {
          if (cancelled || !svgElementRef.current) return;
          svgEl.innerHTML = svgText;
          const innerSvg = svgEl.children[0];
          if (innerSvg) {
            const vb = innerSvg.getAttribute('viewBox');
            if (vb) svgEl.setAttribute('viewBox', vb);
            const groups = Array.from(innerSvg.children).filter(
              (c) => c.nodeName === 'g' && c.id
            ) as SVGGElement[];
            for (const g of groups) {
              if (
                g.id === mapConfig.svgLayer ||
                g.dataset['keepWithGroup'] === mapConfig.svgLayer
              ) {
                g.classList.add('base-layer');
                g.classList.remove('hidden-layer');
              } else {
                g.classList.add('hidden-layer');
              }
            }
            if (floorObj?.svgLayer) {
              const target = groups.find((g) => g.id === floorObj.svgLayer);
              if (target) {
                target.classList.remove('hidden-layer');
                target.classList.add('active-floor-layer');
                // Move active floor group to end of SVG DOM so it paints on top of Ground/First_Floor
                innerSvg.appendChild(target);
              }
            }
          }
        })
        .catch(() => {});

      const overlay = L.svgOverlay(svgEl, svgBounds, { interactive: false });
      overlay.addTo(map);
      overlay.bringToBack();
      baseLayerRef.current = overlay;

      // Hybrid fallback: when a floor in Vector mode has tilePath but no svgLayer (e.g. Customs 4th Floor, Reserve 2nd-5th)
      if (isSubFloor && floorObj && !floorObj.svgLayer && floorObj.tilePath) {
        const floorTileLayer = L.tileLayer(floorObj.tilePath, {
          tileSize: mapConfig.tileSize ?? 256,
          bounds: boundsToLatLngBounds(mapConfig.bounds),
          minNativeZoom: mapConfig.minZoom ?? 1,
          maxNativeZoom: mapConfig.maxZoom ?? 5,
          minZoom: (mapConfig.minZoom ?? 1) - 1,
          maxZoom: (mapConfig.maxZoom ?? 5) + 1.5,
          errorTileUrl: '',
          zIndex: 2,
        });
        floorTileLayer.addTo(map);
        floorTileLayer.bringToFront();
        floorOverlayRef.current = floorTileLayer;
      }

      return () => {
        cancelled = true;
      };
    }
  }, [mapConfig?.key, mapStyle, activeFloor]);

  // Populate vector/marker layers whenever mapEntity, layers, or progress changes
  useEffect(() => {
    const map = leafletMapRef.current;
    const groups = markerGroupsRef.current;
    if (!map || !mapConfig || !mapEntity || !bundle) return;

    (Object.keys(groups) as MarkerLayerKey[]).forEach((k) => {
      groups[k]?.clearLayers();
    });

    // Helper to display a small floor pill inside popups for off-floor markers
    const floorTagHtml = (pos: Vec3, yRange?: [number, number]): string => {
      const f = detectFloorForPosition(pos, mapConfig, yRange);
      const label = f === 'BASE' ? 'Main Floor' : f;
      return `<div style="display:inline-block;margin-top:4px;padding:1px 6px;border-radius:4px;background:#1e293b;border:1px solid #334155;color:#cbd5e1;font-size:9.5px;font-weight:700">Floor: ${escapeHtml(label)}</div>`;
    };

    // Callout Labels
    if (layers.labels && mapConfig.labels) {
      for (const lbl of mapConfig.labels) {
        if (!lbl.position || !lbl.text) continue;
        const lblHasHeight = lbl.top !== undefined || lbl.bottom !== undefined;
        let lblOnFloor = true;
        if (lblHasHeight) {
          if (lbl.bottom !== undefined && lbl.top !== undefined) {
            const midY = (Math.max(-100, lbl.bottom) + Math.min(100, lbl.top)) / 2;
            lblOnFloor = isPositionOnActiveFloor(
              { x: lbl.position[0], y: midY, z: lbl.position[1] },
              activeFloor,
              mapConfig,
              [lbl.bottom, lbl.top]
            );
          } else {
            // Single-bound label (e.g. Reserve landmarks with bottom=-6, top=undefined): use point elevation directly
            const pointY = lbl.bottom ?? lbl.top ?? 0;
            lblOnFloor = isPositionOnActiveFloor(
              { x: lbl.position[0], y: pointY, z: lbl.position[1] },
              activeFloor,
              mapConfig
            );
          }
        } else if (activeFloor !== 'BASE') {
          lblOnFloor = false;
        }
        const sizePx = Math.max(9, Math.min(13, Math.round((lbl.size ?? 80) / 8)));
        const icon = L.divIcon({
          className: lblOnFloor ? 'tarkov-pill-marker' : 'tarkov-pill-marker tarkov-marker-off-floor',
          html: `<div class="tarkov-map-label" style="position:absolute;left:0;top:0;width:max-content;font-size:${sizePx}px;transform:translate(-50%,-50%) rotate(${lbl.rotation ?? 0}deg)">${escapeHtml(lbl.text)}</div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        L.marker([lbl.position[1], lbl.position[0]], { icon, interactive: false }).addTo(groups.labels!);
      }
    }

    // Extracts (with distinct category icons + merge co-located PMC/Scav extracts within 6m)
    const visibleExtracts = mapEntity.extracts.filter((ex) => {
      const isPmc = ex.faction === 'pmc' || ex.faction === 'shared';
      return isPmc ? layers.extractPmc : layers.extractScav;
    });
    const mergedExtracts: Array<{
      primary: (typeof visibleExtracts)[number];
      factions: Set<string>;
      names: Set<string>;
    }> = [];
    for (const ex of visibleExtracts) {
      const existing = mergedExtracts.find(
        (m) =>
          Math.hypot(m.primary.position.x - ex.position.x, m.primary.position.z - ex.position.z) < 6 &&
          m.primary.name.toLowerCase() === ex.name.toLowerCase()
      );
      if (existing) {
        existing.factions.add(ex.faction);
        existing.names.add(ex.name);
      } else {
        mergedExtracts.push({
          primary: ex,
          factions: new Set([ex.faction]),
          names: new Set([ex.name]),
        });
      }
    }

    for (const group of mergedExtracts) {
      const ex = group.primary;
      const meta = classifyExtract(ex, mapEntity.switches);
      const isPmc = ex.faction === 'pmc' || ex.faction === 'shared';
      const targetGroup = isPmc ? groups.extractPmc : groups.extractScav;
      if (!targetGroup) continue;

      const factionLabel =
        group.factions.has('pmc') && group.factions.has('scav')
          ? 'PMC / SCAV'
          : Array.from(group.factions).join(' / ').toUpperCase();
      const reqItem = ex.transferItemId ? bundle.items[ex.transferItemId] : null;
      const reqText = reqItem
        ? `${reqItem.shortName}${ex.transferItemCount && ex.transferItemCount > 1 ? ` ×${ex.transferItemCount}` : ''}`
        : '';

      const exYRange: [number, number] | undefined =
        ex.bottom !== undefined && ex.top !== undefined ? [ex.bottom, ex.top] : undefined;
      const exOnFloor = isPositionOnActiveFloor(ex.position, activeFloor, mapConfig, exYRange);

      const icon = L.divIcon({
        className: exOnFloor ? 'tarkov-pill-marker' : 'tarkov-pill-marker tarkov-marker-off-floor',
        html: `<div style="position:absolute;left:0;top:0;transform:translate(-50%,-50%);width:max-content;box-sizing:border-box;display:inline-flex;align-items:center;gap:5px;padding:3px 8px 3px 6px;border-radius:6px;background:${meta.bg};border:1.5px solid ${meta.border};color:#f8fafc;font-size:10.5px;font-weight:700;white-space:nowrap;box-shadow:0 2px 10px rgba(0,0,0,0.85);line-height:1">
          <span style="width:14px;height:14px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0">${meta.svg}</span>
          <span style="color:${meta.color}">${escapeHtml(ex.name)}</span>
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      const marker = L.marker(worldToLatLng(ex.position), {
        icon,
        zIndexOffset: exOnFloor ? 250 : -150,
      });
      marker.bindPopup(
        `<div style="font-size:12px;min-width:170px">
          <div style="display:flex;align-items:center;gap:6px;font-weight:700;color:${meta.color}">
            ${meta.svg}<span>${escapeHtml(ex.name)}</span>
          </div>
          <div style="font-size:10.5px;color:#cbd5e1;margin-top:4px">${escapeHtml(meta.label)} · ${escapeHtml(factionLabel)}</div>
          ${reqText ? `<div style="font-size:10.5px;color:#fde68a;margin-top:3px">Requires: ${escapeHtml(reqText)}</div>` : ''}
          ${meta.kind === 'power' ? '<div style="font-size:10.5px;color:#facc15;margin-top:2px">Power / Switch activation</div>' : ''}
          ${!exOnFloor ? floorTagHtml(ex.position, exYRange) : ''}
        </div>`
      );
      marker.addTo(targetGroup);
    }

    // Transits
    if (layers.transits) {
      const mapsById = new Map(bundle.maps.map((m) => [m.id, m]));
      for (const tr of mapEntity.transits) {
        const dest = mapsById.get(tr.targetMapId);
        const label = dest ? `⇄ ${dest.name}` : tr.description;
        const trYRange: [number, number] | undefined =
          tr.bottom !== undefined && tr.top !== undefined ? [tr.bottom, tr.top] : undefined;
        const trOnFloor = isPositionOnActiveFloor(tr.position, activeFloor, mapConfig, trYRange);
        const icon = L.divIcon({
          className: trOnFloor ? 'tarkov-pill-marker' : 'tarkov-pill-marker tarkov-marker-off-floor',
          html: `<div style="position:absolute;left:0;top:0;transform:translate(-50%,-50%);width:max-content;box-sizing:border-box;padding:2px 7px;border-radius:5px;background:rgba(14,22,34,0.94);border:1px solid #38bdf8;color:#7dd3fc;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.75);line-height:1.2">${escapeHtml(label)}</div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        const marker = L.marker(worldToLatLng(tr.position), {
          icon,
          zIndexOffset: trOnFloor ? 200 : -200,
        });
        marker.bindPopup(
          `<div style="font-size:12px">
            <div style="font-weight:700;color:#7dd3fc">Transit → ${escapeHtml(dest?.name ?? 'Unknown')}</div>
            <div style="font-size:11px;color:#9aa2b1;margin-top:2px">${escapeHtml(tr.description)}</div>
            ${!trOnFloor ? floorTagHtml(tr.position, trYRange) : ''}
          </div>`
        );
        marker.addTo(groups.transits!);
      }
    }

    // Quest Objectives (deduplicated across variant maps & duplicate zones, merged per task, clustered by screen distance)
    const showActive = layers.activeQuests;
    const showAll = layers.allQuests;
    const routeGroup = routeLayerRef.current;
    if (routeGroup) routeGroup.clearLayers();

    if (showActive || showAll || routeEnabled) {
      const spots = buildDeduplicatedQuestSpots({
        tasks: bundle.tasks,
        taskStatuses,
        completedObjectiveIds: profile.completedObjectiveIds,
        pinnedTaskIds: profile.pinnedTaskIds,
        canonicalMapId: mapEntity.id,
        variantMapIds,
        showActive: showActive || routeEnabled,
        showAll,
        activeTaskIds: profile.activeTaskIds,
        onlyAcceptedActive: questFilterMode === 'active_only',
      });

      // Optimal raid route line overlay when enabled
      if (routeEnabled && routeGroup) {
        const routeSpots = spots.filter((s) => s.isActive);
        const minX = Math.min(mapConfig.bounds[0][0], mapConfig.bounds[1][0]);
        const maxX = Math.max(mapConfig.bounds[0][0], mapConfig.bounds[1][0]);
        const minZ = Math.min(mapConfig.bounds[0][1], mapConfig.bounds[1][1]);
        const maxZ = Math.max(mapConfig.bounds[0][1], mapConfig.bounds[1][1]);
        const pinInBounds =
          activePin &&
          activePin.position.x >= minX - 10 &&
          activePin.position.x <= maxX + 10 &&
          activePin.position.z >= minZ - 10 &&
          activePin.position.z <= maxZ + 10;
        const startPos = pinInBounds ? activePin!.position : null;
        const route = computeOptimalRaidRoute({
          startPosition: startPos,
          questSpots: routeSpots,
          candidateExtracts: mapEntity.extracts,
        });
        if (route && route.waypoints.length >= 2) {
          const latlngs = route.waypoints.map((wp) => worldToLatLng(wp.position));
          L.polyline(latlngs, {
            color: '#000000',
            weight: 6,
            opacity: 0.45,
          }).addTo(routeGroup);
          L.polyline(latlngs, {
            color: '#facc15',
            weight: 3,
            opacity: 0.95,
            dashArray: '10,8',
            className: 'tarkov-route-line',
          }).addTo(routeGroup);

          let stepNum = 0;
          route.waypoints.forEach((wp) => {
            const label = wp.kind === 'start' ? 'S' : wp.kind === 'extract' ? 'EX' : String(++stepNum);
            const bg = wp.kind === 'start' ? '#0ea5e9' : wp.kind === 'extract' ? '#10b981' : '#facc15';
            const fg = '#0b0d10';
            const badge = L.divIcon({
              className: '',
              html: `<div style="width:22px;height:22px;border-radius:9999px;background:${bg};color:${fg};border:2px solid #0b0d10;box-shadow:0 2px 10px rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:900;font-family:monospace">${label}</div>`,
              iconSize: [22, 22],
              iconAnchor: [11, 11],
            });
            L.marker(worldToLatLng(wp.position), { icon: badge, zIndexOffset: 900 })
              .bindTooltip(
                `${label}: ${escapeHtml(wp.label)}${wp.legDistanceMeters > 0 ? ` (+${Math.round(wp.legDistanceMeters)}m)` : ''}`,
                { direction: 'top', offset: [0, -12] }
              )
              .addTo(routeGroup);
          });
        }
      }

      if (!showActive && !showAll) {
        // route only
      } else {

      // Render unique polygon outlines once so co-located quests don't stack opaque fills
      const seenOutlines = new Set<string>();
      for (const spot of spots) {
        if (!spot.outline || spot.outline.length < 3) continue;
        const outlineKey = spot.zoneId
          ? spot.zoneId.trim().toLowerCase()
          : `${Math.round(spot.position.x)},${Math.round(spot.position.z)}`;
        if (seenOutlines.has(outlineKey)) continue;
        seenOutlines.add(outlineKey);

        const outlineOnFloor = isPositionOnActiveFloor(spot.position, activeFloor, mapConfig);
        const outlineColor = spot.isActive ? (spot.isPinned ? '#facc15' : '#d2af78') : '#64748b';
        L.polygon(
          spot.outline.map((p) => worldToLatLng(p)),
          {
            color: outlineColor,
            weight: outlineOnFloor ? (spot.isActive ? 1.8 : 1) : 1,
            opacity: outlineOnFloor ? 0.9 : 0.18,
            fillColor: outlineColor,
            fillOpacity: outlineOnFloor ? (spot.isActive ? 0.14 : 0.06) : 0.02,
            dashArray: outlineOnFloor && spot.isActive ? undefined : '4,4',
          }
        ).addTo(spot.isActive ? groups.activeQuests! : groups.allQuests!);
      }

      const clusters = clusterQuestSpotsByScreenDistance(
        spots,
        (pos) => {
          const pt = map.latLngToLayerPoint(worldToLatLng(pos));
          return { x: pt.x, y: pt.y };
        },
        34
      );

      for (const cluster of clusters) {
        const targetGroup = cluster.hasActive ? groups.activeQuests! : groups.allQuests!;
        const color = cluster.hasActive
          ? cluster.hasPinned
            ? '#facc15'
            : '#d2af78'
          : '#64748b';
        const bg = cluster.hasActive
          ? cluster.hasPinned
            ? 'rgba(250,204,21,0.24)'
            : 'rgba(210,175,120,0.22)'
          : 'rgba(100,116,139,0.2)';

        if (cluster.spots.length === 1) {
          const spot = cluster.spots[0];
          const spotOnFloor = isPositionOnActiveFloor(spot.position, activeFloor, mapConfig);
          const icon = L.divIcon({
            className: spotOnFloor ? '' : 'tarkov-marker-off-floor',
            html: `<div style="width:24px;height:24px;border-radius:9999px;background:${bg};border:2px solid ${color};display:flex;align-items:center;justify-content:center;color:${color};font-size:12px;font-weight:900;box-shadow:0 2px 10px rgba(0,0,0,0.85)">${spot.isPinned ? '★' : '!'}</div>`,
            iconSize: [24, 24],
            iconAnchor: [12, 12],
            popupAnchor: [0, -14],
          });
          const marker = L.marker(worldToLatLng(spot.position), {
            icon,
            zIndexOffset: (spot.isActive ? 500 : 100) + (spotOnFloor ? 0 : -400),
          });
          marker.bindTooltip(escapeHtml(spot.taskName), { direction: 'top', offset: [0, -14] });
          const objListHtml = spot.objectives
            .map(
              (o) =>
                `<div style="font-size:11px;color:#e6e2d6;margin-top:3px;line-height:1.35">• ${escapeHtml(o.description)}</div>`
            )
            .join('');
          marker.bindPopup(
            `<div style="font-size:12px;max-width:260px">
              <div style="font-weight:700;color:${color}">${escapeHtml(spot.taskName)}</div>
              ${objListHtml}
              <div style="font-size:10px;color:#9aa2b1;margin-top:5px">${escapeHtml(bundle.traders[spot.traderId]?.name ?? '')} · ${spot.status.replace('_', ' ')}</div>
              ${!spotOnFloor ? floorTagHtml(spot.position) : ''}
            </div>`
          );
          marker.addTo(targetGroup);
        } else {
          const count = cluster.spots.length;
          const clusterOnFloor = cluster.spots.some((s) =>
            isPositionOnActiveFloor(s.position, activeFloor, mapConfig)
          );
          const icon = L.divIcon({
            className: clusterOnFloor ? '' : 'tarkov-marker-off-floor',
            html: `<div style="width:28px;height:28px;border-radius:9999px;background:#13171d;border:2px solid ${color};box-shadow:0 0 0 2px rgba(0,0,0,0.6),0 3px 12px rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;color:${color};font-size:12px;font-weight:900;font-family:monospace">${count}</div>`,
            iconSize: [28, 28],
            iconAnchor: [14, 14],
            popupAnchor: [0, -16],
          });
          const marker = L.marker(worldToLatLng(cluster.position), {
            icon,
            zIndexOffset: (cluster.hasActive ? 600 : 150) + (clusterOnFloor ? 0 : -400),
          });
          const uniqueNames = Array.from(new Set(cluster.spots.map((s) => s.taskName)));
          marker.bindTooltip(
            `${count} quests: ${escapeHtml(uniqueNames.slice(0, 3).join(', '))}${uniqueNames.length > 3 ? '…' : ''}`,
            { direction: 'top', offset: [0, -16] }
          );

          const popupBodyHtml = cluster.spots
            .map((spot) => {
              const sColor = spot.isActive ? (spot.isPinned ? '#facc15' : '#d2af78') : '#94a3b8';
              const objLines = spot.objectives
                .map(
                  (o) =>
                    `<div style="font-size:10.5px;color:#d6d2c6;margin-top:2px;line-height:1.3">• ${escapeHtml(o.description)}</div>`
                )
                .join('');
              return `<div style="padding:6px 0;border-bottom:1px solid #262e3a">
                <div style="font-weight:700;font-size:11.5px;color:${sColor}">${spot.isPinned ? '★ ' : ''}${escapeHtml(spot.taskName)}</div>
                ${objLines}
                <div style="font-size:9.5px;color:#7e8796;margin-top:2px">${escapeHtml(bundle.traders[spot.traderId]?.name ?? '')} · ${spot.status.replace('_', ' ')}</div>
              </div>`;
            })
            .join('');

          const popupEl = document.createElement('div');
          popupEl.style.fontSize = '12px';
          popupEl.style.maxWidth = '290px';
          popupEl.innerHTML = `<div style="font-weight:800;font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:${color};margin-bottom:4px">${count} Nearby Quests</div><div style="max-height:220px;overflow-y:auto;padding-right:4px">${popupBodyHtml}</div>`;

          if (cluster.hasSpreadLocations) {
            const zoomBtn = document.createElement('button');
            zoomBtn.textContent = 'Zoom in to spread';
            zoomBtn.style.cssText =
              'margin-top:8px;width:100%;padding:5px 8px;border-radius:4px;background:rgba(210,175,120,0.18);border:1px solid rgba(210,175,120,0.5);color:#f0dfb8;font-size:11px;font-weight:700;cursor:pointer;';
            zoomBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              const llBounds = L.latLngBounds(cluster.boundsPositions.map((p) => worldToLatLng(p)));
              map.closePopup();
              map.fitBounds(llBounds, {
                padding: [60, 60],
                maxZoom: Math.min(map.getMaxZoom(), map.getZoom() + 2),
                animate: true,
              });
            });
            popupEl.appendChild(zoomBtn);
          }

          marker.bindPopup(popupEl);
          marker.addTo(targetGroup);
        }
      }
      }
    }

    // Locked Doors / Keys
    if (layers.locks) {
      for (const lk of mapEntity.locks) {
        const keyItem = bundle.items[lk.keyId];
        if (!keyItem) continue;
        const owned = profile.ownedKeyIds.includes(lk.keyId);
        const econ = evaluateItemEconomy(keyItem, bundle.fleaMarket, feeOptions);
        const color = owned ? '#10b981' : '#f97316';
        const lkOnFloor = isPositionOnActiveFloor(lk.position, activeFloor, mapConfig);
        const icon = L.divIcon({
          className: lkOnFloor ? '' : 'tarkov-marker-off-floor',
          html: `<div style="width:18px;height:18px;box-sizing:border-box;border-radius:4px;background:rgba(11,13,16,0.92);border:1.5px solid ${color};color:${color};display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:800">K</div>`,
          iconSize: [18, 18],
          iconAnchor: [9, 9],
          popupAnchor: [0, -10],
        });
        const marker = L.marker(worldToLatLng(lk.position), {
          icon,
          zIndexOffset: lkOnFloor ? 220 : -180,
        });
        marker.bindPopup(
          `<div style="font-size:12px">
            <div style="font-weight:700;color:${color}">${escapeHtml(keyItem.name)}</div>
            <div style="font-size:11px;color:#9aa2b1;margin-top:2px">${owned ? 'Owned ✓' : 'Not owned'} · ${econ.fleaPrice > 0 ? formatRubles(econ.fleaPrice) : 'No Flea'}</div>
            ${lk.needsPower ? '<div style="font-size:10px;color:#fbbf24;margin-top:2px">Requires power</div>' : ''}
            ${!lkOnFloor ? floorTagHtml(lk.position) : ''}
          </div>`
        );
        marker.addTo(groups.locks!);
      }
    }

    // Boss Spawns (compact 26px skull badge + rich hover tooltip + detailed click popup)
    if (layers.bosses) {
      const groupedBosses = groupBossSpawnMarkers(mapEntity.bosses, 25);
      for (const group of groupedBosses) {
        const count = group.entries.length;
        const bossOnFloor = isPositionOnActiveFloor(group.position, activeFloor, mapConfig);
        const countPip =
          count > 1
            ? `<span style="position:absolute;top:-5px;right:-5px;min-width:15px;height:15px;padding:0 3px;box-sizing:border-box;border-radius:9999px;background:#e11d48;border:1.5px solid #13171d;color:#ffffff;font-size:9px;font-weight:900;font-family:monospace;display:flex;align-items:center;justify-content:center;line-height:1">${count}</span>`
            : '';

        const icon = L.divIcon({
          className: bossOnFloor ? '' : 'tarkov-marker-off-floor',
          html: `<div style="position:relative;width:26px;height:26px;box-sizing:border-box;border-radius:9999px;background:rgba(36,9,16,0.94);border:2px solid #fb7185;box-shadow:0 2px 10px rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center">${BOSS_SKULL_SVG}${countPip}</div>`,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
          popupAnchor: [0, -15],
        });

        const tooltipRowsHtml = group.entries
          .map((e) => {
            const pct = Math.round(e.spawnChance * 100);
            return `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;line-height:1.25">
              <span style="color:#fff1f2;font-size:11px;font-weight:700">${escapeHtml(e.mobName)}</span>
              <span style="padding:1px 5px;border-radius:9999px;background:#e11d48;color:#ffffff;font-size:9.5px;font-weight:800;font-family:monospace">${pct}%</span>
            </div>`;
          })
          .join('');
        const tooltipHtml = `<div style="display:flex;flex-direction:column;gap:3px;min-width:110px">${tooltipRowsHtml}</div>`;

        const popupHtml = group.entries
          .map((e) => {
            const pct = Math.round(e.spawnChance * 100);
            const escorts =
              e.escorts && e.escorts.length > 0
                ? `<div style="font-size:10px;color:#9aa2b1;margin-top:2px">Escorts: ${escapeHtml(e.escorts.map((sc) => sc.mobName).join(', '))}</div>`
                : '';
            return `<div style="display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid #2d2026">
              ${e.imagePortraitLink ? `<img src="${escapeHtml(e.imagePortraitLink)}" style="width:34px;height:34px;border-radius:6px;object-fit:cover;border:1px solid #fb7185;flex-shrink:0" />` : ''}
              <div style="min-width:0">
                <div style="font-weight:800;color:#fff1f2;font-size:12px">${escapeHtml(e.mobName)} <span style="color:#fb7185;font-family:monospace">${pct}%</span></div>
                <div style="font-size:10.5px;color:#cbd5e1">${escapeHtml(e.locationName)}</div>
                ${escorts}
              </div>
            </div>`;
          })
          .join('');

        const marker = L.marker(worldToLatLng(group.position), {
          icon,
          zIndexOffset: bossOnFloor ? 350 : -100,
        });
        marker.bindTooltip(tooltipHtml, {
          direction: 'top',
          offset: [0, -15],
          opacity: 1,
        });
        marker.bindPopup(
          `<div style="font-size:12px;min-width:210px">
            <div style="font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:0.08em;color:#fb7185;margin-bottom:4px">Boss Spawn Zone${group.locationNames.length ? ` · ${escapeHtml(group.locationNames[0])}` : ''}</div>
            ${popupHtml}
            ${!bossOnFloor ? floorTagHtml(group.position) : ''}
          </div>`
        );
        marker.addTo(groups.bosses!);
      }
    }

    // PMC Spawns
    if (layers.spawns) {
      for (const sp of mapEntity.spawns) {
        if (!sp.categories.includes('player') && !sp.sides.includes('pmc')) continue;
        const spOnFloor = isPositionOnActiveFloor(sp.position, activeFloor, mapConfig);
        L.circleMarker(worldToLatLng(sp.position), {
          radius: 4.5,
          color: '#38bdf8',
          weight: 1.5,
          opacity: spOnFloor ? 1 : 0.15,
          fillColor: '#0284c7',
          fillOpacity: spOnFloor ? 0.75 : 0.1,
        }).addTo(groups.spawns!);
      }
    }

    // Player Screenshot Pin
    if (layers.playerPin && activePin) {
      const rotation = computePlayerMarkerRotation(
        activePin.yawDegrees,
        mapConfig.coordinateRotation
      );
      const hasYaw = activePin.yawDegrees !== undefined;
      const icon = L.divIcon({
        className: '',
        html: `<div class="player-pin-pulse" style="width:28px;height:28px;box-sizing:border-box;border-radius:9999px;background:rgba(210,175,120,0.22);border:2px solid #d2af78;display:flex;align-items:center;justify-content:center">
          <div style="width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-bottom:13px solid #facc15;transform:rotate(${hasYaw ? rotation : 0}deg) translateY(-1px)"></div>
        </div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
        popupAnchor: [0, -16],
      });
      const marker = L.marker(worldToLatLng(activePin.position), { icon, zIndexOffset: 1000 });
      marker.bindPopup(
        `<div style="font-size:12px">
          <div style="font-weight:700;color:#d2af78">Player Screenshot Pin</div>
          <div style="font-size:11px;font-family:monospace;color:#e6e2d6;margin-top:2px">X:${activePin.position.x.toFixed(2)} Y:${activePin.position.y.toFixed(2)} Z:${activePin.position.z.toFixed(2)}</div>
          ${floorTagHtml(activePin.position)}
          ${hasYaw ? `<div style="font-size:10px;color:#9aa2b1;margin-top:3px">Heading yaw: ${activePin.yawDegrees!.toFixed(1)}°</div>` : ''}
          <div style="font-size:10px;color:#656e7d;margin-top:2px">${escapeHtml(activePin.filename)}</div>
        </div>`
      );
      marker.addTo(groups.playerPin!);
    }
  }, [mapConfig, mapEntity, bundle, layers, taskStatuses, profile, activePin, feeOptions, variantMapIds, zoomVersion, activeFloor, questFilterMode, routeEnabled]);

  const handleDropTestPin = () => {
    if (!mapConfig) return;
    const center = getMapCenterWorldCoords(mapConfig);
    pushPin({
      id: `test-pin-${Date.now()}`,
      filename: `TEST_${center.x.toFixed(2)}, ${center.y.toFixed(2)}, ${center.z.toFixed(2)}_0, -0.707, 0, 0.707 (0).png`,
      timestamp: 'TEST PIN',
      detectedAt: Date.now(),
      position: center,
      yawDegrees: 90,
      suggestedMapKey: mapConfig.key,
      source: 'test',
    });
    focusPosition(center);
    showToast(`Dropped test directional pin on ${mapEntity?.name ?? mapConfig.key}`, 'info');
  };

  const handlePasteSubmit = () => {
    const parsed = parseTarkovScreenshotFilename(pasteInput, { source: 'manual' });
    if (!parsed) {
      showToast('Could not parse coordinates. Paste an EFT screenshot filename or "X, Y, Z".', 'error');
      return;
    }
    const candidates = guessMapsContainingPoint(parsed.position.x, parsed.position.z);
    pushPin({ ...parsed, suggestedMapKey: candidates[0] ?? mapConfig?.key ?? null });
    setPasteModalOpen(false);
    setPasteInput('');
    if (candidates.length > 0 && candidates[0] !== selectedMapKey) {
      setSelectedMapKey(candidates[0]);
      setTimeout(() => focusPosition(parsed.position), 320);
    } else {
      focusPosition(parsed.position);
    }
    showToast(`Pinned (${parsed.position.x.toFixed(1)}, ${parsed.position.z.toFixed(1)})`, 'success');
  };

  const toggleRaidPrepMode = () => {
    const next = !raidPrepOpen;
    setRaidPrepOpen(next);
    if (next) {
      setExtractsDrawerOpen(false);
      setLayers((prev) => ({ ...RAID_PREP_LAYERS, playerPin: prev.playerPin }));
    }
  };

  const pinOutsideMap = useMemo(() => {
    if (!activePin || !mapConfig) return false;
    const minX = Math.min(mapConfig.bounds[0][0], mapConfig.bounds[1][0]);
    const maxX = Math.max(mapConfig.bounds[0][0], mapConfig.bounds[1][0]);
    const minZ = Math.min(mapConfig.bounds[0][1], mapConfig.bounds[1][1]);
    const maxZ = Math.max(mapConfig.bounds[0][1], mapConfig.bounds[1][1]);
    return (
      activePin.position.x < minX - 10 ||
      activePin.position.x > maxX + 10 ||
      activePin.position.z < minZ - 10 ||
      activePin.position.z > maxZ + 10
    );
  }, [activePin, mapConfig]);

  if (!bundle || !mapConfig || !mapEntity) return null;

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Top Map Selector Strip */}
      <div className="shrink-0 px-4 py-2.5 border-b border-[#1c2432] bg-[#0d1119] flex items-center gap-2 overflow-x-auto">
        {allConfigs.map((cfg) => {
          const entity = getCanonicalMapEntity(cfg.key, bundle.maps);
          const variantIdsForTab = getVariantMapIds(cfg.key, bundle.maps);
          const activeCount = bundle.tasks.filter(
            (t) =>
              taskStatuses[t.id] === 'available' &&
              ((t.mapId && variantIdsForTab.has(t.mapId)) ||
                t.objectives.some(
                  (o) =>
                    o.zones.some((z) => variantIdsForTab.has(z.mapId)) ||
                    o.mapIds.some((id) => variantIdsForTab.has(id))
                ))
          ).length;
          const isSelected = mapConfig.key === cfg.key;
          return (
            <button
              key={cfg.key}
              onClick={() => setSelectedMapKey(cfg.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 border transition-colors ${
                isSelected
                  ? 'bg-[#e5a95c] border-[#e5a95c] text-[#090b10]'
                  : 'bg-[#121722] border-[#1e2636] text-[#98a2b3] hover:text-[#ebe7dc] hover:border-[#2a3548]'
              }`}
            >
              <span>{entity?.name ?? cfg.key}</span>
              {activeCount > 0 && (
                <span
                  className={`px-1.5 rounded-full text-[10px] font-mono-num ${
                    isSelected ? 'bg-[#090b10]/20 text-[#090b10]' : 'bg-[#e5a95c]/16 text-[#e5a95c]'
                  }`}
                >
                  {activeCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Main Map Area + Drawers */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        <div className="flex-1 min-h-0 relative overflow-hidden">
          <div ref={mapContainerRef} className="w-full h-full z-0" />

          {/* Floating Map Controls (Top Left) — Floor Switcher + Consolidated Layers & View */}
          <div className="absolute top-3.5 left-14 z-10 flex flex-wrap items-center gap-2 max-w-[calc(100%-220px)]">
            {mapConfig.layers && mapConfig.layers.length > 0 && (
              <div className="flex items-center p-1 rounded-lg bg-[#10151f]/90 backdrop-blur-md border border-[#263144] shadow-lg">
                <button
                  onClick={() => setActiveFloor('BASE')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                    activeFloor === 'BASE' ? 'bg-[#222c3e] text-[#f0be7a]' : 'text-[#98a2b3] hover:text-[#ebe7dc]'
                  }`}
                >
                  Main
                </button>
                {mapConfig.layers
                  .filter((l) => l.name && (l.svgLayer || l.tilePath))
                  .map((l) => (
                    <button
                      key={l.name}
                      onClick={() => setActiveFloor(l.name)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                        activeFloor === l.name ? 'bg-[#222c3e] text-[#f0be7a]' : 'text-[#98a2b3] hover:text-[#ebe7dc]'
                      }`}
                    >
                      {l.name}
                    </button>
                  ))}
              </div>
            )}

            <PopoverMenu
              align="left"
              widthClass="w-68"
              open={layerMenuOpen}
              onOpenChange={setLayerMenuOpen}
              trigger={({ open, toggle }) => (
                <button
                  onClick={toggle}
                  className={`h-9 px-3 rounded-lg backdrop-blur-md border text-xs font-semibold flex items-center gap-2 shadow-lg transition-colors ${
                    open
                      ? 'bg-[#1a2232]/95 border-[#e5a95c]/50 text-[#f2ede0]'
                      : 'bg-[#10151f]/90 hover:bg-[#161e2d]/95 border-[#263144] text-[#ebe7dc]'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5 text-[#e5a95c]" />
                  <span>Layers &amp; View</span>
                  <ChevronDown className={`w-3.5 h-3.5 text-[#667085] transition-transform ${open ? 'rotate-180' : ''}`} />
                </button>
              )}
            >
              {() => (
                <div className="p-3.5 space-y-3.5 max-h-[75vh] overflow-y-auto">
                  {mapConfig.tilePath && mapConfig.svgPath && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-[#98a2b3]">Map Style</div>
                      <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#0a0d14] border border-[#1e2636]">
                        <button
                          onClick={() => setMapStyle('tile')}
                          className={`py-1.5 rounded-md text-xs font-semibold transition-colors ${
                            mapStyle === 'tile' ? 'bg-[#e5a95c] text-[#090b10]' : 'text-[#8e98aa] hover:text-[#ebe7dc]'
                          }`}
                        >
                          Satellite
                        </button>
                        <button
                          onClick={() => setMapStyle('svg')}
                          className={`py-1.5 rounded-md text-xs font-semibold transition-colors ${
                            mapStyle === 'svg' ? 'bg-[#e5a95c] text-[#090b10]' : 'text-[#8e98aa] hover:text-[#ebe7dc]'
                          }`}
                        >
                          Vector
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#98a2b3]">Quest Markers</div>
                    <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#0a0d14] border border-[#1e2636]">
                      {(
                        [
                          ['active_only', `Active (${profile.activeTaskIds.length})`],
                          ['available', 'Unlocked'],
                          ['all', 'All'],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          onClick={() => {
                            setQuestFilterMode(mode);
                            setLayers((prev) => ({
                              ...prev,
                              allQuests: mode === 'all',
                              activeQuests: true,
                            }));
                          }}
                          className={`py-1.5 px-1 rounded-md text-[11px] font-semibold transition-colors ${
                            questFilterMode === mode
                              ? mode === 'active_only'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-[#222c3e] text-[#f0be7a]'
                              : 'text-[#8e98aa] hover:text-[#ebe7dc]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-[#1e2636] space-y-1">
                    {(
                      [
                        ['activeQuests', 'Active Quests'],
                        ['allQuests', 'All Remaining Quests'],
                        ['extractPmc', 'PMC & Co-op Extracts'],
                        ['extractScav', 'Scav Extracts'],
                        ['transits', 'Map-to-Map Transits'],
                        ['bosses', 'Boss Spawns'],
                        ['locks', 'Locked Doors / Keys'],
                        ['spawns', 'PMC Spawns'],
                        ['labels', 'Callout Labels'],
                        ['playerPin', 'Player Screenshot Pin'],
                      ] as Array<[MarkerLayerKey, string]>
                    ).map(([k, label]) => (
                      <label
                        key={k}
                        className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-[#1a2232] text-xs text-[#ebe7dc] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={layers[k]}
                          onChange={(e) => setLayers((prev) => ({ ...prev, [k]: e.target.checked }))}
                          className="accent-[#e5a95c]"
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>

                  <div className="pt-2.5 border-t border-[#1e2636]">
                    <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#667085]">
                      Extract Legend
                    </div>
                    <div className="grid grid-cols-1 gap-1 px-1">
                      {EXTRACT_LEGEND_ITEMS.map((item) => (
                        <div key={item.kind} className="flex items-center gap-2 px-1 py-0.5 text-[11px]">
                          <span
                            className="w-5 h-5 rounded flex items-center justify-center shrink-0"
                            style={{ background: item.bg, border: `1px solid ${item.border}` }}
                            dangerouslySetInnerHTML={{ __html: item.svg }}
                          />
                          <span style={{ color: item.color }} className="font-medium">
                            {item.label}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </PopoverMenu>
          </div>

          {/* Floating Right Action Controls */}
          <div className="absolute top-3.5 right-3.5 z-10 flex items-center gap-2">
            <button
              onClick={() => setRouteEnabled((r) => !r)}
              className={`h-9 px-3 rounded-lg backdrop-blur-md border text-xs font-semibold flex items-center gap-1.5 shadow-lg transition-colors ${
                routeEnabled
                  ? 'bg-[#e5a95c] border-[#e5a95c] text-[#090b10]'
                  : 'bg-[#10151f]/90 border-[#263144] text-[#ebe7dc] hover:bg-[#161e2d]'
              }`}
              title="Toggle optimal raid route line"
            >
              <Route className="w-3.5 h-3.5" />
              <span>Route</span>
            </button>
            <button
              onClick={toggleRaidPrepMode}
              className={`h-9 px-3 rounded-lg backdrop-blur-md border text-xs font-semibold flex items-center gap-1.5 shadow-lg transition-colors ${
                raidPrepOpen
                  ? 'bg-[#e5a95c] border-[#e5a95c] text-[#090b10]'
                  : 'bg-[#10151f]/90 border-[#263144] text-[#ebe7dc] hover:bg-[#161e2d]'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              <span>Raid Prep</span>
            </button>
            <button
              onClick={() => {
                setExtractsDrawerOpen((o) => !o);
                if (!extractsDrawerOpen) setRaidPrepOpen(false);
              }}
              title="Extracts & Transits"
              className={`h-9 w-9 rounded-lg backdrop-blur-md border flex items-center justify-center shadow-lg transition-colors ${
                extractsDrawerOpen
                  ? 'bg-sky-500 border-sky-400 text-[#090b10]'
                  : 'bg-[#10151f]/90 border-[#263144] text-[#ebe7dc] hover:bg-[#161e2d]'
              }`}
            >
              <ArrowRightLeft className="w-4 h-4" />
            </button>
          </div>

          {/* Empty Active Quests Helper Pill */}
          {questFilterMode === 'active_only' && profile.activeTaskIds.length === 0 && (
            <div className="absolute top-14 left-14 z-10 flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-md bg-[#13171d]/95 border border-emerald-500/35 text-[11px] text-[#e6e2d6] shadow-xl">
              <span>No active quests tracked yet.</span>
              <button
                onClick={async () => {
                  setSyncingLogs(true);
                  try {
                    await syncTasksFromEftLogs();
                  } finally {
                    setSyncingLogs(false);
                  }
                }}
                disabled={syncingLogs}
                className="px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/50 text-emerald-300 font-semibold flex items-center gap-1"
              >
                <RefreshCw className={`w-3 h-3 ${syncingLogs ? 'animate-spin' : ''}`} />
                Sync EFT Logs
              </button>
              <button
                onClick={() => setQuestFilterMode('available')}
                className="px-2 py-0.5 rounded bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-[#d2af78] font-semibold"
              >
                Show Unlocked
              </button>
            </div>
          )}

          {/* Screenshot Pin Floating Toolbar (Bottom Left) */}
          <div className="absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-1.5 bg-[#13171d]/95 border border-[#2d3542] rounded-md p-1.5 shadow-xl">
            <button
              onClick={async () => {
                const pins = await loadLatestScreenshots();
                if (pins[0]) {
                  if (pins[0].suggestedMapKey && pins[0].suggestedMapKey !== selectedMapKey) {
                    setSelectedMapKey(pins[0].suggestedMapKey);
                    setTimeout(() => focusPosition(pins[0].position), 320);
                  } else {
                    focusPosition(pins[0].position);
                  }
                }
              }}
              className="h-7 px-2.5 rounded bg-[#1a2029] hover:bg-[#252d3a] text-[11px] font-semibold text-[#e6e2d6] flex items-center gap-1.5"
            >
              <Camera className="w-3.5 h-3.5 text-[#d2af78]" />
              Load Screenshot
            </button>
            <button
              onClick={() => setPasteModalOpen(true)}
              className="h-7 px-2.5 rounded bg-[#1a2029] hover:bg-[#252d3a] text-[11px] font-semibold text-[#e6e2d6] flex items-center gap-1.5"
            >
              <ClipboardPaste className="w-3.5 h-3.5 text-sky-400" />
              Paste Coords
            </button>
            <button
              onClick={handleDropTestPin}
              className="h-7 px-2.5 rounded bg-[#1a2029] hover:bg-[#252d3a] text-[11px] font-semibold text-[#e6e2d6] flex items-center gap-1.5"
            >
              <Crosshair className="w-3.5 h-3.5 text-emerald-400" />
              Test Pin
            </button>
            {activePin && (
              <div className="flex items-center gap-1.5 pl-2 ml-1 border-l border-[#2d3542] text-[10px]">
                <Compass className="w-3.5 h-3.5 text-[#d2af78]" />
                <span className="font-mono-num text-[#e6e2d6]">
                  X:{activePin.position.x.toFixed(1)} Z:{activePin.position.z.toFixed(1)}
                </span>
                {mapConfig.layers && mapConfig.layers.length > 0 && (() => {
                  const fl = detectFloorForPosition(activePin.position, mapConfig);
                  return (
                    <span className="px-1.5 py-0.5 rounded bg-[#1a2029] border border-[#2d3542] text-[#d2af78] font-semibold">
                      {fl === 'BASE' ? 'Main' : fl}
                    </span>
                  );
                })()}
                {pinOutsideMap && activePin.suggestedMapKey && (
                  <button
                    onClick={() => setSelectedMapKey(activePin.suggestedMapKey!)}
                    className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-semibold"
                  >
                    Jump → {activePin.suggestedMapKey}
                  </button>
                )}
                <button
                  onClick={clearActivePin}
                  className="p-0.5 rounded hover:bg-[#252d3a] text-[#9aa2b1]"
                  title="Clear pin"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>

          {/* Paste Coords Modal */}
          {pasteModalOpen && (
            <div
              className="absolute inset-0 z-40 bg-black/65 flex items-center justify-center p-4"
              onClick={() => setPasteModalOpen(false)}
            >
              <div
                className="w-full max-w-md rounded-lg bg-[#13171d] border border-[#2d3542] p-4 space-y-3 shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="text-sm font-bold text-[#e6e2d6]">Paste Screenshot Filename or Coords</div>
                <p className="text-[11px] text-[#9aa2b1]">
                  Paste an EFT screenshot name (e.g.{' '}
                  <code className="text-[#d2af78]">2026-12-28[19-05]_156.20, 25.52, -83.59_0, -0.70, 0, 0.70 (0).png</code>)
                  or raw <code className="text-[#d2af78]">X, Y, Z</code>.
                </p>
                <input
                  value={pasteInput}
                  onChange={(e) => setPasteInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handlePasteSubmit()}
                  placeholder="Paste filename or coordinates..."
                  className="w-full h-9 px-3 rounded bg-[#0b0d10] border border-[#2d3542] focus:border-[#d2af78] text-xs font-mono-num text-[#e6e2d6] outline-none"
                  autoFocus
                />
                {recentPins.length > 0 && (
                  <div className="space-y-1 max-h-32 overflow-y-auto">
                    <div className="text-[10px] uppercase tracking-wider text-[#656e7d]">Recent Pins</div>
                    {recentPins.slice(0, 5).map((p) => (
                      <button
                        key={p.id}
                        onClick={() => {
                          pushPin(p);
                          setPasteModalOpen(false);
                          if (p.suggestedMapKey && p.suggestedMapKey !== selectedMapKey && getInteractiveMapConfig(p.suggestedMapKey)) {
                            pendingFocusPosRef.current = p.position;
                            setSelectedMapKey(p.suggestedMapKey);
                          } else {
                            focusPosition(p.position);
                          }
                        }}
                        className="w-full text-left px-2 py-1 rounded bg-[#0b0d10] hover:bg-[#1a2029] text-[10px] font-mono-num text-[#9aa2b1] truncate"
                      >
                        {p.filename}
                      </button>
                    ))}
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <button
                    onClick={() => setPasteModalOpen(false)}
                    className="px-3 py-1.5 rounded bg-[#1a2029] text-xs text-[#9aa2b1]"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handlePasteSubmit}
                    className="px-3 py-1.5 rounded bg-[#d2af78] text-[#0b0d10] text-xs font-bold"
                  >
                    Pin Position
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Side Drawers */}
        {raidPrepOpen && (
          <RaidPrepPanel
            mapEntity={mapEntity}
            activeTasksOnMap={activeTasksOnMap}
            variantMapIds={variantMapIds}
            onFocusPosition={focusPosition}
          />
        )}
        {extractsDrawerOpen && (
          <ExtractsTransitsDrawer
            mapEntity={mapEntity}
            onClose={() => setExtractsDrawerOpen(false)}
            onFocusPosition={focusPosition}
            onSelectMapKey={(key) => setSelectedMapKey(key)}
          />
        )}
      </div>
    </div>
  );
}
