"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { TurningCountdown } from "@/components/farmer/TurningCountdown";

/* ============================================================
   TYPES
============================================================ */

type Batch = {
  id: string;
  batch_code: string;
  farm_id: string;
  variety: string;
  method: string;
  size_kg: number;
  start_date: string;
  status: string;
  completed_at: string | null;
};

type Reading = {
  temperature: number | null;
  ph: number | null;
  humidity: number | null;
  recorded_at: string;
};

type Turning = {
  id: string;
  batch_id: string;
  turning_number: number;
  scheduled_at: string;
  status: string;
};

type Alert = {
  id: string;
  batch_id: string;
  alert_type: string;
  status: string;
  temperature_value: number | null;
  ph_value: number | null;
  humidity_value: number | null;
  created_at: string;
};

type ActivityLog = {
  id: string;
  action: string;
  details: Record<string, unknown> | null;
  created_at: string;
};

type SensorRow = {
  id: string;
  sensor_code: string;
  status: string;
};

/* ============================================================
   SETTINGS
============================================================ */

const POLL_MS = 10_000;
const SENSOR_ONLINE_WINDOW_MS = 5 * 60 * 1000;

const TEMP_TARGET_MIN = 40;
const TEMP_TARGET_MAX = 45;

/*
 * Variety-based fermentation duration.
 * These are the configured durations in this system.
 */
const VARIETY_DURATIONS: Record<string, number> = {
  forastero: 7,
  trinitario: 6,
  criollo: 3,
};

function getFermentationDuration(
  variety: string | null | undefined
): number {
  const normalized = (variety ?? "").trim().toLowerCase();

  return VARIETY_DURATIONS[normalized] ?? 7;
}

/* ============================================================
   HELPERS
============================================================ */

function fermentationDay(startDate: string, totalDays: number) {
  const start = new Date(startDate).getTime();

  if (Number.isNaN(start)) return 1;

  const diffDays = Math.floor(
    (Date.now() - start) / (1000 * 60 * 60 * 24)
  );

  return Math.min(totalDays, Math.max(1, diffDays + 1));
}

function timeAgo(iso: string) {
  const diffMs = Math.max(0, Date.now() - new Date(iso).getTime());
  const mins = Math.floor(diffMs / 60000);

  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;

  const hrs = Math.floor(mins / 60);

  if (hrs < 24) return `${hrs} hr ago`;

  return `${Math.floor(hrs / 24)} days ago`;
}

function alertColor(alertType: string) {
  const type = alertType.toLowerCase();

  if (type.includes("normal") || type.includes("resolved")) {
    return { dot: "#22a06b", badge: "badge-success" };
  }

  if (type.includes("high") || type.includes("critical")) {
    return { dot: "#dc4545", badge: "badge-danger" };
  }

  if (type.includes("low") || type.includes("warning")) {
    return { dot: "#e49a32", badge: "badge-warning" };
  }

  return { dot: "#94a3b8", badge: "badge-info" };
}

