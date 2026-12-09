/**
 * An ordered list of participants, each with one choice of its own: an activity's participants
 * with their role, a session's with their billing. Each row says whether the participant is on the
 * edition's lineup; one picked that is not gets there as a draft when the item is saved.
 */
import {
  Button,
  OptionList,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SortableList,
} from "@openodeon/ui";
import { Plus, X } from "lucide-react";
import { useMemo, useState } from "react";
import { itemLabel, useEventCtx, useLookup, useLookupSearch } from "../content/context.tsx";
import { useT } from "../i18n/i18n.tsx";
import { useDebounced } from "../lists/debounce.ts";
import { W } from "../forms/widget.ts";
import { AC } from "./strings.ts";

export interface ParticipantRow {
  participantId: string;
  /** The row's own choice: a role key (or `""` for none), a billing. */
  choice: string;
}

export function ParticipantRows({
  rows,
  onChange,
  choices,
  choiceLabel,
  addLabel,
  disabled,
  newChoice,
  allowTwice = false,
}: {
  rows: ParticipantRow[];
  onChange: (rows: ParticipantRow[]) => void;
  /** What a row can choose; none: the rows have no choice. */
  choices: { value: string; label: string }[];
  /** The accessible name of a row's choice, from the participant's name. */
  choiceLabel: (name: string) => string;
  addLabel: string;
  disabled: boolean;
  /** A new row's choice. */
  newChoice: string;
  /** A participant may be listed again with another choice (an activity's second role). */
  allowTwice?: boolean;
}) {
  const t = useT();
  const ctx = useEventCtx();
  const people = useLookup("participant");
  const lineup = useLookup(ctx.edition ? "lineup" : undefined);
  const onLineup = useMemo(
    () => new Set(lineup.items.map((e) => String(e.participantId))),
    [lineup.items],
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const found = useLookupSearch("participant", useDebounced(query));
  const name = (id: string) =>
    itemLabel(
      "participant",
      people.byId.get(id),
      ctx.locales,
      t(W.missingItem, { id: id.slice(0, 8) }),
    );
  const key = (r: ParticipantRow) => `${r.participantId}|${r.choice}`;
  const listed = new Set(rows.map((r) => r.participantId));
  const options = (
    found.items ??
    [...people.items].sort((a, b) =>
      itemLabel("participant", a, ctx.locales).localeCompare(
        itemLabel("participant", b, ctx.locales),
      ),
    )
  ).map((p) => ({
    value: p.id,
    label: itemLabel("participant", p, ctx.locales, p.id),
    hint: ctx.edition ? t(onLineup.has(p.id) ? AC.onLineup : AC.notOnLineup) : undefined,
    disabled: !allowTwice && listed.has(p.id),
  }));
  return (
    <div className="flex flex-col gap-2">
      {rows.length ? (
        <SortableList
          items={rows}
          getId={key}
          itemLabel={(r) => name(r.participantId)}
          disabled={disabled}
          onReorder={onChange}
          renderItem={({ item, handle, moveButtons }) => {
            const n = name(item.participantId);
            // A choice another row of the same participant holds is not offered again.
            const taken = new Set(
              rows
                .filter((r) => r !== item && r.participantId === item.participantId)
                .map((r) => r.choice),
            );
            return (
              <div className="flex flex-wrap items-center gap-2 rounded-md border bg-surface px-2 py-1.5 text-sm">
                {handle}
                <span className="flex min-w-32 flex-1 flex-col">
                  <span className="truncate font-medium">{n}</span>
                  {ctx.edition ? (
                    <span className="text-xs text-muted-foreground">
                      {t(onLineup.has(item.participantId) ? AC.onLineup : AC.notOnLineup)}
                    </span>
                  ) : null}
                </span>
                {choices.length ? (
                  <Select
                    value={item.choice}
                    disabled={disabled}
                    aria-label={choiceLabel(n)}
                    className="h-8 w-auto min-w-32"
                    onChange={(e) =>
                      onChange(rows.map((r) => (r === item ? { ...r, choice: e.target.value } : r)))
                    }
                  >
                    {choices.map((c) => (
                      <option
                        key={c.value}
                        value={c.value}
                        disabled={c.value !== item.choice && taken.has(c.value)}
                      >
                        {c.label}
                      </option>
                    ))}
                    {/* A role the type does not have any more stays shown as it is. */}
                    {choices.some((c) => c.value === item.choice) ? null : (
                      <option value={item.choice}>{item.choice}</option>
                    )}
                  </Select>
                ) : null}
                {moveButtons}
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange(rows.filter((r) => r !== item))}
                  className="rounded-sm p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label={`${t(W.remove)}: ${n}`}
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>
            );
          }}
        />
      ) : null}
      <Popover
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setQuery("");
        }}
      >
        <PopoverTrigger asChild disabled={disabled}>
          <Button variant="outline" size="sm" className="self-start">
            <Plus aria-hidden="true" />
            {addLabel}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-80 p-1">
          <OptionList
            options={options}
            selected={[]}
            loading={people.isLoading || (query.trim() !== "" && found.items === null)}
            searchPlaceholder={t(W.search)}
            onQueryChange={setQuery}
            onPick={(id) => {
              // Twice only with another choice: the next one free, else the row is not added.
              const used = new Set(rows.filter((r) => r.participantId === id).map((r) => r.choice));
              const choice = used.has(newChoice)
                ? choices.find((c) => !used.has(c.value))?.value
                : newChoice;
              if (choice !== undefined) onChange([...rows, { participantId: id, choice }]);
              setOpen(false);
              setQuery("");
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
