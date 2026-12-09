
"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import Link from "next/link";

/* =========================
   TYPES
========================= */

type BatchOption = {
  id: string;
  batch_code: string;
  status: string;
};

type Reading = {
  id: string;
  temperature: number | null;
  ph: number | null;
  humidity: number | null;
  recorded_at: string;
};

type ChartPoint = {
  label: string;
  value: number;
};

/* =========================
   SETTINGS
========================= */

const PANEL_COUNT = 8;
const MAX_READINGS = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
const POLL_MS = 10_000;
const BATCH_POLL_MS = 30_000;
const ONLINE_WINDOW_MS = 5 * 60 * 1000;

/* =========================
   TIME FORMAT
========================= */

function timeAgo(iso: string) {
  const mins = Math.max(
    0,
    Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
  );

  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;

  const hrs = Math.floor(mins / 60);

  if (hrs < 24) return `${hrs} hr ago`;

  return `${Math.floor(hrs / 24)}d ago`;
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/* =========================
   TEMPERATURE CHART
   Cleaner chart and labels
========================= */

function TemperatureChart({
  points,
}: {
  points: ChartPoint[];
}) {
  const chartData = useMemo(() => {
    if (points.length === 0) return null;

    const values = points.map((p) => p.value);

    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;

    const padding = Math.max(range * 0.2, 1);

    const lower = min - padding;
    const upper = max + padding;

    const chartPoints = points.map((point, index) => {
      const x =
        points.length === 1
          ? 160
          : 8 + (index / (points.length - 1)) * 304;

      const y =
        70 -
        ((point.value - lower) / (upper - lower)) * 55;

      return {
        x,
        y,
        value: point.value,
      };
    });

    const line = chartPoints
      .map((p) => `${p.x},${p.y}`)
      .join(" ");

    const labelIndexes = [
      0,
      Math.floor((points.length - 1) / 2),
      points.length - 1,
    ];

    const labels = [...new Set(labelIndexes)].map((index) => ({
      x: chartPoints[index].x,
      label: points[index].label,
      anchor:
        index === 0
          ? "start"
          : index === points.length - 1
          ? "end"
          : "middle",
    }));

    return {
      line,
      chartPoints,
      labels,
    };
  }, [points]);

  if (!chartData) {
    return (
      <div className="empty-chart">
        No temperature readings yet.
      </div>
    );
  }

  return (
    <div className="temperature-chart">
      <svg
        viewBox="0 0 320 108"
        width="100%"
        height="108"
        preserveAspectRatio="none"
        role="img"
        aria-label="Temperature history chart"
      >
        {/* Horizontal grid lines */}
        {[15, 35, 55, 75].map((y) => (
          <line
            key={y}
            x1="8"
            y1={y}
            x2="312"
            y2={y}
            stroke="var(--color-border, #e5e7eb)"
            strokeWidth="1"
            strokeDasharray="3 4"
          />
        ))}

        {/* Temperature line */}
        <polyline
          points={chartData.line}
          fill="none"
          stroke="#E0973B"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Data points */}
        {chartData.chartPoints.map((point, index) => (
          <circle
            key={index}
            cx={point.x}
            cy={point.y}
            r="3"
            fill="#E0973B"
            stroke="white"
            strokeWidth="1.5"
          >
            <title>{`${point.value.toFixed(1)}°C`}</title>
          </circle>
        ))}

        {/* Only three readable timestamps */}
        {chartData.labels.map((item, index) => (
          <text
            key={index}
            x={item.x}
            y="100"
            textAnchor={item.anchor as "start" | "middle" | "end"}
            fontSize="10"
            fill="var(--color-text-muted, #92929e)"
          >
            {item.label}
          </text>
        ))}
      </svg>
    </div>
  );
}

/* =========================
   MAIN OVERVIEW PAGE
========================= */

