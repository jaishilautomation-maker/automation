"use client";

// =============================================================================
// AppNav — role + module + factory aware navigation sidebar.
//
// Factory A-20/1 (FACTORY_CODE=A20_1):
//   operator          → A-20/1 shift entry (/operator)
//   stores            → full Stores module (/stores) with all tabs
//   production_incharge → production sign-off + Breakdown + PM
//   chemist/lab_manager → lab sign-off (job_card) + Lab QC (lab_qc)
//
// Factory A-20 (FACTORY_CODE=A20):
//   operator          → Production Job Card + Packing Maintenance + Packing Breakdown
//   chemist/lab_manager → Lab QC only
//
// FACTORY_CODE is embedded at build time from NEXT_PUBLIC_FACTORY_CODE.
// Fallback: "A20_1" keeps the existing behaviour unchanged.
// =============================================================================

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useModule } from "@/lib/module-context";
import { useEffectiveRole } from "@/lib/use-effective-role";
import { FACTORY_NAME } from "@/lib/factory-config";

// Read the effective factory code at runtime so local dev sessionStorage picks
// are honoured. The module-level FACTORY_CODE constant is frozen at SSR time.
const LOCAL_PROCESS_KEY = "jsci_local_process";
function getRuntimeFactoryCode(): string {
  if (process.env.NEXT_PUBLIC_FACTORY_CODE) return process.env.NEXT_PUBLIC_FACTORY_CODE;
  if (typeof window !== "undefined") {
    const saved = sessionStorage.getItem(LOCAL_PROCESS_KEY);
    if (saved) return saved;
  }
  return "A20_1";
}

