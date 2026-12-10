/** 지도 표시용 기하 계산 (ADR-046): 방향 각도, 선을 따라 일정 간격의 점 */
import type { LatLng } from "./shapes";

const R = 6_371_000;
const rad = Math.PI / 180;

/** a → b 방향 (북쪽 0°, 시계 방향, 0~360) */
export function bearing(a: LatLng, b: LatLng): number {
  const dx = (b[1] - a[1]) * Math.cos(((a[0] + b[0]) / 2) * rad);
  const dy = b[0] - a[0];
  const deg = Math.atan2(dx, dy) / rad;
  return (deg + 360) % 360;
}

/** 두 점 사이 거리 (m, 평면 근사: 짧은 구간용) */
export function dist(a: LatLng, b: LatLng): number {
  const dx = (b[1] - a[1]) * Math.cos(((a[0] + b[0]) / 2) * rad) * rad * R;
  const dy = (b[0] - a[0]) * rad * R;
  return Math.hypot(dx, dy);
}

/**
 * 선을 따라 everyM 마다 점과 그 지점의 진행 방향. 처음 점은 everyM/2 에서 시작해 양 끝에 몰리지 않게 한다.
 * max 개를 넘으면 간격을 늘린다.
 */
export function pointsAlong(coords: LatLng[], everyM: number, max = 60): { at: LatLng; deg: number }[] {
  if (coords.length < 2 || everyM <= 0) return [];
  let total = 0;
  for (let i = 1; i < coords.length; i++) total += dist(coords[i - 1], coords[i]);
  if (total < everyM) return [];
  const step = Math.max(everyM, total / max);
  const out: { at: LatLng; deg: number }[] = [];
  let next = step / 2;
  let walked = 0;
  for (let i = 1; i < coords.length && out.length < max; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const d = dist(a, b);
    while (d > 0 && walked + d >= next && out.length < max) {
      const f = (next - walked) / d;
      out.push({ at: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], deg: bearing(a, b) });
      next += step;
    }
    walked += d;
  }
  return out;
}
