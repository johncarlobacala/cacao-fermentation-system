"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { StatCard } from "@/components/ui/StatCard";
import { SimpleLineChart, type ChartPoint } from "@/components/ui/SimpleLineChart";

/* ============================================================
   TYPES
============================================================ */

type Alert = {
  id: string;
  alert_type: string;
  temperature_value: number | null;
  created_at: string;
  fermentation_batches?: { batch_code: string } | null;
};

type Turning = {
  id: string;
  turning_number: number;
  scheduled_at: string;
  status: string;
  fermentation_batches?: {
    batch_code: string;
    farmer_id: string;
    profiles?: { full_name: string } | null;
  } | null;
};

type CompletedBatch = {
  id: string;
  batch_code: string;
  completed_at: string | null;
};

type Reading = {
  sensor_id?: string | null;
  temperature: number | null;
  ph: number | null;
  humidity: number | null;
  recorded_at: string;
};

type ActiveBatch = {
  id: string;
  batch_code: string;
  farmer_id: string | null;
  start_date: string | null;
  status: string;
  completed_at: string | null;
  farmer_name: string;
};

type RangeOption = "6h" | "12h" | "24h" | "3d" | "7d";

type SensorStatus = "low" | "normal" | "high" | "unavailable" | "calibration";

/* ============================================================
   SETTINGS
============================================================ */

const DAY_MS = 24 * 60 * 60 * 1000;
const READINGS_HISTORY_DAYS = 7;
const READINGS_LIMIT = 1000;
const POLL_MS = 10_000;
const SENSOR_ONLINE_WINDOW_MS = 5 * 60 * 1000;

// Initial target ranges. Update these when your final validated
// project thresholds are approved.
const TEMPERATURE_MIN = 40;
const TEMPERATURE_MAX = 45;

const HUMIDITY_MIN = 70;
const HUMIDITY_MAX = 90;

// pH is intentionally not classified until the sensor is calibrated.
const PH_CALIBRATED = false;

const RANGE_MS: Record<RangeOption, number> = {
  "6h": 6 * 60 * 60 * 1000,
  "12h": 12 * 60 * 60 * 1000,
  "24h": DAY_MS,
  "3d": 3 * DAY_MS,
  "7d": 7 * DAY_MS,
};

/* ============================================================
   NOTIFICATION BELL
============================================================ */

function NotificationBell({ unreadCount }: { unreadCount: number }) {
  return (
    <button
      type="button"
      className="dashboard-notification"
      onClick={() => {
        window.location.href = "/admin/notifications";
      }}
      aria-label="Notifications"
    >
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      </svg>

      {unreadCount > 0 && (
        <span className="notification-red-dot">
          {unreadCount > 99 ? "99+" : unreadCount}
        </span>
      )}
    </button>
  );
}

/* ============================================================
   PAGE
============================================================ */

