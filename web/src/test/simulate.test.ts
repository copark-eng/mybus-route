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
    expect(f.map((x) => x.kind)).toEqual(["start", "walk", "walk", "walk", "end"]);
    expect(f[0].heading).toBeCloseTo(0, 0); // 북쪽
    expect(f[2].heading).toBeCloseTo(90, 0); // 동쪽
    expect(f[4].heading).toBeCloseTo(90, 0); // 마지막은 앞 프레임에서 온 방향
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
