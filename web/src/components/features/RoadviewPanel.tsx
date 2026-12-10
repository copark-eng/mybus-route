import { useEffect, useRef, useState } from "react";

/** 로드뷰로 볼 지점 (ADR-049) */
export interface RvTarget { lat: number; lng: number; label: string }

/** 이 반경(m) 안에서 가장 가까운 로드뷰 사진을 찾는다 */
export const RV_RADIUS_M = 50;

/**
 * 로드뷰 보기 (ADR-049): 지도 자리를 로드뷰로 덮고, 오른쪽 아래에 작은 지도(지금 보는 위치)를 겹친다.
 * 카카오맵 SDK(지도와 같은 JavaScript 키·쿼터)의 Roadview·RoadviewClient 를 쓴다.
 * 반경 50m 안에 사진이 없으면 "로드뷰가 없습니다"를 보여 준다.
 */
export function RoadviewPanel({ target, onClose }: { target: RvTarget; onClose(): void }) {
  const rvEl = useRef<HTMLDivElement>(null);
  const miniEl = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ok" | "none">("loading");

  useEffect(() => {
    const K = window.kakao?.maps;
    if (!K || !rvEl.current || !miniEl.current) { setStatus("none"); return; }
    let alive = true;
    setStatus("loading");
    const pos = new K.LatLng(target.lat, target.lng);
    const rv = new K.Roadview(rvEl.current);
    const mini = new K.Map(miniEl.current, { center: pos, level: 3, draggable: false, scrollwheel: false, disableDoubleClickZoom: true });
    const me = new K.CustomOverlay({ position: pos, content: `<div class="rv-me"></div>`, xAnchor: 0.5, yAnchor: 0.5, zIndex: 5, map: mini });
    // 로드뷰 안에서 앞뒤로 움직이면 작은 지도의 점도 따라간다
    const onMove = () => {
      const p = rv.getPosition();
      if (!p) return;
      me.setPosition(p);
      mini.setCenter(p);
    };
    K.event.addListener(rv, "position_changed", onMove);
    new K.RoadviewClient().getNearestPanoId(pos, RV_RADIUS_M, (panoId: number | null) => {
      if (!alive) return;
      if (panoId === null || panoId === undefined) { setStatus("none"); return; }
      rv.setPanoId(panoId, pos);
      setStatus("ok");
    });
    return () => {
      alive = false;
      try { K.event.removeListener(rv, "position_changed", onMove); } catch { /* 무시 */ }
      try { me.setMap(null); } catch { /* 무시 */ }
      if (rvEl.current) rvEl.current.innerHTML = "";
      if (miniEl.current) miniEl.current.innerHTML = "";
    };
  }, [target.lat, target.lng]);

  return (
    <div className="rv-panel" data-testid="roadview">
      <div ref={rvEl} className="rv-view" hidden={status === "none"} />
      {status === "none" && (
        <div className="rv-none" role="status">
          <p>이 지점 근처({RV_RADIUS_M}m)에는 로드뷰가 없습니다.</p>
        </div>
      )}
      {status === "loading" && <div className="rv-loading" role="status">로드뷰 불러오는 중…</div>}
      <div className="rv-bar">
        <span className="rv-title" title={target.label}>{target.label}</span>
        <button type="button" className="rv-close" onClick={onClose} data-testid="roadview-close">지도로</button>
      </div>
      <div ref={miniEl} className="rv-mini" aria-hidden="true" />
    </div>
  );
}