export default function AdminDashboardPage() {
  const supabase = useMemo(() => createClient(), []);

  const [farmerCount, setFarmerCount] = useState(0);
  const [farmCount, setFarmCount] = useState(0);
  const [activeBatchCount, setActiveBatchCount] = useState(0);
  const [sensorsOnline, setSensorsOnline] = useState(0);
  const [sensorsOffline, setSensorsOffline] = useState(0);

  const [recentAlerts, setRecentAlerts] = useState<Alert[]>([]);
  const [upcomingTurnings, setUpcomingTurnings] = useState<Turning[]>([]);
  const [recentCompleted, setRecentCompleted] = useState<CompletedBatch[]>([]);
  const [readings, setReadings] = useState<Reading[]>([]);
  const [activeBatches, setActiveBatches] = useState<ActiveBatch[]>([]);

  const [loading, setLoading] = useState(true);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [chartRange, setChartRange] = useState<RangeOption>("24h");

  /* ----------------------------------------------------------
     SENSOR READINGS
     Loads the latest readings within the previous 7 days.
  ---------------------------------------------------------- */

  async function fetchReadings(): Promise<Reading[]> {
    const cutoff = new Date(
      Date.now() - READINGS_HISTORY_DAYS * DAY_MS
    ).toISOString();

    const { data, error } = await supabase
      .from("sensor_readings")
      .select("sensor_id, temperature, ph, humidity, recorded_at")
      .gte("recorded_at", cutoff)
      .order("recorded_at", { ascending: false })
      .limit(READINGS_LIMIT);

    if (error) {
      console.error("Sensor readings error:", error);
      return [];
    }

    return ((data as Reading[]) ?? []).reverse();
  }

  /* ----------------------------------------------------------
     SENSOR ONLINE / OFFLINE
  ---------------------------------------------------------- */

  async function fetchSensorStatus() {
    const [totalRes, recentRes] = await Promise.all([
      supabase.from("sensors").select("*", {
        count: "exact",
        head: true,
      }),
      supabase
        .from("sensor_readings")
        .select("sensor_id")
        .gte(
          "recorded_at",
          new Date(Date.now() - SENSOR_ONLINE_WINDOW_MS).toISOString()
        )
        .limit(500),
    ]);

    if (totalRes.error || recentRes.error) {
      console.error(
        "Sensor status error:",
        totalRes.error ?? recentRes.error
      );
      return;
    }

    const total = totalRes.count ?? 0;
    const onlineIds = new Set(
      (recentRes.data ?? []).map((row: any) => row.sensor_id).filter(Boolean)
    );

    const online = Math.min(onlineIds.size, total);

    setSensorsOnline(online);
    setSensorsOffline(Math.max(total - online, 0));
  }

  /* ----------------------------------------------------------
     ACTIVE BATCHES
  ---------------------------------------------------------- */

  async function fetchActiveBatches(): Promise<ActiveBatch[]> {
    const { data: batches, error } = await supabase
      .from("fermentation_batches")
      .select("id, batch_code, farmer_id, start_date, status, completed_at")
      .eq("status", "ongoing")
      .order("start_date", { ascending: true });

    if (error) {
      console.error("Active fermentation batches error:", error);
      return [];
    }

    if (!batches?.length) return [];

    const farmerIds = Array.from(
      new Set(batches.map((batch: any) => batch.farmer_id).filter(Boolean))
    );

    let profiles: any[] = [];

    if (farmerIds.length > 0) {
      const { data, error: profilesError } = await supabase
        .from("profiles")
        .select("id, full_name")
        .in("id", farmerIds);

      if (profilesError) {
        console.error("Active batch farmer profiles error:", profilesError);
      } else {
        profiles = data ?? [];
      }
    }

    const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));

    return batches.map((batch: any) => ({
      id: batch.id,
      batch_code: batch.batch_code,
      farmer_id: batch.farmer_id ?? null,
      start_date: batch.start_date ?? null,
      status: batch.status,
      completed_at: batch.completed_at ?? null,
      farmer_name:
        (batch.farmer_id &&
          profileMap.get(batch.farmer_id)?.full_name) ||
        "Unknown farmer",
    }));
  }

  /* ----------------------------------------------------------
     UPCOMING TURNINGS
  ---------------------------------------------------------- */

  async function fetchUpcomingTurnings(): Promise<Turning[]> {
    const { data: schedules, error: schedulesError } = await supabase
      .from("turning_schedules")
      .select("id, turning_number, scheduled_at, status, batch_id")
      .eq("status", "pending")
      .gt("scheduled_at", new Date().toISOString())
      .order("scheduled_at", { ascending: true })
      .limit(5);

    if (schedulesError) {
      console.error("Upcoming turnings error:", schedulesError);
      return [];
    }

    if (!schedules?.length) return [];

    const batchIds = Array.from(
      new Set(schedules.map((schedule: any) => schedule.batch_id).filter(Boolean))
    );

    let batches: any[] = [];

    if (batchIds.length > 0) {
      const { data, error } = await supabase
        .from("fermentation_batches")
        .select("id, batch_code, farmer_id")
        .in("id", batchIds);

      if (error) console.error("Turning batches error:", error);
      else batches = data ?? [];
    }

    const farmerIds = Array.from(
      new Set(batches.map((batch) => batch.farmer_id).filter(Boolean))
    );

    let farmerProfiles: any[] = [];

    if (farmerIds.length > 0) {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, full_name")
        .in("id", farmerIds);

      if (error) console.error("Turning profiles error:", error);
      else farmerProfiles = data ?? [];
    }

    const batchMap = new Map(batches.map((batch) => [batch.id, batch]));
    const profileMap = new Map(
      farmerProfiles.map((profile) => [profile.id, profile])
    );

    return schedules.map((schedule: any) => {
      const batch = batchMap.get(schedule.batch_id);
      const profile = batch
        ? profileMap.get(batch.farmer_id)
        : undefined;

      return {
        id: schedule.id,
        turning_number: schedule.turning_number,
        scheduled_at: schedule.scheduled_at,
        status: schedule.status,
        fermentation_batches: batch
          ? {
              batch_code: batch.batch_code,
              farmer_id: batch.farmer_id,
              profiles: profile
                ? { full_name: profile.full_name }
                : null,
            }
          : null,
      };
    });
  }

  /* ----------------------------------------------------------
     ALERTS
  ---------------------------------------------------------- */

  async function fetchRecentAlerts() {
    const { data, error } = await supabase
      .from("alerts")
      .select(
        "id, alert_type, temperature_value, created_at, fermentation_batches(batch_code)"
      )
      .order("created_at", { ascending: false })
      .limit(5);

    if (error) {
      console.error("Alerts error:", error);
      return;
    }

    setRecentAlerts((data as any) ?? []);
  }

  /* ----------------------------------------------------------
     COMPLETED BATCHES
  ---------------------------------------------------------- */

  async function fetchCompleted() {
    const { data, error } = await supabase
      .from("fermentation_batches")
      .select("id, batch_code, completed_at")
      .eq("status", "completed")
      .order("completed_at", { ascending: false })
      .limit(5);

    if (error) {
      console.error("Completed batches error:", error);
      return;
    }

    setRecentCompleted((data as any) ?? []);
  }

  /* ----------------------------------------------------------
     ACTIVE BATCH COUNT
  ---------------------------------------------------------- */

  async function fetchActiveBatchCount() {
    const { count, error } = await supabase
      .from("fermentation_batches")
      .select("*", { count: "exact", head: true })
      .eq("status", "ongoing");

    if (error) {
      console.error("Active batch count error:", error);
      return;
    }

    setActiveBatchCount(count ?? 0);
  }

  /* ----------------------------------------------------------
     UNREAD NOTIFICATIONS
  ---------------------------------------------------------- */

  async function loadUnreadNotifications() {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setUnreadNotifications(0);
      return;
    }

    const { count, error } = await supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("is_read", false);

    if (error) {
      console.error("Unread notifications error:", error);
      setUnreadNotifications(0);
      return;
    }

    setUnreadNotifications(count ?? 0);
  }

  /* ----------------------------------------------------------
     INITIAL LOAD
  ---------------------------------------------------------- */

  async function loadData() {
    setLoading(true);

    const [
      farmerResult,
      farmResult,
      turningsResult,
      recentReadings,
      activeBatchesResult,
    ] = await Promise.all([
      supabase
        .from("profiles")
        .select("*", { count: "exact", head: true })
        .eq("role", "farmer"),
      supabase
        .from("farms")
        .select("*", { count: "exact", head: true }),
      fetchUpcomingTurnings(),
      fetchReadings(),
      fetchActiveBatches(),
      fetchActiveBatchCount(),
      fetchSensorStatus(),
      fetchRecentAlerts(),
      fetchCompleted(),
    ]);

    if (farmerResult.error) {
      console.error("Farmer count error:", farmerResult.error);
    }

    if (farmResult.error) {
      console.error("Farm count error:", farmResult.error);
    }

    setFarmerCount(farmerResult.count ?? 0);
    setFarmCount(farmResult.count ?? 0);
    setUpcomingTurnings(turningsResult ?? []);
    setReadings(recentReadings ?? []);
    setActiveBatches(activeBatchesResult ?? []);

    setLoading(false);
  }

  useEffect(() => {
    loadData();
    loadUnreadNotifications();

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ----------------------------------------------------------
     REALTIME
  ---------------------------------------------------------- */

  useEffect(() => {
    const channel = supabase
      .channel("admin-dashboard")

      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "sensor_readings" },
        (payload) => {
          const row = payload.new as Reading;

          setReadings((previous) => {
            const cutoff = Date.now() - READINGS_HISTORY_DAYS * DAY_MS;

            const merged = [...previous, row]
              .filter(
                (reading) =>
                  new Date(reading.recorded_at).getTime() >= cutoff
              )
              .sort(
                (a, b) =>
                  new Date(a.recorded_at).getTime() -
                  new Date(b.recorded_at).getTime()
              );

            return merged.slice(-READINGS_LIMIT);
          });

          fetchSensorStatus();
        }
      )

      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "alerts" },
        () => {
          fetchRecentAlerts();
        }
      )

      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "turning_schedules" },
        () => {
          fetchUpcomingTurnings().then(setUpcomingTurnings);
        }
      )

      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "fermentation_batches" },
        () => {
          fetchActiveBatchCount();
          fetchActiveBatches().then(setActiveBatches);
          fetchCompleted();
        }
      )

      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "sensors" },
        () => {
          fetchSensorStatus();
        }
      )

      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "notifications" },
        () => {
          loadUnreadNotifications();
        }
      )

      .subscribe((status) => {
        console.log("Realtime status:", status);
      });

    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase]);

  /* ----------------------------------------------------------
     POLLING BACKUP
  ---------------------------------------------------------- */

  useEffect(() => {
    const refresh = () => {
      fetchReadings().then(setReadings);
      fetchSensorStatus();
      fetchRecentAlerts();
    };

    const intervalId = setInterval(refresh, POLL_MS);

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        refresh();
      }
    };

    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ----------------------------------------------------------
     CHART RANGE FILTERING
  ---------------------------------------------------------- */

  const rangeCutoff = Date.now() - RANGE_MS[chartRange];

  const visibleReadings = useMemo(
    () =>
      readings.filter(
        (reading) =>
          new Date(reading.recorded_at).getTime() >= rangeCutoff
      ),
    [readings, rangeCutoff]
  );

  const timeLabel = (iso: string) =>
    new Date(iso).toLocaleTimeString("en-PH", {
      hour: "2-digit",
      minute: "2-digit",
    });

  const buildPoints = (
    key: "temperature" | "ph" | "humidity"
  ): ChartPoint[] =>
    visibleReadings
      .filter(
        (reading) =>
          reading[key] !== null &&
          reading[key] !== undefined &&
          Number.isFinite(Number(reading[key]))
      )
      .map((reading) => ({
        label: timeLabel(reading.recorded_at),
        value: Number(reading[key]),
        timestamp: new Date(reading.recorded_at).getTime(),
      }));

  const temperaturePoints = buildPoints("temperature");
  const phPoints = buildPoints("ph");
  const humidityPoints = buildPoints("humidity");

  /* ----------------------------------------------------------
     LATEST SENSOR VALUES
  ---------------------------------------------------------- */

  const latestOf = (key: "temperature" | "ph" | "humidity") =>
    [...readings].reverse().find((reading) => reading[key] != null)?.[key] ??
    null;

  const temperature = latestOf("temperature");
  const ph = latestOf("ph");
  const humidity = latestOf("humidity");

  const latestTemperature =
    temperature !== null ? `${Number(temperature).toFixed(1)}°C` : "—";

  const latestPh =
    ph !== null ? Number(ph).toFixed(2) : "—";

  const latestHumidity =
    humidity !== null ? `${Number(humidity).toFixed(1)}%` : "—";

  const latestReading =
    readings.length > 0 ? readings[readings.length - 1] : null;

  const lastUpdated = latestReading?.recorded_at
    ? new Date(latestReading.recorded_at).toLocaleString("en-PH", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "No readings yet";

  const systemOperational = sensorsOnline > 0;

  /* ----------------------------------------------------------
     SENSOR STATUS
  ---------------------------------------------------------- */

  const temperatureStatus = getRangeStatus(
    temperature,
    TEMPERATURE_MIN,
    TEMPERATURE_MAX
  );

  const humidityStatus = getRangeStatus(
    humidity,
    HUMIDITY_MIN,
    HUMIDITY_MAX
  );

  const phStatus: SensorStatus =
    ph === null ? "unavailable" : PH_CALIBRATED ? "normal" : "calibration";

  /* ----------------------------------------------------------
     LOADING
  ---------------------------------------------------------- */

  if (loading) {
    return (
      <div className="page-header dashboard-header">
        <div>
          <h1>Dashboard</h1>
          <div className="page-subtitle">
            Monitor the current status of cacao fermentation operations
          </div>
        </div>

        <NotificationBell unreadCount={unreadNotifications} />
      </div>
    );
  }

  /* ----------------------------------------------------------
     DASHBOARD
  ---------------------------------------------------------- */

  return (
    <div>
      {/* HEADER */}
      <div className="page-header">
        <div>
          <h1>Dashboard</h1>

          <div className="page-subtitle">
            Monitor the current status of cacao fermentation operations
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 16,
              flexWrap: "wrap",
              marginTop: 8,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12.5,
                color: "var(--color-text-muted)",
              }}
            >
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  background: systemOperational ? "#218653" : "#d64545",
                  display: "inline-block",
                }}
              />

              {systemOperational ? "System Operational" : "No sensors online"}
            </div>

            <div
              style={{
                fontSize: 12.5,
                color: "var(--color-text-muted)",
              }}
            >
              Last updated:{" "}
              <strong style={{ color: "var(--color-text)", fontWeight: 600 }}>
                {lastUpdated}
              </strong>
            </div>
          </div>
        </div>

        <NotificationBell unreadCount={unreadNotifications} />
      </div>

      {/* SUMMARY CARDS */}
      <div className="stat-grid" style={{ marginBottom: 16 }}>
        <StatCard label="Total farmers" value={farmerCount} color="blue" />
        <StatCard label="Total active farms" value={farmCount} color="green" />
        <StatCard
          label="Active fermentation batches"
          value={activeBatchCount}
          color="amber"
        />
        <StatCard
          label="Sensors online / offline"
          value={`${sensorsOnline} / ${sensorsOffline}`}
          color={sensorsOffline > 0 ? "red" : "green"}
        />
      </div>

      {/* CURRENT SENSOR VALUES */}
      <div className="stat-grid" style={{ marginBottom: 12 }}>
        <SensorValueCard
          label="Bean temperature"
          value={latestTemperature}
          status={temperatureStatus}
          description={`Target: ${TEMPERATURE_MIN}–${TEMPERATURE_MAX}°C`}
        />

        <SensorValueCard
          label="pH level"
          value={PH_CALIBRATED ? latestPh : "—"}
          status={phStatus}
          description={
            PH_CALIBRATED
              ? "Calibrated reading"
              : "Calibration required"
          }
        />

        <SensorValueCard
          label="Humidity"
          value={latestHumidity}
          status={humidityStatus}
          description={`Target: ${HUMIDITY_MIN}–${HUMIDITY_MAX}%`}
        />
      </div>

      {/* STATUS LEGEND */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          flexWrap: "wrap",
          marginBottom: 20,
          fontSize: 11.5,
          color: "var(--color-text-muted)",
        }}
      >
        <StatusLegend color="#d69e20" label="Below target" />
        <StatusLegend color="#218653" label="Within target" />
        <StatusLegend color="#d64545" label="Above target" />
        <StatusLegend color="#8b6bc1" label="Calibration required" />
      </div>

      {/* ACTIVE FERMENTATION PROGRESS */}
      <div className="card" style={{ marginBottom: 20, padding: 20 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            marginBottom: 18,
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 16 }}>
              Active Fermentation Progress
            </h3>

            <div
              style={{
                marginTop: 4,
                fontSize: 12.5,
                color: "var(--color-text-muted)",
              }}
            >
              Progress based on a planned 7-day fermentation period
            </div>
          </div>

          <a
            href="/admin/batches"
            className="btn-secondary"
            style={{
              padding: "7px 12px",
              fontSize: 12,
              whiteSpace: "nowrap",
            }}
          >
            View all →
          </a>
        </div>

        {activeBatches.length === 0 ? (
          <EmptyRow text="No active fermentation batches." />
        ) : (
          <div style={{ overflowX: "auto", width: "100%" }}>
            <table
              style={{
                width: "100%",
                minWidth: 700,
                borderCollapse: "collapse",
              }}
            >
              <thead>
                <tr>
                  <th style={tableHeaderStyle}>Batch</th>
                  <th style={tableHeaderStyle}>Farmer</th>
                  <th style={tableHeaderStyle}>Fermentation Day</th>
                  <th style={{ ...tableHeaderStyle, minWidth: 190 }}>
                    Progress
                  </th>
                  <th style={tableHeaderStyle}>Status</th>
                </tr>
              </thead>

              <tbody>
                {activeBatches.map((batch) => {
                  const progress = getBatchProgress(batch.start_date);

                  return (
                    <tr key={batch.id}>
                      <td style={tableCellStyle}>
                        <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                          {batch.batch_code}
                        </div>

                        <div
                          style={{
                            marginTop: 3,
                            fontSize: 11.5,
                            color: "var(--color-text-muted)",
                          }}
                        >
                          {batch.start_date
                            ? `Started ${formatDate(batch.start_date)}`
                            : "Start date unavailable"}
                        </div>
                      </td>

                      <td style={tableCellStyle}>{batch.farmer_name}</td>

                      <td style={tableCellStyle}>
                        {progress ? (
                          <>
                            <div style={{ fontWeight: 700, fontSize: 14 }}>
                              Day {progress.day}
                            </div>
                            <div
                              style={{
                                marginTop: 3,
                                fontSize: 11.5,
                                color: "var(--color-text-muted)",
                              }}
                            >
                              {progress.elapsedText}
                            </div>
                          </>
                        ) : (
                          <span
                            style={{
                              color: "var(--color-text-muted)",
                              fontSize: 12.5,
                            }}
                          >
                            Start date unavailable
                          </span>
                        )}
                      </td>

                      <td style={tableCellStyle}>
                        {progress ? (
                          <>
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 10,
                              }}
                            >
                              <div
                                style={{
                                  flex: 1,
                                  height: 8,
                                  background: "rgba(108, 78, 246, 0.10)",
                                  borderRadius: 999,
                                  overflow: "hidden",
                                  minWidth: 90,
                                }}
                              >
                                <div
                                  style={{
                                    width: `${progress.percent}%`,
                                    height: "100%",
                                    background:
                                      "var(--color-primary, #6c4ef6)",
                                    borderRadius: 999,
                                  }}
                                />
                              </div>

                              <span
                                style={{
                                  fontSize: 12,
                                  fontWeight: 600,
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {progress.percent}%
                              </span>
                            </div>

                            <div
                              style={{
                                marginTop: 5,
                                fontSize: 11,
                                color: "var(--color-text-muted)",
                              }}
                            >
                              {progress.remainingText}
                            </div>
                          </>
                        ) : (
                          <span
                            style={{
                              fontSize: 12,
                              color: "var(--color-text-muted)",
                            }}
                          >
                            Cannot calculate
                          </span>
                        )}
                      </td>

                      <td style={tableCellStyle}>
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            padding: "5px 9px",
                            borderRadius: 999,
                            background: "rgba(33, 150, 83, 0.08)",
                            color: "#218653",
                            fontSize: 11.5,
                            fontWeight: 600,
                          }}
                        >
                          <span
                            style={{
                              width: 6,
                              height: 6,
                              borderRadius: "50%",
                              background: "#218653",
                            }}
                          />
                          Ongoing
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* CHART RANGE SELECTOR */}
      <div
        className="card"
        style={{
          marginBottom: 16,
          padding: 16,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 15 }}>
              Sensor Reading History
            </h3>

            <div
              style={{
                marginTop: 4,
                fontSize: 12,
                color: "var(--color-text-muted)",
              }}
            >
              Select a time range to inspect previous readings.
            </div>
          </div>

          <div
            style={{
              display: "flex",
              gap: 5,
              flexWrap: "wrap",
            }}
          >
            {(["6h", "12h", "24h", "3d", "7d"] as RangeOption[]).map(
              (range) => {
                const selected = chartRange === range;

                return (
                  <button
                    key={range}
                    type="button"
                    onClick={() => setChartRange(range)}
                    style={{
                      padding: "7px 11px",
                      borderRadius: 7,
                      border: selected
                        ? "1px solid var(--color-primary, #6c4ef6)"
                        : "1px solid var(--color-border)",
                      background: selected
                        ? "rgba(108, 78, 246, 0.10)"
                        : "transparent",
                      color: selected
                        ? "var(--color-primary, #6c4ef6)"
                        : "var(--color-text-muted)",
                      fontSize: 12,
                      fontWeight: selected ? 700 : 500,
                      cursor: "pointer",
                    }}
                  >
                    {range}
                  </button>
                );
              }
            )}
          </div>
        </div>
      </div>

      {/* TEMPERATURE TREND */}
      <div className="card" style={{ marginBottom: 20, padding: 20 }}>
        <TrendHeader
          title="Bean Temperature Trend"
          valueLabel="Current"
          value={latestTemperature}
          subtitle={getRangeLabel(chartRange)}
        />

        {temperaturePoints.length > 0 ? (
          <SimpleLineChart
            points={temperaturePoints}
            color="#d97732"
            height={230}
          />
        ) : (
          <EmptyRow text="No temperature readings in this period." />
        )}
      </div>

      {/* PH + HUMIDITY */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
          gap: 16,
          marginBottom: 20,
        }}
      >
        <div className="card" style={{ padding: 20 }}>
          <TrendHeader
            title="pH Trend"
            valueLabel={PH_CALIBRATED ? "Latest" : "Status"}
            value={PH_CALIBRATED ? latestPh : "Not calibrated"}
            subtitle={getRangeLabel(chartRange)}
          />

          {!PH_CALIBRATED ? (
            <div
              style={{
                padding: 14,
                borderRadius: 9,
                background: "rgba(139, 107, 193, 0.09)",
                color: "#8060aa",
                fontSize: 12.5,
                lineHeight: 1.6,
              }}
            >
              pH sensor calibration is required. The recorded values are not
              displayed as valid pH measurements until calibration is
              completed.
            </div>
          ) : phPoints.length > 0 ? (
            <SimpleLineChart
              points={phPoints}
              color="#6c4ff6"
              height={230}
            />
          ) : (
            <EmptyRow text="No pH readings in this period." />
          )}
        </div>

        <div className="card" style={{ padding: 20 }}>
          <TrendHeader
            title="Humidity Trend"
            valueLabel="Current"
            value={latestHumidity}
            subtitle={getRangeLabel(chartRange)}
          />

          {humidityPoints.length > 0 ? (
            <SimpleLineChart
            points={humidityPoints}
            minY={0}
            maxY={120}
            step={10}
            color="#3B82F6"
          />
          ) : (
            <EmptyRow text="No humidity readings in this period." />
          )}
        </div>
      </div>

      {/* ALERTS + TURNINGS + COMPLETED */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
          gap: 16,
        }}
      >
        {/* RECENT ALERTS */}
        <div className="card">
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 12,
            }}
          >
            <h3 style={{ margin: 0, fontSize: 15 }}>Recent alerts</h3>

            <a href="/admin/monitoring/alerts" style={linkStyle}>
              View all →
            </a>
          </div>

          {!recentAlerts.length && (
            <EmptyRow text="No alerts recorded." />
          )}

          {recentAlerts.map((alert) => (
            <div
              key={alert.id}
              style={{
                padding: "10px 0",
                borderBottom: "1px solid var(--color-border)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <div style={{ fontWeight: 600, fontSize: 14 }}>
                  {alert.fermentation_batches?.batch_code ?? "Unknown batch"}
                </div>

                <span
                  style={{ fontSize: 11, color: "var(--color-text-muted)" }}
                >
                  {timeAgo(alert.created_at)}
                </span>
              </div>

              <div
                style={{
                  fontSize: 13,
                  color: "var(--color-text-muted)",
                  marginTop: 3,
                }}
              >
                {alert.alert_type === "high_temperature"
                  ? "High temperature"
                  : alert.alert_type === "low_temperature"
                    ? "Low temperature"
                    : alert.alert_type.replaceAll("_", " ")}
                {alert.temperature_value != null
                  ? ` — ${alert.temperature_value}°C`
                  : ""}
              </div>
            </div>
          ))}
        </div>

        {/* UPCOMING TURNINGS */}
        <div className="card">
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 12,
            }}
          >
            <h3 style={{ margin: 0, fontSize: 15 }}>Upcoming turnings</h3>

            <a href="/admin/turning" style={linkStyle}>
              View schedule →
            </a>
          </div>

          {!upcomingTurnings.length && (
            <EmptyRow text="No upcoming turnings scheduled." />
          )}

          {upcomingTurnings.map((turning) => (
            <div
              key={turning.id}
              style={{
                padding: "10px 0",
                borderBottom: "1px solid var(--color-border)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 12,
              }}
            >
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>
                  {turning.fermentation_batches?.batch_code ?? "Unknown batch"}{" "}
                  — Turning #{turning.turning_number}
                </div>

                <div
                  style={{
                    fontSize: 13,
                    color: "var(--color-text-muted)",
                    marginTop: 3,
                  }}
                >
                  {turning.fermentation_batches?.profiles?.full_name ??
                    "Unknown farmer"}{" "}
                  ·{" "}
                  {new Date(turning.scheduled_at).toLocaleString("en-PH", {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </div>
              </div>

              <a
                href="/admin/turning"
                className="btn-secondary"
                style={{ padding: "6px 12px", fontSize: 12 }}
              >
                View
              </a>
            </div>
          ))}
        </div>

        {/* RECENTLY COMPLETED */}
        <div className="card">
          <h3 style={{ marginBottom: 12, fontSize: 15 }}>
            Recently completed batches
          </h3>

          {!recentCompleted.length && (
            <EmptyRow text="No completed batches yet." />
          )}

          {recentCompleted.map((batch) => (
            <div
              key={batch.id}
              style={{
                padding: "10px 0",
                borderBottom: "1px solid var(--color-border)",
              }}
            >
              <div style={{ fontWeight: 600, fontSize: 14 }}>
                {batch.batch_code}
              </div>

              <div
                style={{
                  fontSize: 13,
                  color: "var(--color-text-muted)",
                  marginTop: 3,
                }}
              >
                Completed{" "}
                {batch.completed_at
                  ? new Date(batch.completed_at).toLocaleDateString("en-PH")
                  : "—"}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ============================================================
   SENSOR VALUE CARD
============================================================ */

function SensorValueCard({
  label,
  value,
  status,
  description,
}: {
  label: string;
  value: string;
  status: SensorStatus;
  description: string;
}) {
  const config: Record<
    SensorStatus,
    { label: string; color: string; background: string }
  > = {
    low: {
      label: "Below target",
      color: "#b7791f",
      background: "rgba(214, 158, 32, 0.12)",
    },
    normal: {
      label: "Within target",
      color: "#218653",
      background: "rgba(33, 150, 83, 0.10)",
    },
    high: {
      label: "Above target",
      color: "#d64545",
      background: "rgba(214, 69, 69, 0.10)",
    },
    unavailable: {
      label: "No reading",
      color: "var(--color-text-muted)",
      background: "var(--color-bg-subtle, rgba(120,120,120,0.08))",
    },
    calibration: {
      label: "Calibration required",
      color: "#8060aa",
      background: "rgba(139, 107, 193, 0.10)",
    },
  };

  const current = config[status];

  return (
    <div
      className="card"
      style={{
        padding: 17,
        borderTop: `3px solid ${current.color}`,
      }}
    >
      <div
        style={{
          fontSize: 12,
          color: "var(--color-text-muted)",
          marginBottom: 7,
        }}
      >
        {label}
      </div>

      <div
        style={{
          fontSize: 25,
          lineHeight: 1.25,
          fontWeight: 700,
          color: "var(--color-text)",
        }}
      >
        {value}
      </div>

      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          padding: "4px 8px",
          borderRadius: 999,
          background: current.background,
          color: current.color,
          fontSize: 10.5,
          fontWeight: 700,
          marginTop: 9,
        }}
      >
        {current.label}
      </div>

      <div
        style={{
          fontSize: 11,
          color: "var(--color-text-muted)",
          marginTop: 8,
        }}
      >
        {description}
      </div>
    </div>
  );
}

/* ============================================================
   STATUS LEGEND
============================================================ */

function StatusLegend({
  color,
  label,
}: {
  color: string;
  label: string;
}) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <span
        style={{
          width: 8,
          height: 8,
          borderRadius: "50%",
          background: color,
        }}
      />
      {label}
    </div>
  );
}

/* ============================================================
   TREND HEADER
============================================================ */

function TrendHeader({
  title,
  valueLabel,
  value,
  subtitle,
}: {
  title: string;
  valueLabel: string;
  value: string;
  subtitle: string;
}) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: 12,
        marginBottom: 16,
      }}
    >
      <div>
        <h3 style={{ margin: 0, fontSize: 15 }}>{title}</h3>

        <div
          style={{
            marginTop: 4,
            fontSize: 12.5,
            color: "var(--color-text-muted)",
          }}
        >
          {subtitle}
        </div>
      </div>

      <div style={{ textAlign: "right" }}>
        <div style={{ fontSize: 11.5, color: "var(--color-text-muted)" }}>
          {valueLabel}
        </div>

        <div style={{ fontWeight: 700, fontSize: 16 }}>{value}</div>
      </div>
    </div>
  );
}

