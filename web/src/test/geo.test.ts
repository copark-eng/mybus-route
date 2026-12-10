import { describe, expect, it } from "vitest";
import { bearing, dist, pointsAlong } from "../lib/geo";

describe("geo (ADR-046)", () => {
  it("bearing: 북 0°, 동 90°, 남 180°, 서 270°", () => {
    const o: [number, number] = [37.4, 127.1];
    expect(bearing(o, [37.41, 127.1])).toBeCloseTo(0, 0);
    expect(bearing(o, [37.4, 127.11])).toBeCloseTo(90, 0);
    expect(bearing(o, [37.39, 127.1])).toBeCloseTo(180, 0);
    expect(bearing(o, [37.4, 127.09])).toBeCloseTo(270, 0);
  });

  it("dist: 위도 0.009° ≈ 1km", () => {
    expect(dist([37.4, 127.1], [37.409, 127.1])).toBeCloseTo(1000, -1);
  });

  it("pointsAlong: 1km 직선에 200m 간격이면 100, 300, 500, 700, 900m 에 5개, 방향은 북", () => {
    const pts = pointsAlong([[37.4, 127.1], [37.409, 127.1]], 200);
    expect(pts).toHaveLength(5);
    expect(dist([37.4, 127.1], pts[0].at)).toBeCloseTo(100, -1);
    expect(pts.every((p) => Math.abs(p.deg) < 1)).toBe(true);
  });

  it("pointsAlong: 꺾인 선은 구간마다 방향이 바뀐다", () => {
    const pts = pointsAlong([[37.4, 127.1], [37.409, 127.1], [37.409, 127.1113]], 250);
    expect(pts.some((p) => p.deg < 1)).toBe(true);
    expect(pts.some((p) => Math.abs(p.deg - 90) < 1)).toBe(true);
  });

  it("pointsAlong: 간격보다 짧으면 없음, max 를 넘으면 간격을 늘린다", () => {
    expect(pointsAlong([[37.4, 127.1], [37.4005, 127.1]], 200)).toEqual([]);
    expect(pointsAlong([[37.4, 127.1], [37.49, 127.1]], 10, 20)).toHaveLength(20);
  });
});
