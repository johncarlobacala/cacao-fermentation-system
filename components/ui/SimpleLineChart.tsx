
"use client";

import { useEffect, useRef, useId } from "react";

export type ChartPoint = {
  label: string;
  value: number;
  timestamp?: number;
};

export function SimpleLineChart({
  points,
  height = 260,
  minY = 5,
  maxY = 60,
  color = "#16A34A",
  step = 5,
}: {
  points: ChartPoint[];
  height?: number;
  minY?: number;
  maxY?: number;
  color?: string;
  step?: number;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const wasAtEnd = useRef(true);
  const firstRender = useRef(true);
  const gradientId = useId().replace(/:/g, "");

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;

    if (firstRender.current || wasAtEnd.current) {
      element.scrollLeft = element.scrollWidth;
    }

    firstRender.current = false;
  }, [points]);

  function handleScroll() {
    const element = scrollRef.current;
    if (!element) return;

    wasAtEnd.current =
      element.scrollWidth - element.clientWidth - element.scrollLeft < 40;
  }

  if (!points.length) {
    return (
      <div
        style={{
          height,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "var(--color-text-muted)",
          fontSize: 14,
        }}
      >
        No readings available for this period.
      </div>
    );
  }

  const leftAxisWidth = 42;
  const padding = 20;
  const bottomPadding = 28;
  const topPadding = 15;
  const pointGap = 58;

  const chartWidth = Math.max(
    700,
    padding * 2 + (points.length - 1) * pointGap
  );

  const chartHeight = height;
  const plotHeight = chartHeight - topPadding - bottomPadding;
  const yRange = maxY - minY || 1;

  const ticks: number[] = [];

  for (let value = minY; value <= maxY; value += step) {
    ticks.push(value);
  }

  const coords = points.map((point, index) => {
    const x =
      points.length === 1
        ? chartWidth / 2
        : padding +
          (index / (points.length - 1)) *
            (chartWidth - padding * 2);

    const y =
      topPadding +
      ((maxY - point.value) / yRange) * plotHeight;

    return { x, y, ...point };
  });

  const linePath = coords
    .map((point, index) =>
      `${index === 0 ? "M" : "L"} ${point.x},${point.y}`
    )
    .join(" ");

  const areaPath = [
    linePath,
    `L ${coords[coords.length - 1].x},${topPadding + plotHeight}`,
    `L ${coords[0].x},${topPadding + plotHeight}`,
    "Z",
  ].join(" ");

  return (
    <div>
      <div style={{ display: "flex", width: "100%" }}>
        {/* VERTICAL NUMBER SCALE */}
        <div
          style={{
            width: leftAxisWidth,
            minWidth: leftAxisWidth,
            height: chartHeight,
            position: "relative",
            borderRight: "1px solid var(--color-border)",
          }}
        >
          {ticks.map((tick) => {
            const y =
              topPadding +
              ((maxY - tick) / yRange) * plotHeight;

            return (
              <div
                key={tick}
                style={{
                  position: "absolute",
                  top: y,
                  right: 5,
                  transform: "translateY(-50%)",
                  fontSize: 11,
                  fontWeight: 500,
                  color: "var(--color-text-muted)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {tick}
              </div>
            );
          })}
        </div>

        {/* SCROLLABLE GRAPH */}
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          style={{
            flex: 1,
            minWidth: 0,
            overflowX: "auto",
            overflowY: "hidden",
            paddingBottom: 8,
            scrollbarWidth: "thin",
            scrollbarColor: "var(--color-border) transparent",
          }}
        >
          <svg
            width={chartWidth}
            height={chartHeight}
            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            style={{ display: "block", maxWidth: "none" }}
            role="img"
            aria-label="Sensor readings trend chart"
          >
            <defs>
              <linearGradient
                id={gradientId}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor={color} stopOpacity="0.18" />
                <stop offset="100%" stopColor={color} stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* HORIZONTAL GRID LINES */}
            {ticks.map((tick) => {
              const y =
                topPadding +
                ((maxY - tick) / yRange) * plotHeight;

              return (
                <line
                  key={tick}
                  x1={0}
                  x2={chartWidth}
                  y1={y}
                  y2={y}
                  stroke="var(--color-border)"
                  strokeDasharray="4 5"
                  strokeWidth="1"
                />
              );
            })}

            {/* AREA */}
            <path d={areaPath} fill={`url(#${gradientId})`} />

            {/* LINE */}
            <path
              d={linePath}
              fill="none"
              stroke={color}
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {/* READING POINTS */}
            {coords.map((point, index) => (
              <g key={`${point.label}-${index}`}>
                <circle
                  cx={point.x}
                  cy={point.y}
                  r="3.5"
                  fill={color}
                  stroke="var(--color-card, #fff)"
                  strokeWidth="1.5"
                />
                <title>
                  {point.label}: {point.value}
                </title>
              </g>
            ))}

            {/* TIME LABELS */}
            {coords.map((point, index) => {
              const showLabel =
                index === 0 ||
                index === coords.length - 1 ||
                index %
                  Math.max(1, Math.ceil(coords.length / 8)) === 0;

              return showLabel ? (
                <text
                  key={`label-${index}`}
                  x={point.x}
                  y={chartHeight - 6}
                  textAnchor="middle"
                  fontSize="10"
                  fill="var(--color-text-muted)"
                >
                  {point.label}
                </text>
              ) : null;
            })}
          </svg>
        </div>
      </div>

      <div
        style={{
          fontSize: 11,
          color: "var(--color-text-muted)",
          marginTop: 5,
        }}
      >
        Scroll horizontally to inspect previous readings.
        The chart follows the latest reading when you are at the end.
      </div>
    </div>
  );
}
