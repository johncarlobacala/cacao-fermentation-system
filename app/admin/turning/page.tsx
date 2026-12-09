
"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";

/* ---------- Types ---------- */

type BatchOption = {
  id: string;
  batch_code: string;
  status: string;
  start_date: string | null;
  started_at: string | null;
  variety: string;
};

type Turning = {
  id: string;
  batch_id: string;
  turning_number: number;
  scheduled_at: string;
  completed_at: string | null;
  status: string;
  reminder_sent: boolean;
  created_at: string;
};

type SensorReading = {
  temperature: number | null;
  humidity: number | null;
  ph: number | null;
  recorded_at: string;
};

type TurningStatus = "upcoming" | "due" | "overdue" | "completed";
type StatusFilter = "all" | TurningStatus;

type BatchRow = {
  batch: BatchOption;
  schedules: Turning[];
  nextTurning: Turning | null;
  status: TurningStatus;
  dayNumber: number;
  scheduledAt: string | null;
};

/* ---------- Constants ---------- */

const VARIETY_DURATIONS: Record<string, number> = {
  Forastero: 7,
  Trinitario: 6,
  Criollo: 3,
};

const DEFAULT_DURATION = 7;
const HOURS_24 = 24 * 60 * 60 * 1000;
const TIME_ZONE = "Asia/Manila";
const AUTO_REFRESH_MS = 15000;

/* ---------- Variety Helpers ---------- */

function normalizeVariety(variety: string | null | undefined) {
  const value = (variety ?? "").trim().toLowerCase();

  if (value === "forastero") return "Forastero";
  if (value === "trinitario") return "Trinitario";
  if (value === "criollo") return "Criollo";

  return variety?.trim() || "Unknown";
}

function getDurationDays(variety: string | null | undefined) {
  const normalized = normalizeVariety(variety);
  return VARIETY_DURATIONS[normalized] ?? DEFAULT_DURATION;
}

/* ---------- Date Helpers ---------- */

// Safely get the actual fermentation start timestamp.
function getBatchStartTime(batch: BatchOption): Date | null {
  if (batch.started_at) {
    const startedAt = new Date(batch.started_at);

    if (!Number.isNaN(startedAt.getTime())) {
      return startedAt;
    }
  }

  if (batch.start_date) {
    const value = batch.start_date.trim();

    if (value) {
      const start = new Date(
        /^\d{4}-\d{2}-\d{2}$/.test(value)
          ? `${value}T00:00:00+08:00`
          : value
      );

      if (!Number.isNaN(start.getTime())) {
        return start;
      }
    }
  }

  return null;
}

// Calculate turning time using exact 24-hour intervals.
function calculateTurningTime(
  batch: BatchOption,
  turningNumber: number
): string | null {
  const start = getBatchStartTime(batch);

  if (!start || !Number.isInteger(turningNumber) || turningNumber < 1) {
    return null;
  }

  const calculated = new Date(
    start.getTime() + turningNumber * HOURS_24
  );

  if (Number.isNaN(calculated.getTime())) {
    return null;
  }

  return calculated.toISOString();
}

