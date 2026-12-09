
"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";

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
  size_kg: string | number;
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

type Tab = "active" | "completed";

const POLL_MS = 15000;

function fermentationDay(startDate: string) {
  const diffDays = Math.floor(
    (Date.now() - new Date(startDate).getTime()) /
      (1000 * 60 * 60 * 24)
  );

  return Math.max(1, diffDays + 1);
}

function formatDate(date: string) {
  return new Date(date).toLocaleDateString("en-PH", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatDateTime(date: string) {
  return new Date(date).toLocaleString("en-PH", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatAlertType(alertType: string) {
  return alertType
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function alertValue(alert: AlertRow) {
  if (alert.temperature_value != null) {
    return `${alert.temperature_value}°C`;
  }

  if (alert.ph_value != null) {
    return `pH ${alert.ph_value}`;
  }

  if (alert.humidity_value != null) {
    return `${alert.humidity_value}%`;
  }

  return "No sensor value";
}

function statusClass(status: string) {
  if (status === "ongoing") return "status-ongoing";
  if (status === "completed") return "status-completed";
  if (status === "active") return "status-active";
  return "status-default";
}

export default function MyFarmPage() {
  const supabase = useMemo(() => createClient(), []);

  const [userId, setUserId] = useState<string | null>(null);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);

  const [tab, setTab] = useState<Tab>("active");
  const [loading, setLoading] = useState(true);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  /* ============================================================
     FETCH DATA
  ============================================================ */

  const fetchFarms = useCallback(
    async (uid: string) => {
      const { data, error } = await supabase
        .from("farms")
        .select("id, name, location, size_hectares")
        .eq("farmer_id", uid)
        .order("name");

      if (error) {
        console.error("Farms error:", error);
        return;
      }

      setFarms(data ?? []);
    },
    [supabase]
  );

  const fetchBatches = useCallback(
    async (uid: string) => {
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

      setBatches((data as Batch[]) ?? []);
    },
    [supabase]
  );

  const fetchAlerts = useCallback(
    async (uid: string) => {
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

      setAlerts((data as unknown as AlertRow[]) ?? []);
    },
    [supabase]
  );

  const refreshAll = useCallback(
    async (uid: string) => {
      await Promise.all([
        fetchFarms(uid),
        fetchBatches(uid),
        fetchAlerts(uid),
      ]);
    },
    [fetchFarms, fetchBatches, fetchAlerts]
  );

  /* ============================================================
     INITIAL LOAD
  ============================================================ */

  useEffect(() => {
    let mounted = true;

    async function initialize() {
      setLoading(true);

      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();

      if (!mounted) return;

      if (error || !user) {
        setErrorMsg("Please sign in to view your farm information.");
        setLoading(false);
        return;
      }

      setUserId(user.id);
      await refreshAll(user.id);

      if (mounted) {
        setLoading(false);
      }
    }

    initialize();

    return () => {
      mounted = false;
    };
  }, [supabase, refreshAll]);

  /* ============================================================
     REALTIME
  ============================================================ */

  useEffect(() => {
    if (!userId) return;

    const channel = supabase
      .channel(`my-farm-${userId}`)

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

      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "alerts",
        },
        () => {
          fetchAlerts(userId);
        }
      )

      .subscribe((status) => {
        console.log("My Farm Realtime:", status);
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [
    userId,
    supabase,
    fetchFarms,
    fetchBatches,
    fetchAlerts,
  ]);

  /* ============================================================
     POLLING BACKUP
  ============================================================ */

  useEffect(() => {
    if (!userId) return;

    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        refreshAll(userId);
      }
    }, POLL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        refreshAll(userId);
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener(
        "visibilitychange",
        handleVisibility
      );
    };
  }, [userId, refreshAll]);

  /* ============================================================
     MARK BATCH COMPLETE
  ============================================================ */

  async function handleMarkComplete(batchId: string) {
    if (!userId) return;

    const confirmed = window.confirm(
      "Are you sure you want to mark this fermentation batch as complete?"
    );

    if (!confirmed) return;

    setCompletingId(batchId);
    setErrorMsg(null);
    setSuccessMsg(null);

    const { error } = await supabase.rpc("mark_batch_complete", {
      p_batch_id: batchId,
      p_completed_by: userId,
    });

    if (error) {
      console.error("Mark complete error:", error);

      setErrorMsg(
        "Unable to complete this batch. Please try again or contact your administrator."
      );
    } else {
      setSuccessMsg("Fermentation batch marked as completed successfully.");
      await fetchBatches(userId);
    }

    setCompletingId(null);
  }

  /* ============================================================
     DERIVED DATA
  ============================================================ */

  const activeBatches = batches.filter(
    (batch) => batch.status === "ongoing"
  );

  const completedBatches = batches.filter(
    (batch) => batch.status === "completed"
  );

  const totalFarmArea = farms.reduce(
    (total, farm) => total + (Number(farm.size_hectares) || 0),
    0
  );

  /* ============================================================
     LOADING
  ============================================================ */

  if (loading) {
    return (
      <div className="myfarm-loading">
        <div className="myfarm-spinner" />
        <p>Loading your farm information...</p>

        <style jsx>{`
          .myfarm-loading {
            min-height: 300px;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 12px;
            color: var(--color-text-muted);
          }

          .myfarm-spinner {
            width: 32px;
            height: 32px;
            border: 3px solid var(--color-border);
            border-top-color: #5b9b65;
            border-radius: 50%;
            animation: spin 0.8s linear infinite;
          }

          @keyframes spin {
            to {
              transform: rotate(360deg);
            }
          }
        `}</style>
      </div>
    );
  }

  /* ============================================================
     PAGE UI
  ============================================================ */

  return (
    <div className="myfarm-page">
      {/* HEADER */}
      <div className="page-header myfarm-header">
        <div>
          <h1>My Farm</h1>
          <div className="page-subtitle">
            Manage your farm information and monitor your cacao fermentation batches.
          </div>
        </div>

        <div className="live-indicator">
          <span className="live-dot" />
          Live monitoring
        </div>
      </div>

      {/* MESSAGES */}
      {errorMsg && (
        <div className="message message-error">
          <strong>Notice:</strong> {errorMsg}
          <button onClick={() => setErrorMsg(null)}>×</button>
        </div>
      )}

      {successMsg && (
        <div className="message message-success">
          <strong>Success:</strong> {successMsg}
          <button onClick={() => setSuccessMsg(null)}>×</button>
        </div>
      )}

      {/* OVERVIEW */}
      <section className="overview-grid">
        <div className="overview-card">
          <div className="overview-icon farm-icon">⌂</div>
          <div>
            <div className="overview-label">Registered Farms</div>
            <div className="overview-number">{farms.length}</div>
            <div className="overview-description">Your farm locations</div>
          </div>
        </div>

        <div className="overview-card">
          <div className="overview-icon active-icon">◷</div>
          <div>
            <div className="overview-label">Active Batches</div>
            <div className="overview-number">{activeBatches.length}</div>
            <div className="overview-description">Ongoing fermentation</div>
          </div>
        </div>

        <div className="overview-card">
          <div className="overview-icon completed-icon">✓</div>
          <div>
            <div className="overview-label">Completed Batches</div>
            <div className="overview-number">{completedBatches.length}</div>
            <div className="overview-description">Finished fermentation</div>
          </div>
        </div>

        <div className="overview-card">
          <div className="overview-icon area-icon">▦</div>
          <div>
            <div className="overview-label">Total Farm Area</div>
            <div className="overview-number">
              {totalFarmArea.toLocaleString("en-PH", {
                maximumFractionDigits: 2,
              })}
              <span className="unit"> ha</span>
            </div>
            <div className="overview-description">Combined farm size</div>
          </div>
        </div>
      </section>

      {/* FARM DETAILS */}
      <section className="section-container">
        <div className="section-heading">
          <div>
            <h2>Farm Details</h2>
            <p>Your registered farm information</p>
          </div>

          <span className="section-count">
            {farms.length} {farms.length === 1 ? "Farm" : "Farms"}
          </span>
        </div>

        {farms.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">⌂</div>
            <h3>No registered farm yet</h3>
            <p>
              Your farm information will appear here once your administrator
              registers your farm account.
            </p>
          </div>
        ) : (
          <div className="farm-grid">
            {farms.map((farm) => (
              <div className="farm-card" key={farm.id}>
                <div className="farm-card-top">
                  <div className="farm-symbol">⌂</div>
                  <span className="farm-tag">Registered</span>
                </div>

                <h3>{farm.name}</h3>

                <div className="farm-detail">
                  <span>Location</span>
                  <strong>{farm.location || "Not specified"}</strong>
                </div>

                <div className="farm-detail">
                  <span>Farm Area</span>
                  <strong>
                    {farm.size_hectares != null
                      ? `${farm.size_hectares} hectares`
                      : "Not specified"}
                  </strong>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* FERMENTATION BATCHES */}
      <section className="section-container">
        <div className="section-heading batch-heading">
          <div>
            <h2>Fermentation Batches</h2>
            <p>Track the progress of your cacao fermentation</p>
          </div>
        </div>

        <div className="batch-tabs">
          <button
            className={tab === "active" ? "batch-tab selected" : "batch-tab"}
            onClick={() => setTab("active")}
          >
            Active
            <span>{activeBatches.length}</span>
          </button>

          <button
            className={
              tab === "completed" ? "batch-tab selected" : "batch-tab"
            }
            onClick={() => setTab("completed")}
          >
            Completed
            <span>{completedBatches.length}</span>
          </button>
        </div>

        {tab === "active" && (
          <>
            {activeBatches.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">◷</div>
                <h3>No active fermentation batches</h3>
                <p>
                  New fermentation batches assigned to your account will
                  appear here.
                </p>
              </div>
            ) : (
              <div className="batch-list">
                {activeBatches.map((batch) => (
                  <div className="batch-card" key={batch.id}>
                    <div className="batch-main">
                      <div className="batch-title-row">
                        <h3>{batch.batch_code}</h3>
                        <span className="status-badge status-ongoing">
                          Ongoing
                        </span>
                      </div>

                      <div className="batch-meta">
                        <span>{batch.variety}</span>
                        <span>{batch.method}</span>
                        <span>{batch.size_kg} kg</span>
                      </div>

                      <div className="batch-progress-info">
                        <div>
                          <span className="meta-label">Fermentation Day</span>
                          <strong>Day {fermentationDay(batch.start_date)}</strong>
                        </div>

                        <div>
                          <span className="meta-label">Start Date</span>
                          <strong>{formatDate(batch.start_date)}</strong>
                        </div>
                      </div>
                    </div>

                    <div className="batch-actions">
                      <button
                        className="complete-button"
                        disabled={completingId === batch.id}
                        onClick={() => handleMarkComplete(batch.id)}
                      >
                        {completingId === batch.id
                          ? "Processing..."
                          : "Mark as Complete"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {tab === "completed" && (
          <>
            {completedBatches.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">✓</div>
                <h3>No completed batches yet</h3>
                <p>
                  Your completed fermentation batches will be listed here.
                </p>
              </div>
            ) : (
              <div className="batch-list">
                {completedBatches.map((batch) => (
                  <div className="batch-card completed-card" key={batch.id}>
                    <div className="batch-main">
                      <div className="batch-title-row">
                        <h3>{batch.batch_code}</h3>
                        <span className="status-badge status-completed">
                          Completed
                        </span>
                      </div>

                      <div className="batch-meta">
                        <span>{batch.variety}</span>
                        <span>{batch.method}</span>
                        <span>{batch.size_kg} kg</span>
                      </div>

                      <div className="batch-progress-info">
                        <div>
                          <span className="meta-label">Start Date</span>
                          <strong>{formatDate(batch.start_date)}</strong>
                        </div>

                        <div>
                          <span className="meta-label">Completed Date</span>
                          <strong>
                            {batch.completed_at
                              ? formatDate(batch.completed_at)
                              : "Not recorded"}
                          </strong>
                        </div>
                      </div>
                    </div>

                    <div className="batch-actions">
                      <a href="/farmer/reports" className="report-button">
                        View Reports →
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>

      {/* ALERT HISTORY */}
      <section className="section-container">
        <div className="section-heading">
          <div>
            <h2>Alert History</h2>
            <p>Recent notifications from your fermentation monitoring system</p>
          </div>

          <span className="section-count">
            {alerts.length} Records
          </span>
        </div>

        {alerts.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">♧</div>
            <h3>No alerts recorded</h3>
            <p>
              Sensor alerts related to your fermentation batches will appear
              here.
            </p>
          </div>
        ) : (
          <div className="alert-list">
            {alerts.map((alert) => {
              const isActive = alert.status === "active";

              return (
                <div className="alert-card" key={alert.id}>
                  <div className="alert-indicator">
                    <span className={isActive ? "alert-dot danger" : "alert-dot"} />
                  </div>

                  <div className="alert-content">
                    <div className="alert-title">
                      {formatAlertType(alert.alert_type)}
                    </div>

                    <div className="alert-value">
                      {alertValue(alert)}
                    </div>

                    <div className="alert-date">
                      {formatDateTime(alert.created_at)}
                    </div>
                  </div>

                  <span
                    className={`status-badge ${
                      isActive ? "status-active" : "status-completed"
                    }`}
                  >
                    {alert.status}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* STYLES */}
      <style jsx>{`
        .myfarm-page {
          display: flex;
          flex-direction: column;
          gap: 22px;
          padding-bottom: 30px;
        }

        .myfarm-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          flex-wrap: wrap;
        }

        .live-indicator {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 12px;
          font-weight: 600;
          color: #39834b;
          background: #edf7ef;
          padding: 8px 12px;
          border-radius: 30px;
        }

        .live-dot {
          width: 8px;
          height: 8px;
          background: #35a653;
          border-radius: 50%;
          box-shadow: 0 0 0 3px #d5efdb;
        }

        .overview-grid {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 14px;
        }

        .overview-card {
          display: flex;
          align-items: center;
          gap: 13px;
          padding: 18px;
          border: 1px solid var(--color-border);
          border-radius: 13px;
          background: var(--color-card, white);
          min-width: 0;
        }

        .overview-icon {
          width: 43px;
          height: 43px;
          flex-shrink: 0;
          display: grid;
          place-items: center;
          border-radius: 12px;
          font-size: 23px;
          font-weight: 700;
        }

        .farm-icon {
          background: #eaf3eb;
          color: #478451;
        }

        .active-icon {
          background: #fff4df;
          color: #bd8124;
        }

        .completed-icon {
          background: #e9f5ed;
          color: #398650;
        }

        .area-icon {
          background: #edf1fa;
          color: #627eae;
        }

        .overview-label {
          color: var(--color-text-muted);
          font-size: 12px;
          margin-bottom: 4px;
        }

        .overview-number {
          font-size: 25px;
          line-height: 1.2;
          font-weight: 750;
          color: var(--color-text);
        }

        .unit {
          font-size: 13px;
          font-weight: 500;
        }

        .overview-description {
          color: var(--color-text-muted);
          font-size: 11px;
          margin-top: 4px;
        }

        .section-container {
          background: var(--color-card, white);
          border: 1px solid var(--color-border);
          border-radius: 14px;
          padding: 20px;
          min-width: 0;
        }

        .section-heading {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          margin-bottom: 18px;
        }

        .section-heading h2 {
          font-size: 16px;
          font-weight: 700;
          margin: 0 0 5px;
          color: var(--color-text);
        }

        .section-heading p {
          margin: 0;
          font-size: 12.5px;
          color: var(--color-text-muted);
        }

        .section-count {
          padding: 6px 10px;
          background: var(--color-background, #f5f7f5);
          border-radius: 20px;
          color: var(--color-text-muted);
          font-size: 11px;
          font-weight: 600;
          white-space: nowrap;
        }

        .farm-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
          gap: 14px;
        }

        .farm-card {
          padding: 17px;
          border: 1px solid var(--color-border);
          border-radius: 12px;
          background: var(--color-background, #fafcf9);
        }

        .farm-card-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 13px;
        }

        .farm-symbol {
          display: grid;
          place-items: center;
          width: 38px;
          height: 38px;
          border-radius: 10px;
          background: #eaf3eb;
          color: #478451;
          font-size: 22px;
        }

        .farm-tag {
          color: #438451;
          background: #eaf5ed;
          font-size: 10px;
          font-weight: 700;
          padding: 5px 9px;
          border-radius: 20px;
        }

        .farm-card h3 {
          margin: 0 0 15px;
          font-size: 15px;
          font-weight: 700;
          color: var(--color-text);
        }

        .farm-detail {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 12px;
          padding: 9px 0;
          border-top: 1px solid var(--color-border);
          font-size: 12px;
        }

        .farm-detail span {
          color: var(--color-text-muted);
        }

        .farm-detail strong {
          text-align: right;
          font-weight: 600;
          color: var(--color-text);
          max-width: 65%;
        }

        .batch-tabs {
          display: flex;
          gap: 8px;
          border-bottom: 1px solid var(--color-border);
          margin-bottom: 16px;
        }

        .batch-tab {
          border: 0;
          background: transparent;
          padding: 10px 13px;
          display: flex;
          align-items: center;
          gap: 8px;
          color: var(--color-text-muted);
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          border-bottom: 2px solid transparent;
        }

        .batch-tab span {
          background: var(--color-background, #f1f3f1);
          padding: 3px 7px;
          border-radius: 20px;
          font-size: 10px;
        }

        .batch-tab.selected {
          color: #438451;
          border-bottom-color: #438451;
        }

        .batch-list {
          display: flex;
          flex-direction: column;
          gap: 12px;
        }

        .batch-card {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 18px;
          padding: 17px;
          border: 1px solid var(--color-border);
          border-radius: 12px;
          background: var(--color-card, white);
        }

        .batch-main {
          flex: 1;
          min-width: 0;
        }

        .batch-title-row {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 9px;
          margin-bottom: 8px;
        }

        .batch-title-row h3 {
          font-size: 15px;
          font-weight: 750;
          margin: 0;
          color: var(--color-text);
        }

        .status-badge {
          display: inline-flex;
          align-items: center;
          padding: 5px 9px;
          border-radius: 20px;
          font-size: 10px;
          font-weight: 700;
          text-transform: capitalize;
          white-space: nowrap;
        }

        .status-ongoing {
          background: #fff4df;
          color: #a66c16;
        }

        .status-completed {
          background: #e9f5ed;
          color: #398650;
        }

        .status-active {
          background: #fdeaea;
          color: #c33d3d;
        }

        .status-default {
          background: #f0f1f2;
          color: #666;
        }

        .batch-meta {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          color: var(--color-text-muted);
          font-size: 12px;
        }

        .batch-meta span:not(:last-child)::after {
          content: "·";
          margin-left: 8px;
        }

        .batch-progress-info {
          display: flex;
          flex-wrap: wrap;
          gap: 28px;
          margin-top: 16px;
        }

        .batch-progress-info div {
          display: flex;
          flex-direction: column;
          gap: 4px;
        }

        .meta-label {
          font-size: 10px;
          color: var(--color-text-muted);
        }

        .batch-progress-info strong {
          font-size: 12px;
          font-weight: 650;
          color: var(--color-text);
        }

        .batch-actions {
          flex-shrink: 0;
        }

        .complete-button,
        .report-button {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 9px 13px;
          border: 1px solid var(--color-border);
          border-radius: 8px;
          font-size: 11px;
          font-weight: 650;
          text-decoration: none;
          cursor: pointer;
          white-space: nowrap;
          background: var(--color-card, white);
          color: var(--color-text);
        }

        .complete-button:hover,
        .report-button:hover {
          background: var(--color-background, #f5f7f5);
        }

        .complete-button:disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }

        .report-button {
          color: #438451;
          border-color: #cfe4d2;
        }

        .alert-list {
          display: flex;
          flex-direction: column;
        }

        .alert-card {
          display: flex;
          align-items: center;
          gap: 13px;
          padding: 13px 2px;
          border-bottom: 1px solid var(--color-border);
        }

        .alert-card:last-child {
          border-bottom: 0;
        }

        .alert-indicator {
          width: 30px;
          height: 30px;
          display: grid;
          place-items: center;
          border-radius: 50%;
          background: var(--color-background, #f4f5f4);
          flex-shrink: 0;
        }

        .alert-dot {
          width: 8px;
          height: 8px;
          background: #48a064;
          border-radius: 50%;
        }

        .alert-dot.danger {
          background: #dc4848;
          box-shadow: 0 0 0 3px #fce7e7;
        }

        .alert-content {
          flex: 1;
          min-width: 0;
        }

        .alert-title {
          font-size: 12.5px;
          font-weight: 650;
          color: var(--color-text);
        }

        .alert-value {
          font-size: 12px;
          margin-top: 3px;
          color: var(--color-text-muted);
        }

        .alert-date {
          font-size: 10.5px;
          margin-top: 4px;
          color: var(--color-text-muted);
        }

        .empty-state {
          padding: 30px 15px;
          text-align: center;
          border: 1px dashed var(--color-border);
          border-radius: 11px;
          background: var(--color-background, #fafbfa);
        }

        .empty-icon {
          width: 43px;
          height: 43px;
          margin: 0 auto 10px;
          display: grid;
          place-items: center;
          border-radius: 50%;
          background: #eaf3eb;
          color: #478451;
          font-size: 23px;
        }

        .empty-state h3 {
          font-size: 13px;
          margin: 0 0 6px;
          color: var(--color-text);
        }

        .empty-state p {
          max-width: 390px;
          margin: 0 auto;
          font-size: 12px;
          line-height: 1.6;
          color: var(--color-text-muted);
        }

        .message {
          padding: 12px 14px;
          border-radius: 9px;
          font-size: 12px;
          display: flex;
          justify-content: space-between;
          gap: 12px;
        }

        .message button {
          border: 0;
          background: transparent;
          font-size: 17px;
          cursor: pointer;
          color: inherit;
        }

        .message-error {
          color: #b83232;
          background: #fff0f0;
          border: 1px solid #f4d1d1;
        }

        .message-success {
          color: #347747;
          background: #edf8ef;
          border: 1px solid #cfe8d3;
        }

        @media (max-width: 950px) {
          .overview-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }

        @media (max-width: 600px) {
          .section-container {
            padding: 14px;
          }

          .overview-grid {
            grid-template-columns: 1fr 1fr;
            gap: 9px;
          }

          .overview-card {
            padding: 12px 10px;
            gap: 9px;
          }

          .overview-icon {
            width: 34px;
            height: 34px;
            font-size: 18px;
          }

          .overview-number {
            font-size: 21px;
          }

          .overview-label {
            font-size: 10px;
          }

          .overview-description {
            font-size: 9px;
          }

          .batch-card {
            align-items: flex-start;
            flex-direction: column;
          }

          .batch-actions {
            width: 100%;
          }

          .complete-button,
          .report-button {
            width: 100%;
          }

          .batch-progress-info {
            gap: 18px;
          }

          .alert-card {
            align-items: flex-start;
          }
        }
      `}</style>
    </div>
  );
}
