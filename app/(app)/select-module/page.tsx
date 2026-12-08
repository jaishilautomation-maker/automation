"use client";

// =============================================================================
// Module + Factory router
//
// A-20/1 deployment (FACTORY_CODE=A20_1):
//   The factory is fixed — no picker shown. Navigate immediately by role:
//     operator            → /operator
//     production_incharge → /pulveriser/production
//     chemist/lab_manager → choose Job Card or Lab QC (two tiles)
//     factory_admin       → ROLE PICKER (demo mode: pick any role to navigate as)
//     viewer              → /dashboard
//
// A-20 deployment (FACTORY_CODE=A20):
//   Same fast-path — operator → /production-job-card, no picker.
//   chemist/lab_manager → module choice.
//
// Multi-factory deployments (no FACTORY_CODE set):
//   Full two-step module → factory picker (original behaviour, kept intact).
// =============================================================================

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import {
  useModule,
  factoriesForModule,
  modulesForUser,
} from "@/lib/module-context";
import { FACTORY_NAME } from "@/lib/factory-config";
import type { ActivityModule, AppRole, Factory } from "@/lib/types";

// ---------------------------------------------------------------------------
// Local-dev process resolution
//
// On Vercel, NEXT_PUBLIC_FACTORY_CODE is set at build time → IS_FACTORY_SCOPED=true.
// In local dev it is not set, so we fall back to sessionStorage which is written
// by process-select/page.tsx when the developer picks A-20/1 or A-20.
// We cannot use the module-level FACTORY_CODE constant here because it is
// evaluated once at bundle load time (during SSR, before the browser sets
// sessionStorage), so we read sessionStorage directly inside the component.
// ---------------------------------------------------------------------------

// True on Vercel deployments; false in local dev.
const IS_FACTORY_SCOPED_ENV = !!(
  process.env.NEXT_PUBLIC_FACTORY_CODE &&
  process.env.NEXT_PUBLIC_FACTORY_CODE !== ""
);

const LOCAL_PROCESS_KEY = "jsci_local_process";

/** Returns the effective factory code: env var (build-time) or sessionStorage (local dev). */
function getEffectiveFactoryCode(): string {
  if (process.env.NEXT_PUBLIC_FACTORY_CODE) return process.env.NEXT_PUBLIC_FACTORY_CODE;
  if (typeof window !== "undefined") {
    const saved = sessionStorage.getItem(LOCAL_PROCESS_KEY);
    if (saved) return saved;
  }
  return "";
}

/** True if a specific factory has been selected (either via env var or local sessionStorage). */
function getIsFactoryScoped(): boolean {
  return !!getEffectiveFactoryCode();
}

// ---------------------------------------------------------------------------
// Demo role helpers (factory_admin only) — exported for AppHeader
// ---------------------------------------------------------------------------

const DEMO_ROLE_KEY = "jsci_demo_role";

export function getDemoRole(): AppRole | null {
  try {
    return (sessionStorage.getItem(DEMO_ROLE_KEY) as AppRole) ?? null;
  } catch { return null; }
}

export function setDemoRole(role: AppRole | null): void {
  try {
    if (role) sessionStorage.setItem(DEMO_ROLE_KEY, role);
    else sessionStorage.removeItem(DEMO_ROLE_KEY);
    // Notify AppNav / AppHeader to re-read immediately (same-tab)
    window.dispatchEvent(new Event("jsci-demo-role-change"));
  } catch { /* ignore */ }
}

// The roles a factory_admin can demo as
const DEMO_ROLES: { role: AppRole; label: string; labelHi: string; icon: string; desc: string }[] = [
  { role: "production_incharge", label: "Production",  labelHi: "प्रोडक्शन", icon: "🏭", desc: "Pulveriser job card — fill production details" },
  { role: "chemist",             label: "Lab / QC",    labelHi: "लैब / QC",  icon: "🧪", desc: "Job card lab fields + Lab QC module" },
  { role: "stores",              label: "Stores",       labelHi: "स्टोर्स",   icon: "🛢️", desc: "Issue oil for pulveriser batches" },
  { role: "operator",            label: "Operator",     labelHi: "ऑपरेटर",   icon: "⚙️", desc: "Run the pulveriser, fill shift details" },
];

