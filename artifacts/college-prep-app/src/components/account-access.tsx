import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "wouter";
import { useClerk, SignIn, SignUp } from "@clerk/react";
import { ArrowRight, Check, CreditCard, LoaderCircle, LockKeyhole, ShieldCheck } from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { accountApi, AccountApiError } from "@/lib/account-api";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

export type AccessReason = "test_access" | "subscription";
type AccessStatus = {
  hasAccess: boolean;
  canManageBilling: boolean;
  reason: AccessReason | "payment_required";
  accessEndsAt: string | null;
};

export function SignInScreen() {
  return (
    <div className="auth-page">
      <SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} />
    </div>
  );
}

export function SignUpScreen() {
  return (
    <div className="auth-page">
      <SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in`} />
    </div>
  );
}

export function PublicLanding() {
  return (
    <main className="public-landing">
      <header className="public-nav">
        <a className="public-brand" href={basePath || "/"}>
          <BrandLogo className="public-brand-logo"/>
        </a>
        <div className="public-nav-actions">
          <Link href="/sign-in" className="public-sign-in">Sign in</Link>
          <Link href="/sign-up" className="button primary">Create account <ArrowRight size={15} /></Link>
        </div>
      </header>

      <section className="public-hero">
        <div className="public-hero-copy">
          <span className="eyebrow light">A CALMER WAY THROUGH COLLEGE FINANCIAL AID</span>
          <h1 className="font-editorial">Find the right awards.<br /><em>Keep the details together.</em></h1>
          <p>Organize student profiles, scholarship links, eligibility notes, application requirements, and deadlines in one private family workspace.</p>
          <div className="public-hero-actions">
            <Link href="/sign-up" className="button cream">Create your account <ArrowRight size={15} /></Link>
            <span>$14.99 per month · cancel anytime</span>
          </div>
        </div>
        <div className="public-hero-card">
          <div className="public-card-icon"><ShieldCheck size={20} /></div>
          <span className="eyebrow">A FAMILY WORKSPACE</span>
          <h2>Profiles, matches, and next steps—kept in one place.</h2>
          <ul>
            <li><Check size={16} /> Separate profile for each student</li>
            <li><Check size={16} /> Eligibility notes and source links</li>
            <li><Check size={16} /> Checklists and an in-app weekly digest</li>
          </ul>
          <p>No Social Security number fields. No applications are submitted for you.</p>
        </div>
      </section>

      <section className="public-safety">
        <LockKeyhole size={17} />
        <p>Full workspace access requires an account and an active monthly subscription. Profiles and saved materials are private to the signed-in account.</p>
      </section>
    </main>
  );
}

export function SubscriptionGate({
  children,
}: {
  children: (reason: AccessReason, canManageBilling: boolean, accessEndsAt: string | null) => ReactNode;
}) {
  const [status, setStatus] = useState<AccessStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const { signOut } = useClerk();

  const refreshStatus = useCallback(async () => {
    try {
      const next = await accountApi<AccessStatus>("/billing/status");
      setStatus(next);
      setError("");
    } catch {
      setStatus(null);
      setError("We couldn't confirm your access. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const next = await accountApi<AccessStatus>("/billing/status");
        if (!cancelled) {
          setStatus(next);
          setError("");
        }
      } catch {
        if (!cancelled) {
          setStatus(null);
          setError("We couldn't confirm your access. Try again in a moment.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    const interval = window.setInterval(() => { void refreshStatus(); }, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [refreshStatus]);

  const startCheckout = async () => {
    const checkoutWindow = window.open("about:blank", "_blank");
    if (!checkoutWindow) {
      setError("Your browser blocked the checkout window. Allow pop-ups for this preview and try again.");
      return;
    }
    checkoutWindow.opener = null;
    setBusy(true);
    setError("");
    try {
      const result = await accountApi<{ url: string | null }>("/billing/checkout", { method: "POST" });
      if (!result.url) throw new Error("Checkout did not return a URL.");
      checkoutWindow.location.replace(result.url);
    } catch (cause) {
      checkoutWindow.close();
      setError(cause instanceof AccountApiError && cause.code === "checkout_not_configured"
        ? "Online checkout is not configured yet. Please try again later."
        : "Checkout could not be started. Please try again.");
      setBusy(false);
    }
  };

  const openPortal = async () => {
    const portalWindow = window.open("about:blank", "_blank");
    if (!portalWindow) {
      setError("Your browser blocked the billing window. Allow pop-ups for this preview and try again.");
      return;
    }
    portalWindow.opener = null;
    setBusy(true);
    setError("");
    try {
      const result = await accountApi<{ url: string }>("/billing/portal", { method: "POST" });
      portalWindow.location.replace(result.url);
    } catch {
      portalWindow.close();
      setError("Billing settings could not be opened.");
      setBusy(false);
    }
  };

  const redeemCode = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await accountApi("/billing/redeem-code", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      setCode("");
      setNotice("Coupon access is active for this account.");
      await refreshStatus();
    } catch (cause) {
      if (cause instanceof AccountApiError && cause.status === 429) {
        setError("Too many attempts. Please wait 15 minutes before trying again.");
      } else if (cause instanceof AccountApiError && cause.code === "testing_access_unavailable") {
        setError("Coupon access is not available right now.");
      } else {
        setError("That coupon code was not accepted. Check it and try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  const deleteAccountData = async () => {
    if (!window.confirm("Permanently delete all profiles, saved awards, checklists, and materials in this account? This cannot be undone.")) return;
    setBusy(true);
    try {
      await accountApi("/workspace", { method: "DELETE" });
      setNotice("The saved family workspace was deleted.");
    } catch {
      setError("We couldn't delete the saved workspace. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <AccessLoading label="Checking your subscription" />;
  if (status?.hasAccess && status.reason !== "payment_required") {
    return <>{children(status.reason, status.canManageBilling, status.accessEndsAt)}</>;
  }

  const checkoutReturned = new URLSearchParams(window.location.search).get("checkout") === "success";
  return (
    <main className="subscription-page">
      <header className="public-nav">
        <a className="public-brand" href={basePath || "/"}>
          <BrandLogo className="public-brand-logo"/>
        </a>
        <button className="public-sign-in" onClick={() => signOut({ redirectUrl: basePath || "/" })}>Sign out</button>
      </header>
      <section className="subscription-card">
        <span className="subscription-lock"><LockKeyhole size={22} /></span>
        <span className="eyebrow">PRIVATE FAMILY WORKSPACE</span>
        <h1 className="font-editorial">Your next steps start here.</h1>
        <p className="subscription-intro">An account and active subscription are required to view profiles, scholarship records, checklists, and saved materials.</p>
        <div className="subscription-price"><strong>$14.99</strong><span>/ month</span></div>
        <button className="button primary subscription-button" onClick={startCheckout} disabled={busy}>
          {busy ? <LoaderCircle className="spin" size={16} /> : <CreditCard size={16} />}
          Continue to secure checkout
        </button>
        {status?.canManageBilling && (
          <button className="button secondary subscription-button" onClick={openPortal} disabled={busy}>
            <CreditCard size={16} />
            Manage billing
          </button>
        )}
        {checkoutReturned && <p className="access-notice" role="status">Checkout finished. Check access again if your workspace has not opened yet.</p>}
        {notice && <p className="access-notice" role="status">{notice}</p>}
        {error && <p className="access-error" role="alert">{error}</p>}
        <button className="button subtle access-refresh" onClick={() => { setLoading(true); void refreshStatus(); }} disabled={busy}>
          Check subscription status
        </button>

        <div className="testing-code-panel">
          <h2>Coupon access</h2>
          <p>Enter a coupon code shared by the app owner. Coupon access does not create a paid subscription and can be revoked.</p>
          <form onSubmit={redeemCode}>
            <label htmlFor="coupon-code">Coupon Code</label>
            <div className="testing-code-row">
              <input
                id="coupon-code"
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={200}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                required
                data-testid="input-coupon-code"
              />
              <button className="button secondary" type="submit" disabled={busy || !code.trim()} data-testid="button-apply-coupon">Apply coupon</button>
            </div>
          </form>
        </div>
        <button className="delete-account-data" onClick={deleteAccountData} disabled={busy}>Delete saved family data</button>
      </section>
    </main>
  );
}

export function AccountControls({
  reason,
  canManageBilling,
  accessEndsAt,
}: {
  reason: AccessReason;
  canManageBilling: boolean;
  accessEndsAt: string | null;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const { signOut } = useClerk();

  const openPortal = async () => {
    const portalWindow = window.open("about:blank", "_blank");
    if (!portalWindow) {
      setMessage("Your browser blocked the billing window. Allow pop-ups for this preview and try again.");
      return;
    }
    portalWindow.opener = null;
    setBusy(true);
    setMessage("");
    try {
      const result = await accountApi<{ url: string }>("/billing/portal", { method: "POST" });
      portalWindow.location.replace(result.url);
    } catch {
      portalWindow.close();
      setMessage("Billing settings could not be opened.");
      setBusy(false);
    }
  };

  return (
    <div className="account-controls">
      <span className="account-access-label">{reason === "test_access" ? "Coupon access" : "Subscription active"}</span>
      {canManageBilling && <button className="top-action" onClick={openPortal} disabled={busy}>{busy ? "Opening…" : "Manage billing"}</button>}
      {accessEndsAt && <span className="access-end-date">Access ends {new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" }).format(new Date(accessEndsAt))}</span>}
      <button className="top-action" onClick={() => signOut({ redirectUrl: basePath || "/" })}>Sign out</button>
      {message && <span className="account-controls-error" role="status">{message}</span>}
    </div>
  );
}

function AccessLoading({ label }: { label: string }) {
  return (
    <div className="auth-loading">
      <LoaderCircle className="spin" size={22} />
      <p>{label}…</p>
    </div>
  );
}
