/**
 * The container: everything a process of this server works with, built once from its
 * configuration. The API (`app.ts`), MCP (`mcp/index.ts`) and the worker (`worker.ts`) take what
 * they need from it, and the queue hands its tasks their part (`taskDeps`). No service is made
 * anywhere else.
 *
 * Pools connect when first used, so a process pays only for the ones it uses: the worker never
 * opens the request pool.
 */
import {
  createAppIdentityService,
  createAppLinkService,
  createAdmission,
  createAppService,
  createBuildAgentService,
  createBuildService,
  createCodeService,
  createCountryLookup,
  createDeviceService,
  createFormsService,
  createHitService,
  createImportService,
  createDeviceEmailService,
  createDeviceTicketService,
  createOrderService,
  createOrganizationService,
  createLicenseGate,
  automaticWebhookRemoval,
  createPaymentAccountService,
  createPushCredentialService,
  createPushService,
  createRolloutService,
  createSecretBox,
  createServices,
  createSharedWindowLimiter,
  createSiteDomainService,
  createSiteService,
  createReportService,
  createStaffOrderService,
  createCheckInService,
  type CheckInService,
  createStripeApp,
  createStripeProvider,
  createTranslationServices,
  loadCore,
  openEventCredentials,
  type AppIdentityService,
  type AppLinkService,
  type AppService,
  type BuildAgentService,
  type BuildService,
  type CoreBinding,
  type DeviceService,
  type FormsService,
  type HitService,
  type ImportService,
  type CodeService,
  type ReportService,
  type StaffOrderJobs,
  type StaffOrderService,
  type DeviceEmailService,
  type DeviceTicketService,
  type OrderService,
  type TestCheckoutOptions,
  type LicenseGate,
  type OrganizationService,
  type PaymentAccountService,
  type PaymentDeps,
  type PaymentProviders,
  type PushCredentialService,
  type PushService,
  type PushTransport,
  type RolloutService,
  type Services,
  type SiteAddressOptions,
  type SiteDomainOptions,
  type SiteDomainService,
  type SiteService,
  type TranslationServices,
} from "@openodeon/core";
import { createDb, type Db } from "@openodeon/db";
import type { MiddlewareHandler } from "hono";
import type pg from "pg";
import { createAuth, type Auth } from "./auth.ts";
import type { Config } from "./config.ts";
import { openPool, type PoolOptions } from "./pools.ts";
import type { FeedResponses } from "./feed-cache.ts";
import {
  createJobs,
  enqueueMapTiles,
  enqueuePushSend,
  formsNotifyTask,
  organizationJobs,
  publishScheduledTask,
  tasks,
  ticketsConfirmationTask,
  ticketsDisputeMailTask,
  ticketsHolderMailTask,
  ticketsLookupTask,
  ticketsRefundMailTask,
  ticketsRefundTask,
  type Jobs,
} from "./jobs/index.ts";
import type { MapTilesOptions, TaskDeps } from "./jobs/task.ts";
import { importApplyTask, importFiles } from "./jobs/tasks/import.ts";
import { MAP_TILES_TYPE, mapTilesKey } from "./jobs/tasks/map.ts";
import { scheduleSiteDomainCheck } from "./jobs/tasks/site.ts";
import { translationImportTask } from "./jobs/tasks/translation.ts";
import type { LiveHub } from "./live/hub.ts";
import { createBuildWake, type BuildWake } from "./build-wake.ts";
import { createLogger, type Logger } from "./log.ts";
import { createMailer, type Mailer } from "./mail.ts";
import { deviceEmailCodeMail } from "./tickets-mail.ts";
import { appleBundleIdRegistrar } from "./apple/bundle-ids.ts";
import { storeCheck } from "./store-check.ts";
import { productVersion } from "./mcp/version.ts";
import {
  createMediaRuntime,
  mediaUrlsOf,
  type MediaOptions,
  type MediaRuntime,
} from "./media/index.ts";
import { movedIndex } from "./moved.ts";
import { createPushTransport } from "./push/index.ts";
import { siteDomainOptions } from "./site.ts";
import { sourceOffer } from "./source.ts";
import { createStorage, type Storage } from "./storage/index.ts";
import type { V1Env } from "./v1/env.ts";
import { requireInstanceAdmin, requireOperator, requireOrg } from "./v1/org.ts";

export interface BuildServices {
  apps: AppIdentityService;
  builds: BuildService;
  agents: BuildAgentService;
  rollouts: RolloutService;
}

