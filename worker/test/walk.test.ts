/** /api/walk (ADR-047) */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/index";
import { clearMemCache } from "../src/http";
import { __resetWalkUsage, toWalkRoute, WALK_DAILY_CAP } from "../src/walk";

const env: Env = { BUS_API_KEY: "k", KAKAO_REST_KEY: "secret" };
const ctx = () => ({ waitUntil: vi.fn(), passThroughOnException: vi.fn() }) as unknown as ExecutionContext;
const call = (qs: string) => worker.fetch(new Request(`https://x.test/api/walk?${qs}`), env, ctx());
const Q = "sx=127.1271&sy=37.3842&ex=127.1112&ey=37.3947";

/** 실제 카카오 응답 모양(2026-12 확인)을 줄인 것 */
const kakao = {
  route: {
    legs: [{
      properties: { distance: 300, time: 260 },
      steps: [
        { path: { points: [[127.1271, 37.3842], [127.1268, 37.3845]] }, properties: { distance: 182, time: 157, guidance: "182m 이동", x: 127.1271, y: 37.3842 } },
        { path: { points: [[127.1268, 37.3845], [127.1260, 37.3850]] }, properties: { distance: 118, time: 103, guidance: "우회전 후 118m 이동", x: 127.1268, y: 37.3845 } },
      ],
    }],
    properties: { totalDistance: 300, totalTime: 260, landingUrl: "https://map.kakao.com/link/by/walk/a/b" },
  },
  status: "OK",
};

let upstream: ReturnType<typeof vi.fn>;
beforeEach(() => {
  clearMemCache();
  __resetWalkUsage();
  upstream = vi.fn(async () => new Response(JSON.stringify(kakao), { status: 200 }));
  vi.stubGlobal("fetch", upstream);
  vi.stubGlobal("caches", { default: { match: vi.fn(async () => undefined), put: vi.fn(async () => undefined) } });
});
afterEach(() => vi.unstubAllGlobals());

describe("/api/walk", () => {
  it("카카오 응답을 [위도, 경도] 좌표·단계 안내로 바꾸고, REST 키는 헤더로만 보낸다", async () => {
    const r = await call(Q);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      distance: 300,
      time: 260,
      points: [[37.3842, 127.1271], [37.3845, 127.1268], [37.385, 127.126]],
      steps: [
        { guidance: "182m 이동", distance: 182, time: 157, lat: 37.3842, lng: 127.1271 },
        { guidance: "우회전 후 118m 이동", distance: 118, time: 103, lat: 37.3845, lng: 127.1268 },
      ],
      landingUrl: "https://map.kakao.com/link/by/walk/a/b",
    });
    const [url, init] = upstream.mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toContain("dapi.kakao.com/v2/routing/walk");
    expect(new URL(String(url)).searchParams.get("start_y")).toBe("37.3842");
    expect(String(url)).not.toContain("secret");
    expect((init.headers as Record<string, string>).Authorization).toBe("KakaoAK secret");
  });

  it("같은 구간(약 10m 안)은 하루 캐시, nocache=1 이면 캐시하지 않는다", async () => {
    await call(Q);
    await call("sx=127.12712&sy=37.38421&ex=127.11118&ey=37.39468"); // 4자리에서 같은 값
    expect(upstream).toHaveBeenCalledTimes(1);
    await call(`${Q}&nocache=1`);
    await call(`${Q}&nocache=1`);
    expect(upstream).toHaveBeenCalledTimes(3);
  });

  it.each(["", "sx=127&sy=37", "sx=a&sy=37&ex=127&ey=37", "sx=0&sy=0&ex=127.1&ey=37.4"])("잘못된 좌표 %j → 400, 호출 없음", async (qs) => {
    expect((await call(qs)).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("직선 10km 넘으면 400 WALK_TOO_FAR", async () => {
    const r = await call("sx=127.1271&sy=37.3842&ex=127.0286&ey=37.2636");
    expect(r.status).toBe(400);
    expect((await r.json()).code).toBe("WALK_TOO_FAR");
  });

  it("하루 한도(대략 900건)를 넘으면 부르지 않고 429 WALK_LIMIT", async () => {
    __resetWalkUsage(WALK_DAILY_CAP);
    const r = await call(Q);
    expect(r.status).toBe(429);
    expect((await r.json()).code).toBe("WALK_LIMIT");
    expect(upstream).not.toHaveBeenCalled();
  });

  it("카카오가 429 면 같은 WALK_LIMIT 으로 알리고 그날은 더 부르지 않는다", async () => {
    upstream.mockResolvedValueOnce(new Response("{}", { status: 429 }));
    expect((await (await call(Q)).json()).code).toBe("WALK_LIMIT");
    expect((await call("sx=127.13&sy=37.38&ex=127.12&ey=37.39")).status).toBe(429);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it("경로가 없으면 404 WALK_NONE", async () => {
    upstream.mockResolvedValueOnce(new Response(JSON.stringify({ route: { legs: [] } }), { status: 200 }));
    expect((await (await call(Q)).json()).code).toBe("WALK_NONE");
  });
});

describe("toWalkRoute", () => {
  it("이어지는 단계의 같은 좌표는 한 번만, 안내 문구 없는 단계는 뺀다", () => {
    const r = toWalkRoute({ route: { legs: [{ steps: [
      { path: { points: [[1, 2], [3, 4]] }, properties: { guidance: "", x: 1, y: 2 } },
      { path: { points: [[3, 4], [5, 6]] }, properties: { guidance: "도착", x: 3, y: 4 } },
    ] }], properties: {} } })!;
    expect(r.points).toEqual([[2, 1], [4, 3], [6, 5]]);
    expect(r.steps.map((s) => s.guidance)).toEqual(["도착"]);
  });
});
