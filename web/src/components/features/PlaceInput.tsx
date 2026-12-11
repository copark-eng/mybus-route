import { forwardRef, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useDb } from "../../context";
import { geocode, searchPlaces } from "../../lib/api";
import { type Place, directionHint, looksLikeAddress, searchStations, stationPlace } from "../../lib/places";
import { debounce } from "../../lib/util";

export interface PlaceInputHandle { focus(): void }

/** tag: 목록 왼쪽 표시 (정류장 / 주소 / 장소, ADR-053) */
interface Suggest { place: Place; hint: string; tag: "station" | "address" | "place" }
const TAG_TEXT = { station: "정류장", address: "주소", place: "장소" } as const;
const noGyeonggi = (s: string) => s.replace(/^경기(도)?\s+/, ""); /* 카카오는 "경기", 네이버는 "경기도" */

/**
 * 출발·도착 입력 (FR-1.2~1.4). combobox 패턴.
 * 정류장 7개(이름·번호·초성) + 300ms 뒤 주소처럼 보이면 주소 4개, 아니면 장소 이름 4개(ADR-053).
 * 숫자만 입력하면(정류장 번호) 주소·장소 검색을 하지 않는다 (ADR-035).
 */
export const PlaceInput = forwardRef<PlaceInputHandle, {
  role: "from" | "to";
  value: Place | null;
  onChange(p: Place | null): void;
  /** 고른 뒤 다음 입력으로 넘어가면 true (아니면 입력에서 포커스를 뺀다) */
  onPicked?(): boolean;
}>(function PlaceInput({ role, value, onChange, onPicked }, ref) {
  const db = useDb();
  const id = useId();
  const listId = `${id}-list`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(value?.label ?? "");
  const [items, setItems] = useState<Suggest[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const latestQuery = useRef("");
  const box = useRef<HTMLDivElement>(null);
  /** 키패드만 내릴 때(blur) 추천 목록은 그대로 둔다 (ADR-038) */
  const keepOpen = useRef(false);
  const [focused, setFocused] = useState(false);

  const hideKeyboard = () => {
    if (document.activeElement !== inputRef.current) return;
    keepOpen.current = true;
    inputRef.current?.blur();
  };

  // 키패드를 내린 채 목록이 열려 있으면, 입력·목록 바깥을 눌렀을 때 닫는다
  useEffect(() => {
    if (!open || focused) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open, focused]);

  useImperativeHandle(ref, () => ({ focus: () => inputRef.current?.focus() }), []);

  // 바깥에서 값이 바뀌면(지도 선택, 바꾸기, 최근 검색) 입력 글자도 맞춘다
  useEffect(() => { setText(value?.label ?? ""); }, [value]);

  const lookup = useMemo(
    () =>
      debounce(async (q: string, base: Suggest[], mode: "address" | "place") => {
        let more: Suggest[];
        if (mode === "address") {
          const found = await geocode(q).catch(() => []);
          more = found.slice(0, 4).map<Suggest>((a) => ({
            place: { kind: "point", label: noGyeonggi(a.roadAddress ?? a.jibunAddress ?? q), lat: a.lat, lng: a.lng },
            hint: "",
            tag: "address",
          }));
        } else {
          const found = await searchPlaces(q).catch(() => []);
          more = found.slice(0, 4).map<Suggest>((p) => ({
            place: { kind: "point", label: p.name, lat: p.lat, lng: p.lng },
            hint: [p.category, p.address ? noGyeonggi(p.address) : null].filter(Boolean).join(" · "),
            tag: "place",
          }));
        }
        if (latestQuery.current !== q) return;
        setItems([...base, ...more]);
        setOpen(base.length + more.length > 0);
      }, 300),
    [],
  );

  const onInput = (raw: string) => {
    setText(raw);
    const q = raw.trim();
    latestQuery.current = q;
    setActive(-1);
    if (q.length < 1) { setItems([]); setOpen(false); return; }
    const stations = searchStations(db, q, 7);
    const base = stations.map<Suggest>((s) => ({ place: stationPlace(s), hint: directionHint(db, s), tag: "station" }));
    setItems(base);
    setOpen(base.length > 0);
    if (q.length >= 2 && !/^\d+$/.test(q)) lookup(q, base, looksLikeAddress(q) ? "address" : "place");
  };

  const pick = (s: Suggest) => {
    latestQuery.current = ""; // 대기 중인 주소 검색 응답이 고른 뒤 목록을 다시 열지 않게
    setOpen(false);
    setActive(-1);
    setText(s.place.label);
    onChange(s.place);
    if (!onPicked?.()) inputRef.current?.blur();
  };

  const clear = () => {
    latestQuery.current = "";
    setText("");
    setItems([]);
    setOpen(false);
    onChange(null);
    inputRef.current?.focus();
  };

  const tag = role === "from" ? "출발" : "도착";
  return (
    <div ref={box} className={`place-input place-${role}`}>
      <span className={`place-dot dot-${role}`} aria-hidden="true" />
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={`${tag}지`}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${id}-opt-${active}` : undefined}
        placeholder={`${tag} · 정류장 이름·번호 또는 주소`}
        enterKeyHint={role === "from" ? "next" : "search"}
        autoComplete="off"
        value={text}
        data-testid={`input-${role}`}
        onChange={(e) => onInput(e.target.value)}
        onFocus={(e) => { setFocused(true); keepOpen.current = false; e.target.select(); }}
        onBlur={() => {
          setFocused(false);
          if (keepOpen.current) { keepOpen.current = false; return; }
          setTimeout(() => setOpen(false), 150);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (!open && items.length) setOpen(true);
            setActive((a) => Math.min(items.length - 1, a + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(-1, a - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            const s = items[active >= 0 ? active : 0];
            if (s) pick(s);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {text && (
        <button type="button" className="place-clear" aria-label={`${tag}지 지우기`} onClick={clear} data-testid={`clear-${role}`}>
          <span aria-hidden="true">×</span>
        </button>
      )}
      <div className="suggest" hidden={!open} onTouchMove={hideKeyboard} onScroll={hideKeyboard}>
      {focused && (
        <button
          type="button"
          className="suggest-kbd"
          onMouseDown={(e) => e.preventDefault()}
          onClick={hideKeyboard}
          data-testid={`hide-keyboard-${role}`}
        >
          추천 {items.length}개 <span>키패드 내리기 ⌄</span>
        </button>
      )}
      <ul id={listId} role="listbox" data-testid={`suggest-${role}`}>
        {items.map((s, i) => (
          <li
            key={`${s.place.kind}-${s.place.label}-${i}`}
            id={`${id}-opt-${i}`}
            role="option"
            aria-selected={i === active}
            className={i === active ? "active" : ""}
            onMouseDown={(e) => { e.preventDefault(); pick(s); }}
            onMouseEnter={() => setActive(i)}
          >
            <span className={`kind kind-${s.tag}`}>{TAG_TEXT[s.tag]}</span>
            <span className="sg-main">{s.place.label}</span>
            {s.hint && <small>{s.hint}</small>}
          </li>
        ))}
      </ul>
      </div>
    </div>
  );
});
