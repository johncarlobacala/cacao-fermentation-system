
"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { TurningCountdown } from "@/components/farmer/TurningCountdown";
import { WeatherWidget } from "@/components/farmer/WeatherWidget";

/* ---------- Types ---------- */

interface Batch {
  id: string;
  batch_code: string;
  farm_id: string;
  farmer_id: string;
  variety: string;
  start_date: string;
  status: string;
  completed_at: string | null;
}

interface Turning {
  id: string;
  batch_id: string;
  turning_number: number;
  scheduled_at: string;
  completed_at: string | null;
  status: string;
  reminder_sent: boolean;
}

interface FarmCoordinates {
  lat: number;
  lng: number;
}

type TurningStatus = "upcoming" | "due" | "overdue" | "completed";

/* ---------- Settings ---------- */

const REMINDER_KEY = "cacao_reminder_lead_minutes";
const HOURS_24 = 24 * 60 * 60 * 1000;

const VARIETY_DURATIONS: Record<string, number> = {
  forastero: 7,
  trinitario: 6,
  criollo: 3,
};

/* ---------- Helpers ---------- */

function getRequiredDays(variety: string | null | undefined): number {
  if (!variety) return 7;

  const normalized = variety.trim().toLowerCase();
  return VARIETY_DURATIONS[normalized] ?? 7;
}

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function getStatus(turning: Turning): TurningStatus {
  if (turning.status === "completed") {
    return "completed";
  }

  const scheduled = new Date(turning.scheduled_at).getTime();
  const now = Date.now();

  if (now < scheduled) return "upcoming";
  if (now < scheduled + HOURS_24) return "due";

  return "overdue";
}

function statusLabel(status: TurningStatus) {
  switch (status) {
    case "completed":
      return "Completed";
    case "due":
      return "Due";
    case "overdue":
      return "Overdue";
    default:
      return "Upcoming";
  }
}

function statusClass(status: TurningStatus) {
  switch (status) {
    case "completed":
      return "farmer-status-green";
    case "due":
      return "farmer-status-blue";
    case "overdue":
      return "farmer-status-red";
    default:
      return "farmer-status-amber";
  }
}

/* ---------- Component ---------- */

