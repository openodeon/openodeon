import type { AgentCaller, DeviceAuth, ScannerCaller } from "@openodeon/core";
import type { ClientInfo, Proto } from "@openodeon/schema";

/** Who calls the operator API. */
export type OperatorCaller =
  | { kind: "token"; tokenId: string; name: string }
  | { kind: "session"; userId: string };

/** Request context under /v1. */
export interface V1Env {
  Variables: {
    /** What the `X-Odeon-Client` header said (empty for web clients that send none). */
    client: ClientInfo;
    /** The sync protocol this response is written in. */
    proto: Proto;
    /** `X-Request-Id`, or one made up for the request. Recorded in the audit log. */
    requestId: string;
    userId: string;
    orgId: string;
    /** The member's role in the active organization, as Better Auth stores it. */
    role: string;
    /** Set for a bearer token: its permission scopes, capped by the instance allow-list. */
    scopes?: string[];
    /** Set for a bearer token: the registered OAuth client's name. */
    clientName?: string;
    /** Set on the operator API: an operator token, or an instance admin's session. */
    operator?: OperatorCaller;
    /** Set on an app install's routes: the install its secret authenticated. */
    device?: DeviceAuth;
    /** Set on the build agent's routes: the agent its token authenticated. */
    agent?: AgentCaller;
    /** Set on a check-in device's routes: the device its token authenticated. */
    scanner?: ScannerCaller;
  };
}
