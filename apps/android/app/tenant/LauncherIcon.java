import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.Map;
import javax.imageio.ImageIO;

/**
 * A tenant's icon.png (square) as an adaptive launcher icon, for tenant.gradle: the picture as the
 * foreground layer, a colour as the background layer.
 *
 * <p>An icon opaque edge to edge (a brand tile) fills the 72 dp the launcher's mask shows, its
 * edge colour behind it for the parts only the launcher's animations reveal. Any other icon (a
 * logo on transparency, a tile with rounded corners) sits in the 66 dp safe zone on the tenant's
 * colour: {@code splashColor} of tenant.json, else the colour most of its opaque edge has, else
 * white.
 *
 * <p>Plain Java, compiled by tenant.gradle when it runs and by LauncherIconTest.
 */
public final class LauncherIcon {
    private LauncherIcon() {}

    /** The adaptive icon's layers are 108 dp; the launcher shows the middle 72 dp. */
    public static final int LAYER_DP = 108;
    public static final int VISIBLE_DP = 72;
    public static final int SAFE_DP = 66;

    /** mipmap density folders and their scale (mdpi is 1). */
    private static final String[] DENSITIES = {"mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"};
    private static final double[] SCALES = {1, 1.5, 2, 3, 4};

    /** The width of the edge ring that is read, in pixels: 1/64 of the side, at least one. */
    private static int ring(BufferedImage img) {
        return Math.max(1, Math.min(img.getWidth(), img.getHeight()) / 64);
    }

    private static boolean onRing(BufferedImage img, int x, int y, int r) {
        return x < r || y < r || x >= img.getWidth() - r || y >= img.getHeight() - r;
    }

    /** Opaque edge to edge: at least 99 % of the edge ring's pixels are opaque (alpha 250 or more). */
    public static boolean fullBleed(BufferedImage img) {
        int r = ring(img);
        long total = 0;
        long opaque = 0;
        for (int y = 0; y < img.getHeight(); y++) {
            for (int x = 0; x < img.getWidth(); x++) {
                if (!onRing(img, x, y, r)) continue;
                total++;
                if ((img.getRGB(x, y) >>> 24) >= 250) opaque++;
            }
        }
        return total > 0 && opaque * 100 >= total * 99;
    }

    /**
     * The colour most of the edge ring's opaque pixels have (grouped by their top four bits a
     * channel, then averaged), as 0xRRGGBB; null when the ring has no opaque pixel.
     */
    public static Integer edgeColor(BufferedImage img) {
        int r = ring(img);
        Map<Integer, long[]> buckets = new HashMap<>();
        for (int y = 0; y < img.getHeight(); y++) {
            for (int x = 0; x < img.getWidth(); x++) {
                if (!onRing(img, x, y, r)) continue;
                int argb = img.getRGB(x, y);
                if ((argb >>> 24) < 250) continue;
                int red = (argb >> 16) & 0xff;
                int green = (argb >> 8) & 0xff;
                int blue = argb & 0xff;
                int key = ((red >> 4) << 8) | ((green >> 4) << 4) | (blue >> 4);
                long[] sum = buckets.computeIfAbsent(key, k -> new long[4]);
                sum[0]++;
                sum[1] += red;
                sum[2] += green;
                sum[3] += blue;
            }
        }
        long[] best = null;
        for (long[] sum : buckets.values()) {
            if (best == null || sum[0] > best[0]) best = sum;
        }
        if (best == null) return null;
        int red = (int) Math.round((double) best[1] / best[0]);
        int green = (int) Math.round((double) best[2] / best[0]);
        int blue = (int) Math.round((double) best[3] / best[0]);
        return (red << 16) | (green << 8) | blue;
    }

    /** {@code #RRGGBB} (or {@code #RGB}) as 0xRRGGBB; null for anything else. */
    public static Integer parseColor(String s) {
        if (s == null) return null;
        String hex = s.trim();
        if (!hex.matches("#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})")) return null;
        hex = hex.substring(1);
        if (hex.length() == 3) {
            hex = "" + hex.charAt(0) + hex.charAt(0) + hex.charAt(1) + hex.charAt(1) + hex.charAt(2) + hex.charAt(2);
        }
        return Integer.parseInt(hex, 16);
    }

    /** The background layer's colour, 0xRRGGBB (see the class comment). */
    public static int background(BufferedImage img, String splashColor) {
        Integer edge = edgeColor(img);
        if (fullBleed(img) && edge != null) return edge;
        Integer splash = parseColor(splashColor);
        if (splash != null) return splash;
        return edge != null ? edge : 0xffffff;
    }

    /** The side of the picture in the foreground layer, in dp: the visible part or the safe zone. */
    public static int pictureDp(boolean fullBleed) {
        return fullBleed ? VISIBLE_DP : SAFE_DP;
    }

    /** The foreground layer, [size] pixels square, with the picture centred at its side. */
    public static BufferedImage foreground(BufferedImage src, int size, boolean fullBleed) {
        BufferedImage out = new BufferedImage(size, size, BufferedImage.TYPE_INT_ARGB);
        int side = (int) Math.round((double) size * pictureDp(fullBleed) / LAYER_DP);
        int at = (size - side) / 2;
        java.awt.Graphics2D g = out.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
        g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
        g.drawImage(src, at, at, side, side, null);
        g.dispose();
        return out;
    }

    /**
     * Writes the adaptive icon into the resource directory [res]: mipmap-anydpi/odeon_launcher.xml,
     * mipmap-&lt;density&gt;/odeon_launcher_foreground.png and values/odeon_launcher.xml (the colour).
     */
    public static void write(File icon, String splashColor, File res) throws IOException {
        BufferedImage src = ImageIO.read(icon);
        if (src == null) throw new IOException(icon + " is not an image");
        boolean bleed = fullBleed(src);
        for (int i = 0; i < DENSITIES.length; i++) {
            File f = new File(res, "mipmap-" + DENSITIES[i] + "/odeon_launcher_foreground.png");
            f.getParentFile().mkdirs();
            ImageIO.write(foreground(src, (int) Math.round(LAYER_DP * SCALES[i]), bleed), "png", f);
        }
        String color = String.format("#%06X", background(src, splashColor));
        write(new File(res, "values/odeon_launcher.xml"),
            "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<resources>\n"
                + "    <color name=\"odeon_launcher_background\">" + color + "</color>\n</resources>\n");
        write(new File(res, "mipmap-anydpi/odeon_launcher.xml"),
            "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n"
                + "<adaptive-icon xmlns:android=\"http://schemas.android.com/apk/res/android\">\n"
                + "    <background android:drawable=\"@color/odeon_launcher_background\" />\n"
                + "    <foreground android:drawable=\"@mipmap/odeon_launcher_foreground\" />\n"
                + "</adaptive-icon>\n");
    }

    private static void write(File f, String text) throws IOException {
        f.getParentFile().mkdirs();
        Files.write(f.toPath(), text.getBytes(StandardCharsets.UTF_8));
    }
}
