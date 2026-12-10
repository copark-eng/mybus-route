import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DetailView, Nav } from "../App";
import { BusMap } from "../components/features/BusMap";
import { RefreshStatus } from "../components/features/RefreshStatus";
import { StepList } from "../components/features/StepList";
import { TimeBar } from "../components/features/TimeBar";
import { fmtWon } from "../lib/fare";
import { RouteWeather } from "../components/features/WeatherLine";
import { Badge, Button, EmptyState, IconButton } from "../components/ui";
import { useDb, useStore } from "../context";
import { remaining, useCountdown } from "../hooks/useCountdown";
import { useLiveOptions } from "../hooks/useLiveOptions";
import { useVisible } from "../hooks/useVisible";
import { useWalkRoutes } from "../hooks/useWalkRoutes";
import { walkLegs, withWalkTimes } from "../lib/walk";
import { type Frame, framesForResult } from "../lib/simulate";
import { routeColor } from "../lib/routeType";
import { SimulationView } from "../components/features/SimulationView";
import type { Place } from "../lib/places";
import type { RoutePlan } from "../lib/router";
import { favoriteToPlan } from "../lib/storage";
import { fmtClock, fmtDepart, fmtMin, shortLabel } from "../lib/util";

/** 상세 화면: 큰 시간 막대 + 단계 타임라인 + 지도 경로 + 즐겨찾기 토글 */
export function DetailScreen({ view, nav }: { view: DetailView; nav: Nav }) {
  const db = useDb();
  const store = useStore();
  const visible = useVisible();
  const now = useCountdown();
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus({ preventScroll: true }), []);

  const fav = view.kind === "favorite" ? store.favorites.find((f) => f.id === view.favoriteId) : undefined;
  const favLegKey = fav?.legs.map((l) => `${l.routeId}:${l.fromIndex}-${l.toIndex}`).join("|");
  const favPlan = useMemo(
    () => (fav ? favoriteToPlan(db, fav) : null),
    // 이름만 바뀐 경우에는 다시 만들지 않는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [db, fav?.id, favLegKey],
  );

  const from: Place | undefined = view.kind === "favorite" ? fav?.from : view.from;
  const to: Place | undefined = view.kind === "favorite" ? fav?.to : view.to;
  const plan: RoutePlan | null = view.kind === "favorite" ? favPlan : view.plan;
  // 걷는 구간은 실제 도보 경로로 (ADR-047): 상세 화면을 열 때만 부르고, 받은 시간으로 다시 계산한다
  const walkList = useMemo(() => (plan && from && to ? walkLegs(db, plan, from, to) : []), [db, plan, from, to]);
  const walks = useWalkRoutes(walkList);
  const timedPlan = useMemo(
    () => (plan ? withWalkTimes(plan, { start: walks.routes.start?.time, transfer: walks.routes.transfer?.time, end: walks.routes.end?.time }) : null),
    [plan, walks.routes],
  );
  const plans = useMemo(() => (timedPlan ? [timedPlan] : []), [timedPlan]);
  const live = useLiveOptions(plans, visible);

  // 단계 안내 줄을 누르면 지도를 그 지점으로
  const [guideFocus, setGuideFocus] = useState<{ lat: number; lng: number; label: string; n: number } | null>(null);
  const mapBox = useRef<HTMLDivElement>(null);
  const onGuide = useCallback((g: { lat: number; lng: number; guidance: string }) => {
    setGuideFocus((old) => ({ lat: g.lat, lng: g.lng, label: g.guidance, n: (old?.n ?? 0) + 1 }));
    mapBox.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);
  const walkGot = Object.keys(walks.routes).length > 0;

  // 로드뷰로 미리 걷기 (ADR-050). 도보 경로를 받는 중이면 버튼을 잠깐 막는다(받은 뒤 안내 지점까지 넣기 위해)
  // 여는 순간의 프레임으로 고정한다 (1초마다 다시 그려져도 시뮬레이션이 처음으로 돌아가지 않게)
  const [simFrames, setSimFrames] = useState<Frame[] | null>(null);

  // 정류장 로드뷰 (ADR-049): 지도 자리에 로드뷰를 연다
  const [rvTarget, setRvTarget] = useState<{ lat: number; lng: number; label: string; n: number } | null>(null);
  const onRoadview = useCallback((t: { lat: number; lng: number; label: string }) => {
    setRvTarget((old) => ({ ...t, n: (old?.n ?? 0) + 1 }));
    mapBox.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);

  // 첫 평가 전에는 검색 결과에서 넘겨받은 값을 보여 준다
  const result = live.results[0] ?? (!live.done && view.kind === "result" ? view.initial : undefined) ?? null;

  const savedFav = plan ? store.findFavorite(plan) : undefined;
  const isFav = view.kind === "favorite" ? !!fav : !!savedFav;
  const toggleFav = () => {
    if (view.kind === "favorite") {
      if (fav) store.removeFavorite(fav.id);
      nav.back();
    } else if (savedFav) {
      store.removeFavorite(savedFav.id);
    } else if (from && to && plan) {
      store.addFavorite(from, to, plan);
    }
  };

  const heading = fav?.name ?? (from && to ? `${shortLabel(from.label)} → ${shortLabel(to.label)}` : "경로");

  const header = (
    <header className="topbar">
      <IconButton label="뒤로" icon="←" onClick={nav.back} data-testid="back" />
      <h1 ref={title} tabIndex={-1} className="topbar-title">{heading}</h1>
      {(plan || fav) && (
        <IconButton
          label={isFav ? "즐겨찾기에서 빼기" : "즐겨찾기에 추가"}
          icon={isFav ? "★" : "☆"}
          onClick={toggleFav}
          className={isFav ? "fav-on" : ""}
          data-testid="favorite-toggle"
          aria-pressed={isFav}
        />
      )}
    </header>
  );

  if (view.kind === "favorite" && !fav) {
    return (
      <main className="screen detail" data-testid="screen-detail">
        {header}
        <EmptyState title="즐겨찾기를 찾을 수 없습니다" action={<Button variant="primary" onClick={() => nav.navigate({ name: "home" })}>홈으로</Button>} />
      </main>
    );
  }
  if (!plan || !from || !to) {
    return (
      <main className="screen detail" data-testid="screen-detail">
        {header}
        <EmptyState
          title="노선 정보가 바뀌었습니다. 다시 검색해서 저장해 주세요."
          testId="detail-changed"
          action={from && to ? <Button variant="primary" onClick={() => nav.navigate({ name: "search", from, to, auto: true })}>다시 검색</Button> : undefined}
        />
      </main>
    );
  }

  const board = result ? remaining(result.legs[0].boardSec, result.evaluatedAt, now) : null;
  const leftArrive = result ? remaining(result.arriveSec, result.evaluatedAt, now) : null;

  return (
    <main className="screen split detail" data-testid="screen-detail">
      {simFrames && <SimulationView title={heading} frames={simFrames} onClose={() => setSimFrames(null)} />}
      <div className="split-top">
        {header}
        {result ? (
          <>
            <section className="summary" data-testid="detail-summary">
              <div className="summary-main">
                <span className="display num">{result.arriveSec === null ? "-" : `${fmtClock(result.evaluatedAt + result.arriveSec * 1000)} 도착`}</span>
                {leftArrive !== null && <span className="muted">{fmtMin(leftArrive)} 소요</span>}
                {result.estimated && <Badge tone="est">추정</Badge>}
              </div>
              <p className="summary-sub">
                {result.legs[0].from.name}에서 <b className="num">{board === null ? "-" : fmtDepart(board)}</b>
              </p>
              <p className="small muted" data-testid="detail-fare">
                요금 {result.fare.won === null ? "별도 (공항·시외버스)" : `약 ${fmtWon(result.fare.won)}`} · 성인 교통카드, 환승 할인 반영
              </p>
              {result.note && <p className="small muted">{result.note}</p>}
              <button type="button" className="sim-open" onClick={() => from && to && setSimFrames(framesForResult(result, from, to, walks.routes, routeColor, db))} disabled={walks.loading} data-testid="sim-open">
                ▶ 로드뷰로 미리 걷기
              </button>
              {walkList.length > 0 && (
                <p className="small muted" data-testid="detail-walk-status">
                  {walks.loading ? "도보 길 확인 중…"
                    : walks.limited ? "오늘 길 안내 사용량이 다 찼습니다 · 도보 시간은 직선거리로 계산"
                      : walks.failed && !walkGot ? "도보 길을 찾지 못해 직선거리로 계산"
                        : "도보 시간: 실제 길 기준"}
                </p>
              )}
            </section>
            <RouteWeather from={from} to={to} />
            <TimeBar result={result} now={now} size="lg" showLabels />
            <StepList result={result} now={now} from={from} to={to} walks={walks.routes} onGuide={onGuide} onRoadview={onRoadview} />
          </>
        ) : (
          <div className="msg" data-testid="detail-message">
            <p>{!live.done ? "실시간 정보를 확인하는 중…" : live.error ? "실시간 정보를 가져오지 못했습니다" : "지금 운행 중인 버스로 갈 수 있는 경로가 없습니다."}</p>
            {live.done && live.error && <Button variant="primary" onClick={live.refresh}>다시 시도</Button>}
          </div>
        )}
      </div>
      <div className="split-map" ref={mapBox}>
        <BusMap from={from} to={to} path={result} walkPaths={walks.routes} focusStop={guideFocus} roadview={rvTarget} dimOthers className="map-detail" />
      </div>
      <div className="split-body">
        <RefreshStatus lastUpdated={live.lastUpdated} loading={live.loading} now={now} error={live.error} onRefresh={live.refresh} paused={live.paused} />
      </div>
    </main>
  );
}
