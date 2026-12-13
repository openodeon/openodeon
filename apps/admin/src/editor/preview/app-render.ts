/**
 * What the engine draws an app screen with: the app snapshot's compiler, the app screen renderer
 * and the apps' strings. Loaded with `import()` by `PreviewEngine.renderApp` the first time a
 * screen is drawn, so the site editor's engine chunk does not carry it (`pnpm admin:size`).
 */
export {
  appMorePromo,
  appScreenFeeds,
  appTokens,
  renderAppScreen,
  themeFontFiles,
} from "@openodeon/renderer-web/app";
export { compileApp } from "./app.ts";
export { appTranslator, loadAppCatalogs } from "./app-strings.ts";
