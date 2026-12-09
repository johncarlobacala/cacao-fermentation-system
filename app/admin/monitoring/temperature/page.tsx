
"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { StatCard } from "@/components/ui/StatCard";
import { SimpleLineChart } from "@/components/ui/SimpleLineChart";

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

function TemperatureContent() {
  const supabase = useMemo(() => createClient(), []);
  const searchParams = useSearchParams();
  const batchFromUrl = searchParams.get("batch");

  const [batches, setBatches] = useState<BatchOption[]>([]);
  const [selectedBatch, setSelectedBatch] = useState("");
  const [readings, setReadings] = useState<Reading[]>([]);
  const [historyReadings, setHistoryReadings] = useState<Reading[]>([]);
  const [heatingStatus, setHeatingStatus] = useState("OFF");

  const [loading, setLoading] = useState(true);
  const [loadingReadings, setLoadingReadings] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Load ALL batches, including ongoing and completed batches.
  useEffect(() => {
    let cancelled = false;

    async function loadBatches() {
      setLoading(true);
      setErrorMsg(null);

      const { data, error } = await supabase
        .from("fermentation_batches")
        .select("id, batch_code, status")
        .order("batch_code", { ascending: true });

      if (cancelled) return;

      if (error) {
        setErrorMsg(error.message);
        setBatches([]);
        setSelectedBatch("");
      } else {
        const batchList = data ?? [];
        setBatches(batchList);

        if (batchList.length > 0) {
          const urlBatch = batchList.find(
            (batch) => batch.id === batchFromUrl
          );

          const savedBatchId = localStorage.getItem("selectedBatch");

          const savedBatch = batchList.find(
            (batch) => batch.id === savedBatchId
          );

          const initialBatch =
            urlBatch ?? savedBatch ?? batchList[0];

          setSelectedBatch(initialBatch.id);
          localStorage.setItem("selectedBatch", initialBatch.id);
        } else {
          setSelectedBatch("");
          setReadings([]);
          setHistoryReadings([]);
          setHeatingStatus("OFF");
        }
      }

      setLoading(false);
    }

    loadBatches();

    return () => {
      cancelled = true;
    };
  }, [supabase, batchFromUrl]);

  // Load selected batch's readings and history.
  useEffect(() => {
    if (!selectedBatch) {
      setReadings([]);
      setHistoryReadings([]);
      setHeatingStatus("OFF");
      setLoadingReadings(false);
      return;
    }

    let cancelled = false;

    async function loadReadings() {
      setLoadingReadings(true);
      setErrorMsg(null);

      // Clear previous batch data while the new batch is loading.
      setReadings([]);
      setHistoryReadings([]);
      setHeatingStatus("OFF");

      const last24Hours = new Date(
        Date.now() - 24 * 60 * 60 * 1000
      ).toISOString();

      // Fetch chart readings from the last 24 hours.
      const { data: chartData, error: chartError } = await supabase
        .from("sensor_readings")
        .select("id, temperature, ph, humidity, recorded_at")
        .eq("batch_id", selectedBatch)
        .gte("recorded_at", last24Hours)
        .order("recorded_at", { ascending: true })
        .limit(200);

      if (cancelled) return;

      if (chartError) {
        setErrorMsg(chartError.message);
        setLoadingReadings(false);
        return;
      }

      setReadings(chartData ?? []);

      // Fetch historical readings for the selected batch.
      // This is separate from the 24-hour chart query.
      const { data: historyData, error: historyError } = await supabase
        .from("sensor_readings")
        .select("id, temperature, ph, humidity, recorded_at")
        .eq("batch_id", selectedBatch)
        .order("recorded_at", { ascending: false })
        .limit(1000);

      if (cancelled) return;

      if (historyError) {
        setErrorMsg(historyError.message);
        setHistoryReadings([]);
      } else {
        setHistoryReadings(historyData ?? []);
      }

      // Get the latest heating status for this batch.
      const { data: actuatorData, error: actuatorError } =
        await supabase
          .from("actuator_logs")
          .select("action")
          .eq("batch_id", selectedBatch)
          .order("activated_at", { ascending: false })
          .limit(1);

      if (cancelled) return;

      if (actuatorError) {
        console.error(
          "Actuator log error:",
          actuatorError.message
        );
      }

      if (actuatorData && actuatorData.length > 0) {
        setHeatingStatus(actuatorData[0].action);
      } else {
        setHeatingStatus("OFF");
      }

      setLoadingReadings(false);
    }

    loadReadings();

    return () => {
      cancelled = true;
    };
  }, [selectedBatch, supabase]);

  // Realtime: Listen only to the currently selected batch.
  useEffect(() => {
    if (!selectedBatch) return;

    const activeBatch = selectedBatch;

    const channel = supabase
      .channel(`sensor-readings-${activeBatch}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "sensor_readings",
          filter: `batch_id=eq.${activeBatch}`,
        },
        (payload) => {
          const newReading = payload.new as Reading;

          // Update the chart readings.
          setReadings((previous) => {
            const exists = previous.some(
              (reading) => reading.id === newReading.id
            );

            if (exists) return previous;

            const updated = [...previous, newReading].sort(
              (a, b) =>
                new Date(a.recorded_at).getTime() -
                new Date(b.recorded_at).getTime()
            );

            const last24Hours = Date.now() - 24 * 60 * 60 * 1000;

            return updated
              .filter(
                (reading) =>
                  new Date(reading.recorded_at).getTime() >=
                  last24Hours
              )
              .slice(-200);
          });

          // Update the history of the selected batch.
          setHistoryReadings((previous) => {
            const exists = previous.some(
              (reading) => reading.id === newReading.id
            );

            if (exists) return previous;

            return [newReading, ...previous]
              .sort(
                (a, b) =>
                  new Date(b.recorded_at).getTime() -
                  new Date(a.recorded_at).getTime()
              )
              .slice(0, 1000);
          });
        }
      )
      .subscribe((status, err) => {
        if (status === "SUBSCRIBED") {
          console.log(
            `Realtime connected for batch: ${activeBatch}`
          );
        }

        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.error(
            "Realtime subscription error:",
            status,
            err
          );
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [selectedBatch, supabase]);

  // Selected batch information.
  const selectedBatchInfo = batches.find(
    (batch) => batch.id === selectedBatch
  );

  // Temperature chart data.
  const tempChartPoints = readings
    .filter((reading) => reading.temperature !== null)
    .map((reading) => ({
      label: new Date(reading.recorded_at).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
      value: Number(reading.temperature),
    }));

  // pH chart data.
  const phChartPoints = readings
    .filter((reading) => reading.ph !== null)
    .map((reading) => ({
      label: new Date(reading.recorded_at).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
      value: Number(reading.ph),
    }));

  // Humidity chart data.
  const humidityChartPoints = readings
    .filter((reading) => reading.humidity !== null)
    .map((reading) => ({
      label: new Date(reading.recorded_at).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
      value: Number(reading.humidity),
    }));

  // Latest sensor reading for the selected batch.
  const latest = readings.length > 0
    ? readings[readings.length - 1]
    : null;

  const latestTemp =
    latest?.temperature != null
      ? `${Number(latest.temperature).toFixed(1)}°C`
      : "—";

  const latestPh =
    latest?.ph != null
      ? Number(latest.ph).toFixed(2)
      : "—";

  const latestHumidity =
    latest?.humidity != null
      ? `${Number(latest.humidity).toFixed(1)}%`
      : "—";

  return (
    <div>
      {/* Page Header */}
      <div className="page-header">
        <div>
          <h1>Sensor Readings</h1>

          <div className="page-subtitle">
            View live sensor readings and historical data
            per fermentation batch.
          </div>
        </div>
      </div>

      {/* Batch Selector */}
      <div className="card" style={{ marginBottom: 20 }}>
        <div className="temp-batch-select">
          <label className="temp-field-label">
            Select fermentation batch
          </label>

          {loading ? (
            <div style={{ color: "var(--color-text-muted)" }}>
              Loading batches...
            </div>
          ) : batches.length === 0 ? (
            <div style={{ color: "var(--color-text-muted)" }}>
              No fermentation batches available.
            </div>
          ) : (
            <select
              className="text-input"
              value={selectedBatch}
              onChange={(e) => {
                const value = e.target.value;

                setSelectedBatch(value);
                localStorage.setItem("selectedBatch", value);
              }}
              style={{ maxWidth: 360 }}
            >
              {batches.map((batch) => (
                <option key={batch.id} value={batch.id}>
                  {batch.batch_code} — {batch.status}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Error Message */}
      {errorMsg && (
        <div
          className="form-error"
          style={{ marginBottom: 16 }}
        >
          {errorMsg}
        </div>
      )}

      {selectedBatch && (
        <>
          {/* Selected Batch Information */}
          <div
            style={{
              marginBottom: 16,
              color: "var(--color-text-muted)",
              fontSize: 13,
            }}
          >
            Currently viewing:{" "}
            <strong>
              {selectedBatchInfo?.batch_code ?? "Selected batch"}
            </strong>
            {" "}({selectedBatchInfo?.status ?? "Unknown status"})
          </div>

          {/* Sensor Statistics */}
          <div
            className="stat-grid"
            style={{ marginBottom: 20 }}
          >
            <StatCard
              label="Current temperature"
              value={loadingReadings ? "..." : latestTemp}
              color="amber"
            />

            <StatCard
              label="Current pH"
              value={loadingReadings ? "..." : latestPh}
              color="blue"
            />

            <StatCard
              label="Current humidity"
              value={loadingReadings ? "..." : latestHumidity}
              color="green"
            />

            <StatCard
              label="Heating Element"
              value={
                loadingReadings
                  ? "..."
                  : heatingStatus === "ON"
                    ? "Active"
                    : "Inactive"
              }
              color={
                heatingStatus === "ON" ? "amber" : "green"
              }
            />
          </div>

          {/* Sensor Trend Graphs */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns:
                "repeat(auto-fit, minmax(320px, 1fr))",
              gap: 16,
              marginBottom: 20,
            }}
          >
            {/* Temperature Graph */}
            <div className="card">
              <h3 style={{ marginBottom: 16, fontSize: 15 }}>
                Temperature trend — last 24 hours
              </h3>

              {loadingReadings ? (
                <div style={{ color: "var(--color-text-muted)" }}>
                  Loading...
                </div>
              ) : tempChartPoints.length > 0 ? (
                <SimpleLineChart points={tempChartPoints} />
              ) : (
                <div
                  style={{
                    color: "var(--color-text-muted)",
                    fontSize: 13.5,
                  }}
                >
                  No temperature readings yet.
                </div>
              )}
            </div>

            {/* pH Graph */}
            <div className="card">
              <h3 style={{ marginBottom: 16, fontSize: 15 }}>
                pH trend — last 24 hours
              </h3>

              {loadingReadings ? (
                <div style={{ color: "var(--color-text-muted)" }}>
                  Loading...
                </div>
              ) : phChartPoints.length > 0 ? (
                <SimpleLineChart points={phChartPoints} />
              ) : (
                <div
                  style={{
                    color: "var(--color-text-muted)",
                    fontSize: 13.5,
                  }}
                >
                  No pH readings yet.
                </div>
              )}
            </div>

            {/* Humidity Graph */}
            <div className="card">
              <h3 style={{ marginBottom: 16, fontSize: 15 }}>
                Humidity trend — last 24 hours
              </h3>

              {loadingReadings ? (
                <div style={{ color: "var(--color-text-muted)" }}>
                  Loading...
                </div>
              ) : humidityChartPoints.length > 0 ? (
                <SimpleLineChart
                  points={humidityChartPoints}
                  minY={0}
                  maxY={100}
                  step={25}
                  color="#16A34A"
                />
              ) : (
                <div
                  style={{
                    color: "var(--color-text-muted)",
                    fontSize: 13.5,
                  }}
                >
                  No humidity readings yet.
                </div>
              )}
            </div>
          </div>

          {/* Reading History */}
          <div className="card">
            <h3 style={{ marginBottom: 16, fontSize: 15 }}>
              Reading History — {selectedBatchInfo?.batch_code}
            </h3>

            <div
              style={{
                color: "var(--color-text-muted)",
                fontSize: 12,
                marginBottom: 16,
              }}
            >
              Historical sensor readings for this batch.
            </div>

            {loadingReadings ? (
              <div style={{ color: "var(--color-text-muted)" }}>
                Loading reading history...
              </div>
            ) : historyReadings.length === 0 ? (
              <div style={{ color: "var(--color-text-muted)" }}>
                No readings recorded for this batch yet.
              </div>
            ) : (
              <div className="temp-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Temperature</th>
                      <th>pH</th>
                      <th>Humidity</th>
                    </tr>
                  </thead>

                  <tbody>
                    {historyReadings.map((reading) => (
                      <tr key={reading.id}>
                        <td data-label="Time">
                          {new Date(
                            reading.recorded_at
                          ).toLocaleString()}
                        </td>

                        <td data-label="Temperature">
                          {reading.temperature != null
                            ? `${Number(reading.temperature).toFixed(1)}°C`
                            : "—"}
                        </td>

                        <td data-label="pH">
                          {reading.ph != null
                            ? Number(reading.ph).toFixed(2)
                            : "—"}
                        </td>

                        <td data-label="Humidity">
                          {reading.humidity != null
                            ? `${Number(reading.humidity).toFixed(1)}%`
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {!loadingReadings && historyReadings.length === 1000 && (
              <div
                style={{
                  marginTop: 12,
                  fontSize: 12,
                  color: "var(--color-text-muted)",
                }}
              >
                Showing the latest 1,000 records for this batch.
              </div>
            )}
          </div>
        </>
      )}

      <style jsx>{`
        .temp-field-label {
          display: block;
          font-size: 13px;
          font-weight: 600;
          color: #374151;
          margin-bottom: 6px;
        }

        .temp-table-wrap {
          overflow-x: auto;
        }

        @media (max-width: 640px) {
          .page-header {
            flex-direction: column;
          }

          .data-table thead {
            display: none;
          }

          .data-table,
          .data-table tbody,
          .data-table tr,
          .data-table td {
            display: block;
            width: 100%;
          }

          .data-table tr {
            margin-bottom: 12px;
            border: 1px solid var(--color-border, #e5e7eb);
            border-radius: 12px;
            padding: 4px 0;
          }

          .data-table td {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 10px 16px;
            border-bottom: 1px solid var(--color-border, #f0f1f5);
            white-space: normal;
            text-align: right;
          }

          .data-table tr td:last-child {
            border-bottom: none;
          }

          .data-table td::before {
            content: attr(data-label);
            font-weight: 600;
            font-size: 11px;
            text-transform: uppercase;
            color: var(--color-text-muted, #8b8fa3);
            text-align: left;
            margin-right: 12px;
          }
        }
      `}</style>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <TemperatureContent />
    </Suspense>
  );
}
