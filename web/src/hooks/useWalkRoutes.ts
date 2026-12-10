import { useEffect, useMemo, useState } from "react";
import { fetchWalk, isWalkLimitError, type WalkRoute } from "../lib/api";
import type { WalkKey, WalkLeg } from "../lib/walk";

export interface WalkState {
  routes: Partial<Record<WalkKey, WalkRoute>>;
  loading: boolean;
  /** 하루 사용량이 다 차서 직선거리로 계산 중 */
  limited: boolean;
  /** 일부 구간을 받지 못함 (직선거리로 계산) */
  failed: boolean;
}

/**
 * 걷는 구간들의 실제 도보 경로 (ADR-047). 구간 좌표가 바뀔 때만 다시 부른다(30초 갱신과 무관).
 * enabled=false 면 부르지 않는다.
 */
export function useWalkRoutes(legs: WalkLeg[], enabled = true): WalkState {
  const key = useMemo(
    () => legs.map((l) => `${l.key}:${l.from.lat.toFixed(5)},${l.from.lng.toFixed(5)}>${l.to.lat.toFixed(5)},${l.to.lng.toFixed(5)}`).join("|"),
    [legs],
  );
  const [state, setState] = useState<WalkState & { key: string }>({ key: "", routes: {}, loading: false, limited: false, failed: false });

  useEffect(() => {
    if (!enabled || legs.length === 0) { setState({ key, routes: {}, loading: false, limited: false, failed: false }); return; }
    let alive = true;
    setState({ key, routes: {}, loading: true, limited: false, failed: false });
    Promise.allSettled(legs.map((l) => fetchWalk(l.from, l.to, l.mine))).then((res) => {
      if (!alive) return;
      const routes: WalkState["routes"] = {};
      let limited = false;
      let failed = false;
      res.forEach((r, i) => {
        if (r.status === "fulfilled") routes[legs[i].key] = r.value;
        else if (isWalkLimitError(r.reason)) limited = true;
        else failed = true;
      });
      setState({ key, routes, loading: false, limited, failed });
    });
    return () => { alive = false; };
    // legs 는 key 로 비교한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  return state.key === key ? state : { routes: {}, loading: enabled && legs.length > 0, limited: false, failed: false };
}
