import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
} from "firebase/auth";
import { auth, googleProvider } from "../lib/firebase";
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

const EMAIL_OK = /@.+\..+/;
const HAND_SPRING = "transform .35s cubic-bezier(.3,1.2,.4,1)";
const SIZE = 1080;

type AuthMode = "signin" | "signup" | "reset";
type AuthView = "google" | "email";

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

function mapFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code)
      : "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Incorrect email or password.";
    case "auth/invalid-email":
      return "Add a valid email domain.";
    case "auth/weak-password":
      return "Password must be at least 6 characters.";
    case "auth/email-already-in-use":
      return "Account already exists. Try signing in.";
    case "auth/popup-closed-by-user":
      return "Google sign-in window was closed.";
    case "auth/popup-blocked":
      return "Pop-up was blocked by your browser. Allow pop-ups for this site and try again.";
    case "auth/cancelled-popup-request":
      return "Another sign-in window is already open.";
    case "auth/unauthorized-domain":
      return `This domain (${typeof window !== "undefined" ? window.location.hostname : "current host"}) is not authorized for Google Sign-In. Add it in Firebase Console → Authentication → Settings → Authorized domains.`;
    case "auth/account-exists-with-different-credential":
      return "An account already exists with this email using a different sign-in method.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a moment.";
    case "auth/operation-not-allowed":
      return "Enable this sign-in method in Firebase Console → Authentication → Sign-in method, or use Continue with Google.";
    case "auth/network-request-failed":
      return "Network error. Check your connection.";
    default:
      return err instanceof Error
        ? err.message.replace(/^Firebase:\s*/i, "")
        : "Unable to sign in right now.";
  }
}

interface PipLoginProps {
  onReplayIntro: () => void;
}

