import { type ComponentProps, useEffect, useRef, useState } from "react";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { useDb } from "../../context";
import { reverseGeocode } from "../../lib/api";
import { config } from "../../lib/config";
import { distanceM, type Route } from "../../lib/data";
import { type BusMark, initMap, type MapView, type PathSeg, type RoleStop } from "../../lib/map";
import { getMyLocation } from "../../hooks/useMyLocation";
import type { WalkRoute } from "../../lib/api";
import type { WalkKey } from "../../lib/walk";
import { RoadviewPanel, type RvTarget } from "./RoadviewPanel";
import { routeSegment, straightSegment, wholeRoute } from "../../lib/shapes";
import { type Place, directionHint } from "../../lib/places";
import type { OptionResult } from "../../lib/router";
import { routeColor } from "../../lib/routeType";

const placeKey = (p: Place | null) => (p ? `${p.lat.toFixed(6)},${p.lng.toFixed(6)}` : "-");

/** 지도 (검색·상세·노선 화면, 카카오맵 ADR-044). 마운트 시 1회 초기화, 언마운트 시 destroy */
export function BusMap(props: ComponentProps<typeof BusMapInner>) {
  return (
    <ErrorBoundary fallback={<div className={`map map-missing ${props.className ?? ""}`} data-testid="map">지도를 표시하지 못했습니다.</div>}>
      <BusMapInner {...props} />
    </ErrorBoundary>
  );
}

/** 이 거리(m) 미만이면 도보 선을 그리지 않는다 (같은 자리) */
const WALK_MIN_M = 15;

