"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { StatCard } from "@/components/ui/StatCard";
import { SimpleLineChart } from "@/components/ui/SimpleLineChart";

/* ============================================================
   TYPES
============================================================ */

type Alert = {
  id: string;
  alert_type: string;
  temperature_value: number;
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
  completed_at: string;
};

type Reading = {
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

/* ============================================================
   SETTINGS
============================================================ */

const DAY_MS = 24 * 60 * 60 * 1000;
const READINGS_LIMIT = 200; // max points kept for the charts
const POLL_MS = 10_000; // backup refresh every 10 seconds
const SENSOR_ONLINE_WINDOW_MS = 5 * 60 * 1000; // online = reading within 5 min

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

  /* ----------------------------------------------------------
     SENSOR READINGS (last 24h, newest 200, shown oldest -> newest)
  ---------------------------------------------------------- */
  async function fetchReadings(): Promise<Reading[]> {
    const { data, error } = await supabase
      .from("sensor_readings")
      .select("temperature, ph, humidity, recorded_at")
      .gte("recorded_at", new Date(Date.now() - DAY_MS).toISOString())
      .order("recorded_at", { ascending: false }) // newest first
      .limit(READINGS_LIMIT);

    if (error) {
      console.error("Sensor readings error:", error);
      return [];
    }

    return ((data as Reading[]) ?? []).reverse(); // oldest -> newest
  }

  /* ----------------------------------------------------------
     SENSOR ONLINE / OFFLINE (automatic)
     A sensor is ONLINE if it sent a reading in the last 5 minutes.
  ---------------------------------------------------------- */
  async function fetchSensorStatus() {
    const [totalRes, recentRes] = await Promise.all([
      supabase.from("sensors").select("*", { count: "exact", head: true }),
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
      (recentRes.data ?? []).map((r: any) => r.sensor_id).filter(Boolean)
    );
    const online = Math.min(onlineIds.size, total);

    setSensorsOnline(online);
    setSensorsOffline(Math.max(total - online, 0));
  }

  /* ----------------------------------------------------------
     ACTIVE FERMENTATION BATCHES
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
    if (!batches || batches.length === 0) return [];

    const farmerIds = Array.from(
      new Set(batches.map((b: any) => b.farmer_id).filter(Boolean))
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

    const profileMap = new Map(profiles.map((p) => [p.id, p]));

    return batches.map((batch: any) => ({
      id: batch.id,
      batch_code: batch.batch_code,
      farmer_id: batch.farmer_id ?? null,
      start_date: batch.start_date ?? null,
      status: batch.status,
      completed_at: batch.completed_at ?? null,
      farmer_name:
        (batch.farmer_id && profileMap.get(batch.farmer_id)?.full_name) ||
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
    if (!schedules || schedules.length === 0) return [];

    const batchIds = Array.from(
      new Set(schedules.map((s: any) => s.batch_id).filter(Boolean))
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
      new Set(batches.map((b) => b.farmer_id).filter(Boolean))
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

    const batchMap = new Map(batches.map((b) => [b.id, b]));
    const profileMap = new Map(farmerProfiles.map((p) => [p.id, p]));

    return schedules.map((schedule: any) => {
      const batch = batchMap.get(schedule.batch_id);
      const profile = batch ? profileMap.get(batch.farmer_id) : undefined;

      return {
        id: schedule.id,
        turning_number: schedule.turning_number,
        scheduled_at: schedule.scheduled_at,
        status: schedule.status,
        fermentation_batches: batch
          ? {
              batch_code: batch.batch_code,
              farmer_id: batch.farmer_id,
              profiles: profile ? { full_name: profile.full_name } : null,
            }
          : null,
      };
    });
  }

  /* ----------------------------------------------------------
     SMALL REFRESH HELPERS (used by load, realtime, and polling)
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
    const [
      { count: fCount },
      { count: farmC },
      turningsResult,
      recentReadings,
      activeBatchesResult,
    ] = await Promise.all([
      supabase
        .from("profiles")
        .select("*", { count: "exact", head: true })
        .eq("role", "farmer"),
      supabase.from("farms").select("*", { count: "exact", head: true }),
      fetchUpcomingTurnings(),
      fetchReadings(),
      fetchActiveBatches(),
      fetchActiveBatchCount(),
      fetchSensorStatus(),
      fetchRecentAlerts(),
      fetchCompleted(),
    ]);

    setFarmerCount(fCount ?? 0);
    setFarmCount(farmC ?? 0);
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
     REALTIME (no page reload needed)
  ---------------------------------------------------------- */
  useEffect(() => {
    const channel = supabase
      .channel("admin-dashboard")

      // New sensor reading from ESP32
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "sensor_readings" },
        (payload) => {
          const row = payload.new as Reading;

          setReadings((prev) => {
            const cutoff = Date.now() - DAY_MS;
            return [...prev, row]
              .filter((r) => new Date(r.recorded_at).getTime() >= cutoff)
              .sort(
                (a, b) =>
                  new Date(a.recorded_at).getTime() -
                  new Date(b.recorded_at).getTime()
              )
              .slice(-READINGS_LIMIT);
          });

          fetchSensorStatus();
        }
      )

      // Alerts
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "alerts" },
        () => {
          fetchRecentAlerts();
        }
      )

      // Turning schedules
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "turning_schedules" },
        () => {
          fetchUpcomingTurnings().then(setUpcomingTurnings);
        }
      )

      // Fermentation batches
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "fermentation_batches" },
        () => {
          fetchActiveBatchCount();
          fetchActiveBatches().then(setActiveBatches);
          fetchCompleted();
        }
      )

      // Sensors
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "sensors" },
        () => {
          fetchSensorStatus();
        }
      )

      // Notifications
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "notifications" },
        () => {
          loadUnreadNotifications();
        }
      )

      .subscribe((status) => {
        // Should print "SUBSCRIBED" in the browser console.
        console.log("Realtime status:", status);
      });

    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase]);

  /* ----------------------------------------------------------
     POLLING BACKUP
     Keeps the dashboard fresh even if realtime disconnects or
     the browser tab was sleeping.
  ---------------------------------------------------------- */
  useEffect(() => {
    const refresh = () => {
      fetchReadings().then(setReadings);
      fetchSensorStatus();
      fetchRecentAlerts();
    };

    const id = setInterval(refresh, POLL_MS);

    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ----------------------------------------------------------
     CHART DATA
  ---------------------------------------------------------- */
  const timeLabel = (iso: string) =>
    new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

  const buildPoints = (key: "temperature" | "ph" | "humidity") =>
    readings
      .filter((r) => r[key] !== null && r[key] !== undefined)
      .map((r) => ({
        label: timeLabel(r.recorded_at),
        value: Number(r[key]),
      }));

  const chartPoints = buildPoints("temperature");
  const phChartPoints = buildPoints("ph");
  const humidityChartPoints = buildPoints("humidity");

  /* ----------------------------------------------------------
     LATEST VALUES
     Uses the newest NON-NULL value for each sensor type.
  ---------------------------------------------------------- */
  const latestOf = (key: "temperature" | "ph" | "humidity") =>
    [...readings].reverse().find((r) => r[key] != null)?.[key] ?? null;

  const t = latestOf("temperature");
  const p = latestOf("ph");
  const h = latestOf("humidity");

  const latestTemperature = t != null ? `${Number(t).toFixed(1)}°C` : "—";
  const latestPh = p != null ? Number(p).toFixed(2) : "—";
  const latestHumidity = h != null ? `${Number(h).toFixed(1)}%` : "—";

  const latestReading =
    readings.length > 0 ? readings[readings.length - 1] : null;

  const lastUpdated = latestReading?.recorded_at
    ? new Date(latestReading.recorded_at).toLocaleString([], {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "No readings yet";

  const systemOperational = sensorsOnline > 0;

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
              <span>
                {systemOperational
                  ? "System Operational"
                  : "No sensors online"}
              </span>
            </div>

            <div
              style={{
                fontSize: 12.5,
                color: "var(--color-text-muted)",
              }}
            >
              Last updated:{" "}
              <strong
                style={{ color: "var(--color-text)", fontWeight: 600 }}
              >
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
          color={sensorsOffline ? "red" : "green"}
        />
      </div>

      {/* CURRENT SENSOR VALUES */}
      <div className="stat-grid" style={{ marginBottom: 20 }}>
        <StatCard
          label="Current temperature"
          value={latestTemperature}
          color="red"
        />
        <StatCard label="Current pH" value={latestPh} color="blue" />
        <StatCard
          label="Current humidity"
          value={latestHumidity}
          color="green"
        />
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
            <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
              <div
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 8,
                  background: "rgba(108, 78, 246, 0.10)",
                  color: "var(--color-primary, #6c4ef6)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 2v20" />
                  <path d="M17 5c-2.5 1-4 2.7-5 5" />
                  <path d="M7 5c2.5 1-4 2.7-5 5" />
                  <path d="M17 19c-2.5-1-4-2.7-5-5" />
                  <path d="M7 19c2.5-1-4-2.7-5-5" />
                </svg>
              </div>

              <h3 style={{ margin: 0, fontSize: 16 }}>
                Active Fermentation Progress
              </h3>
            </div>

            <div
              style={{
                marginTop: 4,
                marginLeft: 39,
                fontSize: 12.5,
                color: "var(--color-text-muted)",
              }}
            >
              Current fermentation day of active cacao batches
            </div>
          </div>

          <a
            href="/admin/batches"
            className="btn-secondary"
            style={{ padding: "7px 12px", fontSize: 12, whiteSpace: "nowrap" }}
          >
            View all →
          </a>
        </div>

        {activeBatches.length === 0 ? (
          <div
            style={{
              padding: "30px 16px",
              textAlign: "center",
              color: "var(--color-text-muted)",
              fontSize: 13.5,
              border: "1px dashed var(--color-border)",
              borderRadius: 10,
            }}
          >
            No active fermentation batches.
          </div>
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
                  const day = getFermentationDay(batch.start_date);

                  return (
                    <tr key={batch.id}>
                      {/* Batch */}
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

                      {/* Farmer */}
                      <td style={tableCellStyle}>{batch.farmer_name}</td>

                      {/* Day */}
                      <td style={tableCellStyle}>
                        {day !== null ? (
                          <div>
                            <div style={{ fontWeight: 700, fontSize: 14 }}>
                              Day {day}
                            </div>
                            <div
                              style={{
                                marginTop: 3,
                                fontSize: 11.5,
                                color: "var(--color-text-muted)",
                              }}
                            >
                              Elapsed fermentation
                            </div>
                          </div>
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

                      {/* Progress (no fake total duration) */}
                      <td style={tableCellStyle}>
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
                              height: 7,
                              background: "rgba(108, 78, 246, 0.08)",
                              borderRadius: 999,
                              overflow: "hidden",
                              minWidth: 90,
                            }}
                          >
                            <div
                              style={{
                                width: "28%",
                                height: "100%",
                                background: "var(--color-primary, #6c4ef6)",
                                borderRadius: 999,
                                opacity: 0.45,
                              }}
                            />
                          </div>
                          <span
                            style={{
                              fontSize: 12,
                              color: "var(--color-text-muted)",
                              whiteSpace: "nowrap",
                            }}
                          >
                            Elapsed
                          </span>
                        </div>
                        <div
                          style={{
                            marginTop: 5,
                            fontSize: 11,
                            color: "var(--color-text-muted)",
                          }}
                        >
                          Total duration unavailable
                        </div>
                      </td>

                      {/* Status */}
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
                            textTransform: "capitalize",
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
                          {batch.status}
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

      {/* TEMPERATURE TREND */}
      <div className="card" style={{ marginBottom: 20 }}>
        <TrendHeader
          title="Temperature Trend"
          valueLabel="Current"
          value={latestTemperature}
        />

        {chartPoints.length > 0 ? (
          <SimpleLineChart points={chartPoints} />
        ) : (
          <EmptyRow text="No readings yet." />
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
        <div className="card">
          <TrendHeader
            title="pH Trend"
            valueLabel="Latest"
            value={latestPh}
          />
          {phChartPoints.length > 0 ? (
            <SimpleLineChart points={phChartPoints} />
          ) : (
            <EmptyRow text="No pH readings yet." />
          )}
        </div>

        <div className="card">
          <TrendHeader
            title="Humidity Trend"
            valueLabel="Latest"
            value={latestHumidity}
          />
          {humidityChartPoints.length > 0 ? (
            <SimpleLineChart points={humidityChartPoints} />
          ) : (
            <EmptyRow text="No humidity readings yet." />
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
        {/* Recent Alerts */}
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

          {!recentAlerts.length && <EmptyRow text="No alerts recorded." />}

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
                  {alert.fermentation_batches?.batch_code}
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
                  : "Low temperature"}{" "}
                — {alert.temperature_value}°C
              </div>
            </div>
          ))}
        </div>

        {/* Upcoming Turnings */}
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
                  {turning.fermentation_batches?.batch_code} — Turning #
                  {turning.turning_number}
                </div>

                <div
                  style={{
                    fontSize: 13,
                    color: "var(--color-text-muted)",
                    marginTop: 3,
                  }}
                >
                  {turning.fermentation_batches?.profiles?.full_name} ·{" "}
                  {new Date(turning.scheduled_at).toLocaleString([], {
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

        {/* Recently Completed */}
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
                  ? new Date(batch.completed_at).toLocaleDateString()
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
   SMALL COMPONENTS
============================================================ */

function TrendHeader({
  title,
  valueLabel,
  value,
}: {
  title: string;
  valueLabel: string;
  value: string;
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
          Last 24 hours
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

function EmptyRow({ text }: { text: string }) {
  return (
    <div
      style={{
        color: "var(--color-text-muted)",
        fontSize: 13.5,
        padding: "8px 0",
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
  padding: "10px 10px",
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

/* Start date = Day 1. Calculates only the elapsed day. */
function getFermentationDay(startDate: string | null): number | null {
  if (!startDate) return null;

  const start = new Date(startDate);
  if (Number.isNaN(start.getTime())) return null;

  const today = new Date();
  const startDay = new Date(
    start.getFullYear(),
    start.getMonth(),
    start.getDate()
  );
  const currentDay = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate()
  );

  const elapsedDays = Math.floor(
    (currentDay.getTime() - startDay.getTime()) / DAY_MS
  );

  return Math.max(1, elapsedDays + 1);
}

function formatDate(dateString: string) {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return "Unknown";

  return date.toLocaleDateString([], {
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