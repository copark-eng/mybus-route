/**
 * 로드뷰 시뮬레이션 프레임 (ADR-050): 걷는 구간은 안내 지점(꺾이는 곳)마다, 버스 구간은 승차 → 하차 정류장으로 건너뛴다.
 * 각 프레임은 다음 프레임 쪽을 바라본다(로드뷰 시점).
 */
import type { WalkRoute } from "./api";
import { bearing } from "./geo";
import type { OptionResult } from "./router";
import type { WalkKey } from "./walk";

export interface Frame {
  lat: number;
  lng: number;
  kind: "start" | "walk" | "board" | "alight" | "end";
  /** 화면 아래 안내 문구 */
  text: string;
  /** 바라볼 방향 (북 0°, 시계 방향). 다음 프레임 쪽 */
  heading: number;
  /** 버스 구간 프레임이면 노선 색 */
  color?: string;
}

type Raw = Omit<Frame, "heading">;

/** 같은 자리(10m 안)로 이어지는 프레임은 하나로 합친다 (안내 시작점 = 정류장 등) */
const SAME_M = 10;
const closeTo = (a: Raw, b: Raw) => {
  const dy = (a.lat - b.lat) * 111_320;
  const dx = (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dx, dy) < SAME_M;
};

function finish(raw: Raw[]): Frame[] {
  const merged: Raw[] = [];
  for (const f of raw) {
    const prev = merged[merged.length - 1];
    // 승차·하차·출발·도착 문구가 안내 문구보다 중요하므로, 겹치면 그쪽을 남긴다
    if (prev && closeTo(prev, f)) {
      if (prev.kind === "walk" && f.kind !== "walk") merged[merged.length - 1] = f;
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

const walkFrames = (w: WalkRoute | undefined): Raw[] =>
  (w?.steps ?? []).map((s) => ({ lat: s.lat, lng: s.lng, kind: "walk" as const, text: s.guidance }));

/** 버스 경로 (상세 화면) */
export function framesForResult(
  r: OptionResult,
  from: { lat: number; lng: number; label: string },
  to: { lat: number; lng: number; label: string },
  walks: Partial<Record<WalkKey, WalkRoute>>,
  colorOf: (type: string) => string,
): Frame[] {
  const raw: Raw[] = [{ lat: from.lat, lng: from.lng, kind: "start", text: `출발: ${from.label}` }];
  raw.push(...walkFrames(walks.start));
  r.legs.forEach((l, n) => {
    if (n === 1) raw.push(...walkFrames(walks.transfer));
    const color = colorOf(l.route.type);
    raw.push({ lat: l.from.y, lng: l.from.x, kind: "board", text: `${l.from.name}에서 ${l.route.name}번 승차`, color });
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
