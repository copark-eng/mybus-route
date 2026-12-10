import { useEffect, useState } from "react";
import { fetchWalk, isWalkLimitError, type WalkRoute } from "../../lib/api";
import type { Place } from "../../lib/places";
import { fmtMin } from "../../lib/util";
import { straightWalk, WALK_ONLY_MAX_M } from "../../lib/walk";
import { Button } from "../ui";
import { fmtDist, type Guide, KakaoMapLink, WalkSteps } from "./WalkGuide";
import { type Frame, framesForWalk } from "../../lib/simulate";
import { SimulationView } from "./SimulationView";

/**
 * 도보 전용 길찾기 (ADR-048): 직선거리 추정을 먼저 보여 주고, "길 안내 보기"를 누를 때만 도보 경로 1건을 부른다.
 * 출발·도착이 바뀌면 받은 경로를 지우고 다시 누를 때까지 부르지 않는다.
 */
export function WalkPanel({ from, to, onRoute, onGuide, autoLoad = false }: {
  from: Place;
  to: Place;
  /** 받은 경로(지도 그리기용). 지우면 null */
  onRoute(r: WalkRoute | null): void;
  onGuide?(g: Guide): void;
  /** "걸어서" 카드에서 넘어온 경우처럼 바로 길 안내를 부른다 */
  autoLoad?: boolean;
}) {
  const est = straightWalk(from, to);
  const tooFar = est.distM > WALK_ONLY_MAX_M;
  const key = `${from.lat.toFixed(5)},${from.lng.toFixed(5)}>${to.lat.toFixed(5)},${to.lng.toFixed(5)}`;
  const [state, setState] = useState<{ key: string; route: WalkRoute | null; loading: boolean; error: string | null }>({ key, route: null, loading: false, error: null });
  const cur = state.key === key ? state : { key, route: null, loading: false, error: null };
  // 여는 순간의 프레임으로 고정 (다시 그려져도 처음으로 돌아가지 않게)
  const [simFrames, setSimFrames] = useState<Frame[] | null>(null);

  // 출발·도착이 바뀌면 지도에서 예전 경로를 지운다
  useEffect(() => { onRoute(cur.route); }, [cur.route, onRoute]);

  const load = async () => {
    setState({ key, route: null, loading: true, error: null });
    const mine = (from.kind === "point" && !!from.mine) || (to.kind === "point" && !!to.mine);
    try {
      const route = await fetchWalk(from, to, mine);
      setState((s) => (s.key === key ? { key, route, loading: false, error: null } : s));
    } catch (e) {
      const error = isWalkLimitError(e) ? "오늘 길 안내 사용량이 다 찼습니다. 내일 다시 이용해 주세요." : "도보 길을 찾지 못했습니다.";
      setState((s) => (s.key === key ? { key, route: null, loading: false, error } : s));
    }
  };

  // 카드에서 넘어온 경우 한 번만 바로 부른다
  useEffect(() => {
    if (autoLoad && !tooFar && !cur.route && !cur.loading && !cur.error) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLoad, key]);

  if (tooFar) {
    return (
      <div className="walk-panel" data-testid="walk-panel">
        <p className="walk-head">직선 {fmtDist(est.distM)} · 걸어서 {fmtMin(est.sec)} 이상</p>
        <p className="muted small">도보 길 안내는 10km까지입니다. ‘환승 포함’으로 버스를 찾아보세요.</p>
      </div>
    );
  }

  const r = cur.route;
  return (
    <div className="walk-panel" data-testid="walk-panel">
      {simFrames && <SimulationView title={`${from.label} → ${to.label}`} frames={simFrames} onClose={() => setSimFrames(null)} />}
      {r ? (
        <>
          <p className="walk-head"><b className="num">도보 {fmtMin(r.time)}</b> · {fmtDist(r.distance)} · 길 안내 {r.steps.length}단계</p>
          <button type="button" className="sim-open" onClick={() => setSimFrames(framesForWalk(r, from, to))} data-testid="sim-open">▶ 로드뷰로 미리 걷기</button>
          <WalkSteps route={r} onGuide={onGuide} />
          <KakaoMapLink route={r} />
        </>
      ) : (
        <>
          <p className="walk-head">걸어서 약 <b className="num">{fmtMin(est.sec)}</b> <span className="muted small">(직선 {fmtDist(est.distM)} 기준 추정)</span></p>
          {cur.error && <p className="msg small" role="alert">{cur.error}</p>}
          <Button variant="primary" onClick={load} disabled={cur.loading} data-testid="walk-load">
            {cur.loading ? "길 찾는 중…" : "길 안내 보기"}
          </Button>
        </>
      )}
    </div>
  );
}