export default function AppNav() {
  const pathname = usePathname();
  const { activeModule } = useModule();
  // Use the effective role: for admins this is the demo role they picked,
  // so the nav reflects exactly what that role sees.
  const { effectiveRole, isAdmin } = useEffectiveRole();
  const role = effectiveRole;

  // Evaluate per render so local dev process picks take effect immediately.
  const isA20 = getRuntimeFactoryCode() === "A20";

  // Hide nav on the module/factory selector itself
  if (pathname === "/select-module") return null;

  // Determine the effective module from context → path → default
  // Operator / production in-charge / stores have no Lab QC module. A stale
  // activeModule left in sessionStorage (e.g. an admin who previously picked
  // Lab QC in this tab) must not swap their menu for the Lab QC one.
  const jobCardOnlyRole =
    role === "operator" || role === "production_incharge" || role === "stores";
  const inferredModule = jobCardOnlyRole
    ? "job_card"
    : activeModule ??
      (pathname.startsWith("/lab-qc") ? "lab_qc" : "job_card");

  // -------------------------------------------------------------------------
  // Build link sets per factory / module / role
  // -------------------------------------------------------------------------
  let links: { href: string; label: string }[] = [];

  if (inferredModule === "lab_qc") {
    // Lab QC — identical nav on both factory deployments
    links = [
      { href: "/lab-qc",              label: "Activities" },
      { href: "/lab-qc/records",      label: "My records" },
      { href: "/lab-qc/search",       label: "Search" },
      { href: "/dashboard",           label: "Dashboard" },
    ];
    if (role === "lab_manager" || role === "factory_admin" || role === "company_admin") {
      links = [
        { href: "/lab-qc",         label: "Activities" },
        { href: "/lab-qc/records", label: "Records" },
        { href: "/lab-qc/search",  label: "Search" },
        { href: "/dashboard",      label: "Dashboard" },
      ];
    }
    // Generate COA (JSCI/QC/17) — A-20/1 only, Lab (chemist) + admins. A COA is
    // a customer certificate tied to a dispatch, so a person must type the
    // invoice/truck numbers; this is the one deliberate report-generation tab.
    // Inserted before "Dashboard" so it sits with the other Lab actions.
    if (!isA20 && (role === "chemist" || role === "factory_admin" || role === "company_admin")) {
      const dashIdx = links.findIndex((l) => l.href === "/dashboard");
      const coaLink = { href: "/lab-qc/generate-coa", label: "Generate COA" };
      if (dashIdx >= 0) links.splice(dashIdx, 0, coaLink);
      else links.push(coaLink);
    }
    // Generate COA for Factory A-20 (product based) - sits right beside
    // "Activities". Same roles as A-20/1: Lab (chemist) + admins.
    if (isA20 && (role === "chemist" || role === "factory_admin" || role === "company_admin")) {
      const actIdx = links.findIndex((l) => l.href === "/lab-qc");
      const coaLink = { href: "/lab-qc/generate-coa-a20", label: "Generate COA" };
      links.splice(actIdx >= 0 ? actIdx + 1 : links.length, 0, coaLink);
    }
  } else if (isA20) {
    // ── A-20 job_card module ──
    if (role === "operator") {
      links = [
        { href: "/production-job-card", label: "Production Job Card" },
        { href: "/phase-b-job-cards",   label: "Phase B Job Cards" },
        { href: "/packing",             label: "Packing" },
        { href: "/packing-register",    label: "Packing Register" },
        { href: "/packing-maintenance", label: "Packing Maintenance" },
        { href: "/packing-breakdown",   label: "Packing Breakdown" },
        { href: "/dashboard",           label: "Dashboard" },
      ];
    } else if (role === "production_incharge") {
      links = [
        { href: "/production-job-card", label: "Production Job Card" },
        { href: "/packing-breakdown",   label: "Packing Machine Breakdown Report" },
        { href: "/packing-maintenance", label: "Packing Machine Maintenance Checklist" },
        { href: "/packing-register",    label: "Packing Register" },
        { href: "/dashboard",           label: "Dashboard" },
      ];
    } else if (role === "stores") {
      links = [
        { href: "/stores", label: "Stores" },
      ];
    } else if (role === "chemist" || role === "lab_manager") {
      // A-20 chemist/lab_manager: Lab QC + Production Job Card review
      links = [
        { href: "/lab-qc/phase-a-review", label: "Job Card Review" },
        { href: "/lab-qc",         label: "Lab QC" },
        { href: "/lab-qc/records", label: "Records" },
        { href: "/lab-qc/search",  label: "Search" },
        { href: "/dashboard",      label: "Dashboard" },
      ];
    } else if (role === "viewer") {
      links = [
        { href: "/dashboard", label: "Dashboard" },
      ];
    } else if (role === "factory_admin" || role === "company_admin") {
      links = [
        { href: "/production-job-card",    label: "Production Job Card" },
        { href: "/lab-qc/phase-a-review",  label: "Job Card Review" },
        { href: "/lab-qc",                 label: "Lab QC" },
        { href: "/packing",                label: "Packing" },
        { href: "/packing-register",       label: "Packing Register" },
        { href: "/packing-maintenance",    label: "Packing Maintenance" },
        { href: "/packing-breakdown",      label: "Packing Breakdown" },
        { href: "/stores",                 label: "Stores" },
        { href: "/dashboard",              label: "Dashboard" },
      ];
    }
  } else {
    // ── A-20/1 job_card module (default) ──
    if (role === "operator") {
      links = [
        { href: "/pulveriser/operator", label: "पल्वराइज़र जॉब कार्ड" },
        { href: "/pulveriser/records",  label: "जॉब कार्ड रिकॉर्ड्स" },
      ];
    } else if (role === "stores") {
      links = [
        { href: "/stores", label: "Stores" },
      ];
    } else if (role === "production_incharge") {
      links = [
        { href: "/pulveriser/production", label: "Pulveriser Job Cards" },
        { href: "/breakdown",             label: "Breakdown Register" },
        { href: "/maintenance",           label: "Preventive Maintenance" },
        { href: "/dashboard",             label: "Dashboard" },
      ];
    } else if (role === "chemist" || role === "lab_manager") {
      links = [
        { href: "/pulveriser/lab", label: "Pulveriser QC Review" },
        { href: "/pulveriser/records", label: "Job Card Records" },
        { href: "/dashboard", label: "Dashboard" },
      ];
    } else if (role === "factory_admin" || role === "company_admin") {
      links = [
        { href: "/pulveriser/records", label: "Pulveriser Job Cards" },
        { href: "/dashboard",          label: "Dashboard" },
      ];
    }
  }

  return (
    <nav className="app-nav">
      {/* Admins (demo mode) get a persistent Switch Role link on every page. */}
      {isAdmin ? (
        <Link
          href="/select-module"
          aria-current={pathname === "/select-module" ? "page" : undefined}
          title="Switch role"
          style={{ fontWeight: 600 }}
        >
          ⇄ Switch Role
        </Link>
      ) : (role === "chemist" || role === "lab_manager") && process.env.NEXT_PUBLIC_FACTORY_CODE !== "A20" ? (
        <Link
          href="/select-module"
          aria-current={pathname === "/select-module" ? "page" : undefined}
          title="Switch module / factory"
        >
          ⬅ Modules
        </Link>
      ) : (
        <span style={{ fontSize: 11, color: "var(--ink-soft)", padding: "6px 0", display: "block" }}>
          {FACTORY_NAME}
        </span>
      )}

      {links.map(({ href, label }) => (
        <Link
          key={href}
          href={href}
          aria-current={
            pathname === href || pathname.startsWith(href + "/")
              ? "page"
              : undefined
          }
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
