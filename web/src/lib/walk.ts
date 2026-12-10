/**
 * 버스 경로 안의 걷는 구간 (ADR-047): 출발지 → 첫 승차, 환승(다른 정류장), 마지막 하차 → 도착지.
 * 상세 화면에서만 실제 도보 경로를 받아 시간을 고치고 지도·단계 안내에 쓴다.
 */
import { distanceM, walkSeconds, type BusDb } from "./data";
import type { Place } from "./places";
import type { RoutePlan } from "./router";

export type WalkKey = "start" | "transfer" | "end";
export interface LatLngPt { lat: number; lng: number }
export interface WalkLeg { key: WalkKey; from: LatLngPt; to: LatLngPt; /** 내 위치가 들어 있다 (서버에 캐시하지 않게) */ mine: boolean }

/** 이보다 가까우면 같은 자리로 보고 걷는 구간을 만들지 않는다 */
export const WALK_MIN_M = 15;

const st = (db: BusDb, id: string): LatLngPt | null => {
  const s = db.stations.get(id);
  return s ? { lat: s.y, lng: s.x } : null;
};

export function walkLegs(db: BusDb, plan: RoutePlan, from: Place, to: Place): WalkLeg[] {
  const out: WalkLeg[] = [];
  const add = (key: WalkKey, a: LatLngPt | null, b: LatLngPt | null, mine: boolean) => {
    if (a && b && distanceM(a.lat, a.lng, b.lat, b.lng) >= WALK_MIN_M) out.push({ key, from: a, to: b, mine });
  };
  const legs = plan.legs;
  const first = legs[0];
  const last = legs[legs.length - 1];
  const isMine = (p: Place) => p.kind === "point" && !!p.mine;
  add("start", { lat: from.lat, lng: from.lng }, st(db, first.route.stops[first.fromIndex]), isMine(from));
  if (legs.length > 1) {
    add("transfer", st(db, legs[0].route.stops[legs[0].toIndex]), st(db, legs[1].route.stops[legs[1].fromIndex]), false);
  }
  add("end", st(db, last.route.stops[last.toIndex]), { lat: to.lat, lng: to.lng }, isMine(to));
  return out;
}

/** 실제 도보 시간(초)으로 바꾼 경로. 받은 구간만 바꾸고 나머지는 그대로 */
export function withWalkTimes(plan: RoutePlan, times: Partial<Record<WalkKey, number>>): RoutePlan {
  if (times.start === undefined && times.transfer === undefined && times.end === undefined) return plan;
  return {
    ...plan,
    walkStartSec: times.start ?? plan.walkStartSec,
    walkTransferSec: times.transfer ?? plan.walkTransferSec,
    walkEndSec: times.end ?? plan.walkEndSec,
  };
}

/** 도보 전용 길찾기 거리 상한(직선) (ADR-048) */
export const WALK_ONLY_MAX_M = 10_000;
/** 버스 결과에 "걸어서" 후보를 넣는 거리(직선) (ADR-048) */
export const WALK_CARD_MAX_M = 1_500;

/** 출발지 → 도착지 직선거리와 걷는 시간 추정 */
export function straightWalk(from: LatLngPt, to: LatLngPt): { distM: number; sec: number } {
  const distM = distanceM(from.lat, from.lng, to.lat, to.lng);
  return { distM, sec: walkSeconds(distM) };
}
