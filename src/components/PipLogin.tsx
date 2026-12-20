import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  applyActionCode,
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  linkWithCredential,
  OAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  verifyPasswordResetCode,
  type AuthCredential,
  type User,
} from "firebase/auth";
import { auth, googleProvider } from "../lib/firebase";
import {
  detectAuthProvider,
  getPasswordChecks,
  isPasswordUserUnverified,
  mapFirebaseAuthError,
  normalizeEmail,
  normalizeFullName,
  validateConfirmPassword,
  validateEmail,
  validateFullName,
  validateStrongPassword,
} from "../lib/authValidation";
import { ensureUserProfile } from "../lib/firestoreStore";
import { TEXT } from "../login/content";
import { fontsIn } from "../login/fonts";
import { bitmap, drawLED, free, SCREEN, type Expr } from "../login/led";
import { cl, L, sm, TAU } from "../login/math";
import { createDemoRender, RED } from "../login/render";
import { COVER, DUR, EYE_AT, REST } from "../login/timeline";
import s from "./PipLogin.module.css";

const REC =
  typeof location !== "undefined" &&
  (new URLSearchParams(location.search).has("rec") || location.hash === "#rec");

const ARROW =
  "M220.49,207.8,207.8,220.49a12,12,0,0,1-17,0l-56.57-56.57L115,214.08l-.13.33A15.84,15.84,0,0,1,100.26,224l-.78,0a15.82,15.82,0,0,1-14.41-11L32.8,52.92A15.95,15.95,0,0,1,52.92,32.8L213,85.07a16,16,0,0,1,1.41,29.8l-.33.13-50.16,19.27,56.57,56.56A12,12,0,0,1,220.49,207.8Z";

const HAND_SPRING = "transform .35s cubic-bezier(.3,1.2,.4,1)";
const SIZE = 1080;
const RESEND_COOLDOWN_SEC = 60;

type AuthMode = "signin" | "signup" | "reset" | "verify" | "resetConfirm";
type AuthView = "google" | "email";

interface FieldErrors {
  fullName?: string | null;
  email?: string | null;
  password?: string | null;
  confirmPassword?: string | null;
}

function GoogleIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46c-.28 1.5-1.12 2.77-2.39 3.62v3.01h3.87c2.26-2.08 3.58-5.15 3.58-8.84z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.87-3.01c-1.07.72-2.44 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.11A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.28a7.2 7.2 0 0 1 0-4.56V6.61H1.27a12 12 0 0 0 0 10.78l4-3.11z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.61 4.58 1.79l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.61l4 3.11C6.22 6.87 8.87 4.76 12 4.76z"
      />
    </svg>
  );
}

function clearActionQueryParams() {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    ["mode", "oobCode", "apiKey", "lang", "continueUrl"].forEach((k) => url.searchParams.delete(k));
    window.history.replaceState({}, document.title, url.pathname + (url.search ? url.search : "") + url.hash);
  } catch {
    // Non-fatal
  }
}

interface PipLoginProps {
  onReplayIntro: () => void;
  unverifiedUser?: User | null;
  onEmailVerified?: (u: User) => void;
  initialNotice?: string | null;
  onClearInitialNotice?: () => void;
}

