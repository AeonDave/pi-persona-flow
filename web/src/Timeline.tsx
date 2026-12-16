import { useEffect } from "react";
import { ChevronLeft, ChevronRight, History, Pause, Play, Radio, RotateCcw } from "lucide-react";
import type { TelemetryEvent } from "../../shared/protocol";
import { eventLabel } from "./state";
import { formatTime } from "./presentation";

interface Props {
  events: readonly TelemetryEvent[];
  playing: boolean;
  cursor: number | undefined;
  onPlay: () => void;
  onCursor: (value: number | undefined) => void;
}

export function Timeline({ events, playing, cursor, onPlay, onCursor }: Props) {
  const max = Math.max(0, events.length - 1);
  const empty = events.length === 0;
  const live = cursor === undefined;
  const position = live ? max : Math.max(0, Math.min(max, cursor));
  const current = events[position];
  // Manual seeks stop playback. Otherwise the next tick could jump away from
  // the event the operator chose, even after explicitly returning to Live.
  function seek(index?: number) {
    if (playing) onPlay();
    onCursor(index);
  }

  useEffect(() => {
    if (!playing || empty) return;
    const timer = window.setTimeout(() => {
      if (cursor === undefined) onCursor(0);
      else if (cursor >= max) { onCursor(undefined); onPlay(); }
      else onCursor(cursor + 1);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [playing, cursor, max, empty, onCursor, onPlay]);

  const positionLabel = current ? `${position + 1} of ${events.length} · ${eventLabel(current.type)} · ${formatTime(current.ts)}` : "No events";
  return <section className="timeline" aria-label="Telemetry timeline in recorded event order">
    <div className="timeline-head">
      <div className="timeline-title"><History size={15} /> RECORDED EVENT ORDER <b>{events.length} in window</b></div>
      <div className="timeline-mode segmented">
        <button type="button" aria-pressed={live} onClick={() => seek()}><Radio size={13} />LIVE</button>
        <button type="button" aria-pressed={!live} disabled={empty} onClick={() => seek(position)}>REVIEW</button>
      </div>
    </div>
    <div className="timeline-track">
      <div className="ticks" aria-hidden="true">
        {events.map((event, index) => <i key={index} data-kind={event.type === "flow.usage" ? "usage" : event.type.split(".")[0]} data-past={index <= position}
          style={{ left: `${index / Math.max(1, max) * 100}%` }} />)}
      </div>
      <input aria-label="Replay event position in recorded order" aria-valuetext={positionLabel}
        type="range" min="0" max={max} value={position} disabled={empty} onChange={event => seek(Number(event.target.value))} />
    </div>
    <div className="timeline-foot">
      <button className="icon-button" disabled={empty || position === 0} onClick={() => seek(position - 1)} aria-label="Previous event"><ChevronLeft size={17} /></button>
      <button className="play-button" disabled={empty} onClick={onPlay} aria-label={playing ? "Pause replay" : "Play replay"}>{playing ? <Pause size={14} /> : <Play size={14} />}</button>
      <button className="icon-button" disabled={empty || position === max} onClick={() => seek(position + 1)} aria-label="Next event"><ChevronRight size={17} /></button>
      <span className="mono">{live ? "NOW / FOLLOWING RECORDED ORDER" : `${current ? formatTime(current.ts) : "—"} / RECORDED ORDER`}</span>
      <div className="event-pills">
        {current && <span title={`${current.producerId} / ${current.sessionId} · #${current.seq}`}>{eventLabel(current.type)}</span>}
        {!live && <b>{position + 1} / {events.length}</b>}
      </div>
      <button className="icon-button" onClick={() => seek()} aria-label="Return to live" title="Return to live"><RotateCcw size={15} /></button>
    </div>
  </section>;
}
