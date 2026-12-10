/**
 * 로드뷰 시뮬레이션 프레임 (ADR-050, ADR-052): 경로를 따라 자동으로 3초마다 넘어간다.
 * - 걷는 구간: 안내 지점(꺾이는 곳)마다 + 그 사이 길을 따라 약 WALK_EVERY_M 마다
 * - 버스 구간: 승차 정류장 → 지나는 정류장들(많으면 고르게 최대 RIDE_MAX 개) → 하차 정류장
 * 각 프레임은 다음 프레임 쪽을 바라본다(로드뷰 시점).
 */
import type { WalkRoute } from "./api";
import type { BusDb } from "./data";
import { bearing, dist, pointsAlong } from "./geo";
import type { OptionResult } from "./router";
import type { WalkKey } from "./walk";

export interface Frame {
  lat: number;
  lng: number;
  kind: "start" | "walk" | "board" | "ride" | "alight" | "end";
  /** 화면 아래 안내 문구 */
  text: string;
  /** 바라볼 방향 (북 0°, 시계 방향). 다음 프레임 쪽 */
  heading: number;
  /** 버스 구간 프레임이면 노선 색 */
  color?: string;
}

type Raw = Omit<Frame, "heading">;

/** 걷는 길 중간 프레임 간격(m) */
export const WALK_EVERY_M = 120;
/** 버스 구간에서 보여 줄 지나는 정류장 최대 수 (승차·하차 제외) */
export const RIDE_MAX = 15;

/** 같은 자리(10m 안)로 이어지는 프레임은 하나로 합친다 (안내 시작점 = 정류장 등) */
const SAME_M = 10;
const closeTo = (a: Raw, b: Raw) => dist([a.lat, a.lng], [b.lat, b.lng]) < SAME_M;

/** 겹칠 때 남길 쪽: 출발·도착·승차·하차 > 안내 지점 > 길 중간 */
const rank = (f: Raw) => (f.kind === "walk" || f.kind === "ride" ? 0 : 1);

function finish(raw: Raw[]): Frame[] {
  const merged: Raw[] = [];
  for (const f of raw) {
    const prev = merged[merged.length - 1];
    if (prev && closeTo(prev, f)) {
      // 출발 지점이 곧 승차 정류장이면 "출발"보다 "OO번 승차"가 쓸모 있다
      if (rank(f) > rank(prev) || (rank(f) === rank(prev) && prev.kind === "start")) merged[merged.length - 1] = f;
      continue;
    }
    merged.push(f);
  }
  return merged.map((f, i) => {
    const next = merged[i + 1];
    const prev = merged[i - 1];
    const heading = next ? bearing([f.lat, f.lng], [next.lat, next.lng]) : prev ? bearing([prev.lat, prev.lng], [f.lat, f.lng]) : 0;
    return { ...f, heading };
  });
}

/** 길 좌표에서 (lat,lng) 에 가장 가까운 점 번호. from 이후만 찾아 순서를 지킨다 */
function nearestIndex(points: [number, number][], lat: number, lng: number, from: number): number {
  let best = from;
  let bestD = Infinity;
  for (let i = from; i < points.length; i++) {
    const d = dist(points[i], [lat, lng]);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

/** 걷는 구간: 안내 지점마다, 그 사이는 길을 따라 WALK_EVERY_M 마다 */
export function walkFrames(w: WalkRoute | undefined): Raw[] {
  if (!w) return [];
  const out: Raw[] = [];
  let cursor = 0;
  w.steps.forEach((s, i) => {
    out.push({ lat: s.lat, lng: s.lng, kind: "walk", text: s.guidance });
    const a = nearestIndex(w.points, s.lat, s.lng, cursor);
    const next = w.steps[i + 1];
    const b = next ? nearestIndex(w.points, next.lat, next.lng, a) : w.points.length - 1;
    cursor = a;
    for (const p of pointsAlong(w.points.slice(a, b + 1), WALK_EVERY_M, 30)) {
      out.push({ lat: p.at[0], lng: p.at[1], kind: "walk", text: s.guidance });
    }
  });
  return out;
}

/** 버스 구간에서 보여 줄 지나는 정류장 번호들 (많으면 고르게 골라 RIDE_MAX 개) */
export function rideStopIndexes(fromIndex: number, toIndex: number, max = RIDE_MAX): number[] {
  const all: number[] = [];
  for (let i = fromIndex + 1; i < toIndex; i++) all.push(i);
  if (all.length <= max) return all;
  return Array.from({ length: max }, (_, k) => all[Math.round(((k + 1) * (all.length + 1)) / (max + 1)) - 1]);
}

/** 버스 경로 (상세 화면·검색 결과) */
export function framesForResult(
  r: OptionResult,
  from: { lat: number; lng: number; label: string },
  to: { lat: number; lng: number; label: string },
  walks: Partial<Record<WalkKey, WalkRoute>>,
  colorOf: (type: string) => string,
  db?: BusDb,
): Frame[] {
  const raw: Raw[] = [{ lat: from.lat, lng: from.lng, kind: "start", text: `출발: ${from.label}` }];
  raw.push(...walkFrames(walks.start));
  r.legs.forEach((l, n) => {
    if (n === 1) raw.push(...walkFrames(walks.transfer));
    const color = colorOf(l.route.type);
    raw.push({ lat: l.from.y, lng: l.from.x, kind: "board", text: `${l.from.name}에서 ${l.route.name}번 승차`, color });
    // 노선을 따라 지나는 정류장 (ADR-052)
    const pl = r.plan.legs[n];
    if (db && pl) {
      const idx = rideStopIndexes(pl.fromIndex, pl.toIndex);
      idx.forEach((i, k) => {
        const st = db.stations.get(l.route.stops[i]);
        if (st) raw.push({ lat: st.y, lng: st.x, kind: "ride", text: `${l.route.name}번 타고 ${st.name} 지나는 중 (${k + 1}/${idx.length})`, color });
      });
    }
    raw.push({ lat: l.to.y, lng: l.to.x, kind: "alight", text: `${l.to.name}에서 하차 (${l.stops}정거장)`, color });
  });
  raw.push(...walkFrames(walks.end));
  raw.push({ lat: to.lat, lng: to.lng, kind: "end", text: `도착: ${to.label}` });
  return finish(raw);
}

/** 도보 전용 */
export function framesForWalk(
  w: WalkRoute,
  from: { lat: number; lng: number; label: string },
  to: { lat: number; lng: number; label: string },
): Frame[] {
  return finish([
    { lat: from.lat, lng: from.lng, kind: "start", text: `출발: ${from.label}` },
    ...walkFrames(w),
    { lat: to.lat, lng: to.lng, kind: "end", text: `도착: ${to.label}` },
  ]);
}
