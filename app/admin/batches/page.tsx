
"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";

/* ---------- Configuration ---------- */

const TIME_ZONE = "Asia/Manila";
const HOURS_24 = 24 * 60 * 60 * 1000;

const VARIETY_DURATIONS: Record<string, number> = {
  Forastero: 7,
  Trinitario: 6,
  Criollo: 3,
};

const SIZE_OPTIONS = [
  10, 20, 30, 40, 50, 60, 70, 80, 90, 100,
  110, 120, 130, 140, 150, 160, 170, 180, 190, 200,
];

const VARIETY_OPTIONS = ["Forastero", "Trinitario", "Criollo"];
const METHOD_OPTIONS = ["Wooden Box", "Heap", "Basket"];

function getDurationDays(variety: string) {
  return VARIETY_DURATIONS[variety] ?? 7;
}

/* ---------- Types ---------- */

type Farmer = {
  id: string;
  full_name: string;
};

type Farm = {
  id: string;
  name: string;
  farmer_id: string;
};

type Batch = {
  id: string;
  batch_code: string;
  farm_id: string;
  farmer_id: string;
  size_kg: number;
  variety: string;
  method: string;
  start_date: string;
  started_at: string | null;
  status: string;
  completed_at: string | null;
  notes: string | null;
  created_at: string;
  profiles?: { full_name: string } | null;
  farms?: { name: string } | null;
};

type FormState = {
  farmer_id: string;
  farm_id: string;
  size_kg: string;
  variety: string;
  method: string;
  start_date: string;
  start_time: string;
  notes: string;
};

/* ---------- Date Helpers ---------- */

function getManilaParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const values: Record<string, string> = {};

  parts.forEach((part) => {
    if (part.type !== "literal") values[part.type] = part.value;
  });

  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
  };
}

function getManilaDateTime() {
  return getManilaParts(new Date());
}

function toManilaISOString(date: string, time: string) {
  if (!date || !time) {
    throw new Error("Please select both start date and start time.");
  }

  const timestamp = new Date(`${date}T${time}:00+08:00`);

  if (Number.isNaN(timestamp.getTime())) {
    throw new Error("Invalid start date or time.");
  }

  return timestamp.toISOString();
}

function getManilaInputs(timestamp: string | null, fallbackDate?: string) {
  if (!timestamp) {
    const current = getManilaDateTime();

    return {
      date: fallbackDate?.slice(0, 10) || current.date,
      time: "08:00",
    };
  }

  const date = new Date(timestamp);

  if (Number.isNaN(date.getTime())) return getManilaDateTime();

  return getManilaParts(date);
}