export interface Container {
  config: Config;
  log: Logger;
  /**
   * Requests and auth: a statement runs at most `ODEON_DATABASE_STATEMENT_TIMEOUT_MS`, and a
   * transaction left idle for a minute is ended.
   */
  pool: pg.Pool;
  /** Jobs and data migrations, which run as long as their work: no statement timeout. */
  jobsPool: pg.Pool;
  /** /readyz, which answers within two seconds however busy the other pools are. */
  readyPool: pg.Pool;
  /** The database on the request pool. */
  db: Db;
  /** The Rust core binding. */
  core: CoreBinding;
  storage: Storage;
  mailer: Mailer;
  auth: Auth;
  /** Who a `/v1` route's caller is, for the gate (`v1/access.ts`). */
  access: {
    /** A signed-in user with an active organization, or an API client's token. */
    member: MiddlewareHandler<V1Env>;
    /** A signed-in instance admin. */
    instanceAdmin: MiddlewareHandler<V1Env>;
    /** An operator token, or a signed-in instance admin. */
    operator: MiddlewareHandler<V1Env>;
  };
  /** The job queue, on the jobs pool. Its tasks get `taskDeps` in their context. */
  jobs: Jobs;
  taskDeps: TaskDeps;
  /** The live channel's hub, in a process that runs one; without it `/v1/live` answers 503. */
  live: LiveHub | undefined;
  /** Shared feed responses, kept by the live channel's listener; null without them. */
  feeds: FeedResponses | null;
  /** The server release: part of what names a stored snapshot build. */
  release: string;
  /** Website routing: the base domain, the install's addresses and DNS. */
  siteOptions: SiteDomainOptions;
  /** How the install addresses websites. */
  siteAddress: SiteAddressOptions;
  /** `<media host>/v1/media-files`, when media is served on a host of its own (a CDN). */
  imagesUrl: string | undefined;
  /** The resource services of the content model. */
  services: Services;
  site: SiteService;
  app: AppService;
  siteDomains: SiteDomainService;
  /** Uploads, URL imports, unused media and the public media URLs. */
  media: MediaRuntime;
  devices: DeviceService;
  push: PushService;
  pushCredentials: PushCredentialService;
  /** Native apps and their builds. */
  builds: BuildServices;
  appLinks: AppLinkService;
  forms: FormsService;
  /** Payment accounts' credentials, and checking them with their provider. */
  paymentAccounts: PaymentAccountService;
  /** Buyers' orders: holds, payments, the order and ticket pages, and the providers' webhooks. */
  orders: OrderService;
  /** Codes beyond their resource: generating many, the CSV, the usage report. */
  codes: CodeService;
  /** What app installs claimed with buyers' links (G3): their tickets and pass bookings. */
  deviceTickets: DeviceTicketService;
  /** The address an app install verified with a mailed code, which brings its orders. */
  deviceEmail: DeviceEmailService;
  /** Staff's orders: the list, one order, its changes, refunds, staff orders, erasing. */
  staffOrders: StaffOrderService;
  /** Ticketing's reports: the orders CSV, the door list, sales from the ledger. */
  reports: ReportService;
  /** What the test checkout addresses are made of. */
  testCheckout: TestCheckoutOptions;
  /** Check-in: paired scanners, their sync and scans, and the staff's tools (H). */
  checkIn: CheckInService;
  hits: HitService;
  organizations: OrganizationService;
  /** The install's commercial license (`ODEON_LICENSE`). */
  license: LicenseGate;
  imports: ImportService;
  translation: TranslationServices;
  /** Where the events of deleted organizations moved (`moved.ts`). */
  moved: ReturnType<typeof movedIndex>;
  /** Ends the pools. */
  close(): Promise<void>;
}

/**
 * What a process, or a test, gives the container in place of what the configuration would
 * make.
 */