/* ============================================================
   EMPTY ROW
============================================================ */

function EmptyRow({ text }: { text: string }) {
  return (
    <div
      style={{
        color: "var(--color-text-muted)",
        fontSize: 13.5,
        padding: "12px 0",
      }}
    >
      {text}
    </div>
  );
}

/* ============================================================
   STYLES
============================================================ */

const tableHeaderStyle: React.CSSProperties = {
  textAlign: "left",
  padding: "10px",
  borderBottom: "1px solid var(--color-border)",
  color: "var(--color-text-muted)",
  fontSize: 11.5,
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.03em",
};

const tableCellStyle: React.CSSProperties = {
  padding: "13px 10px",
  borderBottom: "1px solid var(--color-border)",
  verticalAlign: "middle",
};

const linkStyle: React.CSSProperties = {
  fontSize: 12,
  color: "var(--color-primary, #6c4ef6)",
  textDecoration: "none",
  fontWeight: 600,
};

/* ============================================================
   HELPERS
============================================================ */

function getRangeStatus(
  value: number | null,
  minimum: number,
  maximum: number
): SensorStatus {
  if (value === null || !Number.isFinite(Number(value))) {
    return "unavailable";
  }

  if (value < minimum) return "low";
  if (value > maximum) return "high";

  return "normal";
}

