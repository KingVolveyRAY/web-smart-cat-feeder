"use client";

import { memo, useEffect, useRef, useState } from "react";
import {
  Chart, Filler, LineController, LineElement, PointElement, CategoryScale, LinearScale, Tooltip,
} from "chart.js";
import { Activity as ActivityIcon, ArrowUpRight, Camera, Maximize2 } from "lucide-react";
import { formatNumber, formatShortDate, formatTime, type Activity, type TrendDay } from "@/lib/model";
import { Card, Heading, Status } from "./primitives";
import { WebcamFeed } from "./webcam";

Chart.register(LineController, LineElement, PointElement, CategoryScale, LinearScale, Filler, Tooltip);

const TrendChart = memo(function TrendChart({ data }: { data: TrendDay[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!canvas.current) return;
    const chart = new Chart(canvas.current, {
      type: "line",
      data: {
        labels: data.map(({ day }) => formatShortDate(day + "T12:00:00+07:00")),
        datasets: [
          {
            label: "Pakan", yAxisID: "food", data: data.map((day) => day.foodG),
            borderColor: "#ab93ff", pointBackgroundColor: "#ab93ff",
            fill: "origin",
            backgroundColor: ({ chart }) => {
              const area = chart.chartArea;
              if (!area) return "transparent";
              const gradient = chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
              gradient.addColorStop(0, "rgba(159, 137, 250, 0.23)");
              gradient.addColorStop(1, "rgba(159, 137, 250, 0)");
              return gradient;
            },
          },
          {
            label: "Air", yAxisID: "water", data: data.map((day) => day.waterMl),
            borderColor: "#5bdec9", pointBackgroundColor: "#5bdec9", fill: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        elements: {
          point: { radius: data.length > 7 ? 2 : 3, hoverRadius: 5, borderWidth: 1, borderColor: "#121525" },
          line: { tension: 0.35, borderWidth: 2.5 },
        },
        interaction: { mode: "index", intersect: false },
        plugins: {
          tooltip: {
            backgroundColor: "#22243a", borderColor: "#373650", borderWidth: 1, padding: 10,
            titleColor: "#f5f1ff", bodyColor: "#e0dcf0",
            callbacks: {
              label: (context) => context.dataset.label + ": " + formatNumber(context.parsed.y ?? 0) +
                (context.datasetIndex === 0 ? " g" : " mL"),
            },
          },
        },
        scales: {
          x: {
            grid: { display: false }, border: { display: false },
            ticks: { color: "#999cb4", maxTicksLimit: 7, maxRotation: 0, font: { size: 10 }, padding: 8 },
          },
          food: {
            position: "left", beginAtZero: true, suggestedMax: 60,
            grid: { color: "#25283b", tickLength: 0 }, border: { display: false, dash: [4, 5] },
            ticks: { color: "#999cb4", maxTicksLimit: 5, font: { size: 10 }, padding: 7 },
          },
          water: {
            position: "right", beginAtZero: true, suggestedMax: 200,
            grid: { display: false }, border: { display: false },
            ticks: { color: "#999cb4", maxTicksLimit: 5, font: { size: 10 }, padding: 7 },
          },
        },
      },
    });
    return () => chart.destroy();
  }, [data]);

  return <div className="chart-canvas">
    <canvas ref={canvas} role="img" aria-label="Grafik konsumsi. Sumbu kiri pakan dalam gram, sumbu kanan air dalam mililiter." />
  </div>;
}, (previous, next) => previous.data.length === next.data.length && previous.data.every((day, index) => {
  const latest = next.data[index];
  return day.day === latest.day && day.foodG === latest.foodG && day.waterMl === latest.waterMl;
}));

export function Analytics({ trend }: { trend: TrendDay[] }) {
  const [period, setPeriod] = useState(7);
  const days = trend.slice(-period);
  const hasData = days.some(({ foodG, waterMl }) => foodG !== null || waterMl !== null);

  return (
    <Card className="analysis-card" hover={false} id="analitik">
      <div className="panel-heading">
        <div><Heading lines={["Tren konsumsi"]} /><p>Pakan dan air yang dikonsumsi setiap hari</p></div>
        <div className="segmented" role="group" aria-label="Periode grafik">
          {[7, 14].map((days) => <button key={days} type="button" aria-pressed={period === days}
            onClick={() => setPeriod(days)}>{days} hari</button>)}
        </div>
      </div>
      <div className="chart-legend"><span><i className="legend-violet" /> Pakan (g)</span><span><i className="legend-mint" /> Air (mL)</span></div>
      {hasData ? <TrendChart data={days} /> :
        <div className="empty chart-empty"><ActivityIcon size={27} /><p>Belum ada data konsumsi.</p></div>}
      {hasData && <details className="chart-data">
        <summary>Data harian</summary>
        <table><thead><tr><th>Tanggal</th><th>Pakan (g)</th><th>Air (mL)</th></tr></thead>
          <tbody>{[...days].reverse().map(({ day, foodG, waterMl }) => (
            <tr key={day}><td>{formatShortDate(day + "T12:00:00+07:00")}</td>
              <td>{foodG === null ? "—" : formatNumber(foodG)}</td><td>{waterMl === null ? "—" : formatNumber(waterMl)}</td></tr>
          ))}</tbody>
        </table>
      </details>}
    </Card>
  );
}

export function CameraPanel({ snapshots, demo, canUseWebcam, onOpen, onCatSeen }: {
  snapshots: Activity[];
  demo: boolean;
  canUseWebcam: boolean;
  onOpen: () => void;
  onCatSeen: () => void;
}) {
  const [webcamSelected, setWebcamSelected] = useState(false);
  const webcam = canUseWebcam && webcamSelected;
  const current = snapshots[0];
  return (
    <Card className="camera-card" id="kamera" hover={false} delay={0.07}>
      <div className="panel-heading camera-heading">
        <div><Heading lines={["Kamera AI"]} /></div>
        <div className="segmented" role="group" aria-label="Sumber kamera">
          <button type="button" aria-pressed={!webcam} onClick={() => setWebcamSelected(false)}>Snapshot</button>
          <button type="button" aria-pressed={webcam} disabled={!canUseWebcam} onClick={() => setWebcamSelected(true)}>Webcam</button>
        </div>
      </div>
      {webcam ? <WebcamFeed onCatSeen={onCatSeen} /> : current ? <>
        <button className="camera-frame" type="button" aria-label="Buka galeri snapshot" onClick={onOpen}>
          {/* The live image is served by an authenticated, non-cacheable route. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={current.snapshot} alt={demo ? "Ilustrasi kucing sedang makan" : "Snapshot terbaru dari ESP32-CAM"} />
          <span className="camera-mark"><span />{demo ? "SIMULASI" : "SNAPSHOT"}</span>
          <span className="camera-expand"><Maximize2 size={15} /></span>
        </button>
        <div className="camera-meta">
          <div><strong>{current.kind === "feeding_verified" ? "Makan terverifikasi" : "Kucing terdeteksi"}</strong>
            <span>{formatShortDate(current.at)} · {formatTime(current.at)} WIB</span></div>
          {current.confidence !== undefined && <Status dot={false}>{Math.round(current.confidence * 100)}% AI</Status>}
        </div>
        <button type="button" className="text-action camera-link" onClick={onOpen}>Riwayat snapshot <ArrowUpRight size={15} /></button>
      </> : <div className="empty camera-empty"><Camera size={30} /><p>Belum ada snapshot dari ESP32-CAM.</p></div>}
    </Card>
  );
}
