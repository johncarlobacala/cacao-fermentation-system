"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { SimpleLineChart } from "@/components/ui/SimpleLineChart";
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

/* =========================
   SETTINGS
========================= */

const PANEL_COUNT = 8;
const MAX_READINGS = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
const POLL_MS = 10_000; // backup refresh for readings
const BATCH_POLL_MS = 30_000; // backup refresh for batch list
const ONLINE_WINDOW_MS = 5 * 60 * 1000; // sensor online = reading within 5 min

function timeAgo(iso: string) {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);

  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;

  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;

  return `${Math.floor(hrs / 24)}d ago`;
}

/* =========================
   MAIN OVERVIEW PAGE
========================= */

export default function Page() {
  const supabase = useMemo(() => createClient(), []);

  const [batches, setBatches] = useState<BatchOption[]>([]);
  const [loading, setLoading] = useState(true);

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

      const list = data ?? [];

      setBatches(list);

      // Keep existing selections when possible.
      // Automatically fill empty panels with available batches.
      setSelections((previous) => {
        const validIds = new Set(list.map((batch) => batch.id));
        const next = [...previous];
        const used = new Set<string>();

        for (let i = 0; i < PANEL_COUNT; i++) {
          if (!next[i] || !validIds.has(next[i]) || used.has(next[i])) {
            next[i] = "";
          } else {
            used.add(next[i]);
          }
        }

        for (let i = 0; i < PANEL_COUNT; i++) {
          if (!next[i]) {
            const available = list.find((batch) => !used.has(batch.id));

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

    // Realtime: detect newly created, completed, or updated batches.
    const channel = supabase
      .channel("overview-batches-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "fermentation_batches" },
        () => {
          loadBatches();
        }
      )
      .subscribe((status, error) => {
        console.log("Overview batch realtime:", status);
        if (error) console.error("Batch realtime error:", error);
      });

    // Backup refresh in case realtime disconnects.
    const pollId = setInterval(() => loadBatches(), BATCH_POLL_MS);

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
    <div>
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ margin: 0, fontSize: 28, fontWeight: 700 }}>Overview</h1>

        <p
          style={{
            marginTop: 8,
            color: "var(--color-text-muted)",
            fontSize: 15,
          }}
        >
          Compare up to {PANEL_COUNT} batches side by side.
        </p>
      </div>

      {loading ? (
        <div
          className="card"
          style={{
            color: "var(--color-text-muted)",
            minHeight: 120,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          Loading batches...
        </div>
      ) : batches.length === 0 ? (
        <div
          className="card"
          style={{
            color: "var(--color-text-muted)",
            minHeight: 120,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          No ongoing batches to monitor.
        </div>
      ) : (
        <div
          className="overview-batch-grid"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
            gap: 16,
            alignItems: "stretch",
          }}
        >
          {selections.map((selectedId, index) => {
            const takenByOthers = selections.filter(
              (_, panelIndex) => panelIndex !== index
            );

            const availableOptions = batches.filter(
              (batch) =>
                !takenByOthers.includes(batch.id) || batch.id === selectedId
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
        @media (max-width: 1200px) {
          .overview-batch-grid {
            grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
          }
        }

        @media (max-width: 900px) {
          .overview-batch-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
          }
        }

        @media (max-width: 600px) {
          .overview-batch-grid {
            grid-template-columns: 1fr !important;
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

  // Re-render every 30s so "online/offline" and "x min ago" stay fresh.
  const [, setNow] = useState(Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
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

    // Newest 200 readings in the last 24h, shown oldest -> newest.
    async function loadReadings() {
      const { data, error } = await supabase
        .from("sensor_readings")
        .select("id, temperature, ph, humidity, recorded_at")
        .eq("batch_id", selectedBatch)
        .gte("recorded_at", new Date(Date.now() - DAY_MS).toISOString())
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

    // Realtime: append each new reading instantly (no refetch needed).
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

          setReadings((prev) => {
            const cutoff = Date.now() - DAY_MS;

            return [...prev.filter((r) => r.id !== row.id), row]
              .filter((r) => new Date(r.recorded_at).getTime() >= cutoff)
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
        console.log(`Sensor realtime [${selectedBatch}]:`, status);
        if (error) console.error("Sensor realtime error:", error);
      });

    // Backup refresh in case realtime disconnects or the tab was asleep.
    const pollId = setInterval(loadReadings, POLL_MS);

    const onVisible = () => {
      if (document.visibilityState === "visible") loadReadings();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      mounted = false;
      clearInterval(pollId);
      document.removeEventListener("visibilitychange", onVisible);
      supabase.removeChannel(channel);
    };
  }, [selectedBatch, supabase]);

  /* =========================
     TEMPERATURE CHART DATA
  ========================= */

  const tempPoints = readings
    .filter((reading) => reading.temperature !== null)
    .map((reading) => ({
      label: new Date(reading.recorded_at).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
      value: Number(reading.temperature),
    }));

  /* =========================
     LATEST VALUES
     Uses the newest NON-NULL value for each sensor type.
  ========================= */

  const latestOf = (key: "temperature" | "ph" | "humidity") =>
    [...readings].reverse().find((r) => r[key] != null)?.[key] ?? null;

  const t = latestOf("temperature");
  const p = latestOf("ph");
  const h = latestOf("humidity");

  const latestTemp = t != null ? `${Number(t).toFixed(1)}°C` : "—";
  const latestPh = p != null ? Number(p).toFixed(2) : "—";
  const latestHumidity = h != null ? `${Number(h).toFixed(1)}%` : "—";

  const lastReading =
    readings.length > 0 ? readings[readings.length - 1] : null;

  const online = lastReading
    ? Date.now() - new Date(lastReading.recorded_at).getTime() <=
      ONLINE_WINDOW_MS
    : false;

  /* =========================
     UI
  ========================= */

  return (
    <div
      className="card"
      style={{
        minHeight: 270,
        height: 270,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      <select
        className="text-input"
        value={selectedBatch}
        onChange={(event) => onChange(event.target.value)}
        style={{
          marginBottom: 8,
          width: "100%",
          textAlign: "center",
          textAlignLast: "center",
          flexShrink: 0,
          cursor: "pointer",
        }}
      >
        <option value="">None</option>

        {availableOptions.map((batch) => (
          <option key={batch.id} value={batch.id}>
            {batch.batch_code}
          </option>
        ))}
      </select>

      {!selectedBatch ? (
        <div
          style={{
            color: "var(--color-text-muted)",
            fontSize: 13.5,
            flex: 1,
          }}
        >
          No batch selected.
        </div>
      ) : loading ? (
        <div
          style={{
            color: "var(--color-text-muted)",
            fontSize: 13.5,
            flex: 1,
          }}
        >
          Loading sensor readings...
        </div>
      ) : (
        <>
          {/* SENSOR STATUS */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              marginBottom: 8,
              fontSize: 12,
              color: "var(--color-text-muted)",
              flexShrink: 0,
            }}
          >
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: "50%",
                background: online ? "#22c55e" : "#94a3b8",
                display: "inline-block",
              }}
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
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              gap: 8,
              marginBottom: 10,
              fontSize: 13,
              flexShrink: 0,
            }}
          >
            <div>
              <div
                style={{ color: "var(--color-text-muted)", marginBottom: 3 }}
              >
                Temp
              </div>
              <div style={{ fontWeight: 600 }}>{latestTemp}</div>
            </div>

            <div>
              <div
                style={{ color: "var(--color-text-muted)", marginBottom: 3 }}
              >
                pH
              </div>
              <div style={{ fontWeight: 600 }}>{latestPh}</div>
            </div>

            <div>
              <div
                style={{ color: "var(--color-text-muted)", marginBottom: 3 }}
              >
                Humidity
              </div>
              <div style={{ fontWeight: 600 }}>{latestHumidity}</div>
            </div>
          </div>

          {/* TEMPERATURE CHART */}
          <div style={{ flexShrink: 0, height: 70 }}>
            {tempPoints.length > 0 ? (
              <SimpleLineChart
                points={tempPoints}
                height={70}
                color="#e0973b"
              />
            ) : (
              <div
                style={{
                  fontSize: 12,
                  color: "var(--color-text-muted)",
                  paddingTop: 20,
                  textAlign: "center",
                }}
              >
                No temperature readings yet.
              </div>
            )}
          </div>

          {/* VIEW FULL DETAIL */}
          <div
            style={{
              display: "flex",
              justifyContent: "center",
              marginTop: 12,
              flexShrink: 0,
            }}
          >
            <Link
              href={`/admin/monitoring/temperature?batch=${selectedBatch}`}
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                padding: "8px 16px",
                borderRadius: 8,
                background: "rgba(109, 40, 217, 0.08)",
                color: "var(--color-primary, #6d28d9)",
                fontSize: 13,
                fontWeight: 500,
                textDecoration: "none",
                transition: "all 0.2s ease",
              }}
            >
              View full detail
              <span style={{ fontSize: 14 }}>→</span>
            </Link>
          </div>
        </>
      )}
    </div>
  );
}