export interface ContainerOverrides {
  log?: Logger;
  /** The request pool. Jobs and /readyz use it too, unless given pools of their own. */
  pool?: pg.Pool;
  jobsPool?: pg.Pool;
  readyPool?: pg.Pool;
  core?: CoreBinding;
  storage?: Storage;
  mailer?: Mailer;
  auth?: Auth;
  pushTransport?: PushTransport;
  /** The live channel a process started (`startLive`): its hub and its shared feed responses. */
  live?: LiveHub;
  feeds?: FeedResponses | null;
  /** Website routing with another base domain or DNS resolver than the configuration's. */
  site?: SiteDomainOptions;
  /** The install's commercial license; the configuration's `ODEON_LICENSE` by default. */
  license?: LicenseGate;
  /**
   * Media URLs and variants. `null`: the server has no public origin for media, so uploads still
   * work but items carry no `url` and maps no `tilesUrl`.
   */
  media?: MediaOptions | null;
  /** Maps' tile files: the source and, for tests, the delays, the size limit and the fetch. */
  mapTiles?: MapTilesOptions;
  /** What starts a build machine; the configuration's `ODEON_BUILD_HOOK_*` by default. */
  buildWake?: BuildWake | null;
  /** How a build start asks an event's domain for its pointer; `fetch` by default. */
  apiFetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Stands in for App Store Connect's API in tests. */
  appleFetch?: typeof fetch;
  /** Stands in for Google's token endpoint and the Play Developer API in tests. */
  googleFetch?: typeof fetch;
  /** The payment providers; Stripe's API by default. */
  paymentProviders?: PaymentProviders;
  /** The clock check-in decides and expires devices by; `Date.now` by default. */
  checkInNow?: () => number;
}

