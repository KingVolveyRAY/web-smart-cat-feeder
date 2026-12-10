"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { HeartPulse, LockKeyhole, Soup } from "lucide-react";
import { webApi } from "@/lib/dashboard-client";
import {
  assessMeal, GOOD_APPETITE_PERCENT, LOW_APPETITE_PERCENT, MAX_MEAL_G, MEAL_HISTORY_LIMIT,
  type Meal, type MealDraft, type MealInput,
} from "@/lib/meals";
import { formatNumber, formatShortDate, formatTime } from "@/lib/model";
import { Card, Heading, Status } from "./primitives";

const indicators = {
  low: { label: "Asupan rendah", tone: "amber" },
  moderate: { label: "Pantau asupan", tone: "violet" },
  good: { label: "Asupan baik", tone: "mint" },
} as const;

function localMeals(key: string): Meal[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(saved)) return [];
    return saved.filter((meal): meal is Meal => meal && typeof meal.id === "string" &&
      typeof meal.at === "string" && Number.isFinite(Date.parse(meal.at)) && typeof meal.catSeen === "boolean" &&
      Number.isFinite(meal.portionG) && meal.portionG >= 0.1 && meal.portionG <= MAX_MEAL_G &&
      Number.isFinite(meal.leftoverG) && meal.leftoverG >= 0 && meal.leftoverG <= meal.portionG).slice(0, MEAL_HISTORY_LIMIT);
  } catch {
    return [];
  }
}

async function mealsRequest<T>(method = "GET", meal?: MealInput, signal?: AbortSignal): Promise<T> {
  const response = await webApi("/meals", method, meal, signal);
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? "Catatan makan tidak dapat dimuat.");
  return payload as T;
}

