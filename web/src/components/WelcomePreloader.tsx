"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

// Module-level guard: plays once on initial app load, never on client-side route transitions.
let hasPlayedWelcome = false;

const WORDMARK = ["V", "E", "I", "L", "C", "A", "S", "H"] as const;
const OUTER_SHIELD_PATH =
  "M16 2 H48 A14 14 0 0 1 62 16 V48 A14 14 0 0 1 48 62 H16 A14 14 0 0 1 2 48 V16 A14 14 0 0 1 16 2 Z";
const BACK_RIBBON_PATH = "M49.5 18H40.5L28 45.5L32 50L49.5 18Z";
const FRONT_RIBBON_PATH = "M14.5 18H23.5L36.2 42.3L32 50L14.5 18Z";
const FOLD_SHADOW_PATH = "M32 50L28 45.5L32 37.5L36.2 42.3L32 50Z";
const KEYSTONE_PATH = "M32 16.5L36 21.5L32 26.5L28 21.5L32 16.5Z";

export function WelcomePreloader() {
  const [visible, setVisible] = useState<boolean>(() => !hasPlayedWelcome);
  const shouldReduceMotion = useReducedMotion();
  const uid = useId().replace(/:/g, "");

  const bgId = `vc-pre-bg-${uid}`;
  const ringId = `vc-pre-ring-${uid}`;
  const frontId = `vc-pre-front-${uid}`;
  const backId = `vc-pre-back-${uid}`;
  const keyId = `vc-pre-key-${uid}`;
  const glintId = `vc-pre-glint-${uid}`;
  const clipId = `vc-pre-clip-${uid}`;

  const dismiss = useCallback(() => {
    hasPlayedWelcome = true;
    setVisible(false);
  }, []);

  useEffect(() => {
    if (!visible) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const autoTimer = window.setTimeout(
      () => {
        dismiss();
      },
      shouldReduceMotion || prefersReduced ? 0 : 1650,
    );

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        dismiss();
      }
    }
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.clearTimeout(autoTimer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [visible, dismiss, shouldReduceMotion]);

  return (
    <AnimatePresence>
      {visible ? (
        <motion.div
          key="vc-welcome-curtain"
          data-print-hide="true"
          role="status"
          aria-label="Loading VeilCash"
          onClick={dismiss}
          initial={{ y: "0%" }}
          exit={{
            y: "-100%",
            pointerEvents: "none",
            transition: shouldReduceMotion
              ? { duration: 0 }
              : { duration: 0.48, ease: [0.76, 0, 0.24, 1] },
          }}
          className={`fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden border-b border-[#e6c277]/25 bg-[#050505] select-none ${visible ? "cursor-pointer" : "pointer-events-none"}`}
        >
          {/* Ambient radial champagne aura forged during phase 2 */}
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0, scale: 0.72 }}
            animate={{ opacity: 1, scale: 1.06 }}
            transition={{ delay: 0.56, duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-none absolute size-[380px] rounded-full sm:size-[460px]"
            style={{
              background:
                "radial-gradient(circle, rgba(230, 194, 119, 0.16) 0%, rgba(230, 194, 119, 0.04) 45%, transparent 70%)",
            }}
          />

          {/* Main emblem + wordmark lockup */}
          <motion.div
            exit={{
              opacity: 0,
              y: -16,
              scale: 0.98,
              transition: shouldReduceMotion ? { duration: 0 } : { duration: 0.24, ease: "easeOut" },
            }}
            className="relative flex flex-col items-center"
          >
            {/* Phase 1 & 2: Blueprint construction -> stroke trace -> metallic fill -> glint */}
            <div className="relative size-28 sm:size-32">
              {/* Architectural construction crosshair guides */}
              <motion.svg
                viewBox="0 0 128 128"
                fill="none"
                aria-hidden="true"
                initial={{ opacity: 0 }}
                animate={{ opacity: [0, 0.9, 0.22] }}
                transition={{ duration: 0.95, times: [0, 0.35, 1], ease: "easeOut" }}
                className="pointer-events-none absolute -inset-6 size-[calc(100%+3rem)]"
              >
                <circle
                  cx="64"
                  cy="64"
                  r="58"
                  stroke="rgba(230, 194, 119, 0.16)"
                  strokeWidth="0.75"
                  strokeDasharray="2 4"
                />
                <line
                  x1="64"
                  y1="2"
                  x2="64"
                  y2="126"
                  stroke="rgba(230, 194, 119, 0.12)"
                  strokeWidth="0.75"
                  strokeDasharray="2 5"
                />
                <line
                  x1="2"
                  y1="64"
                  x2="126"
                  y2="64"
                  stroke="rgba(230, 194, 119, 0.12)"
                  strokeWidth="0.75"
                  strokeDasharray="2 5"
                />
              </motion.svg>

              {/* Forged VeilCash SVG Emblem */}
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 64 64"
                fill="none"
                aria-hidden="true"
                className="relative h-full w-full drop-shadow-[0_10px_28px_rgba(230,194,119,0.18)]"
              >
                <defs>
                  <linearGradient id={bgId} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#171511" />
                    <stop offset="100%" stopColor="#0C0B09" />
                  </linearGradient>
                  <linearGradient id={ringId} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#F5E0A8" />
                    <stop offset="50%" stopColor="#D4AF37" />
                    <stop offset="100%" stopColor="#8F6A16" />
                  </linearGradient>
                  <linearGradient id={frontId} x1="14" y1="16" x2="36" y2="50" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#F5DF8E" />
                    <stop offset="55%" stopColor="#D4AF37" />
                    <stop offset="100%" stopColor="#B08720" />
                  </linearGradient>
                  <linearGradient id={backId} x1="50" y1="16" x2="28" y2="50" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#D9B44A" />
                    <stop offset="55%" stopColor="#B38822" />
                    <stop offset="100%" stopColor="#7C5A10" />
                  </linearGradient>
                  <linearGradient id={keyId} x1="28" y1="16" x2="36" y2="26" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#FAF0BF" />
                    <stop offset="100%" stopColor="#D4AF37" />
                  </linearGradient>
                  <linearGradient id={glintId} x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
                    <stop offset="35%" stopColor="#F5E0A8" stopOpacity="0.22" />
                    <stop offset="50%" stopColor="#FFFAEB" stopOpacity="0.72" />
                    <stop offset="65%" stopColor="#F5E0A8" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                  </linearGradient>
                  <clipPath id={clipId}>
                    <rect x="2" y="2" width="60" height="60" rx="14" />
                  </clipPath>
                </defs>

                {/* Phase 2: Solid forged metallic fill layered underneath traced strokes */}
                <motion.g
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 0.58, duration: 0.38, ease: "easeOut" }}
                >
                  <rect x="2" y="2" width="60" height="60" rx="14" fill={`url(#${bgId})`} />
                  <path d={BACK_RIBBON_PATH} fill={`url(#${backId})`} />
                  <path d={FOLD_SHADOW_PATH} fill="#0C0B09" fillOpacity="0.35" />
                  <path d={FRONT_RIBBON_PATH} fill={`url(#${frontId})`} />
                  <path
                    d="M23.5 18L36.2 42.3"
                    stroke="#FCF3CC"
                    strokeOpacity="0.55"
                    strokeWidth="0.7"
                  />
                  <path d={KEYSTONE_PATH} fill={`url(#${keyId})`} />
                </motion.g>

                {/* Phase 1: Stroke path tracing from scratch */}
                <motion.path
                  d={OUTER_SHIELD_PATH}
                  stroke={`url(#${ringId})`}
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={{ pathLength: 0, opacity: 0.35 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{ delay: 0.05, duration: 0.48, ease: [0.22, 1, 0.36, 1] }}
                />

                <motion.g
                  stroke="#E6C277"
                  strokeOpacity="0.45"
                  strokeWidth="0.9"
                  strokeLinecap="round"
                >
                  <motion.path
                    d="M9 14V10.5A1.5 1.5 0 0 1 10.5 9H14"
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{ delay: 0.16, duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  />
                  <motion.path
                    d="M55 14V10.5A1.5 1.5 0 0 0 53.5 9H50"
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{ delay: 0.16, duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  />
                  <motion.path
                    d="M9 50V53.5A1.5 1.5 0 0 0 10.5 55H14"
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{ delay: 0.16, duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  />
                  <motion.path
                    d="M55 50V53.5A1.5 1.5 0 0 1 53.5 55H50"
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{ delay: 0.16, duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  />
                </motion.g>

                <motion.path
                  d={BACK_RIBBON_PATH}
                  stroke="#D9B44A"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={{ pathLength: 0, opacity: 0.9 }}
                  animate={{ pathLength: 1, opacity: 0.35 }}
                  transition={{ delay: 0.22, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                />

                <motion.path
                  d={FRONT_RIBBON_PATH}
                  stroke="#F5E0A8"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={{ pathLength: 0, opacity: 1 }}
                  animate={{ pathLength: 1, opacity: 0.4 }}
                  transition={{ delay: 0.3, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                />

                <motion.path
                  d={KEYSTONE_PATH}
                  stroke="#FAF0BF"
                  strokeWidth="1.15"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={{ pathLength: 0, opacity: 1 }}
                  animate={{ pathLength: 1, opacity: 0.45 }}
                  transition={{ delay: 0.44, duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                />

                {/* Phase 2: Diagonal specular glint sweep clipped inside the shield */}
                <g clipPath={`url(#${clipId})`}>
                  <motion.rect
                    x="0"
                    y="-12"
                    width="24"
                    height="88"
                    transform="skewX(-22)"
                    fill={`url(#${glintId})`}
                    initial={{ x: -54, opacity: 0 }}
                    animate={{ x: 94, opacity: [0, 1, 1, 0] }}
                    transition={{
                      delay: 0.72,
                      duration: 0.42,
                      ease: [0.16, 1, 0.3, 1],
                    }}
                  />
                </g>
              </svg>
            </div>

            {/* Phase 3: Staggered wordmark + hairline divider + mono subtitle */}
            <div className="mt-7 flex flex-col items-center">
              <div
                aria-hidden="true"
                className="flex items-center text-xl font-medium tracking-[0.28em] sm:text-2xl"
                style={{ fontFamily: "var(--font-sans), system-ui, sans-serif" }}
              >
                {WORDMARK.map((ch, idx) => (
                  <motion.span
                    key={`${ch}-${idx}`}
                    initial={{ opacity: 0, y: 10, filter: "blur(6px)" }}
                    animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                    transition={{
                      delay: 0.92 + idx * 0.032,
                      duration: 0.34,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                    className="bg-gradient-to-b from-[#f5e0a8] via-[#e6c277] to-[#b88936] bg-clip-text text-transparent"
                  >
                    {ch}
                  </motion.span>
                ))}
              </div>

              <motion.span
                aria-hidden="true"
                initial={{ scaleX: 0, opacity: 0 }}
                animate={{ scaleX: 1, opacity: 1 }}
                transition={{ delay: 1.06, duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                className="mt-3 h-px w-20 origin-center bg-[#e6c277]/35"
              />

              <motion.p
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 1.14, duration: 0.28, ease: "easeOut" }}
                className="mt-2.5 font-mono text-[10px] tracking-[0.3em] text-[#e6c277]/65 uppercase"
              >
                Zero-Knowledge Cash · Stellar
              </motion.p>
            </div>
          </motion.div>

          {/* Subtle skip affordance */}
          <motion.span
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.35, duration: 0.3 }}
            className="pointer-events-none absolute bottom-6 font-mono text-[10px] tracking-[0.24em] text-[#e6c277]/35 uppercase"
          >
            Click or Esc to skip
          </motion.span>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
