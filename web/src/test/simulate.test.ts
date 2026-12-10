import { describe, expect, it } from "vitest";
import type { WalkRoute } from "../lib/api";
import { framesForResult, framesForWalk } from "../lib/simulate";
import { ST, makeResult, route } from "./fixtures";

const walk = (pts: [number, number, string][]): WalkRoute => ({
  distance: 100, time: 90, points: pts.map(([lat, lng]) => [lat, lng]), landingUrl: null,
  steps: pts.map(([lat, lng, guidance]) => ({ lat, lng, guidance, distance: 50, time: 40 })),
});

describe("시뮬레이션 프레임 (ADR-050)", () => {
  it("도보 전용: 출발 → 안내 지점들 → 도착, 각 프레임은 다음 프레임 쪽을 본다", () => {
    const f = framesForWalk(
      walk([[37.401, 127.1, "100m 이동"], [37.402, 127.1, "우회전"], [37.402, 127.102, "횡단보도"]]),
      { lat: 37.4, lng: 127.1, label: "집" },
      { lat: 37.402, lng: 127.104, label: "학교" },
    );
    expect(f[0].kind).toBe("start");
    expect(f[f.length - 1].kind).toBe("end");
    expect(f.slice(1, -1).every((x) => x.kind === "walk")).toBe(true);
    expect(f[0].heading).toBeCloseTo(0, 0); // 북쪽
    expect(f.find((x) => x.text === "우회전")!.heading).toBeCloseTo(90, 0); // 동쪽
    expect(f[f.length - 1].heading).toBeCloseTo(90, 0); // 마지막은 앞 프레임에서 온 방향
  });

  it("10m 안에 겹치는 프레임은 하나로, 출발·도착 문구가 안내 문구보다 우선", () => {
    const f = framesForWalk(walk([[37.40001, 127.1, "출발 지점 안내"], [37.401, 127.1, "이동"]]), { lat: 37.4, lng: 127.1, label: "집" }, { lat: 37.402, lng: 127.1, label: "끝" });
    expect(f.map((x) => x.text)).toEqual(["출발: 집", "이동", "도착: 끝"]);
  });

  it("버스 경로: 출발 → 걷기 → 승차 → 하차 → 걷기 → 도착 (버스 구간은 승하차만)", () => {
    const R1 = route("1", "10", "일반형시내버스", [ST.A, ST.B, ST.C]);
    const r = makeResult({ legs: [{ board: 60, alight: 600, route: R1 }] });
    r.legs[0].from = ST.A;
    r.legs[0].to = ST.C;
    r.legs[0].stops = 2;
    const f = framesForResult(
      r,
      { lat: 37.399, lng: 127.1, label: "집" },
      { lat: 37.421, lng: 127.1, label: "회사" },
      { start: walk([[37.3995, 127.1, "정류장으로"]]) },
      () => "#079455",
    );
    expect(f.map((x) => x.kind)).toEqual(["start", "walk", "board", "alight", "end"]);
    expect(f[2]).toMatchObject({ text: "판교역에서 10번 승차", color: "#079455" });
    expect(f[3].text).toBe("서현역에서 하차 (2정거장)");
  });
});

describe("노선을 따라가는 프레임 (ADR-052)", () => {
  it("버스 구간은 지나는 정류장마다 ride 프레임", async () => {
    const { framesForResult } = await import("../lib/simulate");
    const { makeDb } = await import("./fixtures");
    const R1 = route("1", "10", "일반형시내버스", [ST.A, ST.B, ST.C]);
    const db = makeDb([R1]);
    const r = makeResult({ legs: [{ board: 60, alight: 600, route: R1 }] });
    r.legs[0].from = ST.A;
    r.legs[0].to = ST.C;
    r.plan.legs[0] = { route: R1, fromIndex: 0, toIndex: 2 };
    const f = framesForResult(r, { lat: ST.A.y, lng: ST.A.x, label: "판교역" }, { lat: ST.C.y, lng: ST.C.x, label: "서현역" }, {}, () => "#079455", db);
    expect(f.map((x) => x.kind)).toEqual(["board", "ride", "alight"]); // 출발=승차, 도착=하차 자리라 합쳐짐
    expect(f[1].text).toBe("10번 타고 백현마을 지나는 중 (1/1)");
  });

  it("지나는 정류장이 많으면 고르게 최대 15개", async () => {
    const { rideStopIndexes } = await import("../lib/simulate");
    expect(rideStopIndexes(0, 5)).toEqual([1, 2, 3, 4]);
    const many = rideStopIndexes(0, 41);
    expect(many).toHaveLength(15);
    expect(new Set(many).size).toBe(15);
    expect(many[0]).toBeGreaterThan(0);
    expect(many[14]).toBeLessThan(41);
  });

  it("걷는 길은 안내 지점 사이를 약 120m 마다 채운다", async () => {
    const { walkFrames } = await import("../lib/simulate");
    // 북쪽으로 약 1km 직선, 안내는 시작점 하나
    const w: WalkRoute = {
      distance: 1000, time: 900, landingUrl: null,
      points: Array.from({ length: 11 }, (_, i) => [37.4 + i * 0.0009, 127.1] as [number, number]),
      steps: [{ lat: 37.4, lng: 127.1, guidance: "1km 직진", distance: 1000, time: 900 }],
    };
    const fr = walkFrames(w);
    expect(fr[0].text).toBe("1km 직진");
    expect(fr.length).toBeGreaterThanOrEqual(8); // 시작 + 중간 약 8개
    expect(fr.every((x) => x.kind === "walk")).toBe(true);
  });
});
