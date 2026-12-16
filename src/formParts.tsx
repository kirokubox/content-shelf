// 入力画面と記録のシートで使う部品（セグメント・日付の細かさ・どこで）
import type { DatePrecision, Medium } from "./types";
import { useEffect, useState } from "react";
import type { InputHTMLAttributes } from "react";
import { storeName } from "./constants";
import { TEXT_MAX } from "./textLimits";

/** 横並びの選択（セグメント）。項目名は左に置いて縦を短くする。allowClear なら選択中をもう一度押すと外す */
export function SegRow<T>({ label, value, choices, onChange, clearValue }: { label: string; value: T; choices: readonly { value: T; label: string }[]; onChange: (v: T) => void; clearValue?: T }) {
  return (
    <div className="seg-row">
      <span className="field-label">{label}</span>
      <div className="segmented" role="radiogroup" aria-label={label}>
        {choices.map((c) => (
          <button
            key={String(c.value)}
            type="button"
            role="radio"
            aria-checked={value === c.value}
            className={`seg${value === c.value ? " on" : ""}`}
            onClick={() => onChange(value === c.value && clearValue !== undefined ? clearValue : c.value)}
          >
            {c.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * 電子の2段目：お店・アプリの名前の自由入力（空でよい。v1.7.0）。
 * 候補は、その人が前に入れた名前だけ（決め打ちは置かない）。古い保存値（kindle など）は名前に読み替えて見せ、触らなければそのまま残る
 */
export function StoreField({ label = "電子", value, candidates, onChange }: { label?: string; value: string | null; candidates: readonly string[]; onChange: (v: string | null) => void }) {
  const [text, setText] = useState(() => storeName(value));
  // 行の削除などで外から値が変わったときは、入力欄も合わせる（自分で打った文字は、そのまま残す）
  useEffect(() => {
    const now = text.trim();
    if ((value ?? "") !== now && storeName(value) !== now) setText(storeName(value));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = (t: string) => {
    setText(t);
    onChange(t.trim() === "" ? null : t.trim());
  };
  const shown = candidates.filter((c) => c !== text.trim()).slice(0, 6);
  return (
    <div className="field store-field">
      <span className="field-label">{label}の名前</span>
      <input className="text-input" value={text} maxLength={TEXT_MAX.name} onChange={(e) => change(e.target.value)} placeholder="お店・アプリの名前（空でもよい）" aria-label={`${label}の名前`} />
      {shown.length > 0 && (
        <div className="chips" aria-label="前に入れた名前">
          {shown.map((c) => (
            <button key={c} type="button" className="chip mini" onClick={() => change(c)}>{c}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 日付の細かさ。"none"＝分からない（記録なし。登録画面だけ）、"unknown"＝日付不明のまま記録を付ける（v0.17.0） */
export type PrecisionChoice = DatePrecision | "none";

const PRECISIONS: { value: PrecisionChoice; label: string }[] = [
  { value: "day", label: "年月日" },
  { value: "month", label: "年月" },
  { value: "year", label: "年だけ" },
  { value: "unknown", label: "日付不明" },
  { value: "none", label: "不明" },
];

/** 日付（細かさを右上で選ぶ）。昔の作品は年だけ・年月だけで付けられる */
export function DateField({ label, value, precision, today, allowUnknown, allowDateUnknown, allowFuture, noneLabel, onChange }: { label: string; value: string; precision: PrecisionChoice; today: string; allowUnknown?: boolean; /** 日付不明の記録を選べる（記録の入力） */ allowDateUnknown?: boolean; /** 先の日付も入れられる（楽しみの日） */ allowFuture?: boolean; /** "none" の名前（楽しみの日は「なし」） */ noneLabel?: string; onChange: (value: string, precision: PrecisionChoice) => void }) {
  const changePrecision = (p: PrecisionChoice) => {
    // 入っている日付から、新しい細かさの形へ（2015-03-10 → 2015-03 → 2015）
    const year = value.slice(0, 4) || today.slice(0, 4);
    const month = value.length >= 7 ? value.slice(0, 7) : `${year}-${today.slice(5, 7)}`;
    const next = p === "year" ? year : p === "month" ? month : p === "day" ? (value.length === 10 ? value : `${month}-01`) : value;
    onChange(next, p);
  };
  return (
    <div className="field">
      <span className="field-label date-label">
        {label}
        <select className="precision-select" value={precision} onChange={(e) => changePrecision(e.target.value as PrecisionChoice)} aria-label="日付の細かさ">
          {PRECISIONS.filter((p) => (allowUnknown || p.value !== "none") && (allowDateUnknown || p.value !== "unknown")).map((p) => (
            <option key={p.value} value={p.value}>
              {p.value === "none" && noneLabel ? noneLabel : p.label}
            </option>
          ))}
        </select>
      </span>
      {precision === "day" && <DateInput value={value} max={allowFuture ? undefined : today} onChange={(e) => onChange(e.target.value, precision)} aria-label={label} />}
      {precision === "month" && <DateInput type="month" value={value} max={allowFuture ? undefined : today.slice(0, 7)} onChange={(e) => onChange(e.target.value, precision)} aria-label={label} />}
      {precision === "year" && <input className="text-input" inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value, precision)} placeholder="例：2015" aria-label={label} />}
      {precision === "unknown" && <span className="text-input placeholder-box">日付不明</span>}
      {precision === "none" && <span className="text-input placeholder-box">{noneLabel ? "まだ決まっていない" : "記録なし"}</span>}
    </div>
  );
}

/** 空欄の案内をブラウザ標準の日付選択の上に表示する。 */
export function DateInput({ type = "date", value, className = "", ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value"> & { type?: "date" | "month"; value: string }) {
  return <span className={`date-input-wrap${value ? "" : " is-empty"}`}>
    <input className={`text-input ${className}`} type={type} value={value} {...props} />
    {!value && <span className="date-input-placeholder" aria-hidden="true">未設定</span>}
  </span>;
}

const MOVIE_PLACES = [
  { value: "映画館", label: "映画館" },
  { value: "配信", label: "配信" },
  { value: "テレビ", label: "テレビ" },
];

/** どこで：映画はボタン、LIVEは会場、ほかは文字で。小説・ゲームは出さない */
export function hasPlace(medium: Medium): boolean {
  return medium !== "channel" && medium !== "music" && medium !== "novel" && medium !== "game" && medium !== "manga" && medium !== "magazine";
}

export function PlaceField({ medium, value, onChange }: { medium: Medium; value: string; onChange: (v: string) => void }) {
  if (!hasPlace(medium)) return null;
  if (medium === "movie" && (value === "" || MOVIE_PLACES.some((p) => p.value === value))) {
    return <SegRow label="どこで" value={value} choices={MOVIE_PLACES} onChange={onChange} clearValue="" />;
  }
  return (
    <label className="field">
      <span className="field-label">{medium === "live" ? "会場" : "どこで"}</span>
      <input maxLength={TEXT_MAX.name} className="text-input" value={value} onChange={(e) => onChange(e.target.value)} placeholder={medium === "live" ? "例：日本武道館・代々木公園" : "配信・家など"} />
    </label>
  );
}

/** 円の金額の欄（整数・0以上。空は null。3桁区切りで表示。v1.5.0） */
export function YenField({ label, value, onChange, hint }: { label: string; value: number | null; onChange: (v: number | null) => void; hint?: string }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <span className="yen-input">
        <input
          className="text-input"
          inputMode="numeric"
          value={value === null ? "" : value.toLocaleString("ja-JP")}
          onChange={(e) => {
            const digits = e.target.value.replace(/[^0-9０-９]/g, "").replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
            onChange(digits === "" ? null : Math.min(Number(digits), 99_999_999));
          }}
          placeholder="−"
        />
        <span className="yen-unit">円</span>
      </span>
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}
