import type { WalkRoute } from "../../lib/api";
import { fmtMin } from "../../lib/util";

export type Guide = WalkRoute["steps"][number];

export const fmtDist = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`);

/** 단계별 안내 목록 (ADR-047, ADR-048). 줄을 누르면 지도가 그 지점으로 */
export function WalkSteps({ route, onGuide }: { route: WalkRoute; onGuide?(g: Guide): void }) {
  return (
    <ol className="walk-steps">
      {route.steps.map((g, i) => (
        <li key={i}>
          <button type="button" className="walk-step" onClick={() => onGuide?.(g)} data-testid="walk-step">
            <span className="walk-step-no num">{i + 1}</span>
            <span>{g.guidance}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** 카카오맵 도보 길찾기로 넘기기 (실제로 걸어갈 때 GPS 안내는 카카오맵이 낫다, ADR-048) */
export function KakaoMapLink({ route }: { route: WalkRoute }) {
  if (!route.landingUrl) return null;
  return (
    <a className="kakao-link" href={route.landingUrl} target="_blank" rel="noopener noreferrer" data-testid="kakao-walk-link">
      카카오맵에서 길 안내 ↗
    </a>
  );
}

/** 버스 경로 안의 걷는 구간: 접어 두고 펼친다 */
export function WalkGuide({ route, onGuide }: { route?: WalkRoute; onGuide?(g: Guide): void }) {
  if (!route || route.steps.length === 0) return null;
  return (
    <details className="walk-guide" data-testid="walk-guide">
      <summary>
        도보 {fmtMin(route.time)} · {fmtDist(route.distance)} · 길 안내 {route.steps.length}단계
      </summary>
      <WalkSteps route={route} onGuide={onGuide} />
      <KakaoMapLink route={route} />
    </details>
  );
}
