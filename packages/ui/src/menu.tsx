import {
  DropdownMenu as M,
  Popover as P,
  Tabs as T,
  ToggleGroup as TG,
  Switch as S,
  Tooltip as TT,
} from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "./cn.ts";

const menuPanel =
  "ui-pop z-50 min-w-48 overflow-hidden rounded-lg border bg-surface p-1.5 text-surface-foreground shadow-lg";
const menuItem =
  "relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-muted [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";

export const DropdownMenu = M.Root;
export const DropdownMenuTrigger = M.Trigger;
export const DropdownMenuRadioGroup = M.RadioGroup;

export function DropdownMenuContent({
  className,
  align = "end",
  ...props
}: ComponentProps<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content sideOffset={4} align={align} className={cn(menuPanel, className)} {...props} />
    </M.Portal>
  );
}

export function DropdownMenuItem({ className, ...props }: ComponentProps<typeof M.Item>) {
  return <M.Item className={cn(menuItem, className)} {...props} />;
}

export function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: ComponentProps<typeof M.RadioItem>) {
  return (
    <M.RadioItem className={cn(menuItem, "ps-7", className)} {...props}>
      <span className="absolute start-2 flex size-3.5 items-center justify-center">
        <M.ItemIndicator>
          <span className="block size-2 rounded-full bg-current" />
        </M.ItemIndicator>
      </span>
      {children}
    </M.RadioItem>
  );
}

export function DropdownMenuLabel({ className, ...props }: ComponentProps<typeof M.Label>) {
  return <M.Label className={cn("ui-label px-2 pt-2 pb-1.5", className)} {...props} />;
}

export function DropdownMenuSeparator({ className, ...props }: ComponentProps<typeof M.Separator>) {
  return <M.Separator className={cn("-mx-1.5 my-1.5 h-px bg-border", className)} {...props} />;
}

export const DropdownMenuSub = M.Sub;
export function DropdownMenuSubTrigger({
  className,
  ...props
}: ComponentProps<typeof M.SubTrigger>) {
  return (
    <M.SubTrigger className={cn(menuItem, "data-[state=open]:bg-muted", className)} {...props} />
  );
}
export function DropdownMenuSubContent({
  className,
  ...props
}: ComponentProps<typeof M.SubContent>) {
  return (
    <M.Portal>
      <M.SubContent
        className={cn(menuPanel, "max-h-[70vh] overflow-y-auto", className)}
        {...props}
      />
    </M.Portal>
  );
}

export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export function PopoverContent({
  className,
  align = "start",
  ...props
}: ComponentProps<typeof P.Content>) {
  return (
    <P.Portal>
      <P.Content
        sideOffset={4}
        align={align}
        className={cn(
          "ui-pop z-50 rounded-lg border bg-surface p-3 text-surface-foreground shadow-lg",
          className,
        )}
        {...props}
      />
    </P.Portal>
  );
}

export const Tabs = T.Root;
export function TabsList({ className, ...props }: ComponentProps<typeof T.List>) {
  return (
    <T.List
      // As wide as its box: the rule under the tabs runs to the edge, not to the last tab.
      className={cn("flex flex-wrap items-center gap-1 border-b", className)}
      {...props}
    />
  );
}
/**
 * A tab. Radix focuses it by script when it is pressed, which a browser can draw as keyboard
 * focus: a tab focused by a press of the pointer is marked, and shows no outline until it loses
 * the focus or a key is pressed.
 */
export function TabsTrigger({
  className,
  onPointerDown,
  onKeyDown,
  onBlur,
  ...props
}: ComponentProps<typeof T.Trigger>) {
  return (
    <T.Trigger
      className={cn(
        "-mb-px inline-flex h-10 items-center border-b-2 border-transparent px-3 text-sm font-medium text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground data-pointer:outline-none data-[state=active]:border-primary data-[state=active]:text-foreground",
        className,
      )}
      onPointerDown={(e) => {
        e.currentTarget.dataset.pointer = "";
        onPointerDown?.(e);
      }}
      onKeyDown={(e) => {
        delete e.currentTarget.dataset.pointer;
        onKeyDown?.(e);
      }}
      onBlur={(e) => {
        delete e.currentTarget.dataset.pointer;
        onBlur?.(e);
      }}
      {...props}
    />
  );
}
export function TabsContent({ className, ...props }: ComponentProps<typeof T.Content>) {
  return <T.Content className={cn("pt-4", className)} {...props} />;
}

export function ToggleGroup({ className, ...props }: ComponentProps<typeof TG.Root>) {
  return (
    <TG.Root
      // A segmented control: the choices share one tinted track, the chosen one is a pill on it.
      className={cn(
        "inline-flex flex-wrap items-center gap-0.5 rounded-[1.125rem] bg-muted p-0.5",
        className,
      )}
      {...props}
    />
  );
}
export function ToggleGroupItem({ className, ...props }: ComponentProps<typeof TG.Item>) {
  return (
    <TG.Item
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm text-muted-foreground transition-[background-color,color,box-shadow] duration-150 hover:text-foreground data-[state=on]:bg-surface data-[state=on]:font-medium data-[state=on]:text-foreground data-[state=on]:shadow-[0_0_0_1px_var(--border-strong)]",
        className,
      )}
      {...props}
    />
  );
}

export function Switch({ className, ...props }: ComponentProps<typeof S.Root>) {
  return (
    <S.Root
      className={cn(
        "inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-input bg-[color-mix(in_oklab,var(--input)_40%,var(--muted))] transition-[background-color,border-color] duration-150 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary",
        className,
      )}
      {...props}
    >
      <S.Thumb className="block size-4 translate-x-px rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/0.25)] transition-transform duration-150 data-[state=checked]:translate-x-[17px] data-[state=checked]:bg-primary-foreground" />
    </S.Root>
  );
}

export const TooltipProvider = TT.Provider;
export function Tooltip({ content, children }: { content: ReactNode; children: ReactNode }) {
  return (
    <TT.Root>
      <TT.Trigger asChild>{children}</TT.Trigger>
      <TT.Portal>
        <TT.Content
          sideOffset={4}
          className="ui-pop z-50 max-w-xs rounded-sm bg-foreground px-2.5 py-1.5 text-xs font-medium text-background"
        >
          {content}
        </TT.Content>
      </TT.Portal>
    </TT.Root>
  );
}
