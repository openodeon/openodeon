/**
 * The tab icons (`AppIcon`) as the admin draws them: the closest Lucide icon to the SF
 * Symbol and the Material icon each name maps to on phones.
 */
import type { AppIcon } from "@openodeon/schema";
import {
  Accessibility,
  Bell,
  CalendarDays,
  CircleHelp,
  Clock,
  Ellipsis,
  Heart,
  House,
  Info,
  Map,
  MapPin,
  Mic,
  Music,
  Newspaper,
  Search,
  ShoppingBag,
  Star,
  Ticket,
  Users,
  Utensils,
  type LucideIcon,
} from "lucide-react";

export const APP_ICON_COMPONENTS: Record<AppIcon, LucideIcon> = {
  home: House,
  calendar: CalendarDays,
  clock: Clock,
  music: Music,
  microphone: Mic,
  people: Users,
  star: Star,
  heart: Heart,
  map: Map,
  pin: MapPin,
  news: Newspaper,
  info: Info,
  question: CircleHelp,
  ticket: Ticket,
  search: Search,
  bell: Bell,
  food: Utensils,
  shop: ShoppingBag,
  accessibility: Accessibility,
  more: Ellipsis,
};

/** The icon of a name, or the generic one a phone shows for a name it does not know. */
export function appIcon(name: string): LucideIcon {
  return APP_ICON_COMPONENTS[name as AppIcon] ?? CircleHelp;
}