function getRangeLabel(range: RangeOption) {
  const labels: Record<RangeOption, string> = {
    "6h": "Last 6 hours",
    "12h": "Last 12 hours",
    "24h": "Last 24 hours",
    "3d": "Last 3 days",
    "7d": "Last 7 days",
  };

  return labels[range];
}

/* Start date is treated as Day 1.
   Progress is calculated against a planned 168-hour duration. */

function getBatchProgress(startDate: string | null) {
  if (!startDate) return null;

  const start = new Date(startDate);
  if (Number.isNaN(start.getTime())) return null;

  const elapsedMs = Math.max(0, Date.now() - start.getTime());
  const totalMs = 7 * DAY_MS;

  const elapsedHours = Math.floor(elapsedMs / (60 * 60 * 1000));
  const day = Math.floor(elapsedMs / DAY_MS) + 1;
  const percent = Math.min(
    100,
    Math.round((elapsedMs / totalMs) * 100)
  );

  const remainingMs = Math.max(0, totalMs - elapsedMs);
  const remainingDays = Math.floor(remainingMs / DAY_MS);
  const remainingHours = Math.floor(
    (remainingMs % DAY_MS) / (60 * 60 * 1000)
  );

  return {
    day,
    percent,
    elapsedText: `${elapsedHours} hour${elapsedHours === 1 ? "" : "s"} elapsed`,
    remainingText:
      remainingMs <= 0
        ? "7-day target reached"
        : `${remainingDays}d ${remainingHours}h remaining`,
  };
}

function formatDate(dateString: string) {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return "Unknown";

  return date.toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function timeAgo(dateString: string) {
  const diffMs = Date.now() - new Date(dateString).getTime();
  const mins = Math.floor(diffMs / 60000);

  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;

  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;

  return `${Math.floor(hours / 24)}d ago`;
}