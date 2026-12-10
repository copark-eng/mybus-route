import { describe, expect, it } from "vitest";
import { walkLegs, withWalkTimes } from "../lib/walk";
import { ST, makeDb, route } from "./fixtures";
import type { Place } from "../lib/places";
import type { RoutePlan } from "../lib/router";

const R1 = route("1", "10", "일반형시내버스", [ST.A, ST.B, ST.C]);
const R2 = route("2", "20", "일반형시내버스", [ST.T2, ST.D]);
const R3 = route("3", "30", "일반형시내버스", [ST.C, ST.D]);
const db = makeDb([R1, R2, R3]);
const pt = (lat: number, lng: number, mine = false): Place => ({ kind: "point", label: "x", lat, lng, ...(mine ? { mine: true } : {}) });
const stPlace = (s: typeof ST.A): Place => ({ kind: "station", stationId: s.id, label: s.name, lat: s.y, lng: s.x });

describe("walkLegs (ADR-047)", () => {
  it("주소 출발 → 정류장, 다른 정류장 환승, 정류장 → 주소 도착: 세 구간", () => {
    const plan: RoutePlan = { legs: [{ route: R1, fromIndex: 0, toIndex: 1 }, { route: R2, fromIndex: 0, toIndex: 1 }], walkStartSec: 60, walkTransferSec: 90, walkEndSec: 30 };
    const legs = walkLegs(db, plan, pt(37.399, 127.1), pt(37.451, 127.14));
    expect(legs.map((l) => l.key)).toEqual(["start", "transfer", "end"]);
    expect(legs[1].from).toEqual({ lat: ST.B.y, lng: ST.B.x });
    expect(legs[1].to).toEqual({ lat: ST.T2.y, lng: ST.T2.x });
  });

  it("정류장에서 출발·도착하고 같은 정류장에서 갈아타면 걷는 구간이 없다", () => {
    const plan: RoutePlan = { legs: [{ route: R1, fromIndex: 0, toIndex: 2 }, { route: R3, fromIndex: 0, toIndex: 1 }], walkStartSec: 0, walkTransferSec: 0, walkEndSec: 0 };
    expect(walkLegs(db, plan, stPlace(ST.A), stPlace(ST.D))).toEqual([]);
  });

  it("내 위치에서 출발하면 그 구간은 mine (서버 캐시 안 함)", () => {
    const plan: RoutePlan = { legs: [{ route: R1, fromIndex: 0, toIndex: 2 }], walkStartSec: 60, walkTransferSec: 0, walkEndSec: 0 };
    const [l] = walkLegs(db, plan, pt(37.399, 127.1, true), stPlace(ST.C));
    expect(l).toMatchObject({ key: "start", mine: true });
  });
});

describe("withWalkTimes", () => {
  const plan: RoutePlan = { legs: [], walkStartSec: 60, walkTransferSec: 90, walkEndSec: 30 };
  it("받은 구간만 바꾸고, 하나도 없으면 같은 객체", () => {
    expect(withWalkTimes(plan, { start: 200 })).toEqual({ ...plan, walkStartSec: 200 });
    expect(withWalkTimes(plan, {})).toBe(plan);
  });
});

describe("straightWalk (ADR-048)", () => {
  it("직선거리와 걷는 시간(우회 1.3배, 1.2m/s, 최소 1분)", async () => {
    const { straightWalk, WALK_CARD_MAX_M, WALK_ONLY_MAX_M } = await import("../lib/walk");
    const r = straightWalk({ lat: 37.4, lng: 127.1 }, { lat: 37.409, lng: 127.1 });
    expect(r.distM).toBeCloseTo(1000, -1);
    expect(r.sec).toBeCloseTo((1000 * 1.3) / 1.2, -1);
    expect(straightWalk({ lat: 37.4, lng: 127.1 }, { lat: 37.4001, lng: 127.1 }).sec).toBe(0); // 15m 미만은 같은 자리
    expect([WALK_CARD_MAX_M, WALK_ONLY_MAX_M]).toEqual([1500, 10000]);
  });
});
