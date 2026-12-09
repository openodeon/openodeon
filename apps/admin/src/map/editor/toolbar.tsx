/** What floats over an editable canvas: the tools, and the question an empty map asks. */
import type { MapPosition } from "@openodeon/schema";
import { Button, Input, Tooltip, cn } from "@openodeon/ui";
import { Expand, MapPin, MousePointer2, Pentagon, Spline } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useT } from "../../i18n/i18n.tsx";
import type { Tool } from "../canvas/types.ts";
import { parseCoordinates } from "../geometry.ts";
import { MS } from "../strings.ts";

export function Toolbar({
  tool,
  setTool,
  disabled,
  onFrame,
}: {
  tool: Tool;
  setTool: (t: Tool) => void;
  disabled: boolean;
  onFrame: () => void;
}) {
  const t = useT();
  const tools: { tool: Tool; label: string; key: string; icon: ReactNode }[] = [
    { tool: "select", label: t(MS.toolSelect), key: "V", icon: <MousePointer2 /> },
    { tool: "point", label: t(MS.toolPoint), key: "P", icon: <MapPin /> },
    { tool: "polygon", label: t(MS.toolPolygon), key: "A", icon: <Pentagon /> },
    { tool: "linestring", label: t(MS.toolLine), key: "L", icon: <Spline /> },
  ];
  return (
    <div
      role="toolbar"
      aria-label={t(MS.tools)}
      className="flex items-center gap-0.5 rounded-[10px] bg-background/95 p-1 shadow-md ring-1 ring-black/5 backdrop-blur dark:ring-white/10"
    >
      {tools.map((x) => (
        <Tooltip key={x.tool} content={`${x.label} (${x.key})`}>
          <Button
            variant={tool === x.tool ? "secondary" : "ghost"}
            size="icon-sm"
            aria-label={x.label}
            aria-pressed={tool === x.tool}
            aria-keyshortcuts={x.key}
            disabled={disabled && x.tool !== "select"}
            data-tool={x.tool}
            className={cn(tool === x.tool && "bg-primary/10 text-primary ring-1 ring-primary/30")}
            onClick={() => setTool(x.tool)}
          >
            {x.icon}
          </Button>
        </Tooltip>
      ))}
      <span className="mx-0.5 h-5 w-px bg-border" aria-hidden="true" />
      <Tooltip content={t(MS.frame)}>
        <Button variant="ghost" size="icon-sm" aria-label={t(MS.frame)} onClick={onFrame}>
          <Expand />
        </Button>
      </Tooltip>
    </div>
  );
}

export function StartHere({ onGo }: { onGo: (p: MapPosition) => void }) {
  const t = useT();
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  return (
    <form
      className="absolute inset-x-3 top-16 mx-auto flex max-w-sm flex-col gap-2 rounded-lg border bg-background/95 p-4 shadow-lg backdrop-blur"
      onSubmit={(e) => {
        e.preventDefault();
        const p = parseCoordinates(text);
        setBad(!p);
        if (p) onGo(p);
      }}
    >
      <p className="text-sm font-semibold">{t(MS.startTitle)}</p>
      <p className="text-xs text-muted-foreground">{t(MS.startHelp)}</p>
      <div className="flex gap-2">
        <Input
          aria-label={t(MS.startInput)}
          placeholder="45.9018, 6.1356"
          value={text}
          aria-invalid={bad}
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit">{t(MS.startGo)}</Button>
      </div>
      {bad ? <p className="text-xs text-destructive">{t(MS.startBad)}</p> : null}
    </form>
  );
}
