/** /api/places (ADR-053) */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env, shortCategory } from "../src/index";
import { clearMemCache } from "../src/http";

const env: Env = { BUS_API_KEY: "k", KAKAO_REST_KEY: "secret" };
const ctx = () => ({ waitUntil: vi.fn(), passThroughOnException: vi.fn() }) as unknown as ExecutionContext;
const call = (qs: string) => worker.fetch(new Request(`https://x.test/api/places?${qs}`), env, ctx());

let upstream: ReturnType<typeof vi.fn>;
beforeEach(() => {
  clearMemCache();
  upstream = vi.fn(async () => new Response(JSON.stringify({ documents: [
    { place_name: "현대백화점 판교점", category_name: "가정,생활 > 백화점 > 현대백화점", road_address_name: "경기 성남시 분당구 판교역로146번길 20", address_name: "경기 성남시 분당구 백현동 541", x: "127.112", y: "37.3928" },
    { place_name: "어딘가", category_name: "", road_address_name: "", address_name: "경기 성남시 어딘가 1", x: "127.1", y: "37.4" },
    { place_name: "", category_name: "", x: "127", y: "37" },
  ] }), { status: 200 }));
  vi.stubGlobal("fetch", upstream);
  vi.stubGlobal("caches", { default: { match: vi.fn(async () => undefined), put: vi.fn(async () => undefined) } });
});
afterEach(() => vi.unstubAllGlobals());

describe("/api/places", () => {
  it("이름·짧은 분류·주소(도로명 우선)·좌표, 이름 없는 결과는 뺀다. REST 키는 헤더로만", async () => {
    const r = await call(`query=${encodeURIComponent("현대백화점 판교")}`);
    expect(await r.json()).toEqual([
      { name: "현대백화점 판교점", category: "백화점", address: "경기 성남시 분당구 판교역로146번길 20", lng: 127.112, lat: 37.3928 },
      { name: "어딘가", category: null, address: "경기 성남시 어딘가 1", lng: 127.1, lat: 37.4 },
    ]);
    const [url, init] = upstream.mock.calls[0] as [URL, RequestInit];
    const u = new URL(String(url));
    expect(u.pathname).toBe("/v2/local/search/keyword.json");
    expect(u.searchParams.get("size")).toBe("5");
    expect(String(url)).not.toContain("secret");
    expect((init.headers as Record<string, string>).Authorization).toBe("KakaoAK secret");
  });

  it.each(["", "query=a", `query=${"가".repeat(51)}`])("잘못된 검색어 %j → 400, 호출 없음", async (qs) => {
    expect((await call(qs)).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("상위 오류 → 502", async () => {
    upstream.mockResolvedValueOnce(new Response("no", { status: 401 }));
    expect((await call("query=판교역")).status).toBe(502);
  });

  it("shortCategory", () => {
    expect(shortCategory("음식점 > 카페 > 커피전문점 > 스타벅스")).toBe("커피전문점");
    expect(shortCategory("교통,수송 > 지하철,전철")).toBe("교통,수송");
    expect(shortCategory("공원")).toBe("공원");
    expect(shortCategory("")).toBeNull();
  });
});