export function AppetitePanel({ demo, deviceId, canRecord, draft, onDraftChange, onLogin }: {
  demo: boolean;
  deviceId: string;
  canRecord: boolean;
  draft: MealDraft | null;
  onDraftChange: (draft: MealDraft | null) => void;
  onLogin: () => void;
}) {
  const storageKey = "pawsense/meals/v1/" + deviceId;
  const [meals, setMeals] = useState<Meal[]>([]);
  const [portion, setPortion] = useState("");
  const [leftover, setLeftover] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const pending = useRef(false);
  const lastAttempt = useRef<MealInput | null>(null);

  useEffect(() => {
    if (!canRecord) return;
    if (demo) {
      setMeals(localMeals(storageKey));
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    mealsRequest<Meal[]>("GET", undefined, AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]))
      .then((records) => { if (!controller.signal.aborted) setMeals(records); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : "Catatan makan tidak dapat dimuat.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [demo, canRecord, storageKey, reload]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || (draft && loading)) return;
    setFormError("");
    if (!draft) {
      const portionG = Number(portion);
      if (!Number.isFinite(portionG) || portionG < 0.1 || portionG > MAX_MEAL_G) {
        setFormError("Isi berat porsi yang valid.");
        return;
      }
      setLeftover("");
      onDraftChange({ id: crypto.randomUUID(), portionG, catSeen: false });
      return;
    }
    const leftoverG = Number(leftover);
    if (!leftover.trim() || !Number.isFinite(leftoverG) || leftoverG < 0 || leftoverG > draft.portionG) {
      setFormError("Isi berat sisa antara 0 g dan berat porsi.");
      return;
    }
    const previous = lastAttempt.current;
    const meal = previous?.id === draft.id && previous.leftoverG === leftoverG ? previous : { ...draft, leftoverG };
    lastAttempt.current = meal;
    pending.current = true;
    setSaving(true);
    try {
      if (demo) {
        const record = { ...meal, at: new Date().toISOString() };
        const current = localMeals(storageKey);
        const next = [record, ...current.filter(({ id }) => id !== record.id)].slice(0, MEAL_HISTORY_LIMIT);
        localStorage.setItem(storageKey, JSON.stringify(next));
        setMeals(next);
      } else {
        const record = await mealsRequest<Meal>("POST", meal);
        setMeals((current) => [record, ...current.filter(({ id }) => id !== record.id)].slice(0, MEAL_HISTORY_LIMIT));
      }
      onDraftChange(null);
      lastAttempt.current = null;
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Sesi gagal disimpan. Coba lagi.");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  const latest = meals[0];
  const assessment = latest && assessMeal(latest);
  const firstOther = meals.findIndex((meal) => assessMeal(meal).level !== "low");
  const lowStreak = firstOther === -1 ? meals.length : firstOther;

  return (
    <Card className="appetite-card" id="nafsu-makan" hover={false}>
      <div className="panel-heading">
        <div><Heading lines={["Pantau nafsu makan"]} /><p>Catat berat pakan sebelum dan sesudah kucing makan</p></div>
        <span className="panel-icon"><HeartPulse size={20} /></span>
      </div>
      {!canRecord ? (
        <div className="empty">
          <LockKeyhole size={25} /><p>Masuk untuk mencatat dan melihat sesi makan.</p>
          <button className="button subtle compact" type="button" onClick={onLogin}>Masuk</button>
        </div>
      ) : (
        <div className="appetite-layout">
          <form className="appetite-form schedule-form" onSubmit={submit}>
            {draft ? (
              <>
                <div className="meal-draft">
                  <Status tone="violet">Sesi berjalan</Status>
                  <strong>{formatNumber(draft.portionG)} g diberikan</strong>
                </div>
                <p className="meal-help">{draft.catSeen ? "Kucing terdeteksi webcam selama sesi." :
                  <>Kalau mau mencatat deteksi kucing, <a className="text-action" href="#kamera">aktifkan webcam</a> selama sesi.</>}</p>
                <label>Sisa pakan (g)
                  <input key="leftover" type="number" inputMode="decimal" required min={0} max={draft.portionG} step="0.1"
                    placeholder="0" value={leftover} disabled={saving} onChange={(event) => setLeftover(event.target.value)} />
                </label>
              </>
            ) : (
              <>
                <label>Porsi diberikan (g)
                  <input key="portion" type="number" inputMode="decimal" required min={0.1} max={MAX_MEAL_G} step="0.1"
                    placeholder="50" value={portion} onChange={(event) => setPortion(event.target.value)} />
                </label>
                <p className="meal-help">Timbang pakan saat diberikan. Masukkan sisa pakan setelah sesi selesai.</p>
              </>
            )}
            {formError && <p className="form-error" role="alert">{formError}</p>}
            <div className="meal-actions">
              <button type="submit" className="button primary compact" disabled={saving || Boolean(draft && loading)}>
                <Soup size={16} />{saving ? "Menyimpan…" : draft ? "Simpan hasil" : "Mulai sesi"}
              </button>
              {draft && <button type="button" className="button quiet compact" disabled={saving} onClick={() => {
                onDraftChange(null);
                lastAttempt.current = null;
                setFormError("");
              }}>Batalkan sesi</button>}
            </div>
          </form>

          <div className="meal-results">
            {loadError && <div className="meal-load-error" role="alert">
              <p>{loadError}</p>
              <button type="button" className="text-action" disabled={saving} onClick={() => {
                setLoading(true);
                setReload((version) => version + 1);
              }}>Muat ulang</button>
            </div>}
            {loading && <p className="meal-help" role="status">Memuat sesi makan…</p>}
            {!latest && !loading && !loadError && <div className="empty meal-empty"><Soup size={24} /><p>Belum ada sesi makan tercatat.</p></div>}
            {latest && assessment && (
              <div className="latest-meal" aria-live="polite">
                <div className="meal-draft">
                  <Status tone={indicators[assessment.level].tone}>{indicators[assessment.level].label}</Status>
                  <time dateTime={latest.at}>{formatShortDate(latest.at)} · {formatTime(latest.at)} WIB</time>
                </div>
                <p className="meal-measurement">
                  <strong>{formatNumber(assessment.eatenG)} g dimakan</strong>
                  <span>{formatNumber(assessment.percent)}% dari {formatNumber(latest.portionG)} g · sisa {formatNumber(latest.leftoverG)} g</span>
                </p>
                {latest.catSeen && <p className="meal-help">Kucing terdeteksi webcam selama sesi.</p>}
                {lowStreak >= 2 && <p className="meal-alert">Asupan rendah dalam {lowStreak} sesi berturut-turut. Pertimbangkan menghubungi dokter hewan.</p>}
              </div>
            )}
            {meals.length > 1 && <ul className="meal-history" aria-label="Sesi makan sebelumnya">
              {meals.slice(1, 6).map((meal) => {
                const result = assessMeal(meal);
                return (
                  <li key={meal.id}>
                    <time dateTime={meal.at}>{formatShortDate(meal.at)} · {formatTime(meal.at)} WIB</time>
                    <span>{formatNumber(result.eatenG)} g dimakan</span>
                    <Status tone={indicators[result.level].tone} dot={false}>{indicators[result.level].label}</Status>
                  </li>
                );
              })}
            </ul>}
            {latest && <details className="chart-data meal-guide">
              <summary>Cara membaca indikator</summary>
              <p>Asupan rendah di bawah {LOW_APPETITE_PERCENT}%, perlu dipantau pada {LOW_APPETITE_PERCENT}% hingga kurang dari {GOOD_APPETITE_PERCENT}%,
                dan asupan baik mulai {GOOD_APPETITE_PERCENT}% dari porsi. Gunakan indikator ini untuk memantau pola makan dan diskusikan perubahan yang berulang dengan dokter hewan.</p>
            </details>}
          </div>
        </div>
      )}
    </Card>
  );
}
