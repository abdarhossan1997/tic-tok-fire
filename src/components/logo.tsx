"use client";

import { motion } from "framer-motion";

export default function Logo({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const dims =
    size === "lg"
      ? "size-16 text-3xl"
      : size === "sm"
        ? "size-9 text-lg"
        : "size-12 text-2xl";
  return (
    <div className="flex items-center gap-1.5" aria-hidden="true">
      <motion.span
        initial={{ rotate: -12, scale: 0.8, opacity: 0 }}
        animate={{ rotate: 0, scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 300, damping: 18 }}
        className={`grid ${dims} place-items-center rounded-xl bg-accent font-black text-accent-foreground shadow-lg shadow-accent/40`}
      >
        X
      </motion.span>
      <motion.span
        initial={{ scale: 0.5, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ delay: 0.15, type: "spring", stiffness: 300, damping: 18 }}
        className="text-2xl font-black text-muted"
      >
        ×
      </motion.span>
      <motion.span
        initial={{ rotate: 12, scale: 0.8, opacity: 0 }}
        animate={{ rotate: 0, scale: 1, opacity: 1 }}
        transition={{ delay: 0.3, type: "spring", stiffness: 300, damping: 18 }}
        className={`grid ${dims} place-items-center rounded-xl border-2 border-accent/70 font-black text-accent`}
      >
        O
      </motion.span>
    </div>
  );
}
