import { videoBlock, type BlockJson } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { fixtureContext, goldenBlock } from "../harness.ts";

goldenBlock("video");

const video = (url: string, heading?: string): BlockJson =>
  ({ id: "v", type: videoBlock.type, props: { url, heading } }) as BlockJson;
const src = (url: string) =>
  /<iframe src="([^"]*)"/.exec(renderBlock(fixtureContext(), video(url)))?.[1];

describe("video@1", () => {
  it("frames YouTube through youtube-nocookie, from any address a visitor shares", () => {
    const player = "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ";
    for (const url of [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s",
      "https://m.youtube.com/watch?feature=share&v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ?si=abc",
      "https://www.youtube.com/shorts/dQw4w9WgXcQ",
      "https://www.youtube.com/live/dQw4w9WgXcQ",
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
    ]) {
      expect(src(url), url).toBe(player);
    }
  });

  it("frames Vimeo without tracking, keeping the key of an unlisted video", () => {
    expect(src("https://vimeo.com/76979871")).toBe("https://player.vimeo.com/video/76979871?dnt=1");
    expect(src("https://player.vimeo.com/video/76979871")).toBe(
      "https://player.vimeo.com/video/76979871?dnt=1",
    );
    expect(src("https://vimeo.com/76979871/0a1b2c3d4e")).toBe(
      "https://player.vimeo.com/video/76979871?h=0a1b2c3d4e&amp;dnt=1",
    );
  });

  it("names the frame after the heading, or as a video", () => {
    const html = renderBlock(fixtureContext(), video("https://vimeo.com/76979871", "Aftermovie"));
    expect(html).toContain('<h2 class="block-heading">Aftermovie</h2>');
    expect(html).toContain('title="Aftermovie"');
    expect(html).toContain('loading="lazy"');
    expect(renderBlock(fixtureContext(), video("https://vimeo.com/76979871"))).toContain(
      'title="Video"',
    );
  });

  it("renders any other https address as a link, and never frames it", () => {
    for (const url of [
      "https://video.example/watch/1",
      "https://www.youtube.com/@channel",
      "https://www.youtube.com/watch?v=short",
      "https://vimeo.com/channels/staffpicks",
      "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
    ]) {
      const html = renderBlock(fixtureContext(), video(url, "Aftermovie"));
      expect(html, url).not.toContain("<iframe");
      expect(html, url).toContain(
        `<a class="cta cta-secondary" href="${url}" rel="noopener">Watch the video</a>`,
      );
      expect(html).toContain("Aftermovie</h2>");
    }
  });

  it("renders nothing for an address that is not https", () => {
    for (const url of ["http://vimeo.com/76979871", "javascript:alert(1)", "not a url", ""]) {
      expect(renderBlock(fixtureContext(), video(url, "Aftermovie")), url).toBe("");
    }
  });

  it("draws a placeholder instead of the frame in the editor's preview", () => {
    const ctx = { ...fixtureContext(), frames: "placeholder" as const };
    const html = renderBlock(ctx, video("https://youtu.be/dQw4w9WgXcQ", "Aftermovie"));
    expect(html).not.toContain("<iframe");
    expect(html).toContain("data-odeon-frame-placeholder");
    expect(html).toContain("www.youtube-nocookie.com");
    // A link is no frame: it stays.
    expect(renderBlock(ctx, video("https://video.example/1"))).toContain("Watch the video");
  });
});