// ---------------------------------------------------------------------------
// Landing route per role per module
// ---------------------------------------------------------------------------
function landingPath(module: ActivityModule, role: AppRole | null, factoryCode?: string): string {
  const code = factoryCode ?? getEffectiveFactoryCode();
  if (module === "job_card") {
    // Role takes priority on ALL deployments. Factory code only used as a
    // tiebreaker where the same role has a different page on A-20 vs A-20/1.
    if (role === "stores")              return "/stores";
    if (role === "operator") {
      return code === "A20" ? "/production-job-card" : "/pulveriser/operator";
    }
    if (role === "production_incharge") {
      return code === "A20" ? "/production-job-card" : "/pulveriser/production";
    }
    if (role === "chemist" || role === "lab_manager") {
      // A-20 has no pulveriser pages — go straight to lab-qc
      return code === "A20" ? "/lab-qc" : "/pulveriser/lab";
    }
    if (role === "viewer")              return "/dashboard";
    // factory_admin / company_admin / unknown
    return code === "A20" ? "/production-job-card" : "/dashboard";
  }
  return "/lab-qc";
}

// ---------------------------------------------------------------------------
// Module metadata
// ---------------------------------------------------------------------------
const MODULE_META: Record<ActivityModule, { title: string; desc: string; icon: string }> = {
  job_card: {
    title: "Job Card",
    desc:  "Shift sign-off, lab submission.",
    icon:  "📋",
  },
  lab_qc: {
    title: "Lab QC",
    desc:  "Raw material QC, batch analysis, product QC.",
    icon:  "🧪",
  },
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
export default function SelectModulePage() {
  const router = useRouter();
  const { profile, loading: authLoading } = useAuth();
  const {
    accessList,
    activeFactory,
    loading: moduleLoading,
    setActiveModule,
    setActiveFactory,
  } = useModule();

  const [step, setStep] = useState<"module" | "factory">("module");
  const [pickedModule, setPickedModule] = useState<ActivityModule | null>(null);

  // Read factory scope from sessionStorage (covers local dev process selection).
  // Must be state so it re-evaluates after the component mounts in the browser
  // — the module-level constant IS_FACTORY_SCOPED_ENV is always false in local dev.
  const [IS_FACTORY_SCOPED, setIsFactoryScoped] = useState(IS_FACTORY_SCOPED_ENV);
  const [effectiveCode, setEffectiveCode] = useState(process.env.NEXT_PUBLIC_FACTORY_CODE ?? "");
  useEffect(() => {
    setIsFactoryScoped(getIsFactoryScoped());
    setEffectiveCode(getEffectiveFactoryCode());
  }, []);

  const loading = authLoading || moduleLoading;
  const role    = profile?.role ?? null;
  const isAdmin = role === "factory_admin" || role === "company_admin";
  // A-20: lab roles only use Lab QC (the Job Card module has nothing for them),
  // so they skip the module picker and land on /lab-qc.
  const isLabRole = role === "chemist" || role === "lab_manager";
  const labGoesToLabQc = isLabRole && effectiveCode === "A20";
  const modules = modulesForUser(accessList, role);

  // ── IMMEDIATE redirect for direct roles (before loading completes) ────────
  // For single-destination roles on scoped deployments, redirect immediately
  // when we have the role, without waiting for activeFactory or other loading.
  const isDirectRole = role && IS_FACTORY_SCOPED &&
    ["operator", "stores", "production_incharge", "viewer"].includes(role);

  useEffect(() => {
    if (!role) return; // Wait for auth
    if (!IS_FACTORY_SCOPED) return; // Multi-factory needs full context

    const directRoles: AppRole[] = ["operator", "stores", "production_incharge", "viewer"];
    if (directRoles.includes(role)) {
      setActiveModule("job_card");
      router.replace(landingPath("job_card", role, effectiveCode));
    }
  }, [role, IS_FACTORY_SCOPED, effectiveCode, router, setActiveModule]);

  // ── factory_admin: handle demo role selection ─────────────────────────────
  const [demoRoleActive, setDemoRoleActive] = useState<AppRole | null>(null);

  // When an admin lands on the picker, clear any active demo role so they
  // start fresh (this is the "Switch Role" entry point).
  useEffect(() => {
    if (isAdmin) {
      setDemoRole(null);
      setDemoRoleActive(null);
    }
  }, [isAdmin]);

  const handleDemoRolePick = useCallback((demoRole: AppRole) => {
    setDemoRole(demoRole);
    if (demoRole === "chemist" || demoRole === "lab_manager") {
      if (getEffectiveFactoryCode() === "A20") {
        // A-20 lab roles go straight to Lab QC (no Job Card module for them)
        setActiveModule("lab_qc");
        router.replace("/lab-qc");
        return;
      }
      // A-20/1: show module picker (Job Card vs Lab QC) for lab roles
      setDemoRoleActive(demoRole);
      return;
    }
    setActiveModule("job_card");
    router.replace(landingPath("job_card", demoRole));
  }, [router, setActiveModule]);

  // ──────────────────────────────────────────────────────────────────────────
  // FAST PATH: deployment-scoped factory (Vercel env var OR local sessionStorage)
  // ──────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (loading) return;
    if (!IS_FACTORY_SCOPED) return;

    // For single-role deployments on Vercel, skip waiting for activeFactory
    // when we already know the redirect target from env + role alone.
    const directRoles: AppRole[] = ["operator", "stores", "production_incharge", "viewer"];
    if (role && directRoles.includes(role)) {
      setActiveModule("job_card");
      router.replace(landingPath("job_card", role, effectiveCode));
      return;
    }

    // On Vercel the module-context populates activeFactory from the DB.
    // In local dev (sessionStorage selection) there is no env var so the
    // module-context fast path is skipped and activeFactory stays null.
    // We only gate on activeFactory when we're in a true Vercel deployment
    // AND the redirect logic needs it (admin role picker, lab role logic).
    if (IS_FACTORY_SCOPED_ENV && !activeFactory) return;

    // factory_admin / company_admin → show role picker (rendered below)
    if (isAdmin) return;

    // A-20 chemist / lab_manager: straight to Lab QC
    if (labGoesToLabQc) {
      setActiveModule("lab_qc");
      router.replace("/lab-qc");
      return;
    }

    if (modules.length === 1) {
      setActiveModule(modules[0]);
      router.replace(landingPath(modules[0], role));
      return;
    }
  }, [loading, IS_FACTORY_SCOPED, activeFactory, role, isAdmin, modules, labGoesToLabQc, router, setActiveModule]);

  // ──────────────────────────────────────────────────────────────────────────
  // STANDARD PATH: multi-factory deployment auto-advance
  // ──────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (IS_FACTORY_SCOPED) return;
    if (loading) return;
    if (modules.length === 1) {
      setPickedModule(modules[0]);
      setStep("factory");
    }
  }, [loading, modules]);

  useEffect(() => {
    if (IS_FACTORY_SCOPED) return;
    if (!pickedModule) return;
    const factories = factoriesForModule(accessList, pickedModule);
    if (factories.length === 0) return;
    if (factories.length === 1) {
      setActiveModule(pickedModule);
      setActiveFactory(factories[0]);
      router.replace(landingPath(pickedModule, role));
    }
  }, [pickedModule, accessList, role, router, setActiveModule, setActiveFactory]);

  // ──────────────────────────────────────────────────────────────────────────
  // Render states
  // ──────────────────────────────────────────────────────────────────────────

  // Direct roles: Don't render the page at all, just redirect silently
  if (isDirectRole) {
    return null;
  }

  // Lab roles on A-20 are being redirected to /lab-qc: don't flash the tiles.
  if (loading || (IS_FACTORY_SCOPED_ENV && IS_FACTORY_SCOPED && !activeFactory)
      || (IS_FACTORY_SCOPED && !isAdmin && labGoesToLabQc)) {
    return (
      <div className="module-wrap">
        <div className="empty">Loading…</div>
      </div>
    );
  }

  if (modules.length === 0 && !isAdmin) {
    return (
      <div className="module-wrap">
        <div className="module-card" style={{ textAlign: "center" }}>
          <div style={{ fontSize: 32, marginBottom: 12 }}>⏳</div>
          <h3 style={{ color: "var(--ink)", textTransform: "none", fontSize: 15 }}>
            No access yet
          </h3>
          <p className="field-hint" style={{ marginTop: 8 }}>
            Your account is set up but no role has been assigned yet.
            Ask your admin to grant you access.
          </p>
        </div>
      </div>
    );
  }

  // ── Factory-scoped: factory_admin role picker ─────────────────────────────
  if (IS_FACTORY_SCOPED && isAdmin) {
    // If a lab demo role was picked, show the module picker
    if (demoRoleActive === "chemist" || demoRoleActive === "lab_manager") {
      return (
        <div className="module-wrap">
          <div className="module-header">
            <div className="title">JSCI · {FACTORY_NAME}</div>
            <div className="sub">
              {profile?.full_name} · <span className="role-pill">Admin · Lab/QC</span>
            </div>
          </div>

          <p className="module-prompt">Select a module to continue</p>

          <div className="module-grid">
            {(["job_card", "lab_qc"] as ActivityModule[]).map(mod => {
              const meta = MODULE_META[mod];
              return (
                <button
                  key={mod}
                  className="module-tile"
                  type="button"
                  onClick={() => {
                    setActiveModule(mod);
                    router.replace(landingPath(mod, demoRoleActive));
                  }}
                >
                  <div className="module-icon">{meta.icon}</div>
                  <div className="module-title">{meta.title}</div>
                  <div className="module-desc">{meta.desc}</div>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="btn-ghost"
            style={{ marginTop: 16, fontSize: 13 }}
            onClick={() => { setDemoRole(null); setDemoRoleActive(null); }}
          >
            ← Back to role picker
          </button>
        </div>
      );
    }

    return (
      <div className="module-wrap">
        <div className="module-header">
          <div className="title">JSCI · {FACTORY_NAME}</div>
          <div className="sub">
            {profile?.full_name} · <span className="role-pill">Admin</span>
          </div>
        </div>

        <p className="module-prompt">Navigate as role / भूमिका चुनें</p>

        <div className="module-grid">
          {DEMO_ROLES.map(({ role: demoRole, label, labelHi, icon, desc }) => (
            <button
              key={demoRole}
              className="module-tile"
              type="button"
              onClick={() => handleDemoRolePick(demoRole)}
            >
              <div className="module-icon">{icon}</div>
              <div className="module-title">{label} / {labelHi}</div>
              <div className="module-desc">{desc}</div>
            </button>
          ))}

          {/* Admin-only: User Management */}
          <button
            className="module-tile"
            type="button"
            onClick={() => router.push("/admin")}
            style={{ borderColor: "#1565c0", background: "#e3f2fd" }}
          >
            <div className="module-icon">👥</div>
            <div className="module-title" style={{ color: "#1565c0" }}>Manage Users</div>
            <div className="module-desc">Add, edit, or remove system users and their roles</div>
          </button>

          {/* Admin-only: Activity audit drill-down */}
          <button
            className="module-tile"
            type="button"
            onClick={() => router.push("/activity")}
            style={{ borderColor: "#6a1b9a", background: "#f3e5f5" }}
          >
            <div className="module-icon">📊</div>
            <div className="module-title" style={{ color: "#6a1b9a" }}>Activity</div>
            <div className="module-desc">Field-level audit — see exactly when each entry was made</div>
          </button>
        </div>

        <div className="small-note" style={{ marginTop: 20, textAlign: "center" }}>
          You are logged in as admin. Select a role to view that experience.
        </div>
      </div>
    );
  }

  // ── Factory-scoped: module picker (chemist / lab_manager) ─────────────────
  if (IS_FACTORY_SCOPED) {
    return (
      <div className="module-wrap">
        <div className="module-header">
          <div className="title">JSCI · {FACTORY_NAME}</div>
          <div className="sub">
            {profile?.full_name ?? profile?.phone_number} ·{" "}
            <span className="role-pill">{role ?? "—"}</span>
          </div>
        </div>

        <p className="module-prompt">Select a module to continue</p>

        <div className="module-grid">
          {modules.map(mod => {
            const meta = MODULE_META[mod];
            return (
              <button
                key={mod}
                className="module-tile"
                type="button"
                onClick={() => {
                  setActiveModule(mod);
                  router.push(landingPath(mod, role));
                }}
              >
                <div className="module-icon">{meta.icon}</div>
                <div className="module-title">{meta.title}</div>
                <div className="module-desc">{meta.desc}</div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // ── Standard path: module picker ──────────────────────────────────────────
  if (step === "module") {
    return (
      <div className="module-wrap">
        <div className="module-header">
          <div className="title">JSCI — Job Card &amp; Lab QC</div>
          <div className="sub">
            {profile?.full_name ?? profile?.phone_number} ·{" "}
            <span className="role-pill">{role ?? "—"}</span>
          </div>
        </div>

        <p className="module-prompt">Select a module to continue / मॉड्यूल चुनें</p>

        <div className="module-grid">
          {modules.map(mod => {
            const meta = MODULE_META[mod];
            return (
              <button
                key={mod}
                className="module-tile"
                type="button"
                onClick={() => {
                  setPickedModule(mod);
                  const factories = factoriesForModule(accessList, mod);
                  if (factories.length > 1) setStep("factory");
                }}
              >
                <div className="module-icon">{meta.icon}</div>
                <div className="module-title">{meta.title}</div>
                <div className="module-desc">{meta.desc}</div>
              </button>
            );
          })}

          {/* Manage Users — visible to admins on all paths */}
          {isAdmin && (
            <button
              className="module-tile"
              type="button"
              onClick={() => router.push("/admin")}
              style={{ borderColor: "#1565c0", background: "#e3f2fd" }}
            >
              <div className="module-icon">👥</div>
              <div className="module-title" style={{ color: "#1565c0" }}>Manage Users</div>
              <div className="module-desc">Add, edit, or remove system users and their roles</div>
            </button>
          )}
          {isAdmin && (
            <button
              className="module-tile"
              type="button"
              onClick={() => router.push("/activity")}
              style={{ borderColor: "#6a1b9a", background: "#f3e5f5" }}
            >
              <div className="module-icon">📊</div>
              <div className="module-title" style={{ color: "#6a1b9a" }}>Activity</div>
              <div className="module-desc">Field-level audit — see exactly when each entry was made</div>
            </button>
          )}
        </div>
      </div>
    );
  }

  // ── Standard path: factory picker ─────────────────────────────────────────
  const factories: Factory[] = pickedModule
    ? factoriesForModule(accessList, pickedModule)
    : [];

  return (
    <div className="module-wrap">
      <div className="module-header">
        <div className="title">
          {pickedModule ? MODULE_META[pickedModule].icon : ""}{" "}
          {pickedModule ? MODULE_META[pickedModule].title : ""}
        </div>
        <div className="sub">Select factory / फैक्ट्री चुनें</div>
      </div>

      <button
        type="button"
        className="btn-ghost"
        style={{ marginBottom: 16, fontSize: 13 }}
        onClick={() => { setPickedModule(null); setStep("module"); }}
      >
        ← Back to modules
      </button>

      <div className="module-grid">
        {factories.map(factory => (
          <button
            key={factory.id}
            className="module-tile"
            type="button"
            onClick={() => {
              setActiveModule(pickedModule!);
              setActiveFactory(factory);
              router.push(landingPath(pickedModule!, role));
            }}
          >
            <div className="module-icon">🏭</div>
            <div className="module-title">{factory.name}</div>
            <div className="module-desc">{factory.location ?? factory.code}</div>
          </button>
        ))}
      </div>
    </div>
  );
}
