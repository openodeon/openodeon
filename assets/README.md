# openodeon assets

The logo, the icons and the images this repository shows. The code's licenses do not cover the name or the logo. Read [TRADEMARK.md](../TRADEMARK.md) before you use either.

```
logo/      the logo, as SVG and PNG
icon/      the favicon and the home screen icons
social/    the link preview image and a square for social posts
readme/    the images of the repository's README
```

## The logo

The symbol is an odeon seen from above, two rows of seats around a stage. Next to it the name is set in Sora, "open" light and "odeon" bold, always in lower case and as one word.

| File | Use it on |
|---|---|
| `openodeon-horizontal-ink` | a light ground |
| `openodeon-horizontal-spotlight` | a dark ground |
| `openodeon-symbol-ink` | a light ground, where the name is already written nearby |
| `openodeon-symbol-spotlight` | a dark ground, same case |
| `openodeon-symbol-grey` | one flat tone, for a footer or a watermark |
| `openodeon-square-graphite` | a profile picture or an app tile: the symbol on a graphite square |
| `openodeon-square-chalk` | the same on a chalk square |

Each comes as an SVG and a PNG. The letters in the SVG files are outlines, so they draw without the font. Prefer the SVG, and take the PNG only where SVG is not accepted. The horizontal PNG is 1600 pixels wide, the symbol 512, and the squares 1024 by 1024.

The squares have straight corners and fill the whole frame. The symbol sits inside the circle a profile picture is cropped to, so nothing of it is cut.

Do not recolour it, stretch it, or set the name in another face.

The admin draws the same paths from `packages/ui/src/brand.tsx`. A change to the logo goes to both.

## Colours

openodeon is grey on purpose. An event brings its own colours, and ours stay out of the way.

| Name | Hex | Where |
|---|---|---|
| Graphite | `#2A2B2E` | text, the logo on a light ground, dark grounds |
| Basalt | `#46484C` | |
| Slate | `#6C6F74` | secondary text, the back row of the logo on a light ground |
| Stone | `#9C9EA2` | the back row of the logo on a dark ground |
| Limestone | `#C9CACC` | secondary text on a dark ground |
| Fog | `#E4E4E2` | |
| Chalk | `#F4F4F2` | light grounds, the logo on a dark ground |

## Type

Sora for headlines and text, JetBrains Mono for labels and code. Both are under the SIL Open Font License, and the files are in `packages/ui/src/fonts/`.

## Icons and social images

`icon/favicon.svg` is the symbol on a graphite square. The PNG files are the same icon at 180, 192 and 512 pixels, and `favicon.ico` is for old browsers.

`social/og.png` is the link preview, 1200 by 630. `social/square.png` is 1080 by 1080.