export default function Page() {
  const supabase = useMemo(() => createClient(), []);

  const [batches, setBatches] = useState<BatchOption[]>([]);
  const [loading, setLoading] = useState(true);

  // Keep all 8 monitoring panels.
  const [selections, setSelections] = useState<string[]>(
    Array(PANEL_COUNT).fill("")
  );

  /* =========================
     LOAD ONGOING BATCHES
  ========================= */

  useEffect(() => {
    let mounted = true;

    async function loadBatches(initial = false) {
      if (initial) setLoading(true);

      const { data, error } = await supabase
        .from("fermentation_batches")
        .select("id, batch_code, status")
        .eq("status", "ongoing")
        .order("batch_code", { ascending: true });

      if (!mounted) return;

      if (error) {
        console.error("Error loading batches:", error);

        if (initial) setLoading(false);
        return;
      }

      const list = (data ?? []) as BatchOption[];

      setBatches(list);

      // Preserve existing selections.
      // Automatically assign available batches to empty panels.
      setSelections((previous) => {
        const validIds = new Set(list.map((batch) => batch.id));
        const next = [...previous];
        const used = new Set<string>();

        for (let i = 0; i < PANEL_COUNT; i++) {
          if (
            !next[i] ||
            !validIds.has(next[i]) ||
            used.has(next[i])
          ) {
            next[i] = "";
          } else {
            used.add(next[i]);
          }
        }

        for (let i = 0; i < PANEL_COUNT; i++) {
          if (!next[i]) {
            const available = list.find(
              (batch) => !used.has(batch.id)
            );

            if (available) {
              next[i] = available.id;
              used.add(available.id);
            }
          }
        }

        return next;
      });

      if (initial) setLoading(false);
    }

    loadBatches(true);

    // Supabase Realtime
    const channel = supabase
      .channel("overview-batches-realtime")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "fermentation_batches",
        },
        () => {
          loadBatches();
        }
      )
      .subscribe((status, error) => {
        console.log("Overview batch realtime:", status);

        if (error) {
          console.error("Batch realtime error:", error);
        }
      });

    // Backup refresh
    const pollId = setInterval(
      () => loadBatches(),
      BATCH_POLL_MS
    );

    return () => {
      mounted = false;
      clearInterval(pollId);
      supabase.removeChannel(channel);
    };
  }, [supabase]);

  /* =========================
     UPDATE PANEL SELECTION
  ========================= */

  function updateSelection(index: number, batchId: string) {
    setSelections((previous) => {
      const next = [...previous];
      next[index] = batchId;
      return next;
    });
  }

  /* =========================
     PAGE UI
  ========================= */

  return (
    <div className="overview-page">
      <div className="page-header">
        <div>
          <h1>Overview</h1>

          <p>
            Compare up to {PANEL_COUNT} batches side by side.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="card overview-message">
          Loading batches...
        </div>
      ) : batches.length === 0 ? (
        <div className="card overview-message">
          No ongoing batches to monitor.
        </div>
      ) : (
        <div className="overview-batch-grid">
          {selections.map((selectedId, index) => {
            const takenByOthers = selections.filter(
              (_, panelIndex) => panelIndex !== index
            );

            const availableOptions = batches.filter(
              (batch) =>
                !takenByOthers.includes(batch.id) ||
                batch.id === selectedId
            );

            return (
              <BatchPanel
                key={index}
                availableOptions={availableOptions}
                selectedBatch={selectedId}
                onChange={(id) => updateSelection(index, id)}
                supabase={supabase}
              />
            );
          })}
        </div>
      )}

      <style jsx>{`
        .overview-page {
          width: 100%;
          min-width: 0;
        }

        .page-header {
          margin-bottom: 22px;
        }

        .page-header h1 {
          margin: 0;
          font-size: 28px;
          font-weight: 700;
        }

        .page-header p {
          margin-top: 8px;
          color: var(--color-text-muted);
          font-size: 15px;
        }

        .overview-message {
          min-height: 130px;
          display: flex;
          align-items: center;
          justify-content: center;
          color: var(--color-text-muted);
        }

        .overview-batch-grid {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 18px;
          align-items: stretch;
        }

        @media (max-width: 1200px) {
          .overview-batch-grid {
            grid-template-columns: repeat(3, minmax(0, 1fr));
          }
        }

        @media (max-width: 900px) {
          .overview-batch-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }

        @media (max-width: 600px) {
          .overview-batch-grid {
            grid-template-columns: 1fr;
          }
        }
      `}</style>
    </div>
  );
}

/* =========================
   BATCH PANEL
========================= */