function formatDateTime(iso: string | null | undefined) {
  if (!iso) return "Not set";

  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) {
    return "Invalid date";
  }

  return new Intl.DateTimeFormat("en-PH", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

/* ---------- Component ---------- */

export default function Page() {
  const supabase = useMemo(() => createClient(), []);

  const [turnings, setTurnings] = useState<Turning[]>([]);
  const [batches, setBatches] = useState<BatchOption[]>([]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [statusTab, setStatusTab] = useState<StatusFilter>("all");

  const [selectedBatch, setSelectedBatch] =
    useState<BatchOption | null>(null);

  const [selectedReadingDay, setSelectedReadingDay] =
    useState<Turning | null>(null);

  const [readings, setReadings] = useState<SensorReading[]>([]);
  const [readingsLoading, setReadingsLoading] = useState(false);
  const [readingsError, setReadingsError] = useState<string | null>(null);

  const [doneTarget, setDoneTarget] = useState<Turning | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Turning | null>(null);

  /* ---------- Load Data ---------- */

  async function loadData(silent = false) {
    if (!silent) {
      setLoading(true);
      setErrorMsg(null);
    }

    const [batchesRes, turningsRes] = await Promise.all([
      supabase
        .from("fermentation_batches")
        .select(
          "id, batch_code, status, start_date, started_at, variety"
        )
        .order("created_at", { ascending: false }),

      supabase
        .from("turning_schedules")
        .select(
          "id, batch_id, turning_number, scheduled_at, completed_at, status, reminder_sent, created_at"
        )
        .order("scheduled_at", { ascending: true }),
    ]);

    if (batchesRes.error) {
      if (!silent) setErrorMsg(batchesRes.error.message);
    } else {
      setBatches((batchesRes.data ?? []) as BatchOption[]);
    }

    if (turningsRes.error) {
      if (!silent) {
        setErrorMsg((prev) => prev ?? turningsRes.error.message);
      }
    } else {
      setTurnings((turningsRes.data ?? []) as Turning[]);
    }

    setLoading(false);
  }

  /* ---------- Initial Load ---------- */

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- Auto Refresh ---------- */

  useEffect(() => {
    const refresh = () => {
      loadData(true);
    };

    const channel = supabase
      .channel("admin-turning-live")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "turning_schedules" },
        refresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "fermentation_batches" },
        refresh
      )
      .subscribe();

    const interval = setInterval(refresh, AUTO_REFRESH_MS);

    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);

    return () => {
      supabase.removeChannel(channel);
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase]);

  /* ---------- Group: One Row Per Batch ---------- */

  const batchRows = useMemo(() => {
    return batches.map((batch): BatchRow => {
      const totalDays = getDurationDays(batch.variety);

      const schedules = turnings
        .filter(
          (turning) =>
            turning.batch_id === batch.id &&
            turning.turning_number >= 1 &&
            turning.turning_number <= totalDays
        )
        .sort((a, b) => a.turning_number - b.turning_number);

      const nextRequired = schedules.find(
        (turning) => turning.status !== "completed"
      );

      if (nextRequired) {
        return {
          batch,
          schedules,
          nextTurning: nextRequired,
          status: getTurningStatus(nextRequired),
          dayNumber: nextRequired.turning_number,
          scheduledAt: nextRequired.scheduled_at,
        };
      }

      const completedDays = new Set(
        schedules
          .filter((turning) => turning.status === "completed")
          .map((turning) => turning.turning_number)
      );

      const allRequiredCompleted = Array.from(
        { length: totalDays },
        (_, index) => index + 1
      ).every((day) => completedDays.has(day));

      if (batch.status === "completed" || allRequiredCompleted) {
        const lastRequired = [...schedules].sort(
          (a, b) => b.turning_number - a.turning_number
        )[0];

        return {
          batch,
          schedules,
          nextTurning: null,
          status: "completed",
          dayNumber: totalDays,
          scheduledAt:
            lastRequired?.scheduled_at ??
            calculateTurningTime(batch, totalDays),
        };
      }

      // Display-only fallback if a schedule record is missing.
      const lastCompletedDay = Math.max(
        0,
        ...schedules
          .filter((turning) => turning.status === "completed")
          .map((turning) => turning.turning_number)
      );

      const nextDay = Math.min(lastCompletedDay + 1, totalDays);
      const fallbackDate = calculateTurningTime(batch, nextDay);

      return {
        batch,
        schedules,
        nextTurning: null,
        status: fallbackDate
          ? getDateStatus(fallbackDate)
          : "upcoming",
        dayNumber: nextDay,
        scheduledAt: fallbackDate,
      };
    });
  }, [batches, turnings]);

  /* ---------- Filters ---------- */

  const filteredBatches = useMemo(() => {
    const q = search.trim().toLowerCase();

    return batchRows.filter((row) => {
      if (statusTab !== "all" && row.status !== statusTab) {
        return false;
      }

      const matchesSearch =
        !q ||
        row.batch.batch_code.toLowerCase().includes(q) ||
        normalizeVariety(row.batch.variety).toLowerCase().includes(q);

      return matchesSearch;
    });
  }, [batchRows, search, statusTab]);

  /* ---------- Mark Completed ---------- */

  async function confirmDone() {
    if (!doneTarget) return;

    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    const { error } = await supabase
      .from("turning_schedules")
      .update({
        status: "completed",
        completed_at: new Date().toISOString(),
      })
      .eq("id", doneTarget.id);

    setSaving(false);

    if (error) {
      setErrorMsg(error.message);
      return;
    }

    setDoneTarget(null);
    setSuccessMsg(
      `Day ${doneTarget.turning_number} marked as completed.`
    );

    await loadData(true);
  }

  /* ---------- Delete Schedule ---------- */

  async function confirmDelete() {
    if (!deleteTarget) return;

    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    const { error } = await supabase
      .from("turning_schedules")
      .delete()
      .eq("id", deleteTarget.id);

    setSaving(false);

    if (error) {
      setErrorMsg(error.message);
      return;
    }

    setDeleteTarget(null);
    setSuccessMsg(
      `Day ${deleteTarget.turning_number} schedule deleted.`
    );

    await loadData(true);
  }

  /* ---------- View Readings ---------- */

  async function openReadings(
    turning: Turning,
    batch: BatchOption
  ) {
    setSelectedReadingDay(turning);
    setReadings([]);
    setReadingsError(null);
    setReadingsLoading(true);

    const batchStart = getBatchStartTime(batch);
    const endTime = new Date(turning.scheduled_at);

    // Prevent invalid date calculations.
    if (!batchStart || Number.isNaN(endTime.getTime())) {
      setReadingsError(
        "Cannot load readings because the batch start date or turning date is invalid."
      );
      setReadingsLoading(false);
      return;
    }

    // Each turning covers the 24-hour interval before its scheduled time.
    const startTime = new Date(
      batchStart.getTime() +
        (turning.turning_number - 1) * HOURS_24
    );

    if (Number.isNaN(startTime.getTime())) {
      setReadingsError("The calculated reading period is invalid.");
      setReadingsLoading(false);
      return;
    }

    const { data, error } = await supabase
      .from("sensor_readings")
      .select("temperature, humidity, ph, recorded_at")
      .eq("batch_id", turning.batch_id)
      .gte("recorded_at", startTime.toISOString())
      .lt("recorded_at", endTime.toISOString())
      .order("recorded_at", { ascending: true });

    if (error) {
      setReadingsError(error.message);
    } else {
      setReadings((data ?? []) as SensorReading[]);
    }

    setReadingsLoading(false);
  }

  /* ---------- Render ---------- */

  return (
    <div>
      {/* PAGE HEADER */}

      <div className="page-header">
        <div>
          <h1>Turning Schedule</h1>

          <div className="page-subtitle">
            Monitor and manage cacao fermentation turning schedules.
          </div>

          <p className="ts-header-note">
            Fermentation duration depends on cacao variety:
            Forastero (7 days), Trinitario (6 days), and Criollo (3 days).
            Updates automatically.
          </p>
        </div>

        <button
          className="ts-btn-ghost"
          onClick={() => loadData()}
          disabled={loading || saving}
        >
          Refresh
        </button>
      </div>

      {/* MAIN TABLE */}

      <div className="card">
        <div className="ts-toolbar">
          <div className="ts-tabs">
            {(
              ["all", "upcoming", "due", "overdue", "completed"] as const
            ).map((tab) => (
              <button
                key={tab}
                className={`ts-tab ${
                  statusTab === tab ? "ts-tab-active" : ""
                }`}
                onClick={() => setStatusTab(tab)}
              >
                {tab === "all"
                  ? "All"
                  : tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </div>

          <input
            className="ts-search"
            placeholder="Search batch code or variety..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {errorMsg && <div className="ts-error">{errorMsg}</div>}
        {successMsg && <div className="ts-success">{successMsg}</div>}

        {loading ? (
          <div className="ts-empty">Loading turning schedules...</div>
        ) : filteredBatches.length === 0 ? (
          <div className="ts-empty">
            {batches.length === 0
              ? "No fermentation batches found."
              : "No batches match your filters."}
          </div>
        ) : (
          <div className="ts-table-wrap">
            <table className="ts-table">
              <thead>
                <tr>
                  <th>Batch</th>
                  <th>Variety</th>
                  <th>Duration</th>
                  <th>Day</th>
                  <th>Scheduled Time</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>

              <tbody>
                {filteredBatches.map((row) => {
                  const totalDays = getDurationDays(row.batch.variety);

                  return (
                    <tr key={row.batch.id}>
                      <td className="ts-batch-code">
                        {row.batch.batch_code}
                      </td>

                      <td>
                        <span className="ts-variety">
                          {normalizeVariety(row.batch.variety)}
                        </span>
                      </td>

                      <td>{totalDays} days</td>

                      <td>
                        Day {row.dayNumber} of {totalDays}
                        {row.status === "completed" && " (Finished)"}
                      </td>

                      <td>
                        {row.scheduledAt
                          ? formatDateTime(row.scheduledAt)
                          : "—"}
                      </td>

                      <td>
                        <span
                          className={`ts-badge ${badgeClass(row.status)}`}
                        >
                          {statusLabel(row.status)}
                        </span>
                      </td>

                      <td>
                        <div className="ts-row-actions">
                          {row.nextTurning && (
                            <button
                              className="ts-btn-ghost ts-btn-danger"
                              onClick={() =>
                                setDeleteTarget(row.nextTurning)
                              }
                            >
                              Delete
                            </button>
                          )}

                          <button
                            className="ts-btn-ghost ts-btn-view"
                            onClick={() => {
                              setErrorMsg(null);
                              setSuccessMsg(null);
                              setSelectedBatch(row.batch);
                            }}
                          >
                            View Schedule
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* VIEW SCHEDULE MODAL */}

      {selectedBatch && (
        <div
          className="ts-modal-overlay"
          onClick={() => setSelectedBatch(null)}
        >
          <div
            className="ts-modal ts-modal-large"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ts-modal-header">
              <div>
                <h2>Turning Schedule</h2>

                <p className="ts-modal-text">
                  Batch: <strong>{selectedBatch.batch_code}</strong>
                </p>

                <p className="ts-modal-text">
                  Variety:{" "}
                  <strong>
                    {normalizeVariety(selectedBatch.variety)}
                  </strong>
                </p>

                <p className="ts-modal-text">
                  Fermentation Duration:{" "}
                  <strong>
                    {getDurationDays(selectedBatch.variety)} days
                  </strong>
                </p>

                <p className="ts-modal-text">
                  Fermentation started:{" "}
                  {formatDateTime(
                    getBatchStartTime(selectedBatch)?.toISOString() ?? null
                  )}
                </p>
              </div>

              <button
                className="ts-close"
                onClick={() => setSelectedBatch(null)}
              >
                ×
              </button>
            </div>

            {errorMsg && <div className="ts-error">{errorMsg}</div>}
            {successMsg && <div className="ts-success">{successMsg}</div>}

            <div className="ts-table-wrap">
              <table className="ts-table">
                <thead>
                  <tr>
                    <th>Day</th>
                    <th>Scheduled Time</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>

                <tbody>
                  {Array.from(
                    {
                      length: getDurationDays(selectedBatch.variety),
                    },
                    (_, index) => {
                      const dayNumber = index + 1;

                      const turning = turnings.find(
                        (item) =>
                          item.batch_id === selectedBatch.id &&
                          item.turning_number === dayNumber
                      );

                      const calculatedDate = calculateTurningTime(
                        selectedBatch,
                        dayNumber
                      );

                      return (
                        <tr key={dayNumber}>
                          <td>
                            <strong>Day {dayNumber}</strong>
                          </td>

                          <td>
                            {turning
                              ? formatDateTime(turning.scheduled_at)
                              : formatDateTime(calculatedDate)}
                          </td>

                          <td>
                            {turning ? (
                              <span
                                className={`ts-badge ${badgeClass(
                                  getTurningStatus(turning)
                                )}`}
                              >
                                {statusLabel(getTurningStatus(turning))}
                              </span>
                            ) : (
                              <span className="ts-badge ts-badge-gray">
                                Not scheduled
                              </span>
                            )}
                          </td>

                          <td>
                            {turning ? (
                              <div className="ts-row-actions">
                                <button
                                  className="ts-btn-ghost ts-btn-view"
                                  onClick={() =>
                                    openReadings(turning, selectedBatch)
                                  }
                                >
                                  View Readings
                                </button>

                                {turning.status !== "completed" && (
                                  <button
                                    className="ts-btn-ghost"
                                    onClick={() => setDoneTarget(turning)}
                                  >
                                    Mark Completed
                                  </button>
                                )}

                                <button
                                  className="ts-btn-ghost ts-btn-danger"
                                  onClick={() => setDeleteTarget(turning)}
                                >
                                  Delete
                                </button>
                              </div>
                            ) : (
                              <span className="ts-muted">
                                Awaiting schedule record
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    }
                  )}
                </tbody>
              </table>
            </div>

            <div className="ts-modal-footer">
              <button
                className="ts-btn-ghost"
                onClick={() => setSelectedBatch(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VIEW READINGS MODAL */}

      {selectedReadingDay && (
        <div
          className="ts-modal-overlay"
          onClick={() => setSelectedReadingDay(null)}
        >
          <div
            className="ts-modal ts-modal-large"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ts-modal-header">
              <div>
                <h2>Sensor Readings</h2>

                <p className="ts-modal-text">
                  {selectedBatch?.batch_code} – Day{" "}
                  {selectedReadingDay.turning_number}
                </p>

                <p className="ts-modal-text">
                  Variety:{" "}
                  {selectedBatch
                    ? normalizeVariety(selectedBatch.variety)
                    : "—"}
                </p>
              </div>

              <button
                className="ts-close"
                onClick={() => setSelectedReadingDay(null)}
              >
                ×
              </button>
            </div>

            <p className="ts-reading-period">
              24-hour interval ending at{" "}
              {formatDateTime(selectedReadingDay.scheduled_at)}
            </p>

            {readingsLoading ? (
              <div className="ts-empty">
                Loading sensor readings...
              </div>
            ) : readingsError ? (
              <div className="ts-error">{readingsError}</div>
            ) : readings.length === 0 ? (
              <div className="ts-empty">
                No sensor readings found for this batch and interval.
              </div>
            ) : (
              <div className="ts-table-wrap">
                <table className="ts-table">
                  <thead>
                    <tr>
                      <th>Recorded Time</th>
                      <th>Bean Temperature</th>
                      <th>Humidity</th>
                      <th>pH Level</th>
                    </tr>
                  </thead>

                  <tbody>
                    {readings.map((reading, index) => (
                      <tr key={`${reading.recorded_at}-${index}`}>
                        <td>{formatDateTime(reading.recorded_at)}</td>

                        <td>
                          {reading.temperature == null
                            ? "—"
                            : `${reading.temperature} °C`}
                        </td>

                        <td>
                          {reading.humidity == null
                            ? "—"
                            : `${reading.humidity} %`}
                        </td>

                        <td>
                          {reading.ph == null
                            ? "Not calibrated"
                            : reading.ph}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="ts-modal-footer">
              <button
                className="ts-btn-ghost"
                onClick={() => setSelectedReadingDay(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MARK COMPLETED CONFIRMATION */}

      {doneTarget && (
        <div
          className="ts-modal-overlay"
          onClick={() => !saving && setDoneTarget(null)}
        >
          <div
            className="ts-modal ts-modal-sm"
            onClick={(e) => e.stopPropagation()}
          >
            <h2>Mark Turning Completed?</h2>

            <p className="ts-modal-text">
              Confirm that Day {doneTarget.turning_number} has physically
              been completed?
            </p>

            <p className="ts-modal-text">
              The system will save the actual completion date and time.
            </p>

            <div className="ts-modal-actions">
              <button
                className="ts-btn-ghost"
                onClick={() => setDoneTarget(null)}
                disabled={saving}
              >
                Cancel
              </button>

              <button
                className="ts-btn-primary"
                onClick={confirmDone}
                disabled={saving}
              >
                {saving ? "Saving..." : "Confirm"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE CONFIRMATION */}

      {deleteTarget && (
        <div
          className="ts-modal-overlay"
          onClick={() => !saving && setDeleteTarget(null)}
        >
          <div
            className="ts-modal ts-modal-sm"
            onClick={(e) => e.stopPropagation()}
          >
            <h2>Delete Turning Schedule?</h2>

            <p className="ts-modal-text">
              Are you sure you want to delete Day{" "}
              {deleteTarget.turning_number}?
            </p>

            <p className="ts-modal-text">
              Only this turning schedule record will be deleted. The batch
              and its sensor readings will remain untouched.
            </p>

            <div className="ts-modal-actions">
              <button
                className="ts-btn-ghost"
                onClick={() => setDeleteTarget(null)}
                disabled={saving}
              >
                Cancel
              </button>

              <button
                className="ts-btn-primary ts-btn-danger-solid"
                onClick={confirmDelete}
                disabled={saving}
              >
                {saving ? "Deleting..." : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STYLES */}

      <style jsx>{`
        .page-header {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 16px;
          margin-bottom: 20px;
        }

        .ts-header-note {
          color: #71816d;
          font-size: 12px;
          margin: 8px 0 0;
          line-height: 1.6;
        }

        .ts-toolbar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 16px;
          margin-bottom: 16px;
          flex-wrap: wrap;
        }

        .ts-tabs {
          display: flex;
          gap: 5px;
          background: #f8f9fc;
          padding: 4px;
          border-radius: 10px;
          flex-wrap: wrap;
        }

        .ts-tab {
          border: none;
          background: transparent;
          padding: 7px 12px;
          border-radius: 8px;
          font-size: 13px;
          font-weight: 600;
          color: #6b7280;
          cursor: pointer;
        }

        .ts-tab-active {
          background: white;
          color: #315b3c;
          box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
        }

        .ts-search {
          width: 260px;
          max-width: 100%;
          padding: 10px 14px;
          border-radius: 10px;
          border: 1px solid var(--color-border, #e5e7eb);
          font-size: 14px;
          outline: none;
        }

        .ts-error {
          background: #fef2f2;
          color: #b91c1c;
          border: 1px solid #fbd5d5;
          padding: 10px 14px;
          border-radius: 10px;
          font-size: 13px;
          margin-bottom: 16px;
        }

        .ts-success {
          background: #effaf1;
          color: #287344;
          border: 1px solid #d6eedb;
          padding: 10px 14px;
          border-radius: 10px;
          font-size: 13px;
          margin-bottom: 16px;
        }

        .ts-empty {
          padding: 40px 16px;
          text-align: center;
          color: var(--color-text-muted, #8b8fa3);
          font-size: 14px;
        }

        .ts-table-wrap {
          width: 100%;
          overflow-x: auto;
        }

        .ts-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 14px;
        }

        .ts-table th {
          text-align: left;
          padding: 12px 16px;
          color: var(--color-text-muted, #8b8fa3);
          font-weight: 600;
          font-size: 12px;
          text-transform: uppercase;
          letter-spacing: 0.03em;
          border-bottom: 1px solid var(--color-border, #e5e7eb);
          white-space: nowrap;
        }

        .ts-table td {
          padding: 14px 16px;
          border-bottom: 1px solid var(--color-border, #f0f1f5);
          white-space: nowrap;
          vertical-align: middle;
        }

        .ts-batch-code {
          font-weight: 700;
        }

        .ts-variety {
          display: inline-block;
          padding: 5px 10px;
          border-radius: 7px;
          background: #f0f7ed;
          color: #42633d;
          font-size: 12px;
          font-weight: 700;
        }

        .ts-row-actions {
          display: flex;
          gap: 8px;
          align-items: center;
          flex-wrap: wrap;
        }

        .ts-badge {
          display: inline-block;
          padding: 5px 11px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 600;
        }

        .ts-badge-green {
          background: #eafaf0;
          color: #15803d;
        }

        .ts-badge-amber {
          background: #fff8e6;
          color: #b45309;
        }

        .ts-badge-red {
          background: #fef2f2;
          color: #d92d20;
        }

        .ts-badge-blue {
          background: #eff6ff;
          color: #1d4ed8;
        }

        .ts-badge-gray {
          background: #f3f4f6;
          color: #6b7280;
        }

        .ts-btn-primary {
          background: #52764c;
          color: white;
          border: none;
          padding: 10px 16px;
          border-radius: 10px;
          font-weight: 600;
          font-size: 13px;
          cursor: pointer;
        }

        .ts-btn-primary:hover {
          background: #42633d;
        }

        .ts-btn-primary:disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }

        .ts-btn-ghost {
          background: transparent;
          border: 1px solid var(--color-border, #e5e7eb);
          padding: 7px 12px;
          border-radius: 8px;
          font-size: 13px;
          font-weight: 500;
          cursor: pointer;
          color: #374151;
        }

        .ts-btn-ghost:hover {
          background: #f8f9fc;
        }

        .ts-btn-ghost:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        .ts-btn-danger {
          color: #d92d20;
          border-color: #fbd5d5;
        }

        .ts-btn-danger:hover {
          background: #fef2f2;
        }

        .ts-btn-danger-solid {
          background: #d92d20;
          color: white;
          border-color: #d92d20;
        }

        .ts-btn-danger-solid:hover {
          background: #b91c1c;
        }

        .ts-btn-view {
          color: #52764c;
          border-color: #d7e6d2;
        }

        .ts-btn-view:hover {
          background: #f0f7ed;
        }

        .ts-modal-overlay {
          position: fixed;
          inset: 0;
          background: rgba(17, 17, 17, 0.45);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 50;
          padding: 16px;
        }

        .ts-modal {
          background: white;
          color: #1f2937;
          border-radius: 18px;
          padding: 28px;
          width: 100%;
          max-width: 460px;
          max-height: 90vh;
          overflow-y: auto;
          box-shadow: 0 20px 50px rgba(0, 0, 0, 0.15);
        }

        .ts-modal-large {
          max-width: 960px;
        }

        .ts-modal-sm {
          max-width: 400px;
        }

        .ts-modal h2 {
          margin: 0 0 12px;
          font-size: 20px;
        }

        .ts-modal-text {
          color: #6b7280;
          font-size: 13px;
          line-height: 1.5;
          margin: 6px 0;
        }

        .ts-modal-header {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 12px;
          margin-bottom: 20px;
        }

        .ts-close {
          border: none;
          background: #f3f4f6;
          border-radius: 8px;
          width: 32px;
          height: 32px;
          font-size: 22px;
          color: #6b7280;
          cursor: pointer;
        }

        .ts-modal-footer {
          display: flex;
          justify-content: flex-end;
          margin-top: 20px;
        }

        .ts-modal-actions {
          display: flex;
          justify-content: flex-end;
          gap: 10px;
          margin-top: 20px;
        }

        .ts-muted {
          color: #9ca3af;
          font-size: 12px;
        }

        .ts-reading-period {
          color: #6b7280;
          font-size: 13px;
          margin: 0 0 16px;
        }

        @media (max-width: 640px) {
          .page-header {
            flex-direction: column;
          }

          .ts-toolbar {
            flex-direction: column;
            align-items: stretch;
          }

          .ts-search {
            width: 100%;
          }

          .ts-modal {
            padding: 20px;
          }

          .ts-table th,
          .ts-table td {
            padding: 10px;
          }
        }
      `}</style>
    </div>
  );
}

/* ---------- Status Helpers ---------- */

// Due starts at scheduled_at.
// Overdue starts 24 hours after scheduled_at.
function getDateStatus(scheduledAt: string): TurningStatus {
  const scheduled = new Date(scheduledAt).getTime();

  if (Number.isNaN(scheduled)) {
    return "upcoming";
  }

  const now = Date.now();

  if (now < scheduled) return "upcoming";
  if (now < scheduled + HOURS_24) return "due";

  return "overdue";
}

function getTurningStatus(turning: Turning): TurningStatus {
  if (turning.status === "completed") return "completed";

  return getDateStatus(turning.scheduled_at);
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

function badgeClass(status: TurningStatus) {
  switch (status) {
    case "completed":
      return "ts-badge-green";
    case "due":
      return "ts-badge-blue";
    case "overdue":
      return "ts-badge-red";
    default:
      return "ts-badge-amber";
  }
}
