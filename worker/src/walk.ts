/**
 * 도보 경로 (ADR-047): GET /api/walk?sx&sy&ex&ey[&nocache=1] → 카카오맵 도보 경로 조회(/v2/routing/walk)
 * - 하루 무료 1,000건. 유료는 쓰지 않으므로 이 isolate 기준 하루 WALK_DAILY_CAP 건에서 스스로 멈춘다(대략).
 *   카카오가 429 를 돌려줘도 같은 "한도" 응답(429 WALK_LIMIT)으로 바꾼다.
 * - 같은 구간(좌표 약 10m 단위)은 하루 캐시한다. 내 위치가 들어간 요청(nocache=1)은 캐시하지 않는다(위치정보 최소 보관).
 * - 좌표는 로그에 남기지 않는다.
 */
import { cacheGet, cachePut, json } from "./http";

const WALK_URL = "https://dapi.kakao.com/v2/routing/walk";
export const WALK_DAILY_CAP = 900;
const CACHE_TTL_SEC = 24 * 3600;
const LIMIT_TTL_SEC = 600;
const MAX_STRAIGHT_M = 10_000;
const TIMEOUT_MS = 6_000;

/** 응답 형식 (web/src/lib/api.ts 의 WalkRoute 와 같다) */
export interface WalkRoute {
  distance: number; // m
  time: number; // 초
  /** 경로 전체 좌표 [위도, 경도] */
  points: [number, number][];
  steps: { guidance: string; distance: number; time: number; lat: number; lng: number }[];
  landingUrl: string | null;
}

// isolate 별 하루 호출 수 (한국 날짜 기준)
let usage = { day: "", count: 0 };
const kstDay = (ms = Date.now()) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
/** 테스트용 */
export function __resetWalkUsage(count = 0) { usage = { day: kstDay(), count }; }

const limitResponse = () =>
  json({ error: "오늘 길 안내 사용량이 다 찼습니다", code: "WALK_LIMIT" }, 429, { "Cache-Control": `public, max-age=${LIMIT_TTL_SEC}` });

export async function walk(url: URL, restKey: string, ctx: ExecutionContext): Promise<Response> {
  const n = (k: string) => {
    const v = url.searchParams.get(k);
    if (v === null || v.trim() === "") return null;
    const x = Number(v);
    return Number.isFinite(x) ? x : null;
  };
  const sx = n("sx"), sy = n("sy"), ex = n("ex"), ey = n("ey");
  if (sx === null || sy === null || ex === null || ey === null) return json({ error: "sx, sy, ex, ey 가 필요합니다" }, 400);
  const inKorea = (x: number, y: number) => x > 124 && x < 132 && y > 33 && y < 39;
  if (!inKorea(sx, sy) || !inKorea(ex, ey)) return json({ error: "좌표가 범위를 벗어났습니다" }, 400);
  if (straightM(sy, sx, ey, ex) > MAX_STRAIGHT_M) return json({ error: "도보 길 안내는 10km 까지입니다", code: "WALK_TOO_FAR" }, 400);
  const noCache = url.searchParams.get("nocache") === "1";

  // 약 10m 단위로 묶어 같은 구간은 다시 부르지 않는다
  const r4 = (v: number) => v.toFixed(4);
  const key = `walk/${r4(sx)},${r4(sy)}-${r4(ex)},${r4(ey)}`;
  if (!noCache) {
    const hit = await cacheGet(key);
    if (hit) return hit;
  }

  if (usage.day !== kstDay()) usage = { day: kstDay(), count: 0 };
  if (usage.count >= WALK_DAILY_CAP) return limitResponse();

  const u = new URL(WALK_URL);
  u.searchParams.set("start_x", String(sx));
  u.searchParams.set("start_y", String(sy));
  u.searchParams.set("end_x", String(ex));
  u.searchParams.set("end_y", String(ey));
  usage.count++;
  let res: Response;
  try {
    res = await fetch(u, { headers: { Authorization: `KakaoAK ${(restKey ?? "").trim()}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) return json({ error: "도보 경로 응답 지연" }, 504);
    throw e;
  }
  if (res.status === 429) {
    usage.count = WALK_DAILY_CAP; // 카카오 한도: 오늘은 더 부르지 않는다
    return limitResponse();
  }
  if (!res.ok) return json({ error: `walk ${res.status}`, detail: (await res.text()).slice(0, 300) }, 502);
  const route = toWalkRoute(await res.json());
  if (!route) return json({ error: "도보 경로를 찾지 못했습니다", code: "WALK_NONE" }, 404);
  const out = json(route, 200, { "Cache-Control": noCache ? "no-store" : `public, max-age=${CACHE_TTL_SEC}` });
  if (!noCache) await cachePut(key, out, CACHE_TTL_SEC, ctx);
  return out;
}

/** 카카오 응답 → WalkRoute. 카카오 좌표는 [경도, 위도] */
export function toWalkRoute(body: any): WalkRoute | null {
  const route = body?.route;
  const legs: any[] = Array.isArray(route?.legs) ? route.legs : [];
  if (!legs.length) return null;
  const points: [number, number][] = [];
  const steps: WalkRoute["steps"] = [];
  for (const leg of legs) {
    for (const s of Array.isArray(leg?.steps) ? leg.steps : []) {
      for (const p of s?.path?.points ?? []) {
        const pt: [number, number] = [Number(p[1]), Number(p[0])];
        const prev = points[points.length - 1];
        if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) points.push(pt);
      }
      const pr = s?.properties ?? {};
      steps.push({
        guidance: String(pr.guidance ?? "").trim(),
        distance: Number(pr.distance) || 0,
        time: Number(pr.time) || 0,
        lat: Number(pr.y),
        lng: Number(pr.x),
      });
    }
  }
  const total = route?.properties ?? {};
  return {
    distance: Number(total.totalDistance) || legs.reduce((a, l) => a + (Number(l?.properties?.distance) || 0), 0),
    time: Number(total.totalTime) || legs.reduce((a, l) => a + (Number(l?.properties?.time) || 0), 0),
    points,
    steps: steps.filter((s) => s.guidance && Number.isFinite(s.lat) && Number.isFinite(s.lng)),
    landingUrl: typeof total.landingUrl === "string" ? total.landingUrl : null,
  };
}

function straightM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000, d = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * d) / 2) ** 2 + Math.cos(lat1 * d) * Math.cos(lat2 * d) * Math.sin(((lng2 - lng1) * d) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
