"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from "framer-motion";
import { cn } from "../../lib/cn";

const EASE_LUXURY = [0.22, 1, 0.36, 1] as const;

export interface BlurFadeProps {
  children: ReactNode;
  delay?: number;
  duration?: number;
  yOffset?: number;
  className?: string;
}

export function BlurFade({
  children,
  delay = 0,
  duration = 0.45,
  yOffset = 12,
  className,
}: BlurFadeProps) {
  const prefersReduced = useReducedMotion();

  if (prefersReduced) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: yOffset, filter: "blur(6px)" }}
      whileInView={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      viewport={{ once: true, amount: 0.12 }}
      transition={{ duration, delay, ease: EASE_LUXURY }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export interface GoldSpotlightCardProps {
  children: ReactNode;
  className?: string;
  cornerTicks?: boolean;
}

export function GoldSpotlightCard({
  children,
  className,
  cornerTicks = false,
}: GoldSpotlightCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const mouseX = useMotionValue(-320);
  const mouseY = useMotionValue(-320);
  const prefersReduced = useReducedMotion();

  function handleMouseMove(e: React.MouseEvent<HTMLDivElement>) {
    if (prefersReduced || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    mouseX.set(e.clientX - rect.left);
    mouseY.set(e.clientY - rect.top);
  }

  function handleMouseLeave() {
    mouseX.set(-320);
    mouseY.set(-320);
  }

  const spotlightBg = useMotionTemplate`radial-gradient(320px circle at ${mouseX}px ${mouseY}px, rgba(230, 194, 119, 0.11), transparent 78%)`;
  const borderGlow = useMotionTemplate`radial-gradient(240px circle at ${mouseX}px ${mouseY}px, rgba(245, 223, 142, 0.55), transparent 75%)`;

  return (
    <div
      ref={cardRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={cn(
        "group relative overflow-hidden rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] transition-colors duration-200 hover:border-[var(--vc-border-strong)]",
        className,
      )}
    >
      {/* Pointer-tracking surface wash */}
      <motion.div
        aria-hidden="true"
        data-print-hide="true"
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{ background: spotlightBg }}
      />

      {/* Pointer-tracking 1px gold rim highlight */}
      <motion.div
        aria-hidden="true"
        data-print-hide="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{
          padding: "1px",
          background: borderGlow,
          WebkitMask:
            "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
          WebkitMaskComposite: "xor",
          maskComposite: "exclude",
        }}
      />

      {/* Architectural viewfinder corner ticks */}
      {cornerTicks ? (
        <div
          aria-hidden="true"
          data-print-hide="true"
          className="pointer-events-none absolute inset-0 opacity-45 transition-opacity duration-300 group-hover:opacity-90"
        >
          <span className="absolute left-0 top-0 h-2.5 w-2.5 border-l border-t border-[#e6c277]/70" />
          <span className="absolute right-0 top-0 h-2.5 w-2.5 border-r border-t border-[#e6c277]/70" />
          <span className="absolute bottom-0 left-0 h-2.5 w-2.5 border-b border-l border-[#e6c277]/70" />
          <span className="absolute bottom-0 right-0 h-2.5 w-2.5 border-b border-r border-[#e6c277]/70" />
        </div>
      ) : null}

      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
}

export interface GoldBorderBeamProps {
  duration?: number;
  className?: string;
}

export function GoldBorderBeam({ duration = 8, className }: GoldBorderBeamProps) {
  return (
    <div
      aria-hidden="true"
      data-print-hide="true"
      className={cn(
        "pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]",
        className,
      )}
      style={{
        padding: "1px",
        WebkitMask:
          "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
        WebkitMaskComposite: "xor",
        maskComposite: "exclude",
      }}
    >
      <div
        className="vc-beam-spinner absolute left-1/2 top-1/2 aspect-square w-[220%]"
        style={
          {
            "--vc-beam-duration": `${duration}s`,
            background:
              "conic-gradient(from 0deg, transparent 0deg, transparent 270deg, rgba(184, 145, 58, 0.35) 310deg, #f5df8e 342deg, transparent 360deg)",
          } as React.CSSProperties
        }
      />
    </div>
  );
}

export interface TiltBanknoteWrapperProps {
  children: ReactNode;
  className?: string;
}

export function TiltBanknoteWrapper({
  children,
  className,
}: TiltBanknoteWrapperProps) {
  const ref = useRef<HTMLDivElement>(null);
  const prefersReduced = useReducedMotion();

  const rawRotateX = useMotionValue(0);
  const rawRotateY = useMotionValue(0);
  const glareX = useMotionValue(50);
  const glareY = useMotionValue(50);
  const glareOpacity = useMotionValue(0);

  const rotateX = useSpring(rawRotateX, { stiffness: 180, damping: 24, mass: 0.5 });
  const rotateY = useSpring(rawRotateY, { stiffness: 180, damping: 24, mass: 0.5 });

  function handleMouseMove(e: React.MouseEvent<HTMLDivElement>) {
    if (prefersReduced || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    rawRotateY.set((px - 0.5) * 11); // +/- 5.5 deg
    rawRotateX.set((0.5 - py) * 11);
    glareX.set(px * 100);
    glareY.set(py * 100);
    glareOpacity.set(1);
  }

  function handleMouseLeave() {
    rawRotateX.set(0);
    rawRotateY.set(0);
    glareOpacity.set(0);
  }

  const glareBg = useMotionTemplate`radial-gradient(420px circle at ${glareX}% ${glareY}%, rgba(245, 223, 142, 0.14), rgba(230, 194, 119, 0.04) 38%, transparent 72%)`;

  if (prefersReduced) {
    return <div className={className}>{children}</div>;
  }

  return (
    <div
      ref={ref}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={cn("relative", className)}
      style={{ perspective: "1100px" }}
    >
      <motion.div
        style={{
          rotateX,
          rotateY,
          transformStyle: "preserve-3d",
        }}
        className="relative rounded-2xl"
      >
        {children}
        <motion.div
          aria-hidden="true"
          data-print-hide="true"
          className="pointer-events-none absolute inset-0 rounded-2xl transition-opacity duration-300"
          style={{
            background: glareBg,
            opacity: glareOpacity,
          }}
        />
      </motion.div>
    </div>
  );
}

const HEX_CHARS = "0123456789abcdef";

export interface EncryptedHashProps {
  text: string;
  className?: string;
}

export function EncryptedHash({ text, className }: EncryptedHashProps) {
  const prefersReduced = useReducedMotion();
  const [display, setDisplay] = useState(text);
  const timerRef = useRef<number | null>(null);

  const runScramble = () => {
    if (prefersReduced) {
      setDisplay(text);
      return;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
    }
    let step = 0;
    const total = Math.max(8, text.length);
    timerRef.current = window.setInterval(() => {
      step += 1;
      const revealed = Math.floor((step / total) * text.length);
      const next = text
        .split("")
        .map((ch, idx) => {
          if (idx < revealed || ch === "0" || ch === "x" || ch === "." || ch === "…" || ch === "-") {
            return ch;
          }
          return HEX_CHARS[(step * 7 + idx * 13) % HEX_CHARS.length];
        })
        .join("");
      setDisplay(next);
      if (step >= total) {
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        setDisplay(text);
      }
    }, 24);
  };

  useEffect(() => {
    const start = window.setTimeout(runScramble, 180);
    return () => {
      window.clearTimeout(start);
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, prefersReduced]);

  return (
    <span
      onMouseEnter={runScramble}
      className={cn("font-mono", className)}
      title={text}
    >
      {display}
    </span>
  );
}

export function AmbientGoldBeams({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      data-print-hide="true"
      className={cn(
        "pointer-events-none absolute inset-0 overflow-hidden",
        className,
      )}
    >
      {/* Subtle top-left warm champagne ambience */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 60% 45% at 72% 48%, rgba(230, 194, 119, 0.075), transparent 70%), radial-gradient(ellipse 45% 35% at 15% 15%, rgba(230, 194, 119, 0.04), transparent 70%)",
        }}
      />

      {/* Sweeping architectural SVG light beams */}
      <svg
        viewBox="0 0 1440 720"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full"
      >
        <path
          d="M-120 560 C 260 420, 620 260, 1560 90"
          stroke="#e6c277"
          strokeWidth="1.2"
          strokeOpacity="0.06"
        />
        <path
          d="M-120 560 C 260 420, 620 260, 1560 90"
          stroke="#f5df8e"
          strokeWidth="1.4"
          className="vc-beam-path"
          style={{ "--vc-beam-speed": "8.5s" } as React.CSSProperties}
        />

        <path
          d="M-140 240 C 340 160, 740 460, 1580 340"
          stroke="#e6c277"
          strokeWidth="1"
          strokeOpacity="0.05"
        />
        <path
          d="M-140 240 C 340 160, 740 460, 1580 340"
          stroke="#e6c277"
          strokeWidth="1.2"
          className="vc-beam-path"
          style={
            {
              "--vc-beam-speed": "11s",
              animationDelay: "-3.5s",
            } as React.CSSProperties
          }
        />

        <path
          d="M120 -60 C 480 260, 880 510, 1500 660"
          stroke="#e6c277"
          strokeWidth="1"
          strokeOpacity="0.045"
        />
        <path
          d="M120 -60 C 480 260, 880 510, 1500 660"
          stroke="#d9b44a"
          strokeWidth="1.2"
          className="vc-beam-path"
          style={
            {
              "--vc-beam-speed": "13s",
              animationDelay: "-6s",
            } as React.CSSProperties
          }
        />

        <path
          d="M-80 680 C 420 620, 920 190, 1520 220"
          stroke="#e6c277"
          strokeWidth="0.9"
          strokeOpacity="0.04"
        />
        <path
          d="M-80 680 C 420 620, 920 190, 1520 220"
          stroke="#f5df8e"
          strokeWidth="1.1"
          className="vc-beam-path"
          style={
            {
              "--vc-beam-speed": "10s",
              animationDelay: "-2s",
            } as React.CSSProperties
          }
        />
      </svg>
    </div>
  );
}
