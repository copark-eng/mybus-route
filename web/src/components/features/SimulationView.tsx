import { useEffect, useRef, useState } from "react";
import type { Frame } from "../../lib/simulate";
import { RV_RADIUS_M } from "./RoadviewPanel";

/** 자동 재생 간격 (ADR-050). 연속 호출로 보이지 않게 3초 */
export const AUTO_MS = 3_000;

/**
 * 로드뷰로 미리 걷기 (ADR-050): 위 60% 로드뷰, 아래 40% 지도(경로 + 지금 지점), "이전 / ▶ 자동 / 다음".
 * 프레임마다 반경 50m 안 가장 가까운 로드뷰를 찾아 다음 지점 쪽을 바라보게 한다. 없으면 "로드뷰 없음"으로 두고 넘어갈 수 있다.
 */
export function SimulationView({ frames, title, onClose }: { frames: Frame[]; title: string; onClose(): void }) {
  const rvEl = useRef<HTMLDivElement>(null);
  const mapEl = useRef<HTMLDivElement>(null);
  const kit = useRef<{ rv: any; client: any; map: any; me: any } | null>(null);
  const [i, setI] = useState(0);
  // 열면 바로 자동 재생 (ADR-052). 이전·다음·건너뛰기를 누르면 멈춘다
  const [auto, setAuto] = useState(true);
  const [rvState, setRvState] = useState<"loading" | "ok" | "none">("loading");
  const frame = frames[i];
  const last = frames.length - 1;

  // 지도·로드뷰는 한 번만 만든다
  useEffect(() => {
    const K = window.kakao?.maps;
    if (!K || !rvEl.current || !mapEl.current || frames.length === 0) return;
    const ll = (f: Frame) => new K.LatLng(f.lat, f.lng);
    const map = new K.Map(mapEl.current, { center: ll(frames[0]), level: 4 });
    // 경로: 승차 → 하차는 노선 색 실선, 나머지(걷기)는 회색 점선
    const lines: any[] = [];
    for (let k = 0; k < frames.length - 1; k++) {
      const a = frames[k], b = frames[k + 1];
      const bus = (a.kind === "board" || a.kind === "ride") && (b.kind === "ride" || b.kind === "alight");
      lines.push(new K.Polyline({
        map, path: [ll(a), ll(b)], strokeWeight: bus ? 5 : 4, strokeColor: bus ? a.color ?? "#079455" : "#667085",
        strokeOpacity: 1, strokeStyle: bus ? "solid" : "shortdot",
      }));
    }
    const bounds = new K.LatLngBounds();
    frames.forEach((f) => bounds.extend(ll(f)));
    map.setBounds(bounds, 24, 24, 24, 24);
    const me = new K.CustomOverlay({ position: ll(frames[0]), content: `<div class="rv-me"></div>`, xAnchor: 0.5, yAnchor: 0.5, zIndex: 10, map });
    const rv = new K.Roadview(rvEl.current);
    kit.current = { rv, client: new K.RoadviewClient(), map, me };
    const ro = new ResizeObserver(() => { try { map.relayout(); rv.relayout(); } catch { /* 무시 */ } });
    ro.observe(mapEl.current);
    ro.observe(rvEl.current);
    return () => {
      ro.disconnect();
      lines.forEach((l) => l.setMap(null));
      me.setMap(null);
      kit.current = null;
      if (rvEl.current) rvEl.current.innerHTML = "";
      if (mapEl.current) mapEl.current.innerHTML = "";
    };
  }, [frames]);

  // 지금 프레임: 지도 점 이동 + 가까운 로드뷰를 찾아 다음 지점 쪽으로
  useEffect(() => {
    const K = window.kakao?.maps;
    const k = kit.current;
    if (!K || !k || !frame) return;
    let alive = true;
    const pos = new K.LatLng(frame.lat, frame.lng);
    k.me.setPosition(pos);
    k.map.panTo(pos);
    setRvState("loading");
    const onInit = () => {
      try { k.rv.setViewpoint({ pan: frame.heading, tilt: 0, zoom: 0 }); } catch { /* 무시 */ }
      K.event.removeListener(k.rv, "init", onInit);
    };
    k.client.getNearestPanoId(pos, RV_RADIUS_M, (panoId: number | null) => {
      if (!alive) return;
      if (panoId === null || panoId === undefined) { setRvState("none"); return; }
      K.event.addListener(k.rv, "init", onInit);
      k.rv.setPanoId(panoId, pos);
      // 이미 같은 사진이면 init 이 다시 오지 않을 수 있어 바로도 맞춘다
      try { k.rv.setViewpoint({ pan: frame.heading, tilt: 0, zoom: 0 }); } catch { /* 무시 */ }
      setRvState("ok");
    });
    return () => { alive = false; try { K.event.removeListener(k.rv, "init", onInit); } catch { /* 무시 */ } };
  }, [frame]);

  // 자동 재생: 3초마다 다음, 끝에서 멈춤
  useEffect(() => {
    if (!auto) return;
    if (i >= last) { setAuto(false); return; }
    const t = setTimeout(() => setI((x) => Math.min(last, x + 1)), AUTO_MS);
    return () => clearTimeout(t);
  }, [auto, i, last]);

  // Esc 로 닫기, 뒤 화면 스크롤 막기
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setI((x) => Math.min(last, x + 1));
      if (e.key === "ArrowLeft") setI((x) => Math.max(0, x - 1));
      if (e.key === "Home") setI(0);
      if (e.key === "End") setI(last);
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose, last]);

  if (!frame) return null;
  return (
    <div className="sim" role="dialog" aria-modal="true" aria-label={`${title} 미리 걷기`} data-testid="simulation">
      <div className="sim-top">
        <span className="sim-title">{title}</span>
        <button type="button" className="rv-close" onClick={onClose} data-testid="sim-close">닫기</button>
      </div>
      <div className="sim-rv">
        <div ref={rvEl} className="rv-view" hidden={rvState === "none"} />
        {rvState === "none" && <div className="rv-none" role="status"><p>이 지점 근처({RV_RADIUS_M}m)에는 로드뷰가 없습니다.</p></div>}
      </div>
      <div ref={mapEl} className="sim-map" aria-hidden="true" />
      <div className="sim-bar">
        <p className={`sim-text sim-${frame.kind}`} style={frame.color ? { ["--c" as string]: frame.color } : undefined} data-testid="sim-text">
          <span className="sim-step num">{i + 1}/{frames.length}</span> {frame.text}
        </p>
        <div className="sim-btns">
          {/* 출발지·도착지만 빨리 보고 싶을 때 (ADR-051) */}
          <button type="button" className="sim-edge" onClick={() => { setAuto(false); setI(0); }} disabled={i === 0} aria-label="처음(출발)으로" title="처음(출발)으로" data-testid="sim-first">|‹</button>
          <button type="button" onClick={() => { setAuto(false); setI((x) => Math.max(0, x - 1)); }} disabled={i === 0} data-testid="sim-prev">‹ 이전</button>
          <button type="button" className="sim-play" onClick={() => { if (i >= last) setI(0); setAuto((a) => !a); }} aria-pressed={auto} data-testid="sim-auto">
            {auto ? "❚❚ 멈춤" : "▶ 자동"}
          </button>
          <button type="button" onClick={() => { setAuto(false); setI((x) => Math.min(last, x + 1)); }} disabled={i === last} data-testid="sim-next">다음 ›</button>
          <button type="button" className="sim-edge" onClick={() => { setAuto(false); setI(last); }} disabled={i === last} aria-label="도착으로" title="도착으로" data-testid="sim-last">›|</button>
        </div>
      </div>
    </div>
  );
}
