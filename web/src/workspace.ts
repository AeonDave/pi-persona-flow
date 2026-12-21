import { useEffect, useRef, useState } from "react";
import type { EntityId } from "./presentation";
import type { Filters } from "./state";

export const EMPTY_FILTERS: Filters = { instance: "", persona: "", channel: "all", attention: "all" };

/** Filters and replay positions belong to a selected workspace, never to a reused producer/session key. */
export function useWorkspaceViewState(workspaceId: string, startInCenter = false) {
  const [filters, setFilters] = useState<Filters>(() => startInCenter ? { ...EMPTY_FILTERS, attention: "attention" } : EMPTY_FILTERS);
  const [selected, setSelected] = useState<EntityId>();
  const [playing, setPlaying] = useState(false);
  const [cursor, setCursor] = useState<number>();
  const previousWorkspace = useRef(workspaceId);

  useEffect(() => {
    if (previousWorkspace.current === workspaceId) return;
    previousWorkspace.current = workspaceId;
    setFilters(EMPTY_FILTERS);
    setSelected(undefined);
    setPlaying(false);
    setCursor(undefined);
  }, [workspaceId]);

  return { filters, setFilters, selected, setSelected, playing, setPlaying, cursor, setCursor };
}