function BusMapInner({ from, to, path, line, buses, focusStop, onPick, dimOthers = false, walkPaths, walkLine, roadview, className = "" }: {
  from: Place | null;
  to: Place | null;
  path?: OptionResult | null;
  /** 노선 전체를 도로 선으로 그린다 (노선 정보 화면) */
  line?: Route | null;
  /** 운행 중 버스 위치 */
  buses?: BusMark[];
  /** 이 정류장으로 이동·확대하고 강조 (노선 화면에서 정류장을 누름, ADR-036). n 이 바뀔 때마다 다시 이동 */
  focusStop?: { lat: number; lng: number; label: string; n: number } | null;
  onPick?(p: Place, role: "from" | "to"): void;
  /** 이 지점을 로드뷰로 연다 (상세 화면 정류장의 로드뷰 버튼, ADR-049). n 이 바뀔 때마다 다시 연다 */
  roadview?: (RvTarget & { n: number }) | null;
  /** 도보 전용 길찾기 선 (검색 화면 도보 모드, ADR-048). path 가 없을 때만 그린다 */
  walkLine?: [number, number][] | null;
  /** 실제 도보 경로 (상세 화면, ADR-047). 없는 구간은 직선 점선 */
  walkPaths?: Partial<Record<WalkKey, WalkRoute>>;
  /** 경로(또는 노선)와 관계없는 정류장을 흐리게 (상세·노선 화면, ADR-046) */
  dimOthers?: boolean;
  className?: string;
}) {
  const db = useDb();
  const el = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<MapView | null>(null);
  const [failed, setFailed] = useState<string | null>(config.kakaoMapKey ? null : "지도 키(VITE_KAKAO_MAP_KEY)가 설정되지 않아 지도를 표시하지 않습니다.");
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const canPick = !!onPick;

  useEffect(() => {
    if (!config.kakaoMapKey || !el.current) return;
    const ctrl = new AbortController();
    let made: MapView | null = null;
    initMap(
      el.current,
      db,
      (s) => directionHint(db, s),
      canPick ? (p, role) => pickRef.current?.(p, role) : null,
      reverseGeocode,
      ctrl.signal,
      (lat, lng, label) => setRv({ lat, lng, label }),
    ).then(
      (m) => {
        if (ctrl.signal.aborted) return; // 취소됐으면 initMap 이 지도를 만들지 않았다
        made = m;
        setView(m);
      },
      (e) => { if (!ctrl.signal.aborted) setFailed(`지도를 불러오지 못했습니다: ${String(e)}`); },
    );
    return () => {
      ctrl.abort();
      made?.destroy();
      setView(null);
    };
  }, [db, canPick]);

  // 출발·도착이 실제로 바뀔 때만 지도를 옮긴다. 화면이 1초마다 다시 그려지며 같은 값의 새 객체를 넘겨도
  // 지도를 다시 맞추지 않는다 (노선 화면에서 지도를 움직여도 제자리로 돌아가던 문제)
  const endpointKey = `${placeKey(from)}|${placeKey(to)}`;
  const fromRef = useRef(from);
  const toRef = useRef(to);
  fromRef.current = from;
  toRef.current = to;
  useEffect(() => {
    try { view?.setEndpoints(fromRef.current, toRef.current); } catch (e) { console.warn("지도 표시 실패", e); }
  }, [view, endpointKey]);

  /** 마지막으로 전체 보기를 맞춘 경로 (같은 경로면 다시 맞추지 않는다) */
  const fittedKey = useRef<string | null>(null);

  // 경로(승차~하차 구간)를 도로 형상으로 그린다 (ADR-029). 형상을 받기 전에는 정류장 직선을 먼저 보여 준다
  useEffect(() => {
    if (!view || line) return;
    let alive = true;
    const draw = (segs: PathSeg[]) => {
      try { if (alive) view.showPath(segs); } catch (e) { console.warn("경로 표시 실패", e); }
    };
    const stops = (list: RoleStop[]) => { try { if (alive) view.showRoleStops(list); } catch (e) { console.warn("정류장 표시 실패", e); } };
    if (!path) {
      stops([]);
      if (dimOthers) view.setFocusStations(null);
      if (walkLine && walkLine.length > 1) {
        draw([{ kind: "walk", color: "", coords: walkLine }]);
        const k = `walk:${walkLine[0].join(",")}>${walkLine[walkLine.length - 1].join(",")}`;
        if (fittedKey.current !== k) { fittedKey.current = k; try { view.fitAll(); } catch { /* 무시 */ } }
      } else draw([]);
      return;
    }
    const legs = path.legs.map((l, n) => ({ route: l.route, from: path.plan.legs[n].fromIndex, to: path.plan.legs[n].toIndex, a: l.from, b: l.to }));
    const color = (n: number) => routeColor(legs[n].route.type);
    // 걷는 구간 (ADR-046): 출발지 → 첫 승차, 환승, 마지막 하차 → 도착지. 지금은 직선 (도보 경로는 다음 단계)
    const walk = (p: { lat: number; lng: number } | null, q: { y: number; x: number } | { lat: number; lng: number } | null, key: WalkKey): PathSeg[] => {
      if (!p || !q) return [];
      const real = walkPaths?.[key];
      if (real && real.points.length > 1) return [{ kind: "walk", color: "", coords: real.points }];
      const qq = "y" in q ? { lat: q.y, lng: q.x } : q;
      return distanceM(p.lat, p.lng, qq.lat, qq.lng) < WALK_MIN_M ? [] : [{ kind: "walk", color: "", coords: [[p.lat, p.lng], [qq.lat, qq.lng]] }];
    };
    const first = legs[0];
    const last = legs[legs.length - 1];
    const walks: PathSeg[] = [
      ...walk(fromRef.current, first.a, "start"),
      ...(legs.length > 1 ? walk({ lat: legs[0].b.y, lng: legs[0].b.x }, legs[1].a, "transfer") : []),
      ...walk({ lat: last.b.y, lng: last.b.x }, toRef.current, "end"),
    ];
    const busSegs = (coordsList: [number, number][][]): PathSeg[] => coordsList.map((coords, n) => ({ kind: "bus", color: color(n), coords }));
    draw([...busSegs(legs.map((l) => straightSegment(db, l.route, l.from, l.to))), ...walks]);
    // 새 경로를 처음 그릴 때만 경로 전체가 보이게 맞춘다. 30초 갱신으로 같은 경로가 다시 와도 지도를 옮기지 않는다
    const planKey = path.plan.legs.map((l) => `${l.route.id}:${l.fromIndex}-${l.toIndex}`).join("|");
    const fitOnce = () => {
      if (fittedKey.current === planKey) return;
      fittedKey.current = planKey;
      try { view.fitAll(); } catch (e) { console.warn("지도 맞추기 실패", e); }
    };
    Promise.all(legs.map((l) => routeSegment(db, l.route, l.from, l.to))).then((segs) => {
      draw([...busSegs(segs), ...walks]);
      if (alive) fitOnce();
    });
    // 승차·환승·하차 마커
    const role: RoleStop[] = [{ lat: first.a.y, lng: first.a.x, role: "board", colors: [color(0)], badge: first.route.name, title: `${first.a.name} 승차` }];
    if (legs.length > 1) {
      const sameStop = legs[0].b.id === legs[1].a.id;
      if (sameStop) role.push({ lat: legs[1].a.y, lng: legs[1].a.x, role: "transfer", colors: [color(0), color(1)], badge: legs[1].route.name, title: `${legs[1].a.name} 환승` });
      else {
        role.push({ lat: legs[0].b.y, lng: legs[0].b.x, role: "alight", colors: [color(0)], title: `${legs[0].b.name} 하차` });
        role.push({ lat: legs[1].a.y, lng: legs[1].a.x, role: "transfer", colors: [color(0), color(1)], badge: legs[1].route.name, title: `${legs[1].a.name} 환승 승차` });
      }
    }
    role.push({ lat: last.b.y, lng: last.b.x, role: "alight", colors: [color(legs.length - 1)], title: `${last.b.name} 하차` });
    stops(role);
    if (dimOthers) view.setFocusStations(new Set(legs.flatMap((l) => l.route.stops.slice(l.from, l.to + 1))));
    return () => { alive = false; };
  }, [view, path, db, line, dimOthers, walkPaths, walkLine]);

  // 노선 전체 (노선 정보 화면)
  useEffect(() => {
    if (!view || !line) return;
    let alive = true;
    wholeRoute(db, line).then((coords) => {
      if (!alive) return;
      try {
        view.showPath([{ kind: "bus", coords, color: routeColor(line.type) }]);
        view.fitTo(coords);
        if (dimOthers) view.setFocusStations(new Set(line.stops));
      } catch (e) { console.warn("노선 표시 실패", e); }
    });
    return () => { alive = false; };
  }, [view, line, db, dimOthers]);

  useEffect(() => {
    if (!view) return;
    try { view.showBuses(buses ?? []); } catch (e) { console.warn("버스 표시 실패", e); }
  }, [view, buses]);

  const focusRef = useRef(focusStop);
  focusRef.current = focusStop;
  useEffect(() => {
    if (!view || !focusRef.current) return;
    try { view.showStop(focusRef.current); } catch (e) { console.warn("정류장 표시 실패", e); }
  }, [view, focusStop?.n]);

  // 로드뷰 (ADR-049): 팝업·지도 버튼·화면에서 넘어온 지점을 지도 자리에 덮어 보여 준다
  const [rv, setRv] = useState<RvTarget | null>(null);
  const rvRef = useRef(roadview);
  rvRef.current = roadview;
  useEffect(() => { if (rvRef.current) setRv({ lat: rvRef.current.lat, lng: rvRef.current.lng, label: rvRef.current.label }); }, [roadview?.n]);

  // 지도 버튼 (ADR-046): 내 위치로(누를 때 한 번만), 경로 전체 보기
  const [locating, setLocating] = useState(false);
  const [locFail, setLocFail] = useState(false);
  const toMe = async () => {
    if (!view || locating) return;
    setLocating(true);
    setLocFail(false);
    try {
      const me = await getMyLocation();
      view.showMe({ lat: me.lat, lng: me.lng });
    } catch {
      setLocFail(true);
      setTimeout(() => setLocFail(false), 2500);
    } finally {
      setLocating(false);
    }
  };
  const hasRoute = !!path || !!line || (!!from && !!to);

  if (failed) {
    return <div className={`map map-missing ${className}`} data-testid="map">{failed}</div>;
  }
  return (
    <div className="map-box">
      <div ref={el} className={`map ${className}`} data-testid="map" />
      {rv && <RoadviewPanel target={rv} onClose={() => setRv(null)} />}
      {view && !rv && (
        <div className="map-ctrls">
          <button type="button" className="map-ctrl" onClick={toMe} disabled={locating} aria-label="내 위치로" title={locFail ? "위치를 가져오지 못했습니다" : "내 위치로"} data-testid="map-me">
            <span aria-hidden>{locating ? "…" : "◎"}</span>
          </button>
          {hasRoute && (
            <button type="button" className="map-ctrl" onClick={() => view.fitAll()} aria-label="경로 전체 보기" title="경로 전체 보기" data-testid="map-fit">
              <span aria-hidden>⤢</span>
            </button>
          )}
          <button type="button" className="map-ctrl map-ctrl-rv" onClick={() => { const c = view.getCenter(); setRv({ ...c, label: "지도 가운데" }); }} aria-label="지도 가운데 로드뷰" title="지도 가운데 로드뷰" data-testid="map-rv">
            <span aria-hidden>👁</span>
          </button>
          {locFail && <span className="map-ctrl-msg" role="status">위치를 가져오지 못했습니다</span>}
        </div>
      )}
    </div>
  );
}