export function createContainer(config: Config, overrides: ContainerOverrides = {}): Container {
  const log = overrides.log ?? createLogger();
  const open = (
    name: string,
    o: Omit<PoolOptions, "name" | "connectionString" | "log" | "pooled">,
  ) =>
    openPool({
      name,
      connectionString: config.databaseUrl,
      log,
      pooled: config.database.pooled,
      ...o,
    });
  const pool =
    overrides.pool ??
    open("requests", {
      max: config.database.poolSize,
      statementTimeoutMs: config.database.statementTimeoutMs,
      idleInTransactionTimeoutMs: 60_000,
    });
  const jobsPool =
    overrides.jobsPool ??
    overrides.pool ??
    open("jobs", { max: 2 * config.worker.concurrency + 2, retryConnect: true });
  // Behind a pooler a query can wait in its queue: the client gives up where Postgres would have.
  const readyPool =
    overrides.readyPool ??
    overrides.pool ??
    open("ready", {
      max: 2,
      connectionTimeoutMillis: 2_000,
      statementTimeoutMs: 2_000,
      ...(config.database.pooled ? { queryTimeoutMs: 2_000 } : {}),
    });
  const db = createDb(pool);

  const core = overrides.core ?? loadCore(config.coreBinding);
  const storage = overrides.storage ?? createStorage(config.files);
  // One mailer: sign-in codes, and the mail the jobs send.
  const mailer = overrides.mailer ?? createMailer(config.mail, log);
  const auth =
    overrides.auth ??
    createAuth({
      pool,
      log,
      baseUrl: config.baseUrl,
      secret: config.authSecret,
      secrets: config.secrets,
      trustedOrigins: config.trustedOrigins,
      sendSignInCode: mailer.sendSignInCode,
      signInLimits: config.signInLimits,
    });
  const access = {
    member: requireOrg(auth, db),
    instanceAdmin: requireInstanceAdmin(auth, db),
    operator: requireOperator(auth, db),
  };
  const baseUrl = config.baseUrl;
  const secrets = config.secrets;
  // Push and store credentials are sealed in one box.
  const box = createSecretBox(secrets);
  const pushTransport = overrides.pushTransport ?? createPushTransport(config.push.transport, log);
  const license = overrides.license ?? createLicenseGate(config.license);
  const siteOptions = { license, ...(overrides.site ?? siteDomainOptions(config)) };
  const mapTiles = overrides.mapTiles ?? { source: config.mapTiles.source };
  const buildWake =
    overrides.buildWake !== undefined
      ? overrides.buildWake
      : config.buildHook
        ? createBuildWake(config.buildHook, log)
        : null;

  // Ticketing: one set of providers, the signer of tickets' secrets, the jobs an order's
  // transitions enqueue (the queue is made just below; these run only once it exists).
  const providers = overrides.paymentProviders ?? {
    stripe: createStripeProvider(),
    ...(config.stripeApp ? { stripeApp: createStripeApp(config.stripeApp) } : {}),
  };
  const signer = { box, core };
  const orderJobs: StaffOrderJobs = {
    confirmation: async (tx, orgId, orderId) => {
      await jobs.enqueue(ticketsConfirmationTask, { orderId }, { orgId, tx });
    },
    refund: async (tx, orgId, refundId) => {
      await jobs.enqueue(ticketsRefundTask, { orgId, refundId }, { forOrg: orgId, tx });
    },
    lookup: async (tx, orgId, orderIds) => {
      await jobs.enqueue(ticketsLookupTask, { orderIds }, { orgId, tx });
    },
    refundMail: async (tx, orgId, refundId) => {
      await jobs.enqueue(ticketsRefundMailTask, { refundId }, { orgId, tx });
    },
    disputeMail: async (tx, orgId, disputeId, change) => {
      await jobs.enqueue(ticketsDisputeMailTask, { disputeId, change }, { orgId, tx });
    },
    holderMails: async (tx, orgId, mails) => {
      await jobs.enqueueAll(ticketsHolderMailTask, mails, { orgId, tx });
    },
  };
  const siteLinks = { baseDomain: siteOptions.baseDomain, siteUrl: config.site.url, license };
  const jobsPayments: PaymentDeps = {
    db: createDb(jobsPool),
    box,
    providers,
    signer,
    jobs: orderJobs,
  };

  // The queue enqueues with or without a worker in this process, and its tasks work with the
  // same storage, mailer, transport and options as the services below.
  const taskDeps: TaskDeps = {
    storage,
    mailer,
    baseUrl,
    push: { transport: pushTransport, box, core },
    siteDomains: siteOptions,
    mapTiles,
    builds: { wake: buildWake },
    imports: config.imports,
    tickets: { payments: jobsPayments, site: siteLinks },
  };
  const jobs = createJobs({ db: createDb(jobsPool), log, tasks, deps: taskDeps });

  const publicMedia = overrides.media !== null;
  const mediaOptions: MediaOptions =
    overrides.media === undefined
      ? { baseUrl: config.media.baseUrl, concurrency: config.media.concurrency }
      : (overrides.media ?? { baseUrl: "http://localhost" });
  const mediaBase = mediaOptions.baseUrl.replace(/\/+$/, "");
  const mediaUrls = mediaUrlsOf(mediaOptions.baseUrl, secrets);
  const services = createServices({
    db,
    hooks: {
      // Ticket sales open only on an install that sends mail.
      mailConfigured: config.mail.kind === "smtp",
      // A payment account removed for good takes the webhook endpoint the server made with it.
      paymentWebhookRemoval: (tx, orgId, accountId) =>
        automaticWebhookRemoval(tx, box, providers, orgId, accountId),
      ...(publicMedia ? { mediaUrl: mediaUrls.url } : {}),
      mediaAdded: (orgId, id) => media.prerenderLater(orgId, id),
      deleteFile: (key) => storage.delete(key),
      deleteFiles: async (prefix) => {
        for (const o of await storage.list(prefix)) await storage.delete(o.key);
      },
      // Maps' tile files: built by jobs of the queue, served at /v1/map-tiles.
      mapTiles: {
        configured: mapTiles.source !== null,
        enqueue: enqueueMapTiles(jobs, mapTiles),
        ...(publicMedia
          ? {
              url: (orgId: string, name: string) =>
                `${mediaBase}/v1/map-tiles/${orgId}/${name}.pmtiles`,
            }
          : {}),
      },
      // One job per organization and time: graphile-worker replaces a pending job of the same key.
      publishAt: async (tx, orgId, at) => {
        await jobs.enqueue(
          publishScheduledTask,
          {},
          {
            orgId,
            tx,
            runAt: at,
            jobKey: `content.publish_scheduled:${orgId}:${at.toISOString()}`,
          },
        );
      },
    },
  });
  const release = productVersion();
  // Preview links of the website and the app are signed with the auth secret.
  const previewSecret = config.authSecret;
  const siteAddress = { baseDomain: siteOptions.baseDomain, siteUrl: config.site.url };
  const logos = config.logoDevToken ? { logoDevToken: config.logoDevToken } : {};
  const site = createSiteService({
    db,
    core,
    pages: services.resource("pages"),
    release,
    ...logos,
    previewLinks: {
      secret: previewSecret,
      baseDomain: siteOptions.baseDomain,
      siteUrl: config.site.url,
    },
  });
  // App preview links are signed with a key derived from the same secret as the site's,
  // and made on this server's own address, where /go/{token} hands them to openodeon Go.
  const app = createAppService({
    db,
    core,
    previewLinks: { secret: previewSecret, baseUrl },
    site: siteAddress,
    ...logos,
  });
  const siteDomains = createSiteDomainService(db, siteOptions, {
    schedule: scheduleSiteDomainCheck(jobs),
  });

  const media = createMediaRuntime({
    db,
    services,
    storage,
    log,
    urls: mediaUrls,
    publicUrls: publicMedia,
    maxBytes: config.files.maxBytes,
    options: mediaOptions,
    // Upload links are signed with the auth secret, as preview links are.
    uploadLinks: { secret: config.authSecret, baseUrl },
  });
  // Devices and push. Registration challenges are signed with the auth secret.
  const devices = createDeviceService(db, {
    core,
    secret: config.authSecret,
    bits: config.push.powBits,
    onFlood: (eventId) => log.error("devices.flood", { eventId }),
  });
  const push = createPushService({
    db,
    core,
    notifications: services.resource("push-notifications"),
    enqueueSend: enqueuePushSend(jobs),
    deliver: async (orgId, eventId, target, message) => {
      let credential = null;
      if (pushTransport.needsCredentials) {
        const opened = (await openEventCredentials(db, box, orgId, eventId))[target.platform];
        if (opened === "missing" || opened === "unreadable") {
          return { status: "failed", error: `push_credentials_${opened}` };
        }
        credential = opened;
      }
      return pushTransport.send(credential, target, message);
    },
  });
  const pushCredentials = createPushCredentialService(db, box);
  const buildService = createBuildService({
    db,
    core,
    box,
    baseUrl,
    release,
    source: sourceOffer(),
    site: siteAddress,
    openFile: (key) => storage.get(key),
    // A started build gets a machine at once; the job builds.wake starts another if none came.
    ...(buildWake ? { onRequested: (platform) => void buildWake(platform) } : {}),
    ...logos,
    ...(overrides.apiFetch ? { apiFetch: overrides.apiFetch } : {}),
    storeCheck: storeCheck({
      ...(overrides.appleFetch ? { appleFetch: overrides.appleFetch } : {}),
      ...(overrides.googleFetch ? { googleFetch: overrides.googleFetch } : {}),
    }),
    ...(publicMedia ? { mediaUrl: mediaUrls.url } : {}),
    ...(services.hooks.mapTiles?.url ? { mapTilesUrl: services.hooks.mapTiles.url } : {}),
    readFile: async (key) => {
      const obj = await storage.get(key);
      return obj ? new Uint8Array(await new Response(obj.body).arrayBuffer()) : null;
    },
    // A bundled map's files: the tile file named where it is stored, and an overlay
    // image as /v1/media-files answers it.
    mapTilesFile: async (orgId, name) => {
      const key = mapTilesKey(orgId, name);
      const found = await storage.head(key);
      return found ? { key, size: found.size, contentType: MAP_TILES_TYPE } : null;
    },
    mediaVariant: async (orgId, mediaId, signature, variant) => {
      const m = await media.delivery.find(orgId, mediaId, signature);
      const r = m ? await media.delivery.variant(m, variant) : null;
      return r?.ok ? { bytes: r.bytes, contentType: r.contentType } : null;
    },
  });
  // App links: on the event's hostnames, or on this server's address without a base
  // domain. The address hash's key follows the secrets key, as the visitor hash's salt does.
  const linkOptions = { baseDomain: siteOptions.baseDomain, baseUrl };
  const appLinks = createAppLinkService(db, {
    ...linkOptions,
    siteUrl: config.site.url,
    secretsKey: secrets.current,
    matching: config.appLinks.matching,
  });
  const builds: BuildServices = {
    apps: createAppIdentityService(
      db,
      box,
      linkOptions,
      appleBundleIdRegistrar(overrides.appleFetch),
    ),
    builds: buildService,
    agents: createBuildAgentService({
      db,
      box,
      openFile: (key) => storage.get(key),
      putFile: (key, path, type, sha256) => storage.putFile(key, path, type, sha256),
      deleteFile: (key) => storage.delete(key),
      ...(buildWake ? { onRequested: (platform) => void buildWake(platform) } : {}),
    }),
    rollouts: createRolloutService({ db, builds: buildService }),
  };
  // Website forms: proof-of-work challenges are signed with the auth secret.
  const forms = createFormsService(db, {
    secret: config.authSecret,
    bits: config.forms.powBits,
    address: siteAddress,
    // The notification is a job of the transaction that stores the submission.
    notify: async (tx, orgId, submissionId) => {
      await jobs.enqueue(formsNotifyTask, { submissionId }, { orgId, tx });
    },
    onFlood: (formId) => log.error("forms.flood", { formId }),
  });
  // Payment accounts' credentials are sealed in the same box as push and store credentials.
  const paymentAccounts = createPaymentAccountService(db, box, {
    baseUrl,
    providers,
    log: (event, data) => log.error(event, data),
  });
  // Orders: holds bounded by admission control (B8), proofs of work signed with the auth secret,
  // "find my orders" limited in Postgres.
  const sharedLimiter = createSharedWindowLimiter({ db, secret: config.authSecret });
  const orders = createOrderService({
    db,
    box,
    providers,
    signer,
    jobs: orderJobs,
    admission: createAdmission({
      poolSize: config.database.poolSize,
      serverTasks: config.serverTasks,
    }),
    secret: config.authSecret,
    powBits: config.forms.powBits,
    site: siteLinks,
    sharedLimiter,
    log: (event, data) => log.error(event, data),
  });
  const deviceTickets = createDeviceTicketService({ db, orders, site: siteLinks });
  const deviceEmail = createDeviceEmailService({
    db,
    site: siteLinks,
    sharedLimiter,
    secret: config.authSecret,
    mail: {
      get configured() {
        return mailer.configured;
      },
      async send(m) {
        try {
          await mailer.send(deviceEmailCodeMail(m));
        } catch (err) {
          log.error("tickets.device_email_mail_failed", {
            error: err instanceof Error ? err.message : String(err),
          });
          throw err;
        }
      },
    },
  });
  const staffOrders = createStaffOrderService({
    db,
    box,
    providers,
    signer,
    jobs: orderJobs,
    sharedLimiter,
    mailConfigured: config.mail.kind === "smtp",
    log: (event, data) => log.error(event, data),
  });
  const reports = createReportService({ db });
  const checkIn = createCheckInService({
    db,
    box,
    core,
    baseUrl,
    ...(overrides.checkInNow ? { now: overrides.checkInNow } : {}),
  });
  const codes = createCodeService({ db, services });
  // Test orders need the edition's test key, signed with the auth secret as preview links are.
  const testCheckout: TestCheckoutOptions = { db, secret: config.authSecret, site: siteLinks };
  // The website's hits: the visitor hash's salt follows the secrets key.
  // A visitor's country comes from a local database, read once, never from a third party.
  const hits = createHitService(db, {
    secretsKey: secrets.current,
    baseDomain: siteOptions.baseDomain,
    countries: config.countryDb
      ? createCountryLookup(config.countryDb, (err) =>
          log.error("insights.country_db_failed", {
            message: err instanceof Error ? err.message : String(err),
          }),
        )
      : null,
    onFlushError: (err) =>
      log.error("insights.flush_failed", {
        message: err instanceof Error ? err.message : String(err),
      }),
  });
  // The operator's organizations: invitations, exports and deletions are jobs of the queue.
  const moved = movedIndex(db, {
    onError: (err) => log.error("moved.read_failed", { error: String(err) }),
  });
  const organizations = createOrganizationService({
    db,
    ...organizationJobs(jobs),
    movedMonths: config.movedMonths,
    movedChanged: () => moved.forget(),
    license,
  });
  const imports = createImportService({
    db,
    files: importFiles(storage),
    limits: config.imports,
    enqueueApply: async (tx, a) =>
      (
        await jobs.enqueue(
          importApplyTask,
          { importId: a.importId, userId: a.userId },
          { orgId: a.orgId, tx, key: a.importId },
        )
      ).run!.id,
  });
  const translation = createTranslationServices(db, {
    enqueueImport: async (tx, orgId, importId) =>
      (await jobs.enqueue(translationImportTask, { importId }, { orgId, tx, key: importId })).run
        ?.id ?? null,
  });

  return {
    config,
    log,
    pool,
    jobsPool,
    readyPool,
    db,
    core,
    storage,
    mailer,
    auth,
    access,
    jobs,
    taskDeps,
    live: overrides.live,
    feeds: overrides.feeds ?? null,
    release,
    siteOptions,
    siteAddress,
    // Media on a host of its own (a CDN): the websites load resized images from it too.
    imagesUrl:
      publicMedia && new URL(mediaOptions.baseUrl).origin !== new URL(baseUrl).origin
        ? `${mediaBase}/v1/media-files`
        : undefined,
    services,
    site,
    app,
    siteDomains,
    media,
    devices,
    push,
    pushCredentials,
    builds,
    appLinks,
    forms,
    paymentAccounts,
    orders,
    deviceTickets,
    deviceEmail,
    codes,
    staffOrders,
    reports,
    testCheckout,
    checkIn,
    hits,
    organizations,
    license,
    imports,
    translation,
    moved,
    async close() {
      await Promise.allSettled([...new Set([pool, jobsPool, readyPool])].map((p) => p.end()));
    },
  };
}
