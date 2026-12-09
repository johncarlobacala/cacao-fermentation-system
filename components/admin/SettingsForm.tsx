
"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";

interface ThresholdValue {
  min: number;
  max: number;
}

interface IntervalsValue {
  first: number;
  second: number;
  optional_interval: number;
}

interface NotifPrefsValue {
  email: boolean;
  in_app: boolean;
}

export function SettingsForm() {
  // Keep the Supabase client stable between renders
  const supabase = useMemo(() => createClient(), []);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [threshold, setThreshold] = useState<ThresholdValue>({
    min: 40,
    max: 45,
  });

  const [intervals, setIntervals] = useState<IntervalsValue>({
    first: 48,
    second: 96,
    optional_interval: 24,
  });

  const [notifPrefs, setNotifPrefs] = useState<NotifPrefsValue>({
    email: true,
    in_app: true,
  });

  useEffect(() => {
    let isMounted = true;

    async function loadSettings() {
      const { data, error: fetchError } = await supabase
        .from("settings")
        .select("key, value")
        .in("key", [
          "temperature_threshold",
          "turning_intervals_hours",
          "admin_notification_preferences",
        ]);

      if (!isMounted) return;

      if (fetchError) {
        setError(fetchError.message);
        setLoading(false);
        return;
      }

      data?.forEach((row) => {
        if (row.key === "temperature_threshold") {
          const saved = row.value as ThresholdValue;

          setThreshold({
            min: Number(saved?.min ?? 40),
            max: Number(saved?.max ?? 45),
          });
        }

        if (row.key === "turning_intervals_hours") {
          const saved = row.value as IntervalsValue;

          setIntervals({
            first: Number(saved?.first ?? 48),
            second: Number(saved?.second ?? 96),
            optional_interval: Number(
              saved?.optional_interval ?? 24
            ),
          });
        }

        if (row.key === "admin_notification_preferences") {
          const saved = row.value as NotifPrefsValue;

          setNotifPrefs({
            email: saved?.email ?? true,
            in_app: saved?.in_app ?? true,
          });
        }
      });

      setLoading(false);
    }

    loadSettings();

    return () => {
      isMounted = false;
    };
  }, [supabase]);

  async function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    setError(null);
    setSuccess(null);

    if (
      !Number.isFinite(threshold.min) ||
      !Number.isFinite(threshold.max) ||
      threshold.min >= threshold.max
    ) {
      setError(
        "Minimum temperature must be lower than maximum temperature."
      );
      return;
    }

    if (
      !Number.isFinite(intervals.first) ||
      !Number.isFinite(intervals.second) ||
      !Number.isFinite(intervals.optional_interval) ||
      intervals.first <= 0 ||
      intervals.second <= 0 ||
      intervals.optional_interval <= 0
    ) {
      setError("All turning intervals must be greater than zero.");
      return;
    }

    setSaving(true);

    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError) throw authError;

      if (!user) {
        throw new Error("Please log in again before saving settings.");
      }

      const upserts = [
        {
          key: "temperature_threshold",
          value: {
            min: threshold.min,
            max: threshold.max,
          },
          updated_by: user.id,
        },
        {
          key: "turning_intervals_hours",
          value: intervals,
          updated_by: user.id,
        },
        {
          key: "admin_notification_preferences",
          value: notifPrefs,
          updated_by: user.id,
        },
      ];

      const { error: upsertError } = await supabase
        .from("settings")
        .upsert(upserts, { onConflict: "key" });

      if (upsertError) throw upsertError;

      setSuccess("Settings saved successfully!");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to save settings."
      );
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <div className="card">Loading settings...</div>;
  }

  return (
    <form onSubmit={handleSave}>
      {error && <div className="form-error">{error}</div>}
      {success && <div className="form-success">{success}</div>}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
          gap: 16,
        }}
      >
        {/* TEMPERATURE THRESHOLDS */}
        <div className="card">
          <h3 style={{ marginBottom: 8, fontSize: 15 }}>
            Temperature thresholds
          </h3>

          <p style={{ fontSize: 12, color: "#777", marginBottom: 16 }}>
            Set the cacao bean temperature target range.
          </p>

          <div className="field-group">
            <label className="field-label">Minimum °C</label>
            <input
              type="number"
              step="0.1"
              className="text-input"
              value={threshold.min}
              onChange={(e) =>
                setThreshold({
                  ...threshold,
                  min: Number(e.target.value),
                })
              }
              required
            />
          </div>

          <div className="field-group" style={{ marginBottom: 0 }}>
            <label className="field-label">Maximum °C</label>
            <input
              type="number"
              step="0.1"
              className="text-input"
              value={threshold.max}
              onChange={(e) =>
                setThreshold({
                  ...threshold,
                  max: Number(e.target.value),
                })
              }
              required
            />
          </div>

          <p style={{ fontSize: 11, color: "#777", marginTop: 12 }}>
            Below {threshold.min}°C: Low Temperature
            <br />
            {threshold.min}–{threshold.max}°C: Normal Temperature
            <br />
            Above {threshold.max}°C: High Temperature
          </p>
        </div>

        {/* TURNING INTERVALS */}
        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>
            Turning intervals (hours)
          </h3>

          <div className="field-group">
            <label className="field-label">1st turning</label>
            <input
              type="number"
              min="1"
              className="text-input"
              value={intervals.first}
              onChange={(e) =>
                setIntervals({
                  ...intervals,
                  first: Number(e.target.value),
                })
              }
              required
            />
          </div>

          <div className="field-group">
            <label className="field-label">2nd turning</label>
            <input
              type="number"
              min="1"
              className="text-input"
              value={intervals.second}
              onChange={(e) =>
                setIntervals({
                  ...intervals,
                  second: Number(e.target.value),
                })
              }
              required
            />
          </div>

          <div className="field-group" style={{ marginBottom: 0 }}>
            <label className="field-label">Optional interval</label>
            <input
              type="number"
              min="1"
              className="text-input"
              value={intervals.optional_interval}
              onChange={(e) =>
                setIntervals({
                  ...intervals,
                  optional_interval: Number(e.target.value),
                })
              }
              required
            />
          </div>
        </div>

        {/* NOTIFICATION PREFERENCES */}
        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>
            Notification preferences
          </h3>

          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              marginBottom: 14,
              fontSize: 14,
            }}
          >
            <input
              type="checkbox"
              checked={notifPrefs.email}
              onChange={(e) =>
                setNotifPrefs({
                  ...notifPrefs,
                  email: e.target.checked,
                })
              }
            />
            Email alerts
          </label>

          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              fontSize: 14,
            }}
          >
            <input
              type="checkbox"
              checked={notifPrefs.in_app}
              onChange={(e) =>
                setNotifPrefs({
                  ...notifPrefs,
                  in_app: e.target.checked,
                })
              }
            />
            In-app alerts
          </label>
        </div>
      </div>

      <button
        type="submit"
        className="btn-primary"
        style={{ marginTop: 20 }}
        disabled={saving}
      >
        {saving ? "Saving..." : "Save settings"}
      </button>
    </form>
  );
}