export default function TurningSchedulePage() {
  const supabase = useMemo(() => createClient(), []);

  const [batch, setBatch] = useState<Batch | null>(null);
  const [farmCoords, setFarmCoords] =
    useState<FarmCoordinates | null>(null);

  const [turnings, setTurnings] = useState<Turning[]>([]);

  const [reminderLead, setReminderLead] = useState(60);
  const [loading, setLoading] = useState(true);
  const [markingId, setMarkingId] = useState<string | null>(null);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  /* ---------- Variety-Based Duration ---------- */

  const requiredDays = useMemo(
    () => getRequiredDays(batch?.variety),
    [batch?.variety]
  );

  /* ---------- Reminder Preference ---------- */

  useEffect(() => {
    const saved = window.localStorage.getItem(REMINDER_KEY);

    if (saved) {
      const minutes = Number(saved);

      if ([30, 60, 120].includes(minutes)) {
        setReminderLead(minutes);
      }
    }
  }, []);

  function saveReminderLead(minutes: number) {
    setReminderLead(minutes);
    window.localStorage.setItem(REMINDER_KEY, String(minutes));
  }

  /* ---------- Load Farmer's Batch and Schedules ---------- */

  async function load() {
    setLoading(true);
    setErrorMsg(null);

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      setBatch(null);
      setTurnings([]);
      setFarmCoords(null);
      setErrorMsg(
        "Unable to identify your farmer account. Please sign in again."
      );
      setLoading(false);
      return;
    }

    // Prefer the latest ongoing batch.
    const { data: ongoingBatch, error: ongoingError } = await supabase
      .from("fermentation_batches")
      .select(
        "id, batch_code, farm_id, farmer_id, variety, start_date, status, completed_at"
      )
      .eq("farmer_id", user.id)
      .eq("status", "ongoing")
      .order("start_date", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (ongoingError) {
      setErrorMsg(ongoingError.message);
      setLoading(false);
      return;
    }

    let selectedBatch = ongoingBatch as Batch | null;

    // If there is no ongoing batch, show the latest batch
    // so the farmer can still review its completed schedule.
    if (!selectedBatch) {
      const { data: latestBatch, error: latestError } = await supabase
        .from("fermentation_batches")
        .select(
          "id, batch_code, farm_id, farmer_id, variety, start_date, status, completed_at"
        )
        .eq("farmer_id", user.id)
        .order("start_date", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (latestError) {
        setErrorMsg(latestError.message);
        setLoading(false);
        return;
      }

      selectedBatch = latestBatch as Batch | null;
    }

    setBatch(selectedBatch);

    if (!selectedBatch) {
      setTurnings([]);
      setFarmCoords(null);
      setLoading(false);
      return;
    }

    const [turningsRes, farmRes] = await Promise.all([
      supabase
        .from("turning_schedules")
        .select(
          "id, batch_id, turning_number, scheduled_at, completed_at, status, reminder_sent"
        )
        .eq("batch_id", selectedBatch.id)
        .order("turning_number", { ascending: true }),

      supabase
        .from("farms")
        .select("latitude, longitude")
        .eq("id", selectedBatch.farm_id)
        .maybeSingle(),
    ]);

    if (turningsRes.error) {
      setErrorMsg(turningsRes.error.message);
    } else {
      setTurnings((turningsRes.data ?? []) as Turning[]);
    }

    if (farmRes.error) {
      console.error("Farm location error:", farmRes.error.message);
      setFarmCoords(null);
    } else if (
      farmRes.data?.latitude != null &&
      farmRes.data?.longitude != null
    ) {
      setFarmCoords({
        lat: Number(farmRes.data.latitude),
        lng: Number(farmRes.data.longitude),
      });
    } else {
      setFarmCoords(null);
    }

    setLoading(false);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- Schedule Helpers ---------- */

  function getTurning(dayNumber: number) {
    return turnings.find(
      (turning) => turning.turning_number === dayNumber
    );
  }

  // Display only the number of turning days required by the batch variety.
  const scheduleDays = useMemo(() => {
    if (!batch) return [];

    return Array.from({ length: requiredDays }, (_, index) => {
      const dayNumber = index + 1;

      const turning = turnings.find(
        (item) => item.turning_number === dayNumber
      );

      const calculatedDate = new Date(
        new Date(batch.start_date).getTime() + dayNumber * HOURS_24
      ).toISOString();

      return {
        dayNumber,
        turning: turning ?? null,
        scheduledAt: turning?.scheduled_at ?? calculatedDate,
        calculatedDate,
      };
    });
  }, [batch, turnings, requiredDays]);

  // Find the next incomplete required turning.
  const nextPending = useMemo(() => {
    return (
      turnings.find(
        (turning) =>
          turning.turning_number <= requiredDays &&
          turning.status !== "completed"
      ) ?? null
    );
  }, [turnings, requiredDays]);

  const completedRequiredDays = useMemo(() => {
    return turnings.filter(
      (turning) =>
        turning.turning_number <= requiredDays &&
        turning.status === "completed"
    ).length;
  }, [turnings, requiredDays]);

  const requiredDaysFinished =
    completedRequiredDays >= requiredDays;

  /* ---------- Mark Turning Completed ---------- */

  async function handleMarkDone(turningId: string) {
    if (!batch || markingId) return;

    const target = turnings.find((item) => item.id === turningId);

    if (!target) return;

    // Do not allow turning records outside the variety duration.
    if (target.turning_number > requiredDays) {
      setErrorMsg(
        `This batch requires only ${requiredDays} turning days based on its ${batch.variety} variety.`
      );
      return;
    }

    // Only allow the next incomplete turning to be confirmed.
    if (nextPending?.id !== turningId) {
      setErrorMsg("Please complete the next scheduled turning first.");
      return;
    }

    const confirmed = window.confirm(
      `Have you physically completed Day ${target.turning_number} turning?`
    );

    if (!confirmed) return;

    setMarkingId(turningId);
    setErrorMsg(null);
    setSuccessMsg(null);

    const { error: turningError } = await supabase
      .from("turning_schedules")
      .update({
        status: "completed",
        completed_at: new Date().toISOString(),
      })
      .eq("id", turningId)
      .eq("status", "pending");

    if (turningError) {
      setErrorMsg(turningError.message);
      setMarkingId(null);
      return;
    }

    // Check the required completed and pending turning records.
    const [
      { data: pendingRequired, error: pendingError },
      { data: completedRequired, error: completedError },
    ] = await Promise.all([
      supabase
        .from("turning_schedules")
        .select("id, turning_number")
        .eq("batch_id", batch.id)
        .lte("turning_number", requiredDays)
        .eq("status", "pending"),

      supabase
        .from("turning_schedules")
        .select("id, turning_number")
        .eq("batch_id", batch.id)
        .lte("turning_number", requiredDays)
        .eq("status", "completed"),
    ]);

    if (pendingError || completedError) {
      setErrorMsg(
        "Turning was saved, but the remaining schedule could not be checked. Please refresh the page."
      );
      setMarkingId(null);
      await load();
      return;
    }

    const completedCount = completedRequired?.length ?? 0;
    const pendingCount = pendingRequired?.length ?? 0;

    // Complete the batch after all required days for its variety are done.
    if (
      target.turning_number === requiredDays &&
      completedCount >= requiredDays &&
      pendingCount === 0
    ) {
      const { error: batchError } = await supabase
        .from("fermentation_batches")
        .update({
          status: "completed",
          completed_at: new Date().toISOString(),
        })
        .eq("id", batch.id)
        .eq("status", "ongoing");

      if (batchError) {
        setErrorMsg(
          `Day ${requiredDays} was completed, but the batch status could not be updated: ${batchError.message}`
        );
        setMarkingId(null);
        await load();
        return;
      }

      setSuccessMsg(
        `Day ${requiredDays} completed. Your ${batch.variety} fermentation schedule is now finished!`
      );
    } else {
      setSuccessMsg(
        `Day ${target.turning_number} completed successfully. The next turning schedule has been updated.`
      );
    }

    setMarkingId(null);
    await load();
  }

  /* ---------- Loading State ---------- */

  if (loading) {
    return <div className="card">Loading turning schedule...</div>;
  }

  /* ---------- No Batch ---------- */

  if (!batch) {
    return (
      <div>
        <div className="page-header">
          <div>
            <h1>Turning Schedule</h1>
            <div className="page-subtitle">
              Monitor your cacao fermentation turning activities.
            </div>
          </div>
        </div>

        {errorMsg && <div className="farmer-error">{errorMsg}</div>}

        <div className="card">
          <p style={{ color: "var(--color-text-muted)" }}>
            No fermentation batch is available right now.
          </p>
          <button
            className="btn-secondary"
            style={{ marginTop: 12 }}
            onClick={load}
          >
            Refresh
          </button>
        </div>

        <style jsx>{styles}</style>
      </div>
    );
  }

  /* ---------- Render ---------- */

  return (
    <div>
      {/* PAGE HEADER */}

      <div className="page-header">
        <div>
          <h1>Turning Schedule</h1>
          <div className="page-subtitle">
            Countdown, reminders, and schedule for your cacao batch.
          </div>
        </div>

        <button
          className="btn-secondary"
          onClick={load}
          disabled={markingId !== null}
        >
          Refresh
        </button>
      </div>

      {errorMsg && <div className="farmer-error">{errorMsg}</div>}
      {successMsg && <div className="farmer-success">{successMsg}</div>}

      {/* BATCH INFORMATION */}

      <div className="card farmer-batch-info">
        <div>
          <div className="farmer-small-label">Current batch</div>
          <h2>{batch.batch_code}</h2>
          <p className="farmer-variety">
            Variety: <strong>{batch.variety || "Not specified"}</strong>
            {" · "}
            {requiredDays} fermentation days
          </p>
          <p>
            Fermentation started: {formatDateTime(batch.start_date)}
          </p>
        </div>

        <div>
          <span
            className={`farmer-status ${
              batch.status === "completed"
                ? "farmer-status-green"
                : "farmer-status-blue"
            }`}
          >
            {batch.status === "completed" ? "Batch Completed" : "Ongoing"}
          </span>
        </div>
      </div>

      {/* TOP WIDGETS */}

      <div className="farmer-widget-grid">
        <div className="card" style={{ textAlign: "center" }}>
          <div className="stat-card-label">Next turning</div>

          {nextPending ? (
            <>
              <TurningCountdown
                scheduledAt={nextPending.scheduled_at}
                turningNumber={nextPending.turning_number}
              />

              <div style={{ marginTop: 10 }}>
                <span
                  className={`farmer-status ${statusClass(
                    getStatus(nextPending)
                  )}`}
                >
                  {statusLabel(getStatus(nextPending))}
                </span>
              </div>
            </>
          ) : (
            <div className="farmer-no-next">
              {requiredDaysFinished
                ? "All required turning days completed."
                : "No turning schedule available."}
            </div>
          )}
        </div>

        <div className="card" style={{ textAlign: "center" }}>
          <div
            className="stat-card-label"
            style={{ marginBottom: 10 }}
          >
            Remind me before
          </div>

          <div className="farmer-reminder-options">
            {[30, 60, 120].map((mins) => (
              <button
                key={mins}
                className={
                  reminderLead === mins ? "btn-primary" : "btn-secondary"
                }
                style={{ padding: "8px 14px", fontSize: 12 }}
                onClick={() => saveReminderLead(mins)}
              >
                {mins < 60 ? `${mins} min` : `${mins / 60} hr`}
              </button>
            ))}
          </div>

          <p className="farmer-reminder-note">
            Saved on this device.
          </p>
        </div>

        <div>
          <WeatherWidget
            lat={farmCoords?.lat}
            lng={farmCoords?.lng}
          />
        </div>
      </div>

      {/* TURNING PROGRESS */}

      <div className="card farmer-progress-card">
        <div className="farmer-progress-heading">
          <div>
            <h3>Turning Progress</h3>
            <p>
              Required turning schedule: Day 1 to Day {requiredDays}
            </p>
          </div>

          <strong>
            {Math.min(completedRequiredDays, requiredDays)}/{requiredDays}{" "}
            Completed
          </strong>
        </div>

        <div className="farmer-progress-track">
          <div
            className="farmer-progress-fill"
            style={{
              width: `${Math.min(
                100,
                (completedRequiredDays / requiredDays) * 100
              )}%`,
            }}
          />
        </div>

        <p className="farmer-progress-note">
          The {batch.variety} variety uses a {requiredDays}-day turning
          schedule in this system.
        </p>
      </div>

      {/* ALL TURNING DAYS */}

      <div className="card">
        <div className="farmer-schedule-heading">
          <div>
            <h3>All Turnings for This Batch</h3>
            <p>
              Confirm each physical turning after completing the activity.
            </p>
          </div>
        </div>

        <div className="farmer-schedule-list">
          {scheduleDays.map((day) => {
            const turning = day.turning;
            const status = turning ? getStatus(turning) : null;

            const canMarkDone =
              !!turning &&
              turning.status === "pending" &&
              nextPending?.id === turning.id &&
              batch.status === "ongoing";

            return (
              <div className="farmer-schedule-row" key={day.dayNumber}>
                <div className="farmer-day-info">
                  <div className="farmer-day-title">
                    Day {day.dayNumber}
                  </div>

                  <div className="farmer-day-date">
                    {turning
                      ? formatDateTime(turning.scheduled_at)
                      : "Not scheduled yet"}
                  </div>

                  {turning?.completed_at && (
                    <div className="farmer-completed-time">
                      Completed: {formatDateTime(turning.completed_at)}
                    </div>
                  )}

                  {!turning && day.dayNumber <= requiredDays && (
                    <div className="farmer-waiting-note">
                      Waiting for the previous turning to be completed.
                    </div>
                  )}
                </div>

                <div className="farmer-day-actions">
                  {turning ? (
                    <>
                      <span
                        className={`farmer-status ${statusClass(status!)}`}
                      >
                        {statusLabel(status!)}
                      </span>

                      {canMarkDone && (
                        <button
                          className="btn-primary farmer-done-button"
                          disabled={markingId !== null}
                          onClick={() => handleMarkDone(turning.id)}
                        >
                          {markingId === turning.id
                            ? "Saving..."
                            : "Mark Turning Done"}
                        </button>
                      )}

                      {turning.status === "pending" &&
                        !canMarkDone && (
                          <span className="farmer-waiting-action">
                            Complete previous day first
                          </span>
                        )}
                    </>
                  ) : (
                    <span className="farmer-not-scheduled">
                      Not scheduled
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* STYLES */}

      <style jsx>{styles}</style>
    </div>
  );
}

/* ---------- Styles ---------- */

const styles = `
  .farmer-error {
    background: #fef2f2;
    color: #b91c1c;
    border: 1px solid #fbd5d5;
    padding: 11px 14px;
    border-radius: 10px;
    font-size: 13px;
    margin-bottom: 16px;
  }

  .farmer-success {
    background: #effaf1;
    color: #287344;
    border: 1px solid #d6eedb;
    padding: 11px 14px;
    border-radius: 10px;
    font-size: 13px;
    margin-bottom: 16px;
  }

  .farmer-batch-info {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    margin-bottom: 20px;
  }

  .farmer-small-label {
    font-size: 12px;
    color: var(--color-text-muted);
    margin-bottom: 5px;
  }

  .farmer-batch-info h2 {
    font-size: 19px;
    margin: 0 0 5px;
  }

  .farmer-batch-info p {
    font-size: 13px;
    color: var(--color-text-muted);
    margin: 0;
  }

  .farmer-batch-info .farmer-variety {
    margin-bottom: 5px;
  }

  .farmer-variety strong {
    color: var(--color-text);
  }

  .farmer-widget-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 16px;
    margin-bottom: 20px;
    align-items: stretch;
  }

  .farmer-status {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 5px 11px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
  }

  .farmer-status-green {
    background: #eafaf0;
    color: #15803d;
  }

  .farmer-status-blue {
    background: #eff6ff;
    color: #1d4ed8;
  }

  .farmer-status-amber {
    background: #fff8e6;
    color: #b45309;
  }

  .farmer-status-red {
    background: #fef2f2;
    color: #d92d20;
  }

  .farmer-no-next {
    color: var(--color-text-muted);
    font-size: 14px;
    margin-top: 15px;
  }

  .farmer-reminder-options {
    display: flex;
    gap: 8px;
    justify-content: center;
    flex-wrap: wrap;
  }

  .farmer-reminder-note {
    font-size: 12px;
    color: var(--color-text-muted);
    margin-top: 10px;
  }

  .farmer-progress-card {
    margin-bottom: 20px;
  }

  .farmer-progress-heading {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    margin-bottom: 14px;
  }

  .farmer-progress-heading h3,
  .farmer-schedule-heading h3 {
    margin: 0;
    font-size: 15px;
  }

  .farmer-progress-heading p,
  .farmer-schedule-heading p {
    color: var(--color-text-muted);
    font-size: 12px;
    margin: 5px 0 0;
  }

  .farmer-progress-heading strong {
    color: #52764c;
    font-size: 13px;
    white-space: nowrap;
  }

  .farmer-progress-track {
    height: 9px;
    width: 100%;
    border-radius: 999px;
    background: #edf1e9;
    overflow: hidden;
  }

  .farmer-progress-fill {
    height: 100%;
    background: #6f9568;
    border-radius: 999px;
    transition: width 0.3s ease;
  }

  .farmer-progress-note {
    color: var(--color-text-muted);
    font-size: 12px;
    margin: 10px 0 0;
  }

  .farmer-schedule-heading {
    margin-bottom: 14px;
  }

  .farmer-schedule-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    padding: 15px 0;
    border-bottom: 1px solid var(--color-border);
  }

  .farmer-schedule-row:last-child {
    border-bottom: none;
  }

  .farmer-day-info {
    min-width: 0;
  }

  .farmer-day-title {
    font-weight: 650;
    font-size: 14px;
    color: var(--color-text);
  }

  .farmer-day-date {
    color: var(--color-text-muted);
    font-size: 13px;
    margin-top: 4px;
  }

  .farmer-completed-time {
    color: #287344;
    font-size: 11px;
    margin-top: 4px;
  }

  .farmer-waiting-note {
    color: #9a6700;
    font-size: 11px;
    margin-top: 5px;
  }

  .farmer-day-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 10px;
    flex-wrap: wrap;
  }

  .farmer-done-button {
    padding: 8px 12px;
    font-size: 12px;
  }

  .farmer-waiting-action,
  .farmer-not-scheduled {
    color: var(--color-text-muted);
    font-size: 11px;
  }

  @media (max-width: 640px) {
    .farmer-batch-info {
      align-items: flex-start;
      flex-direction: column;
    }

    .farmer-progress-heading {
      align-items: flex-start;
      flex-direction: column;
    }

    .farmer-schedule-row {
      align-items: flex-start;
      flex-direction: column;
    }

    .farmer-day-actions {
      justify-content: flex-start;
    }
  }
`;
