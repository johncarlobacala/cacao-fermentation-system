"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";

/* ============================================================
   TYPES
   ============================================================ */

interface Farm {
  id: string;
  name: string;
  location: string | null;
  size_hectares: number | null;
}

interface Batch {
  id: string;
  batch_code: string;
  variety: string;
  method: string;
  size_kg: string;
  start_date: string;
  completed_at: string | null;
  status: string;
}

interface AlertRow {
  id: string;
  alert_type: string;
  temperature_value: number | null;
  ph_value: number | null;
  humidity_value: number | null;
  status: string;
  created_at: string;
}

/* ============================================================
   SETTINGS / HELPERS
   ============================================================ */

const POLL_MS = 15_000; // backup refresh every 15 seconds

function fermentationDay(startDate: string) {
  const diffDays = Math.floor(
    (Date.now() - new Date(startDate).getTime()) / (1000 * 60 * 60 * 24)
  );
  return Math.max(1, diffDays + 1);
}

function formatAlertType(alertType: string) {
  return alertType
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function alertValue(a: AlertRow) {
  if (a.temperature_value != null) return `${a.temperature_value}°C`;
  if (a.ph_value != null) return `pH ${a.ph_value}`;
  if (a.humidity_value != null) return `${a.humidity_value}%`;
  return null;
}

/* ============================================================
   PAGE
   ============================================================ */

export default function MyFarmPage() {
  const supabase = useMemo(() => createClient(), []);

  const [userId, setUserId] = useState<string | null>(null);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [tab, setTab] = useState<"active" | "completed">("active");
  const [loading, setLoading] = useState(true);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  /* ----------------------------------------------------------
     FETCHERS
  ---------------------------------------------------------- */

  async function fetchFarms(uid: string) {
    const { data, error } = await supabase
      .from("farms")
      .select("id, name, location, size_hectares")
      .eq("farmer_id", uid);

    if (error) {
      console.error("Farms error:", error);
      return;
    }
    setFarms(data ?? []);
  }

  async function fetchBatches(uid: string) {
    const { data, error } = await supabase
      .from("fermentation_batches")
      .select(
        "id, batch_code, variety, method, size_kg, start_date, completed_at, status"
      )
      .eq("farmer_id", uid)
      .order("start_date", { ascending: false });

    if (error) {
      console.error("Batches error:", error);
      return;
    }
    setBatches(data ?? []);
  }

  async function fetchAlerts(uid: string) {
    const { data, error } = await supabase
      .from("alerts")
      .select(
        "id, alert_type, temperature_value, ph_value, humidity_value, status, created_at, fermentation_batches!inner(farmer_id)"
      )
      .eq("fermentation_batches.farmer_id", uid)
      .order("created_at", { ascending: false })
      .limit(20);

    if (error) {
      console.error("Alerts error:", error);
      return;
    }
    setAlerts((data as any) ?? []);
  }

  async function refreshAll(uid: string) {
    await Promise.all([fetchFarms(uid), fetchBatches(uid), fetchAlerts(uid)]);
  }

  /* ----------------------------------------------------------
     INITIAL LOAD
  ---------------------------------------------------------- */

  useEffect(() => {
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        setLoading(false);
        return;
      }

      setUserId(user.id);
      await refreshAll(user.id);
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ----------------------------------------------------------
     REALTIME (no page reload needed)
  ---------------------------------------------------------- */

  useEffect(() => {
    if (!userId) return;

    const channel = supabase
      .channel(`my-farm-${userId}`)

      // Batches (new batch, completed, updated)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "fermentation_batches",
          filter: `farmer_id=eq.${userId}`,
        },
        () => {
          fetchBatches(userId);
        }
      )

      // Farm details
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "farms",
          filter: `farmer_id=eq.${userId}`,
        },
        () => {
          fetchFarms(userId);
        }
      )

      // Alerts (alerts have no farmer_id, so refetch; RLS limits what arrives)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "alerts" },
        () => {
          fetchAlerts(userId);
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
  }, [userId, supabase]);

  /* ----------------------------------------------------------
     POLLING BACKUP
  ---------------------------------------------------------- */

  useEffect(() => {
    if (!userId) return;

    const refresh = () => refreshAll(userId);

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
  }, [userId]);

  /* ----------------------------------------------------------
     MARK COMPLETE
  ---------------------------------------------------------- */

  async function handleMarkComplete(batchId: string) {
    if (!userId) return;

    const ok = window.confirm(
      "Mark this batch as complete? This cannot be undone."
    );
    if (!ok) return;

    setCompletingId(batchId);
    setErrorMsg(null);

    const { error } = await supabase.rpc("mark_batch_complete", {
      p_batch_id: batchId,
      p_completed_by: userId,
    });

    if (error) {
      console.error("Mark complete error:", error);
      setErrorMsg("Could not mark the batch as complete. Please try again.");
    }

    setCompletingId(null);
    fetchBatches(userId);
  }

  /* ----------------------------------------------------------
     DERIVED
  ---------------------------------------------------------- */

  const activeBatches = batches.filter((b) => b.status === "ongoing");
  const completedBatches = batches.filter((b) => b.status === "completed");

  if (loading) return <div className="card">Loading your farm...</div>;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>My farm</h1>
          <div className="page-subtitle">
            Farm details and fermentation batches
          </div>
        </div>
      </div>

      {/* FARMS */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 16,
          marginBottom: 20,
        }}
      >
        {farms.length === 0 && (
          <div className="card">
            <p style={{ color: "var(--color-text-muted)" }}>
              No farm registered yet. Ask your admin to register one for your
              account.
            </p>
          </div>
        )}

        {farms.map((f) => (
          <div className="card" key={f.id}>
            <div className="stat-card-label">Farm name</div>
            <div style={{ fontWeight: 700, fontSize: 17, marginBottom: 10 }}>
              {f.name}
            </div>
            <div style={{ fontSize: 13.5, color: "var(--color-text-muted)" }}>
              {f.location ?? "No location set"} ·{" "}
              {f.size_hectares ? `${f.size_hectares} ha` : "size not set"}
            </div>
          </div>
        ))}
      </div>

      {/* BATCHES */}
      <div className="card" style={{ marginBottom: 20 }}>
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <button
            className={tab === "active" ? "btn-primary" : "btn-secondary"}
            style={{ padding: "8px 16px", fontSize: 13 }}
            onClick={() => setTab("active")}
          >
            Active ({activeBatches.length})
          </button>
          <button
            className={tab === "completed" ? "btn-primary" : "btn-secondary"}
            style={{ padding: "8px 16px", fontSize: 13 }}
            onClick={() => setTab("completed")}
          >
            Completed ({completedBatches.length})
          </button>
        </div>

        {errorMsg && (
          <div
            style={{
              marginBottom: 12,
              fontSize: 13,
              color: "#ef4444",
            }}
          >
            {errorMsg}
          </div>
        )}

        {tab === "active" &&
          (activeBatches.length === 0 ? (
            <div style={{ color: "var(--color-text-muted)", fontSize: 14 }}>
              No active batches.
            </div>
          ) : (
            activeBatches.map((b) => (
              <div
                key={b.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  padding: "12px 0",
                  borderBottom: "1px solid var(--color-border)",
                }}
              >
                <div>
                  <div style={{ fontWeight: 600 }}>
                    {b.batch_code}{" "}
                    <span
                      className="badge badge-info"
                      style={{ marginLeft: 6 }}
                    >
                      Day {fermentationDay(b.start_date)}
                    </span>
                  </div>
                  <div
                    style={{ fontSize: 13, color: "var(--color-text-muted)" }}
                  >
                    {b.variety} · {b.method} · {b.size_kg}kg · started{" "}
                    {new Date(b.start_date).toLocaleDateString()}
                  </div>
                </div>

                <button
                  className="btn-secondary"
                  disabled={completingId === b.id}
                  onClick={() => handleMarkComplete(b.id)}
                >
                  {completingId === b.id ? "Marking..." : "Mark as complete"}
                </button>
              </div>
            ))
          ))}

        {tab === "completed" &&
          (completedBatches.length === 0 ? (
            <div style={{ color: "var(--color-text-muted)", fontSize: 14 }}>
              No completed batches yet.
            </div>
          ) : (
            completedBatches.map((b) => (
              <div
                key={b.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  padding: "12px 0",
                  borderBottom: "1px solid var(--color-border)",
                }}
              >
                <div>
                  <div style={{ fontWeight: 600 }}>{b.batch_code}</div>
                  <div
                    style={{ fontSize: 13, color: "var(--color-text-muted)" }}
                  >
                    Completed{" "}
                    {b.completed_at
                      ? new Date(b.completed_at).toLocaleDateString()
                      : "—"}
                  </div>
                </div>

                <a
                  href="/farmer/reports"
                  className="btn-secondary"
                  style={{ fontSize: 12 }}
                >
                  View report
                </a>
              </div>
            ))
          ))}
      </div>

      {/* ALERT HISTORY */}
      <div className="card">
        <h3 style={{ marginBottom: 14, fontSize: 15 }}>Alert history</h3>

        {alerts.length === 0 && (
          <div style={{ color: "var(--color-text-muted)", fontSize: 14 }}>
            No alerts recorded.
          </div>
        )}

        {alerts.map((a) => {
          const value = alertValue(a);

          return (
            <div
              key={a.id}
              style={{
                padding: "10px 0",
                borderBottom: "1px solid var(--color-border)",
              }}
            >
              <div style={{ fontSize: 14 }}>
                {formatAlertType(a.alert_type)}
                {value ? ` — ${value}` : ""}
              </div>

              <div
                style={{ fontSize: 12.5, color: "var(--color-text-muted)" }}
              >
                {new Date(a.created_at).toLocaleString()} ·{" "}
                <span
                  className={`badge ${
                    a.status === "active" ? "badge-danger" : "badge-success"
                  }`}
                  style={{ marginLeft: 4 }}
                >
                  {a.status}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* NOTE: farm name/location/size are shown read-only. The current RLS policy
   ("Admins update farms") only lets admins update the `farms` table, so a
   farmer-side edit form would fail silently on save. If you want farmers to
   edit their own farm details, add this policy in Supabase SQL editor first:

   create policy "Farmers update own farm" on public.farms
     for update using (farmer_id = auth.uid());

   Then this page can add editable inputs + a supabase.from('farms').update(...) call. */