function formatAlertType(alertType: string) {
  return alertType
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function formatAction(action: string) {
  return action
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function fmtTemp(value: number) {
  return `${Number(value).toFixed(1)}°C`;
}

function fmtPh(value: number) {
  return Number(value).toFixed(2);
}

function fmtHum(value: number) {
  return `${Number(value).toFixed(1)}%`;
}

function formatDate(date: string) {
  return new Date(date).toLocaleDateString("en-PH", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function getHeaterLabel(action: string | null) {
  if (!action) return "No data";

  const normalized = action.toLowerCase();

  if (
    normalized === "on" ||
    normalized.includes("heater_on") ||
    normalized.includes("turning_on")
  ) {
    return "ON";
  }

  if (
    normalized === "off" ||
    normalized.includes("heater_off") ||
    normalized.includes("turning_off")
  ) {
    return "OFF";
  }

  return action;
}

function mergeReading(
  previous: Reading | null,
  incoming: Reading
): Reading {
  return {
    temperature:
      incoming.temperature ?? previous?.temperature ?? null,
    ph: incoming.ph ?? previous?.ph ?? null,
    humidity:
      incoming.humidity ?? previous?.humidity ?? null,
    recorded_at: incoming.recorded_at,
  };
}

/* ============================================================
   COMPONENT
============================================================ */

export default function FarmerDashboardPage() {
  const supabase = useMemo(() => createClient(), []);

  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);

  const [farmerName, setFarmerName] = useState("");
  const [farmName, setFarmName] = useState<string | null>(null);

  const [batches, setBatches] = useState<Batch[]>([]);

  const [batchReadings, setBatchReadings] = useState<
    Record<string, Reading | null>
  >({});

  const [batchHeaterState, setBatchHeaterState] = useState<
    Record<string, string | null>
  >({});

  const [nextTurning, setNextTurning] = useState<Turning | null>(null);
  const [todaysTurnings, setTodaysTurnings] = useState<Turning[]>([]);

  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [activity, setActivity] = useState<ActivityLog[]>([]);
  const [sensor, setSensor] = useState<SensorRow | null>(null);

  const [phRange, setPhRange] = useState<{
    min: number | null;
    max: number | null;
  }>({ min: null, max: null });

  const [now, setNow] = useState(Date.now());

  const mainBatch = batches[0] ?? null;
  const batchKey = batches.map((batch) => batch.id).join(",");

  /* Variety-based progress values */
  const mainBatchDuration = mainBatch
    ? getFermentationDuration(mainBatch.variety)
    : 7;

  const mainBatchDay = mainBatch
    ? fermentationDay(mainBatch.start_date, mainBatchDuration)
    : 1;

  /* ============================================================
     FETCH LATEST SENSOR READING
  ============================================================ */

  const fetchLatestReading = useCallback(
    async (batchId: string): Promise<Reading | null> => {
      const { data, error } = await supabase
        .from("sensor_readings")
        .select("temperature, ph, humidity, recorded_at")
        .eq("batch_id", batchId)
        .order("recorded_at", { ascending: false })
        .limit(30);

      if (error) {
        console.error("Latest reading error:", error);
        return null;
      }

      if (!data || data.length === 0) return null;

      const rows = data as Reading[];

      return {
        temperature:
          rows.find((row) => row.temperature != null)?.temperature ?? null,
        ph: rows.find((row) => row.ph != null)?.ph ?? null,
        humidity:
          rows.find((row) => row.humidity != null)?.humidity ?? null,
        recorded_at: rows[0].recorded_at,
      };
    },
    [supabase]
  );

  /* ============================================================
     FETCH HEATER STATUS
  ============================================================ */

  const fetchLatestHeater = useCallback(
    async (batchId: string): Promise<string | null> => {
      const { data, error } = await supabase
        .from("actuator_logs")
        .select("action")
        .eq("batch_id", batchId)
        .order("activated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) {
        console.error("Heater status error:", error);
        return null;
      }

      return data?.action ?? null;
    },
    [supabase]
  );

  /* ============================================================
     REFRESH READINGS FOR ALL ACTIVE BATCHES
  ============================================================ */

  const refreshLive = useCallback(
    async (batchList: Batch[]) => {
      if (batchList.length === 0) {
        setBatchReadings({});
        setBatchHeaterState({});
        return;
      }

      const readingEntries: Record<string, Reading | null> = {};
      const heaterEntries: Record<string, string | null> = {};

      await Promise.all(
        batchList.map(async (batch) => {
          const [reading, heater] = await Promise.all([
            fetchLatestReading(batch.id),
            fetchLatestHeater(batch.id),
          ]);

          readingEntries[batch.id] = reading;
          heaterEntries[batch.id] = heater;
        })
      );

      setBatchReadings(readingEntries);
      setBatchHeaterState(heaterEntries);
    },
    [fetchLatestReading, fetchLatestHeater]
  );

  /* ============================================================
     FETCH ALERTS
  ============================================================ */

  const fetchAlerts = useCallback(
    async (batchIds: string[]) => {
      if (batchIds.length === 0) {
        setAlerts([]);
        return;
      }

      const { data, error } = await supabase
        .from("alerts")
        .select(
          "id, batch_id, alert_type, status, temperature_value, ph_value, humidity_value, created_at"
        )
        .in("batch_id", batchIds)
        .order("created_at", { ascending: false })
        .limit(5);

      if (error) {
        console.error("Alerts error:", error);
        return;
      }

      setAlerts((data as Alert[]) ?? []);
    },
    [supabase]
  );

  /* ============================================================
     FETCH TURNING SCHEDULES
  ============================================================ */

  const fetchTurnings = useCallback(
    async (batchList: Batch[]) => {
      if (batchList.length === 0) {
        setNextTurning(null);
        setTodaysTurnings([]);
        return;
      }

      const primaryBatch = batchList[0];
      const primaryBatchId = primaryBatch.id;
      const primaryDuration = getFermentationDuration(
        primaryBatch.variety
      );

      const batchIds = batchList.map((batch) => batch.id);

      /* Next pending turning for the primary batch */
      const { data: pendingRows, error: pendingError } = await supabase
        .from("turning_schedules")
        .select("id, batch_id, turning_number, scheduled_at, status")
        .eq("batch_id", primaryBatchId)
        .eq("status", "pending")
        .order("scheduled_at", { ascending: true });

      if (pendingError) {
        console.error("Next turning error:", pendingError);
        setNextTurning(null);
      } else {
        const validPending = (pendingRows as Turning[] | null)?.find(
          (turning) => turning.turning_number <= primaryDuration
        );

        setNextTurning(validPending ?? null);
      }

      /* Today's turnings */
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);

      const endOfDay = new Date();
      endOfDay.setHours(23, 59, 59, 999);

      const { data: todayRows, error: todayError } = await supabase
        .from("turning_schedules")
        .select("id, batch_id, turning_number, scheduled_at, status")
        .in("batch_id", batchIds)
        .gte("scheduled_at", startOfDay.toISOString())
        .lte("scheduled_at", endOfDay.toISOString())
        .order("scheduled_at", { ascending: true });

      if (todayError) {
        console.error("Today's turning error:", todayError);
      } else {
        const validToday = ((todayRows as Turning[]) ?? []).filter(
          (turning) => {
            const batch = batchList.find(
              (item) => item.id === turning.batch_id
            );

            if (!batch) return false;

            const duration = getFermentationDuration(batch.variety);

            return turning.turning_number <= duration;
          }
        );

        setTodaysTurnings(validToday);
      }
    },
    [supabase]
  );

  /* ============================================================
     FETCH ACTIVITY
  ============================================================ */

  const fetchActivity = useCallback(
    async (uid: string) => {
      const { data, error } = await supabase
        .from("activity_logs")
        .select("id, action, details, created_at")
        .eq("user_id", uid)
        .order("created_at", { ascending: false })
        .limit(5);

      if (error) {
        console.error("Activity error:", error);
        return;
      }

      setActivity((data as ActivityLog[]) ?? []);
    },
    [supabase]
  );

  /* ============================================================
     LOAD INITIAL DATA
  ============================================================ */

  const loadData = useCallback(async () => {
    setLoading(true);
    setDbError(false);

    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError || !user) {
        setUserId(null);
        setLoading(false);
        return;
      }

      setUserId(user.id);

      /* Farmer profile */
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("full_name")
        .eq("id", user.id)
        .maybeSingle();

      if (profileError) {
        console.error("Profile error:", profileError);
      }

      setFarmerName(profile?.full_name ?? "");

      /* pH thresholds */
      const [{ data: minPhRow }, { data: maxPhRow }] =
        await Promise.all([
          supabase.from("min_ph").select("numeric").limit(1).maybeSingle(),
          supabase.from("max_ph").select("numeric").limit(1).maybeSingle(),
        ]);

      setPhRange({
        min: minPhRow?.numeric ?? null,
        max: maxPhRow?.numeric ?? null,
      });

      /* Active batches */
      const { data: batchRows, error: batchError } = await supabase
        .from("fermentation_batches")
        .select(
          "id, batch_code, farm_id, variety, method, size_kg, start_date, status, completed_at"
        )
        .eq("farmer_id", user.id)
        .eq("status", "ongoing")
        .order("start_date", { ascending: false });

      if (batchError) {
        throw batchError;
      }

      const activeBatches = (batchRows as Batch[]) ?? [];
      setBatches(activeBatches);

      if (activeBatches.length > 0) {
        const primary = activeBatches[0];
        const batchIds = activeBatches.map((batch) => batch.id);

        /* Farm */
        const { data: farm, error: farmError } = await supabase
          .from("farms")
          .select("name")
          .eq("id", primary.farm_id)
          .maybeSingle();

        if (farmError) {
          console.error("Farm error:", farmError);
        }

        setFarmName(farm?.name ?? null);

        /* Sensor linked to active batches */
        const { data: sensorRow, error: sensorError } = await supabase
          .from("sensors")
          .select("id, sensor_code, status")
          .in("batch_id", batchIds)
          .limit(1)
          .maybeSingle();

        if (sensorError) {
          console.error("Sensor error:", sensorError);
        }

        setSensor((sensorRow as SensorRow) ?? null);

        /* Readings and heater */
        await refreshLive(activeBatches);

        /* Turning schedules */
        await fetchTurnings(activeBatches);

        /* Alerts */
        await fetchAlerts(batchIds);
      } else {
        setFarmName(null);
        setSensor(null);
        setBatchReadings({});
        setBatchHeaterState({});
        setNextTurning(null);
        setTodaysTurnings([]);
        setAlerts([]);
      }

      /* Recent activity */
      await fetchActivity(user.id);
    } catch (error) {
      console.error("[Farmer Dashboard] Load error:", error);
      setDbError(true);
    } finally {
      setLoading(false);
    }
  }, [
    supabase,
    refreshLive,
    fetchTurnings,
    fetchAlerts,
    fetchActivity,
  ]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  /* ============================================================
     REALTIME SUBSCRIPTIONS
  ============================================================ */

  useEffect(() => {
    if (!userId) return;

    const channel = supabase
      .channel(`farmer-dashboard-${userId}`)

      /* Sensor readings */
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "sensor_readings",
        },
        (payload) => {
          const row = payload.new as Reading & {
            batch_id: string;
          };

          if (!batches.some((batch) => batch.id === row.batch_id)) return;

          setBatchReadings((previous) => ({
            ...previous,
            [row.batch_id]: mergeReading(
              previous[row.batch_id] ?? null,
              row
            ),
          }));

          setNow(Date.now());
        }
      )

      /* Heater changes */
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "actuator_logs",
        },
        (payload) => {
          const row = payload.new as {
            batch_id: string;
            action: string;
          };

          if (!batches.some((batch) => batch.id === row.batch_id)) return;

          setBatchHeaterState((previous) => ({
            ...previous,
            [row.batch_id]: row.action ?? null,
          }));
        }
      )

      /* Alert changes */
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "alerts",
        },
        () => {
          fetchAlerts(batches.map((batch) => batch.id));
        }
      )

      /* Turning schedule changes */
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "turning_schedules",
        },
        () => {
          fetchTurnings(batches);
        }
      )

      /* Batch changes */
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "fermentation_batches",
          filter: `farmer_id=eq.${userId}`,
        },
        () => {
          loadData();
        }
      )

      .subscribe((status) => {
        console.log("Farmer Dashboard Realtime:", status);
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [
    userId,
    batchKey,
    supabase,
    batches,
    fetchAlerts,
    fetchTurnings,
    loadData,
  ]);

  /* ============================================================
     POLLING BACKUP
  ============================================================ */

  useEffect(() => {
    if (batches.length === 0) return;

    const refresh = async () => {
      await Promise.all([
        refreshLive(batches),
        fetchTurnings(batches),
        fetchAlerts(batches.map((batch) => batch.id)),
        userId ? fetchActivity(userId) : Promise.resolve(),
      ]);

      setNow(Date.now());
    };

    const interval = window.setInterval(refresh, POLL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        refresh();
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [
    batchKey,
    batches,
    userId,
    refreshLive,
    fetchTurnings,
    fetchAlerts,
    fetchActivity,
  ]);

  /* ============================================================
     DISPLAY VALUES
  ============================================================ */

  const batchLabel = (batchId: string) =>
    batches.find((batch) => batch.id === batchId)?.batch_code ??
    "Unknown batch";

  const primaryReading = mainBatch
    ? batchReadings[mainBatch.id] ?? null
    : null;

  const primaryHeater = mainBatch
    ? batchHeaterState[mainBatch.id] ?? null
    : null;

  const hasTemperature = primaryReading?.temperature != null;
  const hasPh = primaryReading?.ph != null;
  const hasHumidity = primaryReading?.humidity != null;

  const tempInRange = hasTemperature
    ? primaryReading!.temperature! >= TEMP_TARGET_MIN &&
      primaryReading!.temperature! <= TEMP_TARGET_MAX
    : null;

  const phInRange =
    hasPh && phRange.min != null && phRange.max != null
      ? primaryReading!.ph! >= phRange.min &&
        primaryReading!.ph! <= phRange.max
      : null;

  const sensorOnline: boolean | null = primaryReading?.recorded_at
    ? now - new Date(primaryReading.recorded_at).getTime() <=
      SENSOR_ONLINE_WINDOW_MS
    : null;

  const lastUpdatedLabel = primaryReading?.recorded_at
    ? new Date(primaryReading.recorded_at).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      })
    : "No readings yet";

  const systemLabel = dbError
    ? "Connection issue"
    : !sensor
    ? "Sensor not linked"
    : sensorOnline === null
    ? "Waiting for sensor data"
    : sensorOnline
    ? "System operational"
    : "Sensor offline";

  const systemIsError =
    dbError || (sensor != null && sensorOnline === false);

  /* ============================================================
     LOADING
  ============================================================ */

  if (loading) {
    return (
      <div className="fd-page">
        <div className="fd-loading">
          <div className="fd-spinner" />
          <p>Loading your dashboard...</p>
        </div>
        <style jsx>{styles}</style>
      </div>
    );
  }

  /* ============================================================
     MAIN UI
  ============================================================ */

  return (
    <div className="fd-page">
      {/* HEADER */}
      <header className="fd-header">
        <div>
          <h1>Welcome back, {farmerName || "Farmer"}!</h1>
          <p className="page-subtitle">
            Monitor your cacao fermentation and farm activities.
          </p>
        </div>

        <div className="fd-system-indicator">
          <div className="fd-system-line">
            <span
              className={`fd-status-dot ${
                systemIsError ? "fd-status-error" : ""
              } ${sensorOnline === null && !dbError ? "fd-status-waiting" : ""}`}
            />
            <span>{systemLabel}</span>
          </div>

          <div className="fd-last-updated">
            Last updated: {lastUpdatedLabel}
          </div>
        </div>
      </header>

      {/* CONNECTION ERROR */}
      {dbError && (
        <div className="fd-error-message">
          Unable to load some dashboard information. Please check your
          connection and refresh the page.
          <button onClick={loadData}>Retry</button>
        </div>
      )}

      {/* NO ACTIVE BATCH */}
      {!mainBatch ? (
        <div className="card fd-empty-card">
          <div className="fd-empty-icon">🌱</div>
          <h3>No Active Fermentation Batch</h3>
          <p>
            You don't have an active fermentation batch right now. Once your
            administrator creates a batch for your farm, it will appear here.
          </p>

          <div className="fd-monitor-list">
            <div className="fd-monitor-title">What you can monitor:</div>
            <ul>
              <li>Bean temperature</li>
              <li>pH level</li>
              <li>Humidity</li>
              <li>Fermentation day</li>
              <li>Heating element status</li>
              <li>Turning schedule</li>
            </ul>
          </div>
        </div>
      ) : (
        <>
          {/* ACTIVE BATCH AND PROGRESS */}
          <div className="fd-main-grid">
            <div className="card fd-batch-card">
              <div className="fd-card-top">
                <span className="badge badge-info">
                  Active Fermentation
                </span>
                <span className="fd-batch-day">
                  Day {mainBatchDay} of {mainBatchDuration}
                </span>
              </div>

              <div className="fd-batch-title">
                {mainBatch.batch_code}
              </div>

              {farmName && (
                <div className="fd-farm-name">
                  Farm: {farmName}
                </div>
              )}

              <div className="fd-batch-meta">
                <span>{mainBatch.variety}</span>
                <span>{mainBatch.method}</span>
                <span>{mainBatch.size_kg} kg</span>
              </div>

              {/* SENSOR METRICS */}
              <div className="fd-metrics-grid">
                <div className="fd-metric">
                  <div className="stat-card-label">Bean Temperature</div>

                  {hasTemperature ? (
                    <>
                      <div className="stat-card-value">
                        {fmtTemp(primaryReading!.temperature!)}
                      </div>
                      <span
                        className={`badge ${
                          tempInRange ? "badge-success" : "badge-warning"
                        }`}
                      >
                        {tempInRange ? "Within target" : "Outside target"}
                      </span>
                    </>
                  ) : (
                    <div className="fd-no-reading">
                      No current reading
                    </div>
                  )}

                  <div className="fd-metric-note">
                    Target: {TEMP_TARGET_MIN}–{TEMP_TARGET_MAX}°C
                  </div>
                </div>

                <div className="fd-metric">
                  <div className="stat-card-label">pH Level</div>

                  {hasPh ? (
                    <>
                      <div className="stat-card-value">
                        {fmtPh(primaryReading!.ph!)}
                      </div>

                      {phInRange != null && (
                        <span
                          className={`badge ${
                            phInRange ? "badge-success" : "badge-warning"
                          }`}
                        >
                          {phInRange ? "Within range" : "Outside range"}
                        </span>
                      )}
                    </>
                  ) : (
                    <div className="fd-no-reading">
                      {primaryReading
                        ? "Not calibrated / unavailable"
                        : "No current reading"}
                    </div>
                  )}

                  {phRange.min != null && phRange.max != null && (
                    <div className="fd-metric-note">
                      Range: {phRange.min}–{phRange.max}
                    </div>
                  )}
                </div>

                <div className="fd-metric">
                  <div className="stat-card-label">Humidity</div>

                  {hasHumidity ? (
                    <div className="stat-card-value">
                      {fmtHum(primaryReading!.humidity!)}
                    </div>
                  ) : (
                    <div className="fd-no-reading">
                      No current reading
                    </div>
                  )}

                  <div className="fd-metric-note">
                    Latest sensor value
                  </div>
                </div>
              </div>

              {/* HEATER AND START DATE */}
              <div className="fd-batch-footer">
                <div>
                  <div className="stat-card-label">Heating Element</div>
                  <div
                    className={`fd-heater-status ${
                      getHeaterLabel(primaryHeater) === "ON"
                        ? "heater-on"
                        : ""
                    }`}
                  >
                    {getHeaterLabel(primaryHeater)}
                  </div>
                </div>

                <div className="fd-started">
                  <span>Started</span>
                  <strong>{formatDate(mainBatch.start_date)}</strong>
                </div>
              </div>
            </div>

            {/* FERMENTATION PROGRESS */}
            <div className="card fd-progress-card">
              <div className="stat-card-label">
                Fermentation Progress
              </div>

              <div className="fd-progress-day">
                Day {mainBatchDay}
              </div>

              <div className="fd-progress-start">
                Started {formatDate(mainBatch.start_date)}
              </div>

              <div className="fd-progress-track">
                <div
                  className="fd-progress-fill"
                  style={{
                    width: `${Math.min(
                      100,
                      (mainBatchDay / mainBatchDuration) * 100
                    )}%`,
                  }}
                />
              </div>

              <div className="fd-progress-caption">
                {mainBatchDay} of {mainBatchDuration} fermentation days
              </div>

              <p>
                {mainBatchDay >= mainBatchDuration
                  ? `The configured ${mainBatchDuration}-day fermentation period for ${mainBatch.variety} has been reached.`
                  : `Continue monitoring temperature, pH, and humidity throughout the ${mainBatchDuration}-day fermentation period for ${mainBatch.variety}.`}
              </p>
            </div>
          </div>

          {/* MULTIPLE ACTIVE BATCHES */}
          {batches.length > 1 && (
            <section className="card fd-section-card">
              <div className="fd-section-heading">
                <div>
                  <h2>Your Active Batches</h2>
                  <p>Monitoring summary for your other active batches</p>
                </div>
                <span className="fd-count">{batches.length} batches</span>
              </div>

              <div className="fd-table-wrap">
                <table className="fd-table">
                  <thead>
                    <tr>
                      <th>Batch</th>
                      <th>Variety</th>
                      <th>Day</th>
                      <th>Temperature</th>
                      <th>pH</th>
                      <th>Humidity</th>
                      <th>Heater</th>
                    </tr>
                  </thead>

                  <tbody>
                    {batches.map((batch) => {
                      const reading = batchReadings[batch.id];
                      const heater = batchHeaterState[batch.id];
                      const duration = getFermentationDuration(batch.variety);
                      const day = fermentationDay(batch.start_date, duration);

                      return (
                        <tr key={batch.id}>
                          <td>
                            <strong>{batch.batch_code}</strong>
                          </td>
                          <td>{batch.variety}</td>
                          <td>
                            Day {day} of {duration}
                          </td>
                          <td>
                            {reading?.temperature != null
                              ? fmtTemp(reading.temperature)
                              : "—"}
                          </td>
                          <td>
                            {reading?.ph != null
                              ? fmtPh(reading.ph)
                              : "Not calibrated"}
                          </td>
                          <td>
                            {reading?.humidity != null
                              ? fmtHum(reading.humidity)
                              : "—"}
                          </td>
                          <td>{getHeaterLabel(heater)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* ALERTS AND TURNING */}
          <div className="fd-two-column-grid">
            {/* RECENT ALERTS */}
            <section className="card fd-section-card">
              <div className="fd-section-heading">
                <div>
                  <h2>Recent Alerts</h2>
                  <p>Latest notifications from your batches</p>
                </div>
                <span className="fd-count">{alerts.length}</span>
              </div>

              {alerts.length === 0 ? (
                <div className="fd-empty-small">
                  <span>✓</span>
                  <p>No recent alerts recorded.</p>
                </div>
              ) : (
                <div className="fd-list">
                 {alerts.map((alert) => {
  let displayAlertType = alert.alert_type;

  // Reclassify temperature alerts using the 40–45°C target
  if (alert.temperature_value != null) {
    const temp = Number(alert.temperature_value);

    if (temp >= TEMP_TARGET_MIN && temp <= TEMP_TARGET_MAX) {
      displayAlertType = "Normal Temperature";
    } else if (temp < TEMP_TARGET_MIN) {
      displayAlertType = "Low Temperature";
    } else {
      displayAlertType = "High Temperature";
    }
  }

  const color = alertColor(displayAlertType);

  const value =
    alert.temperature_value != null
      ? `${Number(alert.temperature_value).toFixed(1)}°C`
      : alert.ph_value != null
      ? `pH ${alert.ph_value}`
      : alert.humidity_value != null
      ? `${alert.humidity_value}%`
      : null;

                    return (
                      <div key={alert.id} className="fd-alert-row">
                        <div className="fd-alert-left">
                          <span
                            className="fd-alert-dot"
                            style={{ background: color.dot }}
                          />

                          <div className="fd-alert-content">
                            <div className="fd-alert-title">
                              {formatAlertType(displayAlertType)}
                            </div>

                            <div className="fd-alert-detail">
                              {batchLabel(alert.batch_id)}
                              {value ? ` · ${value}` : ""}
                            </div>
                          </div>
                        </div>

                        <div className="fd-alert-time">
                          {timeAgo(alert.created_at)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* TURNING SCHEDULE */}
            <section className="card fd-section-card">
              <div className="fd-section-heading">
                <div>
                  <h2>Today's Turning Schedule</h2>
                  <p>Scheduled cacao turning activities</p>
                </div>
                <span className="fd-count">{todaysTurnings.length}</span>
              </div>

              {todaysTurnings.length === 0 ? (
                <div className="fd-empty-small">
                  <span>◷</span>
                  <p>No turnings scheduled for today.</p>
                </div>
              ) : (
                <div className="fd-list">
                  {todaysTurnings.map((turning) => (
                    <div key={turning.id} className="fd-turning-row">
                      <div>
                        <div className="fd-turning-time">
                          {new Date(turning.scheduled_at).toLocaleTimeString(
                            [],
                            {
                              hour: "numeric",
                              minute: "2-digit",
                            }
                          )}
                        </div>

                        <div className="fd-turning-detail">
                          {batchLabel(turning.batch_id)} · Turning #
                          {turning.turning_number}
                        </div>
                      </div>

                      <span
                        className={`badge ${
                          turning.status === "completed"
                            ? "badge-success"
                            : "badge-info"
                        }`}
                      >
                        {turning.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="fd-next-turning">
                <div className="stat-card-label">Next Scheduled Turning</div>

                {nextTurning ? (
                  <TurningCountdown
                    scheduledAt={nextTurning.scheduled_at}
                    turningNumber={nextTurning.turning_number}
                  />
                ) : (
                  <p className="fd-muted">
                    No pending turning schedule.
                  </p>
                )}
              </div>
            </section>
          </div>

          {/* SYSTEM STATUS AND ACTIVITY */}
          <div className="fd-two-column-grid fd-bottom-grid">
            {/* SYSTEM STATUS */}
            <section className="card fd-section-card">
              <div className="fd-section-heading">
                <div>
                  <h2>System Status</h2>
                  <p>Sensor and heating element information</p>
                </div>
              </div>

              <div className="fd-status-row">
                <span>Sensor</span>

                {sensor == null ? (
                  <span className="badge badge-info">Not linked</span>
                ) : sensorOnline === null ? (
                  <span className="badge badge-warning">
                    Waiting for data
                  </span>
                ) : (
                  <span
                    className={`badge ${
                      sensorOnline ? "badge-success" : "badge-danger"
                    }`}
                  >
                    {sensorOnline ? "Online" : "Offline"}
                  </span>
                )}
              </div>

              <div className="fd-status-row">
                <span>Sensor Code</span>
                <span className="fd-muted">
                  {sensor?.sensor_code ?? "Not available"}
                </span>
              </div>

              <div className="fd-status-row">
                <span>Last Reading</span>
                <span className="fd-muted">
                  {primaryReading?.recorded_at
                    ? timeAgo(primaryReading.recorded_at)
                    : "No data yet"}
                </span>
              </div>

              <div className="fd-status-row">
                <span>Heating Element</span>
                <span
                  className={
                    getHeaterLabel(primaryHeater) === "ON"
                      ? "fd-heater-on"
                      : "fd-muted"
                  }
                >
                  {getHeaterLabel(primaryHeater)}
                </span>
              </div>
            </section>

            {/* RECENT ACTIVITY */}
            <section className="card fd-section-card">
              <div className="fd-section-heading">
                <div>
                  <h2>Recent System Activity</h2>
                  <p>Your latest account activities</p>
                </div>
                <span className="fd-count">{activity.length}</span>
              </div>

              {activity.length === 0 ? (
                <div className="fd-empty-small">
                  <span>◷</span>
                  <p>No recent activity recorded.</p>
                </div>
              ) : (
                <div className="fd-list">
                  {activity.map((item) => (
                    <div key={item.id} className="fd-activity-row">
                      <div className="fd-activity-name">
                        {formatAction(item.action)}
                      </div>

                      <div className="fd-activity-time">
                        {timeAgo(item.created_at)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}

      <style jsx>{styles}</style>
    </div>
  );
}

/* ============================================================
   STYLES
============================================================ */

const styles = `
  .fd-page {
    width: 100%;
    max-width: 100%;
    min-width: 0;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 18px;
    padding-bottom: 28px;
  }

  .fd-loading {
    min-height: 280px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: 12px;
    color: var(--color-text-muted);
  }

  .fd-spinner {
    width: 30px;
    height: 30px;
    border: 3px solid var(--color-border);
    border-top-color: #528c5b;
    border-radius: 50%;
    animation: fd-spin .8s linear infinite;
  }

  @keyframes fd-spin {
    to { transform: rotate(360deg); }
  }

  .fd-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 18px;
    flex-wrap: wrap;
  }

  .fd-header h1 {
    margin: 0 0 6px;
    font-size: 25px;
    font-weight: 750;
  }

  .fd-header .page-subtitle {
    margin: 0;
    color: var(--color-text-muted);
    font-size: 13px;
  }

  .fd-system-indicator {
    text-align: right;
    flex-shrink: 0;
    font-size: 12px;
  }

  .fd-system-line {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 8px;
    font-weight: 650;
  }

  .fd-status-dot {
    width: 8px;
    height: 8px;
    background: #269b57;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .fd-status-error {
    background: #dc4545;
  }

  .fd-status-waiting {
    background: #d69a31;
  }

  .fd-last-updated {
    color: var(--color-text-muted);
    margin-top: 5px;
  }

  .fd-error-message {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 12px 14px;
    border: 1px solid #f1cccc;
    border-radius: 9px;
    background: #fff1f1;
    color: #b63838;
    font-size: 12px;
  }

  .fd-error-message button {
    border: 0;
    border-radius: 6px;
    padding: 6px 10px;
    background: #f8dddd;
    color: #a52e2e;
    cursor: pointer;
    font-weight: 650;
  }

  .fd-main-grid {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(240px, 1fr);
    gap: 16px;
  }

  .fd-main-grid > * {
    min-width: 0;
  }

  .fd-batch-card,
  .fd-progress-card,
  .fd-section-card {
    min-width: 0;
    overflow: hidden;
  }

  .fd-card-top {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 12px;
  }

  .fd-batch-day {
    font-size: 12px;
    color: #4c8254;
    background: #edf6ee;
    border-radius: 20px;
    padding: 5px 10px;
    font-weight: 700;
  }

  .fd-batch-title {
    font-size: 21px;
    font-weight: 750;
    color: var(--color-text);
  }

  .fd-farm-name {
    margin-top: 5px;
    color: var(--color-text-muted);
    font-size: 13px;
  }

  .fd-batch-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 9px;
    color: var(--color-text-muted);
    font-size: 12px;
  }

  .fd-batch-meta span:not(:last-child)::after {
    content: "·";
    margin-left: 8px;
  }

  .fd-metrics-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 15px;
    margin: 22px 0 16px;
  }

  .fd-metric {
    min-width: 0;
    padding: 12px;
    border-radius: 10px;
    background: var(--color-background, #f8faf8);
  }

  .fd-metric .stat-card-label {
    margin-bottom: 7px;
  }

  .fd-metric .stat-card-value {
    font-size: 25px;
    line-height: 1.25;
    font-weight: 750;
    margin-bottom: 8px;
    color: var(--color-text);
  }

  .fd-metric-note {
    color: var(--color-text-muted);
    font-size: 10.5px;
    margin-top: 7px;
  }

  .fd-no-reading {
    color: var(--color-text-muted);
    font-size: 12px;
    line-height: 1.5;
    min-height: 32px;
  }

  .fd-batch-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 14px;
    border-top: 1px solid var(--color-border);
    padding-top: 14px;
  }

  .fd-heater-status {
    font-size: 14px;
    font-weight: 700;
    margin-top: 4px;
    color: var(--color-text);
  }

  .heater-on,
  .fd-heater-on {
    color: #c47b22;
    font-weight: 700;
  }

  .fd-started {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 4px;
    font-size: 11px;
    color: var(--color-text-muted);
  }

  .fd-started strong {
    font-size: 12px;
    color: var(--color-text);
  }

  .fd-progress-card {
    display: flex;
    flex-direction: column;
    justify-content: center;
  }

  .fd-progress-day {
    font-size: 34px;
    font-weight: 800;
    margin-top: 10px;
    color: var(--color-text);
  }

  .fd-progress-start {
    color: var(--color-text-muted);
    font-size: 12px;
    margin-top: 4px;
  }

  .fd-progress-track {
    height: 8px;
    background: var(--color-border);
    border-radius: 20px;
    overflow: hidden;
    margin-top: 20px;
  }

  .fd-progress-fill {
    height: 100%;
    background: #6b9c70;
    border-radius: 20px;
    transition: width .3s ease;
  }

  .fd-progress-caption {
    color: var(--color-text-muted);
    font-size: 11px;
    margin-top: 7px;
  }

  .fd-progress-card p {
    font-size: 12px;
    line-height: 1.6;
    color: var(--color-text-muted);
    margin: 17px 0 0;
  }

  .fd-section-card {
    padding: 19px;
  }

  .fd-section-heading {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    margin-bottom: 15px;
  }

  .fd-section-heading h2 {
    font-size: 15px;
    margin: 0 0 5px;
    font-weight: 750;
    color: var(--color-text);
  }

  .fd-section-heading p {
    margin: 0;
    font-size: 11.5px;
    color: var(--color-text-muted);
  }

  .fd-count {
    border-radius: 20px;
    padding: 5px 9px;
    background: var(--color-background, #f4f6f4);
    color: var(--color-text-muted);
    font-size: 10px;
    font-weight: 700;
    white-space: nowrap;
  }

  .fd-two-column-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
  }

  .fd-two-column-grid > * {
    min-width: 0;
  }

  .fd-bottom-grid {
    margin-bottom: 0;
  }

  .fd-list {
    width: 100%;
  }

  .fd-alert-row,
  .fd-turning-row,
  .fd-activity-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 12px 0;
    border-bottom: 1px solid var(--color-border);
  }

  .fd-alert-row:last-child,
  .fd-turning-row:last-child,
  .fd-activity-row:last-child {
    border-bottom: none;
  }

  .fd-alert-left {
    display: flex;
    align-items: flex-start;
    gap: 9px;
    min-width: 0;
  }

  .fd-alert-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    margin-top: 5px;
    flex-shrink: 0;
  }

  .fd-alert-content {
    min-width: 0;
  }

  .fd-alert-title {
    font-size: 12.5px;
    font-weight: 650;
    color: var(--color-text);
    overflow-wrap: anywhere;
  }

  .fd-alert-detail,
  .fd-turning-detail {
    font-size: 11px;
    color: var(--color-text-muted);
    margin-top: 4px;
    overflow-wrap: anywhere;
  }

  .fd-alert-time,
  .fd-activity-time {
    color: var(--color-text-muted);
    font-size: 10.5px;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .fd-turning-time {
    font-size: 13px;
    font-weight: 700;
    color: var(--color-text);
  }

  .fd-next-turning {
    margin-top: 14px;
    padding-top: 14px;
    border-top: 1px solid var(--color-border);
  }

  .fd-muted {
    color: var(--color-text-muted);
    font-size: 11.5px;
  }

  .fd-status-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 12px 0;
    border-bottom: 1px solid var(--color-border);
    font-size: 12px;
  }

  .fd-status-row:last-child {
    border-bottom: none;
  }

  .fd-activity-name {
    font-size: 12px;
    font-weight: 600;
    color: var(--color-text);
  }

  .fd-empty-card {
    padding: 28px;
  }

  .fd-empty-icon {
    font-size: 34px;
    margin-bottom: 10px;
  }

  .fd-empty-card h3 {
    font-size: 17px;
    margin: 0 0 8px;
  }

  .fd-empty-card > p {
    max-width: 620px;
    font-size: 13px;
    line-height: 1.6;
    color: var(--color-text-muted);
    margin: 0 0 18px;
  }

  .fd-monitor-title {
    font-size: 12.5px;
    font-weight: 700;
    margin-bottom: 6px;
  }

  .fd-monitor-list ul {
    padding-left: 19px;
    margin: 0;
    color: var(--color-text-muted);
    font-size: 12px;
    line-height: 1.8;
  }

  .fd-empty-small {
    min-height: 90px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: 7px;
    color: var(--color-text-muted);
  }

  .fd-empty-small span {
    color: #6c9a70;
    font-size: 22px;
  }

  .fd-empty-small p {
    font-size: 12px;
    margin: 0;
  }

  .fd-table-wrap {
    width: 100%;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
  }

  .fd-table {
    width: 100%;
    min-width: 680px;
    border-collapse: collapse;
    font-size: 12px;
  }

  .fd-table th {
    text-align: left;
    padding: 10px 9px;
    color: var(--color-text-muted);
    font-weight: 650;
    white-space: nowrap;
    border-bottom: 1px solid var(--color-border);
  }

  .fd-table td {
    padding: 12px 9px;
    border-bottom: 1px solid var(--color-border);
    white-space: nowrap;
  }

  .fd-table tbody tr:last-child td {
    border-bottom: none;
  }

  @media (max-width: 900px) {
    .fd-main-grid {
      grid-template-columns: 1fr;
    }

    .fd-progress-card {
      min-height: 210px;
    }
  }

  @media (max-width: 650px) {
    .fd-page {
      gap: 13px;
    }

    .fd-header {
      flex-direction: column;
      gap: 10px;
    }

    .fd-header h1 {
      font-size: 23px;
    }

    .fd-system-indicator {
      text-align: left;
    }

    .fd-system-line {
      justify-content: flex-start;
    }

    .fd-main-grid,
    .fd-two-column-grid {
      grid-template-columns: 1fr;
      gap: 12px;
    }

    .fd-section-card {
      padding: 15px;
    }

    .fd-metrics-grid {
      grid-template-columns: 1fr;
      gap: 9px;
      margin: 16px 0 13px;
    }

    .fd-metric {
      padding: 12px;
    }

    .fd-metric .stat-card-value {
      font-size: 25px;
    }

    .fd-batch-footer {
      align-items: flex-start;
    }

    .fd-started {
      align-items: flex-end;
      text-align: right;
    }

    .fd-progress-card {
      min-height: auto;
    }

    .fd-alert-row,
    .fd-turning-row {
      align-items: flex-start;
    }

    .fd-alert-time {
      font-size: 10px;
    }

    .fd-table-wrap {
      margin: 0;
    }
  }

  @media (max-width: 390px) {
    .fd-header h1 {
      font-size: 21px;
    }

    .fd-batch-title {
      font-size: 19px;
    }

    .fd-section-card {
      padding: 13px;
    }

    .fd-alert-row {
      gap: 7px;
    }

    .fd-alert-time {
      font-size: 9.5px;
    }
  }
`;