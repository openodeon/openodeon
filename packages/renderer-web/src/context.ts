import type { MessageDescriptor } from "@openodeon/schema";

/** Formats an interface string by descriptor, with ICU values. */
export type Translate = (message: MessageDescriptor, values?: Record<string, unknown>) => string;
