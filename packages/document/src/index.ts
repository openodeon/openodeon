/**
 * `@openodeon/document`: the website and app documents as plain values. Nothing here imports a
 * database or a Node module, so the server and the admin run the same code: the admin calls
 * `compileSite` in the browser with the wasm binding, on the documents it already holds.
 */
export { ServiceError, type ErrorDetails, type ServiceStatus } from "./errors.ts";
export {
  compileSite,
  fallbackTable,
  formsUrlOf,
  localeStrings,
  type BuiltSnapshot,
  type CompileSiteInput,
  type EventTexts,
  type FormPagesAddress,
  type TicketSalesAddress,
  type SiteCore,
  type SiteLinks,
  type SitePageInput,
} from "./site/compile.ts";
export {
  eventTexts,
  previewInput,
  snapshotEventOf,
  versionInput,
  type PreviewDocuments,
  type PreviewEdition,
  type PreviewEvent,
  type PreviewPage,
  type PreviewSeason,
  type PreviewSite,
} from "./site/input.ts";
export {
  bodyHash,
  buildVersionBody,
  liveItemOf,
  pagesOfVersion,
  parsePageBlocks,
  parseVersionBody,
  type DraftDocuments,
} from "./site/body.ts";
export {
  diffBlocks,
  siteDiff,
  titleOf,
  type BlockChanges,
  type DiffBlocker,
  type DiffContext,
  type DiffPage,
  type FormWarning,
  type LinkWarning,
  type PageChange,
  type SiteDiff,
  type SlugChange,
  type StringChange,
} from "./site/diff.ts";
export {
  addBlock,
  findBlock,
  moveBlock,
  newBlockId,
  removeBlock,
  updateBlock,
  withIds,
  type BlockPatch,
  type NewBlock,
  type Placement,
} from "./site/blocks.ts";
export {
  allBlocks,
  blockLeaves,
  blockPropRefs,
  blockRefs,
  formItemId,
  formLeafInfos,
  formLeaves,
  markdownRefs,
  pageLeafInfos,
  pageLeaves,
  pageOnlyTranslations,
  refsOf,
  setFormLeaf,
  setPageLeaf,
  setSiteLeaf,
  siteLeafInfos,
  siteLeaves,
  siteOnlyTranslations,
  siteRefs,
  type LeafInfo,
  type Leaves,
  type Ref,
  type RefTarget,
} from "./site/paths.ts";
export {
  appDiff,
  appRefs,
  buildAppVersionBody,
  parseApp,
  parseAppVersionBody,
  type AppDiff,
  type AppDiffContext,
  type AppDiffScreen,
} from "./app/body.ts";
export {
  appLeafInfos,
  appLeaves,
  appOnlyTranslations,
  controlsLeafInfos,
  controlsLeaves,
  controlsOnlyTranslations,
  setAppLeaf,
  setControlsLeaf,
} from "./app/paths.ts";