function formatManilaDateTime(timestamp: string | null) {
  if (!timestamp) return "Not set";

  return new Intl.DateTimeFormat("en-PH", {
    timeZone: TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(timestamp));
}

/* ---------- Form Defaults ---------- */

function createEmptyForm(): FormState {
  const current = getManilaDateTime();

  return {
    farmer_id: "",
    farm_id: "",
    size_kg: String(SIZE_OPTIONS[0]),
    variety: VARIETY_OPTIONS[0],
    method: METHOD_OPTIONS[0],
    start_date: current.date,
    start_time: current.time,
    notes: "",
  };
}

/* ---------- Component ---------- */

export default function Page() {
  const supabase = useMemo(() => createClient(), []);

  const [batches, setBatches] = useState<Batch[]>([]);
  const [farmers, setFarmers] = useState<Farmer[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [search, setSearch] = useState("");
  const [statusTab, setStatusTab] = useState<
    "all" | "ongoing" | "completed"
  >("all");

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<FormState>(createEmptyForm());

  const [completeTarget, setCompleteTarget] = useState<Batch | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Batch | null>(null);

  const [editTarget, setEditTarget] = useState<Batch | null>(null);
  const [editForm, setEditForm] = useState<FormState>(createEmptyForm());

  /* ---------- Load Data ---------- */

  async function loadData() {
    setLoading(true);
    setErrorMsg(null);

    const [batchesRes, farmersRes, farmsRes] = await Promise.all([
      supabase
        .from("fermentation_batches")
        .select("*, profiles:farmer_id(full_name), farms:farm_id(name)")
        .order("created_at", { ascending: false }),

      supabase
        .from("profiles")
        .select("id, full_name")
        .eq("role", "farmer")
        .order("full_name", { ascending: true }),

      supabase
        .from("farms")
        .select("id, name, farmer_id")
        .order("name", { ascending: true }),
    ]);

    if (batchesRes.error) {
      setErrorMsg(batchesRes.error.message);
    } else {
      setBatches((batchesRes.data ?? []) as Batch[]);
    }

    if (farmersRes.error) {
      setErrorMsg((prev) => prev ?? farmersRes.error.message);
    } else {
      setFarmers((farmersRes.data ?? []) as Farmer[]);
    }

    if (farmsRes.error) {
      setErrorMsg((prev) => prev ?? farmsRes.error.message);
    } else {
      setFarms((farmsRes.data ?? []) as Farm[]);
    }

    setLoading(false);
  }

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- Assigned Farm ---------- */

  function getFarmForFarmer(farmerId: string) {
    return farms.find((farm) => farm.farmer_id === farmerId) ?? null;
  }

  /* ---------- Filter Batches ---------- */

  const filteredBatches = useMemo(() => {
    const q = search.trim().toLowerCase();

    return batches.filter((batch) => {
      if (statusTab !== "all" && batch.status !== statusTab) {
        return false;
      }

      if (!q) return true;

      const farmer = batch.profiles?.full_name ?? "";
      const farm = batch.farms?.name ?? "";

      return (
        batch.batch_code.toLowerCase().includes(q) ||
        farmer.toLowerCase().includes(q) ||
        farm.toLowerCase().includes(q)
      );
    });
  }, [batches, search, statusTab]);

  /* ---------- Sync Turning Schedules ---------- */

  async function syncTurningSchedules(
    batchId: string,
    startedAt: string,
    variety: string
  ) {
    const start = new Date(startedAt);
    const totalDays = getDurationDays(variety);

    const { data: existing, error: loadError } = await supabase
      .from("turning_schedules")
      .select("id, turning_number, status")
      .eq("batch_id", batchId);

    if (loadError) {
      throw new Error(
        `Batch was saved, but schedules could not be loaded: ${loadError.message}`
      );
    }

    const existingByNumber = new Map<
      number,
      { id: string; status: string }
    >();

    (existing ?? []).forEach((row) => {
      existingByNumber.set(Number(row.turning_number), {
        id: row.id,
        status: row.status,
      });
    });

    const scheduledFor = (dayNumber: number) =>
      new Date(start.getTime() + dayNumber * HOURS_24).toISOString();

    // Update existing pending schedules within the selected duration.
    for (const [dayNumber, row] of existingByNumber) {
      if (row.status === "completed") continue;

      if (dayNumber <= totalDays) {
        const { error: updateError } = await supabase
          .from("turning_schedules")
          .update({
            scheduled_at: scheduledFor(dayNumber),
            reminder_sent: false,
          })
          .eq("id", row.id)
          .neq("status", "completed");

        if (updateError) {
          throw new Error(
            `Could not update Day ${dayNumber}: ${updateError.message}`
          );
        }
      }
    }

    // Remove pending schedules beyond the selected variety duration.
    const extraPendingIds = (existing ?? [])
      .filter(
        (row) =>
          Number(row.turning_number) > totalDays &&
          row.status !== "completed"
      )
      .map((row) => row.id);

    if (extraPendingIds.length > 0) {
      const { error: deleteError } = await supabase
        .from("turning_schedules")
        .delete()
        .in("id", extraPendingIds)
        .neq("status", "completed");

      if (deleteError) {
        throw new Error(
          `Could not remove extra pending schedules: ${deleteError.message}`
        );
      }
    }

    // Insert missing schedules from Day 1 up to the variety duration.
    const missing = Array.from(
      { length: totalDays },
      (_, index) => index + 1
    )
      .filter((dayNumber) => !existingByNumber.has(dayNumber))
      .map((dayNumber) => ({
        batch_id: batchId,
        turning_number: dayNumber,
        scheduled_at: scheduledFor(dayNumber),
        status: "pending",
        reminder_sent: false,
      }));

    if (missing.length > 0) {
      const { error: insertError } = await supabase
        .from("turning_schedules")
        .insert(missing);

      if (insertError) {
        throw new Error(
          `Could not generate turning schedules: ${insertError.message}`
        );
      }
    }
  }

  /* ---------- Create Modal ---------- */

  function openCreateModal() {
    setErrorMsg(null);
    setSuccessMsg(null);
    setForm(createEmptyForm());
    setModalOpen(true);
  }

  function closeModal() {
    if (saving) return;

    setModalOpen(false);
    setForm(createEmptyForm());
  }

  function handleFarmerChange(farmerId: string) {
    const assignedFarm = getFarmForFarmer(farmerId);

    setForm((prev) => ({
      ...prev,
      farmer_id: farmerId,
      farm_id: assignedFarm?.id ?? "",
    }));
  }

  /* ---------- Generate Batch Code ---------- */

  async function generateBatchCode() {
    const { data, error } = await supabase
      .from("fermentation_batches")
      .select("batch_code");

    if (error) {
      throw new Error(`Unable to generate batch code: ${error.message}`);
    }

    const existingNumbers = (data ?? [])
      .map((batch) => {
        const match = batch.batch_code?.match(/^BATCH-(\d+)$/i);
        return match ? Number(match[1]) : 0;
      })
      .filter((number) => Number.isSafeInteger(number) && number >= 0);

    const existingSet = new Set(existingNumbers);
    let nextNumber = Math.max(0, ...existingNumbers) + 1;

    while (existingSet.has(nextNumber)) nextNumber++;

    return `BATCH-${String(nextNumber).padStart(4, "0")}`;
  }

  /* ---------- Create Batch ---------- */

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (!form.farmer_id) {
      setErrorMsg("Please select a farmer.");
      return;
    }

    if (!form.farm_id) {
      setErrorMsg(
        "This farmer does not have an assigned farm yet. Please assign a farm first."
      );
      return;
    }

    if (!form.start_date || !form.start_time) {
      setErrorMsg("Please select the start date and start time.");
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const startedAt = toManilaISOString(
        form.start_date,
        form.start_time
      );

      const totalDays = getDurationDays(form.variety);

      const payload = {
        farmer_id: form.farmer_id,
        farm_id: form.farm_id,
        size_kg: Number(form.size_kg),
        variety: form.variety,
        method: form.method,
        start_date: form.start_date,
        started_at: startedAt,
        status: "ongoing",
        notes: form.notes.trim() || null,
      };

      let newBatch: { id: string } | null = null;
      let batchCode = "";

      for (let attempt = 0; attempt < 5; attempt++) {
        batchCode = await generateBatchCode();

        const { data, error } = await supabase
          .from("fermentation_batches")
          .insert({
            ...payload,
            batch_code: batchCode,
          })
          .select("id")
          .single();

        if (!error && data) {
          newBatch = data;
          break;
        }

        if (
          error?.code === "23505" &&
          (error.message.includes("fermentation_batches_batch_code_key") ||
            error.details?.includes("batch_code"))
        ) {
          continue;
        }

        throw new Error(error?.message ?? "Failed to create batch.");
      }

      if (!newBatch) {
        throw new Error(
          "Unable to generate a unique batch code after 5 attempts."
        );
      }

      await syncTurningSchedules(
        newBatch.id,
        startedAt,
        form.variety
      );

      setModalOpen(false);
      setForm(createEmptyForm());

      setSuccessMsg(
        `${batchCode} created successfully. ${totalDays} turning schedules were generated for ${form.variety}.`
      );

      await loadData();
    } catch (error) {
      setErrorMsg(
        error instanceof Error ? error.message : "Something went wrong."
      );
    } finally {
      setSaving(false);
    }
  }

  /* ---------- Edit Batch ---------- */

  function openEditModal(batch: Batch) {
    const dateTime = getManilaInputs(
      batch.started_at,
      batch.start_date
    );

    setErrorMsg(null);
    setSuccessMsg(null);

    setEditForm({
      farmer_id: batch.farmer_id,
      farm_id: batch.farm_id,
      size_kg: String(batch.size_kg),
      variety: batch.variety,
      method: batch.method,
      start_date: dateTime.date,
      start_time: dateTime.time,
      notes: batch.notes ?? "",
    });

    setEditTarget(batch);
  }

  function closeEditModal() {
    if (saving) return;

    setEditTarget(null);
    setEditForm(createEmptyForm());
  }

  function handleEditFarmerChange(farmerId: string) {
    const assignedFarm = getFarmForFarmer(farmerId);

    setEditForm((prev) => ({
      ...prev,
      farmer_id: farmerId,
      farm_id: assignedFarm?.id ?? "",
    }));
  }

  async function handleEditSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (!editTarget) return;

    if (!editForm.farmer_id) {
      setErrorMsg("Please select a farmer.");
      return;
    }

    if (!editForm.farm_id) {
      setErrorMsg("This farmer does not have an assigned farm yet.");
      return;
    }

    if (!editForm.start_date || !editForm.start_time) {
      setErrorMsg("Please select the start date and start time.");
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const startedAt = toManilaISOString(
        editForm.start_date,
        editForm.start_time
      );

      const payload = {
        farmer_id: editForm.farmer_id,
        farm_id: editForm.farm_id,
        size_kg: Number(editForm.size_kg),
        variety: editForm.variety,
        method: editForm.method,
        start_date: editForm.start_date,
        started_at: startedAt,
        notes: editForm.notes.trim() || null,
      };

      const { error } = await supabase
        .from("fermentation_batches")
        .update(payload)
        .eq("id", editTarget.id);

      if (error) throw new Error(error.message);

      await syncTurningSchedules(
        editTarget.id,
        startedAt,
        editForm.variety
      );

      setEditTarget(null);
      setEditForm(createEmptyForm());

      setSuccessMsg(
        `${editTarget.batch_code} updated. ${getDurationDays(editForm.variety)} schedules apply to ${editForm.variety}. Completed schedules were preserved.`
      );

      await loadData();
    } catch (error) {
      setErrorMsg(
        error instanceof Error ? error.message : "Something went wrong."
      );
    } finally {
      setSaving(false);
    }
  }

  /* ---------- Mark Complete ---------- */

  async function confirmComplete() {
    if (!completeTarget) return;

    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    const { error } = await supabase
      .from("fermentation_batches")
      .update({
        status: "completed",
        completed_at: new Date().toISOString(),
      })
      .eq("id", completeTarget.id);

    if (error) {
      setErrorMsg(error.message);
      setSaving(false);
      return;
    }

    setSuccessMsg(
      `${completeTarget.batch_code} was marked as completed.`
    );

    setSaving(false);
    setCompleteTarget(null);

    await loadData();
  }

  /* ---------- Delete Batch ---------- */

  async function confirmDelete() {
    if (!deleteTarget) return;

    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    const { error } = await supabase
      .from("fermentation_batches")
      .delete()
      .eq("id", deleteTarget.id);

    if (error) {
      console.error("DELETE BATCH ERROR:", error);
      setErrorMsg(`Failed to delete batch: ${error.message}`);
      setSaving(false);
      return;
    }

    setSuccessMsg(`${deleteTarget.batch_code} was deleted.`);
    setSaving(false);
    setDeleteTarget(null);

    await loadData();
  }

  /* ---------- Render ---------- */

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Fermentation batches</h1>
          <div className="page-subtitle">
            Create batches, track day-by-day progress, and manage fermentation.
          </div>
        </div>

        <button className="fb-btn-primary" onClick={openCreateModal}>
          + Create new batch
        </button>
      </div>

      <div className="card">
        <div className="fb-toolbar">
          <div className="fb-tabs">
            {(["all", "ongoing", "completed"] as const).map((tab) => (
              <button
                key={tab}
                className={`fb-tab ${
                  statusTab === tab ? "fb-tab-active" : ""
                }`}
                onClick={() => setStatusTab(tab)}
              >
                {tab === "all"
                  ? "All"
                  : tab === "ongoing"
                    ? "Ongoing"
                    : "Completed"}
              </button>
            ))}
          </div>

          <input
            className="fb-search"
            placeholder="Search by batch code, farmer, or farm..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {errorMsg && <div className="fb-error">{errorMsg}</div>}
        {successMsg && <div className="fb-success">{successMsg}</div>}

        {loading ? (
          <div className="fb-empty">Loading batches...</div>
        ) : filteredBatches.length === 0 ? (
          <div className="fb-empty">
            {batches.length === 0
              ? 'No fermentation batches yet. Click "Create new batch" to start one.'
              : "No batches match your filters."}
          </div>
        ) : (
          <div className="fb-table-wrap">
            <table className="fb-table">
              <thead>
                <tr>
                  <th>Batch code</th>
                  <th>Farmer</th>
                  <th>Farm</th>
                  <th>Variety</th>
                  <th>Method</th>
                  <th>Size (kg)</th>
                  <th>Start date & time</th>
                  <th>Progress</th>
                  <th>Status</th>
                  <th className="fb-actions-col">Actions</th>
                </tr>
              </thead>

              <tbody>
                {filteredBatches.map((batch) => (
                  <tr key={batch.id}>
                    <td data-label="Batch code" className="fb-batch-code">
                      {batch.batch_code}
                    </td>

                    <td data-label="Farmer">
                      {batch.profiles?.full_name ?? "—"}
                    </td>

                    <td data-label="Farm">
                      {batch.farms?.name ?? "—"}
                    </td>

                    <td data-label="Variety">{batch.variety}</td>
                    <td data-label="Method">{batch.method}</td>
                    <td data-label="Size (kg)">{batch.size_kg}</td>

                    <td data-label="Start date & time">
                      {formatManilaDateTime(batch.started_at)}
                    </td>

                    <td data-label="Progress">
                      {formatProgress(batch)}
                    </td>

                    <td data-label="Status">
                      <span
                        className={`fb-badge ${
                          batch.status === "completed"
                            ? "fb-badge-green"
                            : "fb-badge-amber"
                        }`}
                      >
                        {batch.status === "completed"
                          ? "Completed"
                          : "Ongoing"}
                      </span>
                    </td>

                    <td data-label="Actions">
                      <div className="fb-row-actions">
                        <button
                          className="fb-btn-ghost"
                          onClick={() => openEditModal(batch)}
                        >
                          Edit
                        </button>

                        {batch.status !== "completed" && (
                          <button
                            className="fb-btn-ghost"
                            onClick={() => setCompleteTarget(batch)}
                          >
                            Mark complete
                          </button>
                        )}

                        <button
                          className="fb-btn-ghost fb-btn-danger"
                          onClick={() => setDeleteTarget(batch)}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* CREATE BATCH MODAL */}

      {modalOpen && (
        <div className="fb-modal-overlay" onClick={closeModal}>
          <div className="fb-modal" onClick={(e) => e.stopPropagation()}>
            <h2>Create new batch</h2>

            <form onSubmit={handleSubmit}>
              <label className="fb-field">
                <span>Select farmer</span>
                <select
                  value={form.farmer_id}
                  onChange={(e) => handleFarmerChange(e.target.value)}
                  required
                >
                  <option value="" disabled>
                    Choose a farmer
                  </option>

                  {farmers.map((farmer) => (
                    <option key={farmer.id} value={farmer.id}>
                      {farmer.full_name}
                    </option>
                  ))}
                </select>
              </label>

              {form.farmer_id && (
                <div className="assigned-farm-box">
                  <div className="assigned-farm-label">Assigned farm</div>

                  {form.farm_id ? (
                    <div className="assigned-farm-name">
                      {getFarmForFarmer(form.farmer_id)?.name}
                    </div>
                  ) : (
                    <div className="assigned-farm-warning">
                      This farmer has no assigned farm yet.
                    </div>
                  )}
                </div>
              )}

              <div className="fb-field-row">
                <label className="fb-field">
                  <span>Batch size (kg)</span>
                  <select
                    value={form.size_kg}
                    onChange={(e) =>
                      setForm({ ...form, size_kg: e.target.value })
                    }
                  >
                    {SIZE_OPTIONS.map((size) => (
                      <option key={size} value={size}>
                        {size} kg
                      </option>
                    ))}
                  </select>
                </label>

                <label className="fb-field">
                  <span>Start date</span>
                  <input
                    type="date"
                    value={form.start_date}
                    onChange={(e) =>
                      setForm({ ...form, start_date: e.target.value })
                    }
                    required
                  />
                </label>
              </div>

              <label className="fb-field">
                <span>Start time</span>
                <input
                  type="time"
                  value={form.start_time}
                  onChange={(e) =>
                    setForm({ ...form, start_time: e.target.value })
                  }
                  required
                />
                <small className="fb-hint">
                  Set the actual time when cacao fermentation starts.
                  Schedules will follow this time.
                </small>
              </label>

              <div className="fb-field-row">
                <label className="fb-field">
                  <span>Variety</span>
                  <select
                    value={form.variety}
                    onChange={(e) =>
                      setForm({ ...form, variety: e.target.value })
                    }
                  >
                    {VARIETY_OPTIONS.map((variety) => (
                      <option key={variety} value={variety}>
                        {variety}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="fb-field">
                  <span>Method</span>
                  <select
                    value={form.method}
                    onChange={(e) =>
                      setForm({ ...form, method: e.target.value })
                    }
                  >
                    {METHOD_OPTIONS.map((method) => (
                      <option key={method} value={method}>
                        {method}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="fb-schedule-info">
                <strong>Automatic fermentation schedule</strong>
                <span>
                  {form.variety}: {getDurationDays(form.variety)} days
                </span>
                <span>
                  {getDurationDays(form.variety)} turning schedules will be
                  generated.
                </span>
                <span>
                  Each schedule is set 24 hours after the previous day,
                  following the selected start time.
                </span>
              </div>

              <label className="fb-field">
                <span>Notes (optional)</span>
                <textarea
                  value={form.notes}
                  onChange={(e) =>
                    setForm({ ...form, notes: e.target.value })
                  }
                  placeholder="Any additional notes about this batch..."
                  rows={3}
                />
              </label>

              <div className="fb-modal-actions">
                <button
                  type="button"
                  className="fb-btn-ghost"
                  onClick={closeModal}
                  disabled={saving}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="fb-btn-primary"
                  disabled={saving || !form.farmer_id || !form.farm_id}
                >
                  {saving ? "Creating..." : "Create batch"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT BATCH MODAL */}

      {editTarget && (
        <div className="fb-modal-overlay" onClick={closeEditModal}>
          <div className="fb-modal" onClick={(e) => e.stopPropagation()}>
            <h2>Edit batch — {editTarget.batch_code}</h2>

            <form onSubmit={handleEditSubmit}>
              <label className="fb-field">
                <span>Select farmer</span>
                <select
                  value={editForm.farmer_id}
                  onChange={(e) =>
                    handleEditFarmerChange(e.target.value)
                  }
                  required
                >
                  <option value="" disabled>
                    Choose a farmer
                  </option>

                  {farmers.map((farmer) => (
                    <option key={farmer.id} value={farmer.id}>
                      {farmer.full_name}
                    </option>
                  ))}
                </select>
              </label>

              {editForm.farmer_id && (
                <div className="assigned-farm-box">
                  <div className="assigned-farm-label">Assigned farm</div>

                  {editForm.farm_id ? (
                    <div className="assigned-farm-name">
                      {getFarmForFarmer(editForm.farmer_id)?.name}
                    </div>
                  ) : (
                    <div className="assigned-farm-warning">
                      This farmer has no assigned farm yet.
                    </div>
                  )}
                </div>
              )}

              <div className="fb-field-row">
                <label className="fb-field">
                  <span>Batch size (kg)</span>
                  <select
                    value={editForm.size_kg}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        size_kg: e.target.value,
                      })
                    }
                  >
                    {SIZE_OPTIONS.map((size) => (
                      <option key={size} value={size}>
                        {size} kg
                      </option>
                    ))}
                  </select>
                </label>

                <label className="fb-field">
                  <span>Start date</span>
                  <input
                    type="date"
                    value={editForm.start_date}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        start_date: e.target.value,
                      })
                    }
                    required
                  />
                </label>
              </div>

              <label className="fb-field">
                <span>Start time</span>
                <input
                  type="time"
                  value={editForm.start_time}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      start_time: e.target.value,
                    })
                  }
                  required
                />
                <small className="fb-hint">
                  Changing the start time updates pending schedules only.
                  Completed schedules remain unchanged.
                </small>
              </label>

              <div className="fb-field-row">
                <label className="fb-field">
                  <span>Variety</span>
                  <select
                    value={editForm.variety}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        variety: e.target.value,
                      })
                    }
                  >
                    {VARIETY_OPTIONS.map((variety) => (
                      <option key={variety} value={variety}>
                        {variety}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="fb-field">
                  <span>Method</span>
                  <select
                    value={editForm.method}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        method: e.target.value,
                      })
                    }
                  >
                    {METHOD_OPTIONS.map((method) => (
                      <option key={method} value={method}>
                        {method}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="fb-schedule-info">
                <strong>Updated fermentation schedule</strong>
                <span>
                  {editForm.variety}: {getDurationDays(editForm.variety)} days
                </span>
                <span>
                  {getDurationDays(editForm.variety)} schedules will apply
                  after saving.
                </span>
              </div>

              <label className="fb-field">
                <span>Notes (optional)</span>
                <textarea
                  value={editForm.notes}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      notes: e.target.value,
                    })
                  }
                  placeholder="Any additional notes about this batch..."
                  rows={3}
                />
              </label>

              <div className="fb-modal-actions">
                <button
                  type="button"
                  className="fb-btn-ghost"
                  onClick={closeEditModal}
                  disabled={saving}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="fb-btn-primary"
                  disabled={
                    saving ||
                    !editForm.farmer_id ||
                    !editForm.farm_id
                  }
                >
                  {saving ? "Saving..." : "Save changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* COMPLETE MODAL */}

      {completeTarget && (
        <div
          className="fb-modal-overlay"
          onClick={() => !saving && setCompleteTarget(null)}
        >
          <div
            className="fb-modal fb-modal-sm"
            onClick={(e) => e.stopPropagation()}
          >
            <h2>Mark batch as complete?</h2>

            <p className="fb-modal-text">
              <strong>{completeTarget.batch_code}</strong> will be marked
              complete and moved to the Completed tab.
            </p>

            <div className="fb-modal-actions">
              <button
                className="fb-btn-ghost"
                onClick={() => setCompleteTarget(null)}
                disabled={saving}
              >
                Cancel
              </button>

              <button
                className="fb-btn-primary"
                onClick={confirmComplete}
                disabled={saving}
              >
                {saving ? "Saving..." : "Mark as complete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE MODAL */}

      {deleteTarget && (
        <div
          className="fb-modal-overlay"
          onClick={() => !saving && setDeleteTarget(null)}
        >
          <div
            className="fb-modal fb-modal-sm"
            onClick={(e) => e.stopPropagation()}
          >
            <h2>Delete batch?</h2>

            <p className="fb-modal-text">
              This will permanently remove{" "}
              <strong>{deleteTarget.batch_code}</strong>. This action cannot
              be undone.
            </p>

            <div className="fb-modal-actions">
              <button
                className="fb-btn-ghost"
                onClick={() => setDeleteTarget(null)}
                disabled={saving}
              >
                Cancel
              </button>

              <button
                className="fb-btn-primary fb-btn-danger-solid"
                onClick={confirmDelete}
                disabled={saving}
              >
                {saving ? "Deleting..." : "Delete batch"}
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

        .fb-toolbar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 16px;
          margin-bottom: 16px;
          flex-wrap: wrap;
        }

        .fb-tabs {
          display: flex;
          gap: 6px;
          background: #f8f9fc;
          padding: 4px;
          border-radius: 10px;
        }

        .fb-tab {
          border: none;
          background: transparent;
          padding: 7px 14px;
          border-radius: 8px;
          font-size: 13px;
          font-weight: 600;
          color: #6b7280;
          cursor: pointer;
        }

        .fb-tab-active {
          background: white;
          color: #111827;
          box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
        }

        .fb-search {
          width: 280px;
          max-width: 100%;
          padding: 10px 14px;
          border-radius: 10px;
          border: 1px solid var(--color-border, #e5e7eb);
          font-size: 14px;
          outline: none;
        }

        .fb-search:focus,
        .fb-field input:focus,
        .fb-field select:focus,
        .fb-field textarea:focus {
          border-color: #6c4ff6;
          box-shadow: 0 0 0 3px rgba(108, 79, 246, 0.15);
        }

        .fb-error {
          background: #fef2f2;
          color: #b91c1c;
          border: 1px solid #fbd5d5;
          padding: 10px 14px;
          border-radius: 10px;
          font-size: 13px;
          margin-bottom: 16px;
        }

        .fb-success {
          background: #ecfdf3;
          color: #15803d;
          border: 1px solid #bbf7d0;
          padding: 10px 14px;
          border-radius: 10px;
          font-size: 13px;
          margin-bottom: 16px;
        }

        .fb-empty {
          padding: 48px 16px;
          text-align: center;
          color: var(--color-text-muted, #8b8fa3);
          font-size: 14px;
        }

        .fb-table-wrap {
          overflow-x: auto;
        }

        .fb-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 14px;
        }

        .fb-table th {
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

        .fb-table td {
          padding: 14px 16px;
          border-bottom: 1px solid var(--color-border, #f0f1f5);
          white-space: nowrap;
        }

        .fb-batch-code {
          font-weight: 600;
        }

        .fb-actions-col {
          text-align: right;
        }

        .fb-row-actions {
          display: flex;
          gap: 8px;
          justify-content: flex-end;
        }

        .fb-badge {
          display: inline-block;
          padding: 4px 12px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 600;
        }

        .fb-badge-green {
          background: #eafaf0;
          color: #15803d;
        }

        .fb-badge-amber {
          background: #fff8e6;
          color: #b45309;
        }

        .fb-btn-primary {
          background: #6c4ff6;
          color: white;
          border: none;
          padding: 10px 18px;
          border-radius: 10px;
          font-weight: 600;
          font-size: 14px;
          cursor: pointer;
        }

        .fb-btn-primary:hover {
          background: #5b3fe0;
        }

        .fb-btn-primary:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        .fb-btn-ghost {
          background: transparent;
          border: 1px solid var(--color-border, #e5e7eb);
          padding: 6px 12px;
          border-radius: 8px;
          font-size: 13px;
          font-weight: 500;
          cursor: pointer;
          color: #374151;
        }

        .fb-btn-ghost:hover {
          background: #f8f9fc;
        }

        .fb-btn-ghost:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        .fb-btn-danger {
          color: #d92d20;
          border-color: #fbd5d5;
        }

        .fb-btn-danger:hover {
          background: #fef2f2;
        }

        .fb-btn-danger-solid {
          background: #d92d20;
        }

        .fb-btn-danger-solid:hover {
          background: #b91c1c;
        }

        .assigned-farm-box {
          margin-bottom: 16px;
          padding: 12px 14px;
          border-radius: 10px;
          background: #f8f9fc;
          border: 1px solid #e5e7eb;
        }

        .assigned-farm-label {
          font-size: 11px;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.03em;
          color: #8b8fa3;
          margin-bottom: 4px;
        }

        .assigned-farm-name {
          font-size: 14px;
          font-weight: 600;
          color: #111827;
        }

        .assigned-farm-warning {
          font-size: 13px;
          color: #b45309;
        }

        .fb-schedule-info {
          display: flex;
          flex-direction: column;
          gap: 5px;
          padding: 12px 14px;
          margin-bottom: 16px;
          background: #f8f9fc;
          border: 1px solid #e5e7eb;
          border-radius: 10px;
          color: #4b5563;
          font-size: 12px;
        }

        .fb-schedule-info strong {
          color: #111827;
          font-size: 13px;
          margin-bottom: 2px;
        }

        .fb-hint {
          font-size: 11px;
          line-height: 1.5;
          color: #6b7280;
          font-weight: 400;
        }

        .fb-modal-overlay {
          position: fixed;
          inset: 0;
          background: rgba(17, 17, 17, 0.45);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 50;
          padding: 16px;
        }

        .fb-modal {
          background: white;
          border-radius: 18px;
          padding: 28px;
          width: 100%;
          max-width: 520px;
          max-height: 90vh;
          overflow-y: auto;
        }

        .fb-modal-sm {
          max-width: 420px;
        }

        .fb-modal h2 {
          margin: 0 0 20px 0;
          font-size: 20px;
        }

        .fb-modal-text {
          color: var(--color-text-muted, #6b7280);
          font-size: 14px;
          line-height: 1.5;
        }

        .fb-field {
          display: flex;
          flex-direction: column;
          gap: 6px;
          margin-bottom: 16px;
          font-size: 13px;
          font-weight: 600;
          color: #374151;
        }

        .fb-field-row {
          display: flex;
          gap: 12px;
        }

        .fb-field-row .fb-field {
          flex: 1;
          min-width: 0;
        }

        .fb-field input,
        .fb-field select,
        .fb-field textarea {
          width: 100%;
          box-sizing: border-box;
          font-weight: 400;
          padding: 10px 14px;
          border-radius: 10px;
          border: 1px solid var(--color-border, #e5e7eb);
          font-size: 14px;
          outline: none;
          font-family: inherit;
          resize: vertical;
        }

        .fb-modal-actions {
          display: flex;
          justify-content: flex-end;
          gap: 10px;
          margin-top: 8px;
        }

        @media (max-width: 640px) {
          .page-header {
            flex-direction: column;
          }

          .fb-toolbar {
            flex-direction: column;
            align-items: stretch;
          }

          .fb-table thead {
            display: none;
          }

          .fb-table,
          .fb-table tbody,
          .fb-table tr,
          .fb-table td {
            display: block;
            width: 100%;
            box-sizing: border-box;
          }

          .fb-table tr {
            margin-bottom: 12px;
            border: 1px solid var(--color-border, #e5e7eb);
            border-radius: 12px;
            padding: 4px 0;
          }

          .fb-table td {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
            padding: 10px 16px;
            border-bottom: 1px solid var(--color-border, #f0f1f5);
            white-space: normal;
            text-align: right;
          }

          .fb-table tr td:last-child {
            border-bottom: none;
          }

          .fb-table td::before {
            content: attr(data-label);
            font-weight: 600;
            font-size: 11px;
            text-transform: uppercase;
            color: var(--color-text-muted, #8b8fa3);
            text-align: left;
            margin-right: 12px;
          }

          .fb-row-actions {
            justify-content: flex-end;
            flex-wrap: wrap;
          }

          .fb-search {
            width: 100%;
          }

          .fb-field-row {
            flex-direction: column;
            gap: 0;
          }
        }
      `}</style>
    </div>
  );
}

/* ---------- Progress Helper ---------- */

function formatProgress(batch: Batch) {
  if (batch.status === "completed") {
    return "Complete";
  }

  const startTimestamp = batch.started_at
    ? new Date(batch.started_at).getTime()
    : new Date(`${batch.start_date}T00:00:00+08:00`).getTime();

  const elapsed = Date.now() - startTimestamp;
  const dayNumber = Math.floor(elapsed / HOURS_24) + 1;

  const totalDays = getDurationDays(batch.variety);
  const clampedDay = Math.max(1, Math.min(dayNumber, totalDays));

  return `Day ${clampedDay} of ${totalDays}`;
}