function BatchPanel({
  availableOptions,
  selectedBatch,
  onChange,
  supabase,
}: {
  availableOptions: BatchOption[];
  selectedBatch: string;
  onChange: (id: string) => void;
  supabase: ReturnType<typeof createClient>;
}) {
  const [readings, setReadings] = useState<Reading[]>([]);
  const [loading, setLoading] = useState(true);

  // Refresh online/offline display.
  const [, setNow] = useState(Date.now());

  useEffect(() => {
    const id = setInterval(() => {
      setNow(Date.now());
    }, 30_000);

    return () => clearInterval(id);
  }, []);

  /* =========================
     LOAD + REALTIME + POLLING
  ========================= */

  useEffect(() => {
    let mounted = true;

    if (!selectedBatch) {
      setReadings([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setReadings([]);

    async function loadReadings() {
      const { data, error } = await supabase
        .from("sensor_readings")
        .select(
          "id, temperature, ph, humidity, recorded_at"
        )
        .eq("batch_id", selectedBatch)
        .gte(
          "recorded_at",
          new Date(Date.now() - DAY_MS).toISOString()
        )
        .order("recorded_at", { ascending: false })
        .limit(MAX_READINGS);

      if (!mounted) return;

      if (error) {
        console.error(
          `Error loading readings for batch ${selectedBatch}:`,
          error
        );

        setLoading(false);
        return;
      }

      setReadings(((data as Reading[]) ?? []).reverse());
      setLoading(false);
    }

    loadReadings();

    // Realtime sensor readings
    const channel = supabase
      .channel(`sensor-readings-${selectedBatch}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "sensor_readings",
          filter: `batch_id=eq.${selectedBatch}`,
        },
        (payload) => {
          const row = payload.new as Reading;

          setReadings((previous) => {
            const cutoff = Date.now() - DAY_MS;

            return [
              ...previous.filter((r) => r.id !== row.id),
              row,
            ]
              .filter(
                (r) =>
                  new Date(r.recorded_at).getTime() >= cutoff
              )
              .sort(
                (a, b) =>
                  new Date(a.recorded_at).getTime() -
                  new Date(b.recorded_at).getTime()
              )
              .slice(-MAX_READINGS);
          });
        }
      )
      .subscribe((status, error) => {
        console.log(
          `Sensor realtime [${selectedBatch}]:`,
          status
        );

        if (error) {
          console.error("Sensor realtime error:", error);
        }
      });

    // Backup refresh
    const pollId = setInterval(
      loadReadings,
      POLL_MS
    );

    // Refresh when tab becomes visible
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        loadReadings();
      }
    };

    document.addEventListener(
      "visibilitychange",
      onVisible
    );

    return () => {
      mounted = false;
      clearInterval(pollId);

      document.removeEventListener(
        "visibilitychange",
        onVisible
      );

      supabase.removeChannel(channel);
    };
  }, [selectedBatch, supabase]);

  /* =========================
     TEMPERATURE CHART DATA
  ========================= */

  const tempPoints = useMemo(
    () =>
      readings
        .filter((reading) => reading.temperature !== null)
        .map((reading) => ({
          label: formatTime(reading.recorded_at),
          value: Number(reading.temperature),
        })),
    [readings]
  );

  /* =========================
     LATEST SENSOR VALUES
  ========================= */

  const latestOf = (
    key: "temperature" | "ph" | "humidity"
  ) =>
    [...readings]
      .reverse()
      .find((reading) => reading[key] != null)?.[key] ??
    null;

  const t = latestOf("temperature");
  const p = latestOf("ph");
  const h = latestOf("humidity");

  const latestTemp =
    t !== null ? `${Number(t).toFixed(1)}°C` : "—";

  const latestPh =
    p !== null ? Number(p).toFixed(2) : "—";

  const latestHumidity =
    h !== null ? `${Number(h).toFixed(1)}%` : "—";

  const lastReading =
    readings.length > 0
      ? readings[readings.length - 1]
      : null;

  const online = lastReading
    ? Date.now() -
        new Date(lastReading.recorded_at).getTime() <=
      ONLINE_WINDOW_MS
    : false;

  /* =========================
     PANEL UI
  ========================= */

  return (
    <div className="card batch-panel">
      {/* BATCH SELECTOR */}

      <select
        className="text-input batch-selector"
        value={selectedBatch}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">None</option>

        {availableOptions.map((batch) => (
          <option key={batch.id} value={batch.id}>
            {batch.batch_code}
          </option>
        ))}
      </select>

      {!selectedBatch ? (
        <div className="empty-panel">
          <div className="empty-icon">＋</div>
          <div>No batch selected.</div>
          <span>Select a batch to monitor.</span>
        </div>
      ) : loading ? (
        <div className="panel-loading">
          Loading sensor readings...
        </div>
      ) : (
        <>
          {/* SENSOR STATUS */}

          <div className="sensor-status">
            <span
              className={`status-dot ${
                online ? "online" : "offline"
              }`}
            />

            <span>
              {lastReading
                ? `${online ? "Live" : "Offline"} · ${timeAgo(
                    lastReading.recorded_at
                  )}`
                : "No readings yet"}
            </span>
          </div>

          {/* SENSOR VALUES */}

          <div className="sensor-values">
            <div className="sensor-item">
              <span>Temperature</span>
              <strong>{latestTemp}</strong>
            </div>

            <div className="sensor-item">
              <span>pH</span>
              <strong>{latestPh}</strong>
            </div>

            <div className="sensor-item">
              <span>Humidity</span>
              <strong>{latestHumidity}</strong>
            </div>
          </div>

          {/* CHART HEADER */}

          <div className="chart-header">
            <span>Temperature History</span>
            <span>Last 24 hours</span>
          </div>

          {/* TEMPERATURE CHART */}

          <div className="chart-container">
            {tempPoints.length > 0 ? (
              <TemperatureChart points={tempPoints} />
            ) : (
              <div className="empty-chart">
                No temperature readings yet.
              </div>
            )}
          </div>

          {/* LAST READING */}

          {lastReading && (
            <div className="last-reading">
              Last updated:{" "}
              {formatTime(lastReading.recorded_at)}
            </div>
          )}

          {/* VIEW FULL DETAIL */}

          <div className="panel-footer">
            <Link
              href={`/admin/monitoring/temperature?batch=${selectedBatch}`}
              className="detail-link"
            >
              View full detail
              <span>→</span>
            </Link>
          </div>
        </>
      )}

      <style jsx>{`
        .batch-panel {
          box-sizing: border-box;
          width: 100%;
          min-width: 0;

          /* FIX: Flexible height instead of fixed 270px */
          min-height: 350px;
          height: auto;

          display: flex;
          flex-direction: column;

          overflow: visible;
          padding: 20px 18px;
        }

        .batch-selector {
          width: 100%;
          min-width: 0;
          height: 48px;
          margin-bottom: 14px;

          text-align: center;
          text-align-last: center;

          cursor: pointer;
          flex-shrink: 0;
        }

        .sensor-status {
          display: flex;
          justify-content: center;
          align-items: center;
          gap: 7px;

          margin-bottom: 18px;

          color: var(--color-text-muted);
          font-size: 13px;
          flex-shrink: 0;
        }

        .status-dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          display: inline-block;
          flex-shrink: 0;
        }

        .status-dot.online {
          background: #22c55e;
        }

        .status-dot.offline {
          background: #94a3b8;
        }

        .sensor-values {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 10px;

          margin-bottom: 20px;
          flex-shrink: 0;
        }

        .sensor-item {
          display: flex;
          flex-direction: column;
          gap: 7px;
          min-width: 0;
        }

        .sensor-item span {
          color: var(--color-text-muted);
          font-size: 12px;
          white-space: nowrap;
        }

        .sensor-item strong {
          font-size: 15px;
          font-weight: 650;
          color: var(--color-text);
          white-space: nowrap;
        }

        .chart-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 8px;

          margin-bottom: 5px;

          font-size: 11px;
          color: var(--color-text-muted);
        }

        .chart-container {
          width: 100%;
          min-width: 0;
          margin-top: 2px;
          flex-shrink: 0;
        }

        .temperature-chart {
          width: 100%;
          height: 108px;
          overflow: hidden;
        }

        .empty-chart {
          min-height: 108px;
          display: flex;
          align-items: center;
          justify-content: center;

          color: var(--color-text-muted);
          font-size: 12px;
          text-align: center;
        }

        .last-reading {
          margin-top: 7px;
          color: var(--color-text-muted);
          font-size: 11px;
        }

        .panel-footer {
          display: flex;
          justify-content: center;
          align-items: center;

          margin-top: auto;
          padding-top: 18px;
        }

        .detail-link {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 9px;

          padding: 10px 17px;
          border-radius: 9px;

          background: rgba(109, 40, 217, 0.08);
          color: var(--color-primary, #6d28d9);

          font-size: 13px;
          font-weight: 600;
          text-decoration: none;

          transition: background 0.2s ease;
        }

        .detail-link:hover {
          background: rgba(109, 40, 217, 0.15);
        }

        .detail-link span {
          font-size: 16px;
        }

        .empty-panel {
          flex: 1;
          min-height: 245px;

          display: flex;
          flex-direction: column;
          justify-content: center;
          align-items: center;
          gap: 9px;

          color: var(--color-text-muted);
          font-size: 13px;
          text-align: center;
        }

        .empty-panel span {
          font-size: 11px;
          opacity: 0.75;
        }

        .empty-icon {
          width: 38px;
          height: 38px;
          display: flex;
          align-items: center;
          justify-content: center;

          border-radius: 50%;
          background: rgba(109, 40, 217, 0.08);
          color: var(--color-primary, #6d28d9);
          font-size: 22px;
        }

        .panel-loading {
          flex: 1;
          min-height: 245px;

          display: flex;
          justify-content: center;
          align-items: center;

          color: var(--color-text-muted);
          font-size: 13px;
        }

        @media (max-width: 600px) {
          .batch-panel {
            min-height: 340px;
          }
        }
      `}</style>
    </div>
  );
}