export function PipLogin({
  onReplayIntro,
  unverifiedUser = null,
  onEmailVerified,
  initialNotice = null,
  onClearInitialNotice,
}: PipLoginProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const [authView] = useState<AuthView>("email");
  const [live, setLive] = useState(true);
  const [mode, setMode] = useState<AuthMode>(unverifiedUser ? "verify" : "signin");

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const [focusedField, setFocusedField] = useState<
    "none" | "fullName" | "email" | "password" | "confirm"
  >("none");
  const [hoverBtn, setHoverBtn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [success, setSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialNotice);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Email verification state
  const [pendingVerifyUser, setPendingVerifyUser] = useState<User | null>(unverifiedUser);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [verifyBusy, setVerifyBusy] = useState(false);

  // Password reset action-code state
  const [resetOobCode, setResetOobCode] = useState<string | null>(null);
  const [resetAccountEmail, setResetAccountEmail] = useState<string>("");

  // In-memory pending Google credential for secure post-signin account linking (never persisted)
  const [pendingLinkCred, setPendingLinkCred] = useState<AuthCredential | null>(null);
  const [pendingLinkEmail, setPendingLinkEmail] = useState<string | null>(null);

  // Sync when App passes an unverified user (e.g. session reload or returning unverified sign-in)
  useEffect(() => {
    if (unverifiedUser) {
      setPendingVerifyUser(unverifiedUser);
      setMode("verify");
      setSuccess(false);
    } else if (mode === "verify" && !auth.currentUser) {
      setPendingVerifyUser(null);
      setMode("signin");
    }
  }, [unverifiedUser]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (initialNotice) {
      setErrorMsg(initialNotice);
      onClearInitialNotice?.();
    }
  }, [initialNotice, onClearInitialNotice]);

  // Resend cooldown timer
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [resendCooldown]);

  // Handle Firebase email action links (?mode=resetPassword&oobCode=... or ?mode=verifyEmail&oobCode=...)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const actionMode = params.get("mode");
    const oobCode = params.get("oobCode");
    if (!actionMode || !oobCode) return;

    let active = true;
    if (actionMode === "resetPassword") {
      setSubmitting(true);
      setErrorMsg(null);
      verifyPasswordResetCode(auth, oobCode)
        .then((accountEmail) => {
          if (!active) return;
          setResetOobCode(oobCode);
          setResetAccountEmail(accountEmail);
          setEmail(accountEmail);
          setPassword("");
          setConfirmPassword("");
          setMode("resetConfirm");
          setNoticeMsg(`Create a new strong password for ${accountEmail}.`);
        })
        .catch((err) => {
          if (!active) return;
          setErrorMsg(mapFirebaseAuthError(err));
          setMode("reset");
          clearActionQueryParams();
        })
        .finally(() => {
          if (active) setSubmitting(false);
        });
    } else if (actionMode === "verifyEmail") {
      setVerifyBusy(true);
      applyActionCode(auth, oobCode)
        .then(async () => {
          clearActionQueryParams();
          if (!active) return;
          const cur = auth.currentUser;
          if (cur) {
            await cur.reload();
            await cur.getIdToken(true);
            if (cur.emailVerified) {
              setNoticeMsg("Email verified! Opening your NEXOPS workspace…");
              onEmailVerified?.(cur);
              return;
            }
          }
          setMode("signin");
          setNoticeMsg("Your email has been verified. You can now sign in with your password.");
        })
        .catch((err) => {
          clearActionQueryParams();
          if (!active) return;
          setErrorMsg(mapFirebaseAuthError(err));
        })
        .finally(() => {
          if (active) setVerifyBusy(false);
        });
    }
    return () => {
      active = false;
    };
  }, [onEmailVerified]);

  // Refs synced for rAF loop without restarting effect
  const stateRef = useRef({
    live: true,
    authView: "email" as AuthView,
    email: "",
    password: "",
    focused: "none" as "none" | "email" | "password",
    hoverBtn: false,
    submitting: false,
    success: false,
    errAt: -9,
    typingAt: -9,
    lastInputAt: typeof performance !== "undefined" ? performance.now() / 1000 : 0,
    ptrX: 740,
    ptrY: 380,
    expr: "idle" as Expr,
    prevExpr: "idle" as Expr,
    exprAt: 0,
    successAt: -9,
  });

  useEffect(() => {
    stateRef.current.live = live;
    stateRef.current.authView = authView;
    stateRef.current.email = email;
    stateRef.current.password = password;
    stateRef.current.focused =
      focusedField === "password" || focusedField === "confirm"
        ? "password"
        : focusedField === "email" || focusedField === "fullName"
          ? "email"
          : "none";
    stateRef.current.hoverBtn = hoverBtn;
    stateRef.current.submitting = submitting;
    stateRef.current.success = success;
  }, [live, authView, email, password, focusedField, hoverBtn, submitting, success]);

  useEffect(() => {
    const root = stageRef.current;
    const scene = sceneRef.current;
    if (!root || !scene) return;

    const part = <T extends Element = HTMLElement>(name: string) =>
      root.querySelector<T>(`[data-part="${name}"]`);
    const parts = (name: string) => [...root.querySelectorAll<HTMLElement>(`[data-part="${name}"]`)];
    const led = part<HTMLCanvasElement>("led")?.getContext("2d");
    const ledGlow = part<HTMLCanvasElement>("ledGlow")?.getContext("2d");
    if (!led || !ledGlow) return;

    const getPipParts = () => {
      const [handL, handR] = parts("hand");
      const [b1, b2, b3] = parts("label");
      return {
        cursor: part("cursor")!,
        cursorArrow: part<SVGSVGElement>("arrow")!,
        pip: part("pip")!,
        antenna: part("antenna")!,
        glow: part("glow")!,
        halo: part("halo")!,
        earLights: parts("earLight"),
        led,
        ledGlow,
        hands: [handL, handR] as [HTMLElement, HTMLElement],
        emailField: part("emailField"),
        passwordField: part("passwordField"),
        emailValue: part("emailValue"),
        passwordValue: part("passwordValue"),
        emailCaret: part("emailCaret"),
        passwordCaret: part("passwordCaret"),
        error: part("error"),
        button: part("button")!,
        labels: [b1, b2, b3] as [HTMLElement, HTMLElement, HTMLElement],
        spinner: part("spinner")!,
        focused: s.focused,
      };
    };

    const pipParts = getPipParts();
    const hasEmailDom =
      pipParts.emailField &&
      pipParts.passwordField &&
      pipParts.emailValue &&
      pipParts.passwordValue &&
      pipParts.emailCaret &&
      pipParts.passwordCaret &&
      pipParts.error;

    const demoRender = hasEmailDom
      ? createDemoRender({
          ...pipParts,
          emailField: pipParts.emailField!,
          passwordField: pipParts.passwordField!,
          emailValue: pipParts.emailValue!,
          passwordValue: pipParts.passwordValue!,
          emailCaret: pipParts.emailCaret!,
          passwordCaret: pipParts.passwordCaret!,
          error: pipParts.error!,
        })
      : () => {};

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.__render = demoRender;
    window.__LOOP = DUR;

    const fit = () => {
      const k = Math.min(innerWidth, innerHeight) / SIZE;
      root.style.transform = k === 1 ? "" : `scale(${k})`;
    };
    fit();
    addEventListener("resize", fit);

    const toScene = (e: PointerEvent): [number, number] => {
      const r = scene.getBoundingClientRect();
      const k = r.width / SIZE;
      return [(e.clientX - r.left) / k, (e.clientY - r.top) / k];
    };

    const takeOver = () => {
      if (REC) return;
      if (!stateRef.current.live) {
        stateRef.current.live = true;
        stateRef.current.lastInputAt = performance.now() / 1000;
        const p = getPipParts();
        if (p.emailField) {
          p.emailField.style.borderColor = "";
          p.emailField.style.background = "";
          p.emailField.style.transform = "";
        }
        if (p.error) p.error.style.opacity = "0";
        if (p.cursor) p.cursor.style.display = "none";
        if (p.pip) p.pip.style.transform = "";
        setLive(true);
      }
    };

    const onMove = (e: PointerEvent) => {
      if (REC) return;
      takeOver();
      const [px, py] = toScene(e);
      stateRef.current.ptrX = px;
      stateRef.current.ptrY = py;
      stateRef.current.lastInputAt = performance.now() / 1000;
    };

    const onDown = () => {
      if (REC) return;
      takeOver();
      stateRef.current.lastInputAt = performance.now() / 1000;
    };

    const renderLive = (n: number) => {
      const st = stateRef.current;
      const p = getPipParts();
      if (!p.pip || !p.button || !p.labels[0]) return;
      if (p.cursor) p.cursor.style.display = "none";
      const dx = st.ptrX - EYE_AT.x;
      const dy = st.ptrY - EYE_AT.y;
      const d = Math.hypot(dx, dy);
      let gx = (dx / Math.max(d, 1)) * Math.min(1, d / 200) * 2.4;
      let gy = (dy / Math.max(d, 1)) * Math.min(1, d / 200) * 2.4;
      const cover = st.authView === "email" && st.focused === "password";
      if (st.authView === "email" && st.focused === "email" && n - st.typingAt < 1.2) {
        gx = -2 + Math.min(1, st.email.length / 16) * 3.2;
        gy = 2;
      }
      const eu = n - st.errAt;
      const tu = n - st.successAt;
      const want: Expr =
        eu < 1.8
          ? "cross"
          : st.submitting
            ? "load"
            : st.success && tu < 2.2
              ? "heart"
              : cover
                ? "shy"
                : st.authView === "email" && st.focused === "email" && n - st.typingAt < 1.2
                  ? "read"
                  : st.hoverBtn
                    ? "star"
                    : n - st.lastInputAt > 5
                      ? "sleepy"
                      : Math.floor(n * 10) % 41 === 0
                        ? "blink"
                        : "idle";

      if (want !== st.expr) {
        st.prevExpr = st.expr;
        st.expr = want;
        st.exprAt = n;
      }
      const since = n - st.exprAt;
      const R = (x: Expr): [number, number] => (free(x) ? [Math.round(gx), Math.round(gy)] : [0, 0]);
      drawLED(
        p.led,
        p.ledGlow,
        bitmap(st.prevExpr, ...R(st.prevExpr), n),
        bitmap(st.expr, ...R(st.expr), n),
        want === "blink" ? 1 : cl(since / 0.34)
      );

      let ty = 2 * Math.sin((n * TAU) / 2);
      let rot = Math.max(-1, Math.min(1, dx / 400)) * 5;
      if (st.hoverBtn) ty -= 12;
      if (st.success && tu >= 0 && tu < 0.7) ty -= 36 * Math.sin((Math.PI * tu) / 0.7);
      if (st.expr === "sleepy") ty += 24 * sm(cl(since / 0.6));
      if (cover) ty += 8;
      if (n - st.typingAt < 0.15) ty -= 3;
      if (eu < 1.2) rot += 9 * Math.sin(eu * TAU * 2.2) * Math.exp(-2.2 * eu);

      const ee = eu < 1.8;
      if (p.emailField) {
        p.emailField.style.borderColor = ee ? "#e5484d" : "";
        p.emailField.style.background = ee ? "#fff0ef" : "";
        const shake = eu < 0.6 ? 7 * Math.sin(eu * TAU * 6) * Math.exp(-5 * eu) : 0;
        p.emailField.style.transform = `translateX(${shake}px)`;
      }
      if (p.error) {
        p.error.style.opacity = ee ? "1" : "0";
        p.error.style.transform = "none";
        p.error.style.filter = "none";
      }

      p.pip.style.transform = `translateY(${ty}px) rotate(${rot}deg)`;
      p.antenna.style.transform = `rotate(${-rot * 1.4}deg)`;

      const g = st.hoverBtn || st.success || st.submitting || ee ? 1 : 0;
      p.glow.style.opacity = String(g);
      p.halo.style.opacity = String(g * 0.9);
      p.glow.style.background = ee ? RED.glow : "";
      p.halo.style.background = ee ? RED.halo : "";
      p.earLights.forEach((b) => {
        b.style.opacity = String(g);
        b.style.background = ee ? RED.ear : RED.earGreen;
      });

      p.hands.forEach((h, i) => {
        const k = cover ? 1 : 0;
        h.style.transition = HAND_SPRING;
        h.style.transform = `translate(${L(REST[i][0], COVER[i][0], k)}px,${L(REST[i][1], COVER[i][1], k) + ty * k}px) rotate(${(i ? -1 : 1) * -14 * k}deg) scale(${1 + 0.35 * k})`;
      });

      const showLoading = st.submitting;
      const showWelcome = !st.submitting && st.success;
      const setLbl = (el: HTMLElement | undefined, on: boolean) => {
        if (!el) return;
        el.style.opacity = on ? "1" : "0";
        el.style.transform = "none";
        el.style.filter = "none";
      };
      setLbl(p.labels[0], !showLoading && !showWelcome);
      setLbl(p.labels[1], showLoading);
      setLbl(p.labels[2], showWelcome);
      if (p.spinner) p.spinner.style.transform = `rotate(${n * 720}deg)`;
    };

    let raf = 0;
    let disposed = false;
    let t0: number | null = null;
    const tick = (now: number) => {
      if (disposed) return;
      if (stateRef.current.live) {
        renderLive(now / 1000);
      } else if (!reduced) {
        if (t0 === null) t0 = now;
        demoRender((now - t0) / 1000);
      }
      raf = requestAnimationFrame(tick);
    };

    const onKey = (e: KeyboardEvent) => {
      if (stateRef.current.live || reduced || REC) return;
      if (e.code === "Space" || e.key === "r" || e.key === "R") {
        e.preventDefault();
        t0 = null;
      }
    };

    if (REC) {
      demoRender(0);
    } else {
      renderLive(performance.now() / 1000);
    }
    window.__ready = fontsIn().then(() => {
      if (disposed) return true;
      if (!REC) {
        addEventListener("pointermove", onMove);
        addEventListener("pointerdown", onDown);
        addEventListener("keydown", onKey);
        raf = requestAnimationFrame(tick);
      }
      return true;
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      removeEventListener("resize", fit);
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerdown", onDown);
      removeEventListener("keydown", onKey);
    };
  }, []);

  const triggerError = (msg: string) => {
    setErrorMsg(msg);
    setNoticeMsg(null);
    stateRef.current.errAt = performance.now() / 1000;
  };

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setErrorMsg(null);
    setNoticeMsg(null);
    setFieldErrors({});
    setSuccess(false);
  };

  const passwordChecks = getPasswordChecks(password);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || googleBusy) return;
    if (!live) {
      setLive(true);
      stateRef.current.live = true;
    }
    setErrorMsg(null);
    setNoticeMsg(null);

    if (mode === "resetConfirm") {
      const pwdErr = validateStrongPassword(password);
      const confirmErr = validateConfirmPassword(password, confirmPassword);
      setFieldErrors({ password: pwdErr, confirmPassword: confirmErr });
      if (pwdErr || confirmErr) {
        triggerError(pwdErr || confirmErr || "Please fix the highlighted fields.");
        return;
      }
      if (!resetOobCode) {
        triggerError("Reset link is missing or expired. Request a new password reset email.");
        return;
      }
      setSubmitting(true);
      try {
        await confirmPasswordReset(auth, resetOobCode, password);
        clearActionQueryParams();
        setResetOobCode(null);
        setPassword("");
        setConfirmPassword("");
        setMode("signin");
        setSuccess(true);
        stateRef.current.successAt = performance.now() / 1000;
        setNoticeMsg("Password updated successfully. Sign in with your new password.");
      } catch (err) {
        triggerError(mapFirebaseAuthError(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const normalizedEmail = normalizeEmail(email);
    const emailErr = validateEmail(normalizedEmail);

    if (mode === "reset") {
      setFieldErrors({ email: emailErr });
      if (emailErr) {
        triggerError(emailErr);
        return;
      }
      setSubmitting(true);
      try {
        await sendPasswordResetEmail(auth, normalizedEmail, {
          url: window.location.origin,
        });
        setSuccess(true);
        stateRef.current.successAt = performance.now() / 1000;
        // Enumeration-safe confirmation message
        setNoticeMsg(
          "If an account exists for that email address, a password reset link has been sent. Check your inbox and spam folder."
        );
      } catch (err) {
        // Hide user-not-found to prevent account enumeration
        const code =
          typeof err === "object" && err !== null && "code" in err
            ? String((err as { code?: unknown }).code)
            : "";
        if (code === "auth/user-not-found") {
          setSuccess(true);
          stateRef.current.successAt = performance.now() / 1000;
          setNoticeMsg(
            "If an account exists for that email address, a password reset link has been sent. Check your inbox and spam folder."
          );
        } else {
          triggerError(mapFirebaseAuthError(err));
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === "signup") {
      const cleanedName = normalizeFullName(fullName);
      const nameErr = validateFullName(fullName);
      const pwdErr = validateStrongPassword(password);
      const confirmErr = validateConfirmPassword(password, confirmPassword);
      setFieldErrors({
        fullName: nameErr,
        email: emailErr,
        password: pwdErr,
        confirmPassword: confirmErr,
      });
      if (nameErr || emailErr || pwdErr || confirmErr) {
        triggerError(nameErr || emailErr || pwdErr || confirmErr || "Please review your details.");
        return;
      }
      setSubmitting(true);
      try {
        const cred = await createUserWithEmailAndPassword(auth, normalizedEmail, password);
        await updateProfile(cred.user, { displayName: cleanedName });
        const meta = detectAuthProvider(cred.user);
        await ensureUserProfile(
          cred.user.uid,
          normalizedEmail,
          cleanedName,
          cred.user.photoURL || undefined,
          {
            authProvider: meta.authProvider,
            googleProviderId: meta.googleProviderId,
            emailVerified: false,
          }
        ).catch(() => {
          // Profile will retry cleanly after verification
        });
        await sendEmailVerification(cred.user, {
          url: window.location.origin,
        });
        setPendingVerifyUser(cred.user);
        setResendCooldown(RESEND_COOLDOWN_SEC);
        setPassword("");
        setConfirmPassword("");
        setMode("verify");
        setNoticeMsg(
          `Verification link sent to ${normalizedEmail}. Open it to activate your NEXOPS workspace.`
        );
      } catch (err) {
        triggerError(mapFirebaseAuthError(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Sign In mode
    const pwdErr = !password ? "Password is required." : null;
    setFieldErrors({ email: emailErr, password: pwdErr });
    if (emailErr || pwdErr) {
      triggerError(emailErr || pwdErr || "Please enter your email and password.");
      return;
    }

    setSubmitting(true);
    try {
      const cred = await signInWithEmailAndPassword(auth, normalizedEmail, password);

      // If user previously clicked Google and had an email/password account, link ONLY after verified sign-in
      if (pendingLinkCred && cred.user.emailVerified) {
        try {
          await linkWithCredential(cred.user, pendingLinkCred);
          setPendingLinkCred(null);
          setPendingLinkEmail(null);
        } catch (linkErr) {
          setPendingLinkCred(null);
          setPendingLinkEmail(null);
          triggerError(mapFirebaseAuthError(linkErr));
          setSubmitting(false);
          return;
        }
      }

      if (isPasswordUserUnverified(cred.user)) {
        setPendingVerifyUser(cred.user);
        setPassword("");
        setMode("verify");
        setNoticeMsg(
          pendingLinkCred
            ? "Verify your email first, then sign in again or click Link Google in Settings."
            : "Please verify your email address before opening your dashboard."
        );
        setSubmitting(false);
        return;
      }

      setSuccess(true);
      stateRef.current.successAt = performance.now() / 1000;
    } catch (err) {
      triggerError(mapFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    if (submitting || googleBusy) return;
    if (!live) {
      setLive(true);
      stateRef.current.live = true;
    }
    setErrorMsg(null);
    setNoticeMsg(null);
    setFieldErrors({});
    setGoogleBusy(true);
    setSubmitting(true);
    try {
      await signInWithPopup(auth, googleProvider);
      setPendingLinkCred(null);
      setPendingLinkEmail(null);
      setSuccess(true);
      stateRef.current.successAt = performance.now() / 1000;
    } catch (err) {
      const code =
        typeof err === "object" && err !== null && "code" in err
          ? String((err as { code?: unknown }).code)
          : "";
      if (code === "auth/account-exists-with-different-credential") {
        const pendingCred = OAuthProvider.credentialFromError(err as Parameters<typeof OAuthProvider.credentialFromError>[0]);
        const customEmail =
          typeof err === "object" && err !== null && "customData" in err
            ? String((err as { customData?: { email?: unknown } }).customData?.email || "")
            : "";
        if (pendingCred) {
          setPendingLinkCred(pendingCred);
          setPendingLinkEmail(customEmail || null);
        }
        if (customEmail) setEmail(customEmail);
        setMode("signin");
        triggerError(
          `An account already exists for ${customEmail || "this email"} using Email & Password. Sign in with your password below to securely link Google while keeping your workspace data.`
        );
      } else {
        triggerError(mapFirebaseAuthError(err));
      }
    } finally {
      setGoogleBusy(false);
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    const target = pendingVerifyUser || auth.currentUser;
    if (!target || resendCooldown > 0 || verifyBusy) return;
    setVerifyBusy(true);
    setErrorMsg(null);
    try {
      await sendEmailVerification(target, { url: window.location.origin });
      setResendCooldown(RESEND_COOLDOWN_SEC);
      setNoticeMsg(`A new verification link was sent to ${target.email || "your inbox"}.`);
    } catch (err) {
      triggerError(mapFirebaseAuthError(err));
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleCheckVerification = async () => {
    const target = pendingVerifyUser || auth.currentUser;
    if (!target || verifyBusy) return;
    setVerifyBusy(true);
    setErrorMsg(null);
    try {
      await target.reload();
      const refreshed = auth.currentUser || target;
      await refreshed.getIdToken(true);
      if (refreshed.emailVerified) {
        if (pendingLinkCred) {
          await linkWithCredential(refreshed, pendingLinkCred).catch(() => {});
          setPendingLinkCred(null);
          setPendingLinkEmail(null);
        }
        setNoticeMsg("Email verified! Opening your NEXOPS workspace…");
        onEmailVerified?.(refreshed);
      } else {
        triggerError(
          "Your email is not verified yet. Open the verification link in your inbox (or spam folder), then click this button again."
        );
      }
    } catch (err) {
      triggerError(mapFirebaseAuthError(err));
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleBackFromVerify = async () => {
    setVerifyBusy(true);
    try {
      if (auth.currentUser) {
        await signOut(auth);
      }
    } finally {
      setPendingVerifyUser(null);
      setVerifyBusy(false);
      switchMode("signin");
    }
  };

  const hand = (
    <div className={s.hand} data-part="hand">
      <div className={s.palm} />
      <div className={s.finger} style={{ left: 16 }} />
      <div className={s.finger} style={{ left: 24 }} />
      <div className={s.finger} style={{ left: 32 }} />
    </div>
  );

  const isFlow = mode === "signup" || mode === "verify" || mode === "resetConfirm";
  const primaryLabel =
    mode === "signin"
      ? TEXT.signIn
      : mode === "signup"
        ? "Create account"
        : mode === "resetConfirm"
          ? "Update password"
          : "Send reset link";

  return (
    <div className={s.overlay}>
      <div className={s.stage} ref={stageRef} role="region" aria-label={TEXT.scene}>
        <div className={s.scene} ref={sceneRef} data-part="scene">
          {/* Pip */}
          <div className={s.pip} data-part="pip">
            <div className={`${s.ear} ${s.earLeft}`}>
              <i className={s.earSlot} />
              <b className={s.earLight} data-part="earLight" />
            </div>
            <div className={`${s.ear} ${s.earRight}`}>
              <i className={s.earSlot} />
              <b className={s.earLight} data-part="earLight" />
            </div>
            <div className={s.antenna} data-part="antenna">
              <div className={s.stem} />
              <div className={s.halo} data-part="halo" />
              <div className={s.ball} />
              <div className={s.glow} data-part="glow" />
            </div>
            <div className={s.head}>
              <div className={s.spec} />
              <div className={s.bezel} />
              <div className={s.screen}>
                <canvas
                  className={s.ledGlow}
                  data-part="ledGlow"
                  width={SCREEN.w * SCREEN.dpr}
                  height={SCREEN.h * SCREEN.dpr}
                />
                <canvas
                  className={s.led}
                  data-part="led"
                  width={SCREEN.w * SCREEN.dpr}
                  height={SCREEN.h * SCREEN.dpr}
                />
                <div className={s.glass} />
                <div className={s.arc} />
              </div>
            </div>
          </div>

          {/* Card */}
          <form
            className={`${s.card} ${isFlow ? s.cardFlow : ""}`}
            onSubmit={handleSubmit}
            noValidate
          >
            <div className={s.capRow}>
              <div className={s.cap}>{TEXT.cap}</div>
              {mode !== "verify" && mode !== "resetConfirm" && (
                <div className={s.modeTabs}>
                  <button
                    type="button"
                    className={`${s.modeBtn} ${mode === "signin" ? s.modeBtnActive : ""}`}
                    onClick={() => switchMode("signin")}
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    className={`${s.modeBtn} ${mode === "signup" ? s.modeBtnActive : ""}`}
                    onClick={() => switchMode("signup")}
                  >
                    Create account
                  </button>
                </div>
              )}
            </div>

            <h1 className={s.title}>
              {mode === "signin"
                ? TEXT.title
                : mode === "signup"
                  ? "Create account"
                  : mode === "verify"
                    ? "Verify email"
                    : mode === "resetConfirm"
                      ? "Set new password"
                      : "Reset password"}
            </h1>

            {/* ---------- Email verification pending view ---------- */}
            {mode === "verify" ? (
              <>
                <div className={s.verifyBox}>
                  <p>
                    We sent a verification link to{" "}
                    <strong>{pendingVerifyUser?.email || email || "your email address"}</strong>.
                    Click that link to verify your account before opening your workspace.
                  </p>
                  <p className={s.verifyHint}>
                    Didn&apos;t receive it? Check your spam or promotions folder, wait a minute, or
                    request a fresh link below.
                  </p>
                </div>

                <div className={`${s.actionRow} ${s.actionRowFlow}`}>
                  <button
                    type="button"
                    disabled={verifyBusy}
                    onClick={() => void handleCheckVerification()}
                    className={s.button}
                    data-part="button"
                    onMouseEnter={() => setHoverBtn(true)}
                    onMouseLeave={() => setHoverBtn(false)}
                  >
                    <span className={s.buttonLabel} data-part="label">
                      {verifyBusy ? "Checking…" : "I've verified — continue"}
                    </span>
                    <span className={s.buttonLabel} data-part="label">
                      <i className={s.spinner} data-part="spinner" /> {TEXT.checking}
                    </span>
                    <span className={s.buttonLabel} data-part="label">
                      {TEXT.welcome}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={verifyBusy || resendCooldown > 0}
                    onClick={() => void handleResendVerification()}
                    className={s.googleCardBtn}
                  >
                    {resendCooldown > 0
                      ? `Resend in ${resendCooldown}s`
                      : "Resend verification email"}
                  </button>
                </div>

                <div className={`${s.subRow} ${s.subRowFlow}`}>
                  <div className={s.subLinks}>
                    <button
                      type="button"
                      className={s.subBtn}
                      onClick={() => void handleBackFromVerify()}
                    >
                      Use a different account
                    </button>
                    <span aria-hidden="true">·</span>
                    <button type="button" className={s.subBtn} onClick={onReplayIntro}>
                      Replay intro
                    </button>
                  </div>
                </div>

                {(errorMsg || noticeMsg) && (
                  <div
                    role={errorMsg ? "alert" : "status"}
                    className={`${s.feedback} ${s.feedbackFlow} ${noticeMsg ? s.feedbackOk : ""}`}
                  >
                    {errorMsg || noticeMsg}
                  </div>
                )}
              </>
            ) : (
              <>
                {pendingLinkCred && mode === "signin" && (
                  <div className={s.linkBanner}>
                    <span>
                      Linking Google for <strong>{pendingLinkEmail || email}</strong> after password
                      sign-in.
                    </span>
                    <button
                      type="button"
                      className={s.linkCancelBtn}
                      onClick={() => {
                        setPendingLinkCred(null);
                        setPendingLinkEmail(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                )}

                {/* Full Name (signup only) */}
                {mode === "signup" && (
                  <>
                    <div
                      className={`${s.field} ${s.fieldFlow} ${focusedField === "fullName" ? s.focused : ""} ${fieldErrors.fullName ? s.fieldInvalid : ""}`}
                    >
                      <span className={s.labelWide}>Full name</span>
                      <input
                        type="text"
                        autoComplete="name"
                        value={fullName}
                        maxLength={80}
                        onChange={(e) => {
                          setFullName(e.target.value);
                          stateRef.current.typingAt = performance.now() / 1000;
                          stateRef.current.lastInputAt = performance.now() / 1000;
                          if (fieldErrors.fullName) {
                            setFieldErrors((prev) => ({ ...prev, fullName: null }));
                          }
                          if (errorMsg) setErrorMsg(null);
                        }}
                        onFocus={() => setFocusedField("fullName")}
                        onBlur={() => setFocusedField("none")}
                        placeholder="Alex Morgan"
                        className={s.realInput}
                      />
                    </div>
                    {fieldErrors.fullName && (
                      <div className={s.inlineErr}>{fieldErrors.fullName}</div>
                    )}
                  </>
                )}

                {/* Email field (hidden on resetConfirm) */}
                {mode !== "resetConfirm" && (
                  <>
                    <div
                      className={`${s.field} ${isFlow ? s.fieldFlow : s.fieldEmail} ${focusedField === "email" ? s.focused : ""} ${fieldErrors.email ? s.fieldInvalid : ""}`}
                      data-part="emailField"
                    >
                      <span className={isFlow ? s.labelWide : s.label}>{TEXT.email}</span>
                      <input
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          stateRef.current.typingAt = performance.now() / 1000;
                          stateRef.current.lastInputAt = performance.now() / 1000;
                          if (fieldErrors.email) {
                            setFieldErrors((prev) => ({ ...prev, email: null }));
                          }
                          if (errorMsg) setErrorMsg(null);
                        }}
                        onFocus={() => setFocusedField("email")}
                        onBlur={() => setFocusedField("none")}
                        placeholder="you@example.com"
                        className={s.realInput}
                      />
                      {!isFlow && (
                        <span className={s.error} data-part="error">
                          {fieldErrors.email || TEXT.error}
                        </span>
                      )}
                    </div>
                    {isFlow && fieldErrors.email && (
                      <div className={s.inlineErr}>{fieldErrors.email}</div>
                    )}
                  </>
                )}

                {/* Password field (signin, signup, resetConfirm) */}
                {mode !== "reset" ? (
                  <>
                    <div
                      className={`${s.field} ${isFlow ? s.fieldFlow : s.fieldPassword} ${focusedField === "password" ? s.focused : ""} ${fieldErrors.password ? s.fieldInvalid : ""}`}
                      data-part="passwordField"
                    >
                      <span className={isFlow ? s.labelWide : s.label}>
                        {mode === "resetConfirm" ? "New password" : TEXT.password}
                      </span>
                      <input
                        type={showPassword ? "text" : "password"}
                        autoComplete={
                          mode === "signup" || mode === "resetConfirm"
                            ? "new-password"
                            : "current-password"
                        }
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          stateRef.current.typingAt = performance.now() / 1000;
                          stateRef.current.lastInputAt = performance.now() / 1000;
                          if (fieldErrors.password) {
                            setFieldErrors((prev) => ({ ...prev, password: null }));
                          }
                          if (errorMsg) setErrorMsg(null);
                        }}
                        onFocus={() => setFocusedField("password")}
                        onBlur={() => setFocusedField("none")}
                        placeholder={
                          mode === "signup" || mode === "resetConfirm"
                            ? "Min 8 chars, A-z, 0-9, symbol"
                            : "Enter password"
                        }
                        className={`${s.realInput} ${!showPassword ? s.realInputPwd : ""}`}
                      />
                      <button
                        type="button"
                        className={s.eyeBtn}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowPassword((v) => !v)}
                      >
                        {showPassword ? "Hide" : "Show"}
                      </button>
                    </div>
                    {isFlow && fieldErrors.password && (
                      <div className={s.inlineErr}>{fieldErrors.password}</div>
                    )}
                  </>
                ) : (
                  <div className={s.resetHint}>
                    Enter your account email. If it is registered, we will send a secure password
                    recovery link to your inbox.
                  </div>
                )}

                {/* Password requirements checklist (signup & resetConfirm) */}
                {(mode === "signup" || mode === "resetConfirm") && (
                  <div className={s.reqGrid} aria-label="Password requirements">
                    <span className={passwordChecks.minLength ? s.reqOk : ""}>
                      {passwordChecks.minLength ? "✓" : "○"} 8+ chars
                    </span>
                    <span className={passwordChecks.upper ? s.reqOk : ""}>
                      {passwordChecks.upper ? "✓" : "○"} Uppercase
                    </span>
                    <span className={passwordChecks.lower ? s.reqOk : ""}>
                      {passwordChecks.lower ? "✓" : "○"} Lowercase
                    </span>
                    <span className={passwordChecks.number ? s.reqOk : ""}>
                      {passwordChecks.number ? "✓" : "○"} Number
                    </span>
                    <span className={passwordChecks.special ? s.reqOk : ""}>
                      {passwordChecks.special ? "✓" : "○"} Special char
                    </span>
                  </div>
                )}

                {/* Confirm Password (signup & resetConfirm) */}
                {(mode === "signup" || mode === "resetConfirm") && (
                  <>
                    <div
                      className={`${s.field} ${s.fieldFlow} ${focusedField === "confirm" ? s.focused : ""} ${fieldErrors.confirmPassword ? s.fieldInvalid : ""}`}
                    >
                      <span className={s.labelWide}>Confirm</span>
                      <input
                        type={showConfirm ? "text" : "password"}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => {
                          const val = e.target.value;
                          setConfirmPassword(val);
                          stateRef.current.typingAt = performance.now() / 1000;
                          stateRef.current.lastInputAt = performance.now() / 1000;
                          setFieldErrors((prev) => ({
                            ...prev,
                            confirmPassword:
                              val && password !== val ? "Passwords do not match." : null,
                          }));
                          if (errorMsg) setErrorMsg(null);
                        }}
                        onFocus={() => setFocusedField("confirm")}
                        onBlur={() => setFocusedField("none")}
                        placeholder="Re-enter password"
                        className={`${s.realInput} ${!showConfirm ? s.realInputPwd : ""}`}
                      />
                      <button
                        type="button"
                        className={s.eyeBtn}
                        aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}
                        onClick={() => setShowConfirm((v) => !v)}
                      >
                        {showConfirm ? "Hide" : "Show"}
                      </button>
                    </div>
                    {fieldErrors.confirmPassword && (
                      <div className={s.inlineErr}>{fieldErrors.confirmPassword}</div>
                    )}
                  </>
                )}

                {mode === "resetConfirm" && resetAccountEmail && (
                  <div className={s.verifyHint} style={{ paddingLeft: 16 }}>
                    Resetting password for <strong>{resetAccountEmail}</strong>.
                  </div>
                )}

                {/* Side-by-side Email/Password + Google Sign-In buttons */}
                <div className={`${s.actionRow} ${isFlow ? s.actionRowFlow : ""}`}>
                  <button
                    type="submit"
                    disabled={submitting || googleBusy}
                    className={s.button}
                    data-part="button"
                    onMouseEnter={() => setHoverBtn(true)}
                    onMouseLeave={() => setHoverBtn(false)}
                  >
                    <span className={s.buttonLabel} data-part="label">
                      {primaryLabel}
                    </span>
                    <span className={s.buttonLabel} data-part="label">
                      <i className={s.spinner} data-part="spinner" /> {TEXT.checking}
                    </span>
                    <span className={s.buttonLabel} data-part="label">
                      {TEXT.welcome}
                    </span>
                  </button>

                  {mode !== "resetConfirm" && (
                    <button
                      type="button"
                      disabled={submitting || googleBusy}
                      onClick={() => void handleGoogle()}
                      onMouseEnter={() => setHoverBtn(true)}
                      onMouseLeave={() => setHoverBtn(false)}
                      className={s.googleCardBtn}
                    >
                      {googleBusy ? <i className={s.spinnerDark} /> : <GoogleIcon size={18} />}
                      <span>{googleBusy ? "Connecting…" : "Continue with Google"}</span>
                    </button>
                  )}
                </div>

                {isFlow && (
                  <>
                    <div className={`${s.subRow} ${s.subRowFlow}`}>
                      <div className={s.subLinks}>
                        <button
                          type="button"
                          className={s.subBtn}
                          onClick={() => switchMode("signin")}
                        >
                          {mode === "signup" ? "Already have an account? Sign in" : "Back to sign in"}
                        </button>
                        <span aria-hidden="true">·</span>
                        <button type="button" className={s.subBtn} onClick={onReplayIntro}>
                          Replay intro
                        </button>
                      </div>
                    </div>

                    {(errorMsg || noticeMsg) && (
                      <div
                        role={errorMsg ? "alert" : "status"}
                        className={`${s.feedback} ${s.feedbackFlow} ${noticeMsg ? s.feedbackOk : ""}`}
                      >
                        {errorMsg || noticeMsg}
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </form>

          {/* Default below-card utility row & feedback (exact original Sign In / Reset position) */}
          {!isFlow && (
            <>
              <div className={`${s.subRow} ${s.subRowCenter}`}>
                <div className={s.subLinks}>
                  <button
                    type="button"
                    className={s.subBtn}
                    onClick={() => switchMode(mode === "reset" ? "signin" : "reset")}
                  >
                    {mode === "reset" ? "Back to sign in" : "Forgot password?"}
                  </button>
                  <span aria-hidden="true">·</span>
                  <button type="button" className={s.subBtn} onClick={onReplayIntro}>
                    Replay intro
                  </button>
                </div>
              </div>

              {(errorMsg || noticeMsg) && (
                <div
                  role={errorMsg ? "alert" : "status"}
                  className={`${s.feedback} ${noticeMsg ? s.feedbackOk : ""}`}
                >
                  {errorMsg || noticeMsg}
                </div>
              )}
            </>
          )}

          {hand}
          {hand}

          <div className={s.cursor} data-part="cursor">
            <svg data-part="arrow" width="30" height="30" viewBox="0 0 256 256" fill="currentColor">
              <path
                fill="#151515"
                stroke="#fff"
                strokeWidth="14"
                paintOrder="stroke"
                d={ARROW}
              />
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
}
