"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import { motion, useReducedMotion } from "motion/react";
import { X } from "lucide-react";

export function ScrollMotion() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    gsap.registerPlugin(ScrollTrigger);
    const lenis = new Lenis({ anchors: true, smoothWheel: true, duration: 1.02 });
    const onScroll = () => ScrollTrigger.update();
    const tick = (seconds: number) => lenis.raf(seconds * 1000);
    lenis.on("scroll", onScroll);
    gsap.ticker.add(tick);
    // Lenis receives the real elapsed time from the shared animation ticker.
    gsap.ticker.lagSmoothing(0);
    return () => {
      gsap.ticker.remove(tick);
      gsap.ticker.lagSmoothing(500, 33);
      lenis.off("scroll", onScroll);
      lenis.destroy();
    };
  }, []);
  return null;
}

export function Heading({ lines, level = 2, className, id }: {
  lines: string[];
  level?: 1 | 2;
  className?: string;
  id?: string;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    gsap.registerPlugin(ScrollTrigger);
    const context = gsap.context(() => {
      gsap.from("[data-word]", {
        yPercent: 105,
        opacity: 0,
        duration: 0.63,
        stagger: 0.072,
        ease: "power3.out",
        scrollTrigger: { trigger: ref.current, start: "top 93%", once: true },
      });
    }, ref);
    return () => context.revert();
  }, []);

  const Tag = level === 1 ? "h1" : "h2";
  return (
    <Tag id={id} ref={ref} className={className} aria-label={lines.join(" ")}>
      {lines.map((line) => (
        <span aria-hidden="true" className="title-line" key={line}>
          {line.split(" ").map((word, index) => (
            <span className="word-frame" key={index}><span data-word>{word}</span></span>
          ))}
        </span>
      ))}
    </Tag>
  );
}

export function Card({ children, className = "", delay = 0, hover = true, id }: {
  children: ReactNode;
  className?: string;
  delay?: number;
  hover?: boolean;
  id?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.section
      id={id}
      className={"card " + className}
      initial={reduced ? false : { opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0, transition: { delay, duration: 0.47, ease: [0.2, 0.76, 0.29, 1] } }}
      whileHover={!reduced && hover ? { y: -3, transition: { duration: 0.18 } } : undefined}
      viewport={{ once: true, amount: 0.11 }}
    >
      {children}
    </motion.section>
  );
}

export function Status({ children, tone = "mint", dot = true }: {
  children: ReactNode;
  tone?: "mint" | "violet" | "amber" | "red" | "muted";
  dot?: boolean;
}) {
  return <span className={"status status-" + tone}>{dot && <span className="status-dot" />}{children}</span>;
}

export function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-label={title}
      data-lenis-prevent
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.currentTarget === event.target) onClose(); }}
    >
      <div className="dialog-content">
        <header className="dialog-heading">
          <h2>{title}</h2>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Tutup"><X size={19} /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