export function PipLogin({ onReplayIntro }: PipLoginProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const [authView, setAuthView] = useState<AuthView>("google");
  const [live, setLive] = useState(true);
  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [focusedField, setFocusedField] = useState<"none" | "email" | "password">("none");
  const [hoverBtn, setHoverBtn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [success, setSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Refs synced for rAF loop without restarting effect
  const stateRef = useRef({
    live: true,
    authView: "google" as AuthView,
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
    stateRef.current.focused = focusedField;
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

    demoRender(reduced && !REC ? 11.5 : 0);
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

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!live) {
      setLive(true);
      stateRef.current.live = true;
    }
    setErrorMsg(null);
    setNoticeMsg(null);
    const trimmed = email.trim();
    if (!trimmed || !EMAIL_OK.test(trimmed)) {
      triggerError("Add the domain");
      return;
    }
    if (mode !== "reset" && password.length < 6) {
      triggerError("Password must be at least 6 characters.");
      return;
    }
    setSubmitting(true);
    try {
      if (mode === "signin") {
        await signInWithEmailAndPassword(auth, trimmed, password);
        setSuccess(true);
        stateRef.current.successAt = performance.now() / 1000;
      } else if (mode === "signup") {
        await createUserWithEmailAndPassword(auth, trimmed, password);
        setSuccess(true);
        stateRef.current.successAt = performance.now() / 1000;
      } else {
        await sendPasswordResetEmail(auth, trimmed);
        setNoticeMsg("Password reset link sent to your inbox.");
        setSuccess(true);
        stateRef.current.successAt = performance.now() / 1000;
      }
    } catch (err) {
      triggerError(mapFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    if (!live) {
      setLive(true);
      stateRef.current.live = true;
    }
    setErrorMsg(null);
    setNoticeMsg(null);
    setGoogleBusy(true);
    setSubmitting(true);
    try {
      await signInWithPopup(auth, googleProvider);
      setSuccess(true);
      stateRef.current.successAt = performance.now() / 1000;
    } catch (err) {
      triggerError(mapFirebaseAuthError(err));
    } finally {
      setGoogleBusy(false);
      setSubmitting(false);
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

  const primaryLabel =
    mode === "signin" ? TEXT.signIn : mode === "signup" ? "Create account" : "Send reset link";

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
            className={s.card}
            onSubmit={authView === "google" ? (e) => { e.preventDefault(); void handleGoogle(); } : handleSubmit}
            noValidate
          >
            <div className={s.capRow}>
              <div className={s.cap}>{TEXT.cap}</div>
              {authView === "email" && live && (
                <div className={s.modeTabs}>
                  <button
                    type="button"
                    className={`${s.modeBtn} ${mode === "signin" ? s.modeBtnActive : ""}`}
                    onClick={() => {
                      setMode("signin");
                      setErrorMsg(null);
                      setNoticeMsg(null);
                    }}
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    className={`${s.modeBtn} ${mode === "signup" ? s.modeBtnActive : ""}`}
                    onClick={() => {
                      setMode("signup");
                      setErrorMsg(null);
                      setNoticeMsg(null);
                    }}
                  >
                    Create account
                  </button>
                </div>
              )}
            </div>
            <h1 className={s.title}>
              {authView === "google"
                ? TEXT.title
                : mode === "signin"
                  ? TEXT.title
                  : mode === "signup"
                    ? "Create account"
                    : "Reset password"}
            </h1>

            {authView === "google" ? (
              <>
                <div className={s.googleIntro}>
                  <p>
                    Sign in with your Google account to access your NEXOPS pipeline memory, risk ledger, and saved problem analyses.
                  </p>
                  <div className={s.googleNote}>
                    <GoogleIcon size={13} />
                    <span>Secured by Firebase Google Sign-In</span>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || googleBusy}
                  className={s.button}
                  data-part="button"
                  onMouseEnter={() => setHoverBtn(true)}
                  onMouseLeave={() => setHoverBtn(false)}
                >
                  <span className={s.buttonLabel} data-part="label">
                    <GoogleIcon size={18} />
                    <span>Continue with Google</span>
                  </span>
                  <span className={s.buttonLabel} data-part="label">
                    <i className={s.spinner} data-part="spinner" /> Connecting to Google
                  </span>
                  <span className={s.buttonLabel} data-part="label">
                    {TEXT.welcome}
                  </span>
                </button>
              </>
            ) : (
              <>
                {/* Email field */}
                <div
                  className={`${s.field} ${s.fieldEmail} ${focusedField === "email" ? s.focused : ""}`}
                  data-part="emailField"
                >
                  <span className={s.label}>{TEXT.email}</span>
                  {live ? (
                    <input
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        stateRef.current.typingAt = performance.now() / 1000;
                        stateRef.current.lastInputAt = performance.now() / 1000;
                        if (errorMsg) setErrorMsg(null);
                      }}
                      onFocus={() => setFocusedField("email")}
                      onBlur={() => {
                        setFocusedField("none");
                        if (email.trim() && !EMAIL_OK.test(email.trim())) {
                          stateRef.current.errAt = performance.now() / 1000;
                        }
                      }}
                      placeholder="you@company.com"
                      className={s.realInput}
                    />
                  ) : (
                    <>
                      <span className={s.value} data-part="emailValue" />
                      <span className={s.caret} data-part="emailCaret" />
                    </>
                  )}
                  <span className={s.error} data-part="error">
                    {TEXT.error}
                  </span>
                </div>

                {/* Password field */}
                {mode !== "reset" ? (
                  <div
                    className={`${s.field} ${s.fieldPassword} ${focusedField === "password" ? s.focused : ""}`}
                    data-part="passwordField"
                  >
                    <span className={s.label}>{TEXT.password}</span>
                    {live ? (
                      <input
                        type="password"
                        autoComplete={mode === "signup" ? "new-password" : "current-password"}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          stateRef.current.typingAt = performance.now() / 1000;
                          stateRef.current.lastInputAt = performance.now() / 1000;
                          if (errorMsg) setErrorMsg(null);
                        }}
                        onFocus={() => setFocusedField("password")}
                        onBlur={() => setFocusedField("none")}
                        placeholder="Enter password"
                        className={`${s.realInput} ${s.realInputPwd}`}
                      />
                    ) : (
                      <>
                        <span className={s.dots} data-part="passwordValue" />
                        <span className={s.caret} data-part="passwordCaret" />
                      </>
                    )}
                  </div>
                ) : (
                  <div className={s.resetHint}>
                    Enter your account email and we will send a Firebase password recovery link.
                  </div>
                )}

                {/* Submit button */}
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
              </>
            )}
          </form>

          {/* Subtle utility row below the Pip card */}
          <div className={`${s.subRow} ${authView === "google" ? s.subRowCenter : ""}`}>
            {authView === "email" && (
              <button
                type="button"
                disabled={submitting || googleBusy}
                onClick={handleGoogle}
                className={s.googleBtn}
              >
                <GoogleIcon size={16} />
                <span>{googleBusy ? "Connecting..." : "Continue with Google"}</span>
              </button>
            )}

            <div className={s.subLinks}>
              <button
                type="button"
                className={s.subBtn}
                onClick={() => {
                  setLive(true);
                  stateRef.current.live = true;
                  setErrorMsg(null);
                  setNoticeMsg(null);
                  setFocusedField("none");
                  if (authView === "google") {
                    setAuthView("email");
                    setMode("signin");
                  } else {
                    setAuthView("google");
                  }
                }}
              >
                {authView === "google" ? "Use email & password" : "Back to Google sign-in"}
              </button>
              {authView === "email" && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    className={s.subBtn}
                    onClick={() => {
                      setLive(true);
                      stateRef.current.live = true;
                      setMode(mode === "reset" ? "signin" : "reset");
                      setErrorMsg(null);
                      setNoticeMsg(null);
                    }}
                  >
                    {mode === "reset" ? "Back to sign in" : "Forgot password?"}
                  </button>
                </>
              )}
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
