/**
 * `@openodeon/renderer-web/app`: one screen of the app as HTML, laid out as the iPhone app lays it
 * out, for the admin's phone frame. `renderAppScreen` is the entry; `contract.ts` says how a
 * block is written.
 */
export {
  appContext,
  appDocument,
  appScreenFeeds,
  renderAppScreen,
  type AppRenderInput,
  type AppRenderResult,
  type AppScreenLayout,
} from "./render.tsx";
export { APP_BLOCKS, renderAppBlock } from "./blocks/index.tsx";
export { appMorePromo, type AppMorePromo } from "./promo.tsx";
export type { AppBarItem, AppBlockProps, AppBlockRenderer, AppContext } from "./contract.ts";
export { APP_DENSITY_SCALE, APP_RADII, appPalette, appTokens, type AppTokens } from "./tokens.ts";
export { themeFontFiles, type ThemeFontFiles } from "../design/theme.ts";
