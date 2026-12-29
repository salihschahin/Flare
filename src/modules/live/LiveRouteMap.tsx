import { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { MapExtract, ParsedScreenshotPin, TarkovMap, TarkovTrader, Vec3 } from '../../types/tarkov';
import {
  boundsToLatLngBounds,
  computePlayerMarkerRotation,
  createTarkovCRS,
  worldToLatLng,
  type InteractiveMapConfig,
} from '../../utils/mapProjection';
import { BOSS_SKULL_SVG, classifyExtract } from '../../utils/mapIcons';
import { groupBossSpawnMarkers, type QuestMapSpot } from '../../utils/questMapMarkers';
import type { OptimalRaidRoute } from '../../utils/raidRouteSolver';
import { isPositionOnActiveFloor } from '../../utils/floorMatcher';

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

interface LiveRouteMapProps {
  mapConfig: InteractiveMapConfig;
  mapEntity: TarkovMap;
  traders: Record<string, TarkovTrader>;
  mapStyle: 'tile' | 'svg';
  activeFloor: string;
  questSpots: QuestMapSpot[];
  route: OptimalRaidRoute | null;
  activePin: ParsedScreenshotPin | null;
  manualStartPos: Vec3 | null;
  preferredExtractId: string | null;
  showSpawns: boolean;
  showBosses: boolean;
  focusTarget: { pos: Vec3; nonce: number } | null;
  onSelectStartPos: (pos: Vec3, label?: string) => void;
  onSelectExtract: (extract: MapExtract) => void;
}

export function LiveRouteMap({
  mapConfig,
  mapEntity,
  traders,
  mapStyle,
  activeFloor,
  questSpots,
  route,
  activePin,
  manualStartPos,
  preferredExtractId,
  showSpawns,
  showBosses,
  focusTarget,
  onSelectStartPos,
  onSelectExtract,
}: LiveRouteMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.Layer | null>(null);
  const floorOverlayRef = useRef<L.Layer | null>(null);
  const markerGroupRef = useRef<L.LayerGroup | null>(null);
  const routeGroupRef = useRef<L.LayerGroup | null>(null);
  const onSelectStartRef = useRef(onSelectStartPos);
  const onSelectExtractRef = useRef(onSelectExtract);
  onSelectStartRef.current = onSelectStartPos;
  onSelectExtractRef.current = onSelectExtract;

  // Create / recreate Leaflet instance when map changes
  useEffect(() => {
    if (!containerRef.current) return;

    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
      baseLayerRef.current = null;
      floorOverlayRef.current = null;
    }

    const bounds = boundsToLatLngBounds(mapConfig.bounds);
    const crs = createTarkovCRS(mapConfig);
    const minZoom = mapConfig.minZoom ?? 1;
    const maxZoom = mapConfig.maxZoom ?? 5;

    const map = L.map(containerRef.current, {
      crs,
      minZoom: minZoom - 1,
      maxZoom: maxZoom + 1.5,
      zoomSnap: 0.25,
      wheelPxPerZoomLevel: 90,
      attributionControl: false,
      zoomControl: true,
    });

    map.fitBounds(bounds, { padding: [20, 20] });

    const onShiftClick = (e: L.LeafletMouseEvent) => {
      if (!e.originalEvent.shiftKey) return;
      // Convert Leaflet CRS coords back to EFT world X/Z
      const worldX = e.latlng.lng;
      const worldZ = e.latlng.lat;
      onSelectStartRef.current({ x: worldX, y: 0, z: worldZ }, 'Custom Start Pin');
    };
    map.on('click', onShiftClick);

    markerGroupRef.current = L.layerGroup().addTo(map);
    routeGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(containerRef.current);

    const invTimer = window.setTimeout(() => map.invalidateSize({ animate: false }), 120);

    return () => {
      window.clearTimeout(invTimer);
      resizeObserver.disconnect();
      map.off('click', onShiftClick);
      map.remove();
      mapRef.current = null;
      baseLayerRef.current = null;
      floorOverlayRef.current = null;
      markerGroupRef.current = null;
      routeGroupRef.current = null;
    };
  }, [mapConfig.key]);

  // Base tile / SVG layer + blurred sub-floor support
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
      baseLayerRef.current = null;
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

    if (useTiles && mapConfig.tilePath) {
      const tileLayer = L.tileLayer(mapConfig.tilePath, {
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
      tileLayer.addTo(map);
      tileLayer.bringToBack();
      baseLayerRef.current = tileLayer;

      if (isSubFloor && floorObj?.tilePath) {
        const subLayer = L.tileLayer(floorObj.tilePath, {
          tileSize: mapConfig.tileSize ?? 256,
          bounds: boundsToLatLngBounds(mapConfig.bounds),
          minNativeZoom: mapConfig.minZoom ?? 1,
          maxNativeZoom: mapConfig.maxZoom ?? 5,
          minZoom: (mapConfig.minZoom ?? 1) - 1,
          maxZoom: (mapConfig.maxZoom ?? 5) + 1.5,
          errorTileUrl: '',
          zIndex: 2,
        });
        subLayer.addTo(map);
        subLayer.bringToFront();
        floorOverlayRef.current = subLayer;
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
      if (isSubFloor) svgEl.classList.add('tarkov-svg-floor-active');

      fetchSvgText(mapConfig.svgPath)
        .then((text) => {
          if (cancelled) return;
          svgEl.innerHTML = text;
          const inner = svgEl.children[0];
          if (inner) {
            const vb = inner.getAttribute('viewBox');
            if (vb) svgEl.setAttribute('viewBox', vb);
            const groups = Array.from(inner.children).filter(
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
                inner.appendChild(target);
              }
            }
          }
        })
        .catch(() => {});

      const overlay = L.svgOverlay(svgEl, svgBounds, { interactive: false, zIndex: 1 });
      overlay.addTo(map);
      overlay.bringToBack();
      baseLayerRef.current = overlay;

      // Hybrid fallback: when a floor in Vector mode has tilePath but no svgLayer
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
    }

    return () => {
      cancelled = true;
    };
  }, [mapConfig, mapStyle, activeFloor]);

  // Focus pan
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget) return;
    map.flyTo(worldToLatLng(focusTarget.pos), Math.max(map.getZoom(), (map.getMinZoom() + map.getMaxZoom()) / 2 + 0.5), {
      duration: 0.45,
    });
  }, [focusTarget?.nonce]);

  // Render markers & optimal raid route
  useEffect(() => {
    const markers = markerGroupRef.current;
    const routeGroup = routeGroupRef.current;
    if (!markers || !routeGroup) return;

    markers.clearLayers();
    routeGroup.clearLayers();

    // PMC Extracts (clickable to set preferred exfil!)
    for (const ex of mapEntity.extracts) {
      if (ex.faction !== 'pmc' && ex.faction !== 'shared') continue;
      const meta = classifyExtract(ex, mapEntity.switches);
      const isTarget =
        preferredExtractId === ex.id || (!preferredExtractId && route?.selectedExtractId === ex.id);
      const yRange: [number, number] | undefined =
        ex.bottom !== undefined && ex.top !== undefined ? [ex.bottom, ex.top] : undefined;
      const onFloor = isPositionOnActiveFloor(ex.position, activeFloor, mapConfig, yRange);

      const icon = L.divIcon({
        className: onFloor ? 'tarkov-pill-marker' : 'tarkov-pill-marker tarkov-marker-off-floor',
        html: `<div style="position:absolute;left:0;top:0;transform:translate(-50%,-50%);width:max-content;box-sizing:border-box;display:flex;align-items:center;gap:4px;padding:2px 7px;border-radius:5px;background:${isTarget ? 'rgba(16,185,129,0.28)' : meta.bg};border:${isTarget ? '2px solid #34d399' : `1px solid ${meta.border}`};color:${isTarget ? '#ecfdf5' : meta.color};font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 10px rgba(0,0,0,0.8);line-height:1.2;cursor:pointer">
          <span style="display:inline-flex;align-items:center;justify-content:center;width:12px;height:12px">${meta.svg}</span>
          <span>${escapeHtml(ex.name)}</span>
          ${isTarget ? '<span style="background:#10b981;color:#052e16;padding:0 4px;border-radius:3px;font-size:8.5px;font-weight:900">EXFIL</span>' : ''}
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const marker = L.marker(worldToLatLng(ex.position), {
        icon,
        zIndexOffset: isTarget ? 750 : onFloor ? 250 : -150,
      });
      marker.bindTooltip(`Click to set ${escapeHtml(ex.name)} as target exfil`, {
        direction: 'top',
        offset: [0, -14],
      });
      marker.on('click', () => onSelectExtractRef.current(ex));
      marker.addTo(markers);
    }

    // Clickable PMC Spawns
    if (showSpawns) {
      for (const sp of mapEntity.spawns) {
        const isPmc = sp.categories.some((c) => c.toLowerCase().includes('player')) || sp.sides.some((s) => s.toLowerCase() === 'pmc');
        if (!isPmc) continue;
        const icon = L.divIcon({
          className: '',
          html: `<div style="width:12px;height:12px;border-radius:9999px;background:rgba(56,189,248,0.85);border:2px solid #0b0d10;box-shadow:0 0 8px rgba(56,189,248,0.7);cursor:pointer"></div>`,
          iconSize: [12, 12],
          iconAnchor: [6, 6],
        });
        const m = L.marker(worldToLatLng(sp.position), { icon, zIndexOffset: 210 });
        m.bindTooltip(`PMC Spawn${sp.zoneName ? ` (${escapeHtml(sp.zoneName)})` : ''} · Click to start route here`);
        m.on('click', () => onSelectStartRef.current(sp.position, sp.zoneName ? `Spawn: ${sp.zoneName}` : 'PMC Spawn'));
        m.addTo(markers);
      }
    }

    // Compact Boss Skull Badges
    if (showBosses) {
      const grouped = groupBossSpawnMarkers(mapEntity.bosses, 25);
      for (const g of grouped) {
        const count = g.entries.length;
        const onFloor = isPositionOnActiveFloor(g.position, activeFloor, mapConfig);
        const pip =
          count > 1
            ? `<span style="position:absolute;top:-5px;right:-5px;min-width:14px;height:14px;border-radius:9999px;background:#e11d48;border:1.5px solid #13171d;color:#fff;font-size:8.5px;font-weight:900;display:flex;align-items:center;justify-content:center">${count}</span>`
            : '';
        const icon = L.divIcon({
          className: onFloor ? '' : 'tarkov-marker-off-floor',
          html: `<div style="position:relative;width:24px;height:24px;border-radius:9999px;background:rgba(36,9,16,0.92);border:1.8px solid #fb7185;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,0.8)">${BOSS_SKULL_SVG}${pip}</div>`,
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        });
        const rows = g.entries
          .map((e) => `<div style="display:flex;justify-content:space-between;gap:8px"><span>${escapeHtml(e.mobName)}</span><span style="color:#fb7185;font-weight:800">${Math.round(e.spawnChance * 100)}%</span></div>`)
          .join('');
        L.marker(worldToLatLng(g.position), { icon, zIndexOffset: onFloor ? 310 : -120 })
          .bindTooltip(rows, { direction: 'top', offset: [0, -14] })
          .addTo(markers);
      }
    }

    // Quest objective polygons & pins (non-routed fallback pins still shown)
    const routedIds = new Set(
      (route?.waypoints ?? []).filter((w) => w.kind === 'objective').map((w) => w.id.replace(/^obj-/, ''))
    );
    for (const spot of questSpots) {
      const onFloor = isPositionOnActiveFloor(spot.position, activeFloor, mapConfig);
      if (spot.outline && spot.outline.length >= 3) {
        L.polygon(spot.outline.map(worldToLatLng), {
          color: spot.isPinned ? '#facc15' : '#d2af78',
          weight: onFloor ? 1.5 : 1,
          opacity: onFloor ? 0.8 : 0.16,
          fillColor: '#d2af78',
          fillOpacity: onFloor ? 0.12 : 0.02,
        }).addTo(markers);
      }
      if (routedIds.has(spot.id)) continue;
      const icon = L.divIcon({
        className: onFloor ? '' : 'tarkov-marker-off-floor',
        html: `<div style="width:22px;height:22px;border-radius:9999px;background:rgba(210,175,120,0.22);border:2px solid #d2af78;color:#d2af78;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:11px">!</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      L.marker(worldToLatLng(spot.position), { icon, zIndexOffset: 450 })
        .bindTooltip(escapeHtml(spot.taskName), { direction: 'top' })
        .addTo(markers);
    }

    // Animated Optimal Raid Route Line
    if (route && route.waypoints.length >= 2) {
      const pts = route.waypoints.map((w) => worldToLatLng(w.position));

      // Dark halo for high readability against both bright satellite & vector maps
      L.polyline(pts, {
        color: '#05070a',
        weight: 7,
        opacity: 0.6,
        lineJoin: 'round',
        lineCap: 'round',
      }).addTo(routeGroup);

      // Animated golden dashed route line
      L.polyline(pts, {
        color: '#facc15',
        weight: 3.5,
        opacity: 0.95,
        dashArray: '10,8',
        lineJoin: 'round',
        lineCap: 'round',
        className: 'tarkov-route-line',
      }).addTo(routeGroup);

      // Midpoint distance chips on each leg
      for (let i = 1; i < route.waypoints.length; i++) {
        const prev = route.waypoints[i - 1];
        const curr = route.waypoints[i];
        if (curr.legDistanceMeters < 25) continue;
        const mid: Vec3 = {
          x: (prev.position.x + curr.position.x) / 2,
          y: (prev.position.y + curr.position.y) / 2,
          z: (prev.position.z + curr.position.z) / 2,
        };
        const chip = L.divIcon({
          className: 'tarkov-pill-marker',
          html: `<div style="position:absolute;left:0;top:0;transform:translate(-50%,-50%);padding:1px 5px;border-radius:4px;background:rgba(11,13,16,0.92);border:1px solid rgba(250,204,21,0.5);color:#fde047;font-size:9px;font-weight:800;font-family:monospace;white-space:nowrap">${Math.round(curr.legDistanceMeters)}m</div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        L.marker(worldToLatLng(mid), { icon: chip, interactive: false, zIndexOffset: 650 }).addTo(routeGroup);
      }

      // Numbered waypoint badges
      let stepIdx = 0;
      for (const wp of route.waypoints) {
        if (wp.kind === 'extract') continue; // extract pill already highlighted above
        const isStart = wp.kind === 'start';
        const label = isStart ? 'S' : String(++stepIdx);
        const bg = isStart ? '#0ea5e9' : '#facc15';
        const icon = L.divIcon({
          className: '',
          html: `<div style="width:26px;height:26px;border-radius:9999px;background:${bg};color:#0b0d10;border:2.5px solid #0b0d10;box-shadow:0 0 0 2px rgba(250,204,21,0.35),0 3px 12px rgba(0,0,0,0.9);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:900;font-family:monospace">${label}</div>`,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        });
        const m = L.marker(worldToLatLng(wp.position), { icon, zIndexOffset: isStart ? 950 : 880 });
        const spot = questSpots.find((s) => `obj-${s.id}` === wp.id);
        const sub = wp.sublabel ? `<div style="font-size:10.5px;color:#cbd5e1;margin-top:3px">${escapeHtml(wp.sublabel)}</div>` : '';
        const traderName = spot ? traders[spot.traderId]?.name ?? '' : '';
        m.bindTooltip(`${isStart ? 'START' : `Step ${label}`}: ${escapeHtml(wp.label)}`, { direction: 'top', offset: [0, -14] });
        m.bindPopup(
          `<div style="font-size:12px;max-width:240px">
            <div style="font-weight:800;color:${bg}">${isStart ? 'Start Position' : `Step ${label} · ${escapeHtml(wp.label)}`}</div>
            ${traderName ? `<div style="font-size:10px;color:#9aa2b1">${escapeHtml(traderName)}</div>` : ''}
            ${sub}
            ${wp.legDistanceMeters > 0 ? `<div style="font-size:10px;color:#fde047;margin-top:4px;font-family:monospace">+${Math.round(wp.legDistanceMeters)}m leg · ${Math.round(wp.cumulativeMeters)}m total</div>` : ''}
          </div>`
        );
        m.addTo(routeGroup);
      }
    }

    // Player live PrintScreen directional pin
    if (activePin) {
      const hasYaw = typeof activePin.yawDegrees === 'number' && Number.isFinite(activePin.yawDegrees);
      const rot = hasYaw ? computePlayerMarkerRotation(activePin.yawDegrees!, mapConfig.coordinateRotation) : 0;
      const icon = L.divIcon({
        className: '',
        html: `<div class="player-pin-pulse" style="width:28px;height:28px;border-radius:9999px;background:rgba(14,165,233,0.28);border:2px solid #38bdf8;display:flex;align-items:center;justify-content:center">
          <div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:12px solid #38bdf8;transform:rotate(${rot}deg) translateY(-1px)"></div>
        </div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      L.marker(worldToLatLng(activePin.position), { icon, zIndexOffset: 1000 })
        .bindTooltip(`Live Pin (${activePin.position.x.toFixed(0)}, ${activePin.position.z.toFixed(0)})`, { direction: 'top' })
        .addTo(markers);
    } else if (manualStartPos && (!route || route.waypoints.length === 0)) {
      const icon = L.divIcon({
        className: '',
        html: `<div style="width:18px;height:18px;border-radius:9999px;background:#0ea5e9;border:2px solid #fff"></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      L.marker(worldToLatLng(manualStartPos), { icon, zIndexOffset: 920 }).addTo(markers);
    }
  }, [mapConfig, mapEntity, traders, activeFloor, questSpots, route, activePin, manualStartPos, preferredExtractId, showSpawns, showBosses]);

  return <div ref={containerRef} className="w-full h-full z-0" />;
}
