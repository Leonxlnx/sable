package io.github.leonxlnx.sable.mobile;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.Icon;
import androidx.core.content.ContextCompat;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Sable's pictures on the live notifications (2.46), drawn here as bitmaps: the system's templates take
 * nothing else. All of them are the app's field in small: cells on whole device pixels, ordered by the
 * 4x4 dither the field and the mark use (`TILE_ORDER`, src/art/field.ts), lit in the agent's colour in a
 * ramp of four steps (ink, deep, the colour, pale), never a gradient, a glow or a blur.
 *
 * - `tile`: the large icon and the island's picture: the agent's mark on ink, with the field's band
 *   rising under it in the agent's colour (bright cells thinning out upward, as the app's field reads).
 * - `tracker`: the progress bar's tracker, Sable's mark in the agent's colour where the turn stands.
 * - `strip`: Android 14 and 15's meter of checkpoints, a band of cells per checkpoint closed, dense,
 *   and the open one thinning out after its head.
 * - `mark`: Sable's mark with `lit` of its 14 cells lit (the small icon and the status bar chip).
 *
 * Every picture is cached by what it shows and its size (never drawn again per second) and stays small
 * (a tile is 44dp: about 120 px square on a phone, some 56 KB): notifications have a size budget.
 */
final class LiveArt {
    /** The 4x4 ordered dither (mobile/src/ui/marks.tsx `TILE_ORDER`, the field's own order). */
    static final int[][] ORDER = {
        {0, 8, 2, 10},
        {12, 4, 14, 6},
        {3, 11, 1, 9},
        {15, 7, 13, 5},
    };
    /** The ground of a tile: the app's ink (`--ink-2`). */
    static final int INK = 0xFF141417;
    static final int IVORY = Notes.IVORY;
    static final int CLAUDE = 0xFFD97757;
    /** The Demo's mint (`--mint`, ic_agent_demo.xml). */
    static final int MINT = 0xFF74E0B0;

    private static final Map<String, Object> cache = new LinkedHashMap<String, Object>(32, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Object> e) {
            return size() > 48;
        }
    };

    private LiveArt() {}

    /** The agent's own colour; Codex and OpenCode wear ivory (their marks are ink on a light shade). */
    static int agentColor(String agent) {
        if ("claude".equals(agent)) return CLAUDE;
        if ("codex".equals(agent) || "opencode".equals(agent)) return IVORY;
        return MINT;
    }

    /** Whether a cell at (x, y) is lit at `level` (0..1): the ordered dither's one rule. */
    static boolean lit(double level, int x, int y) {
        return level * 16 > ORDER[y & 3][x & 3] + 0.5;
    }

    /** One channel of `a` toward `b` by `t`. */
    private static int mix(int a, int b, double t) {
        int r = (int) Math.round(((a >> 16) & 255) + (((b >> 16) & 255) - ((a >> 16) & 255)) * t);
        int g = (int) Math.round(((a >> 8) & 255) + (((b >> 8) & 255) - ((a >> 8) & 255)) * t);
        int bl = (int) Math.round((a & 255) + ((b & 255) - (a & 255)) * t);
        return 0xFF000000 | (r << 16) | (g << 8) | bl;
    }

    /** The field's ramp for one colour: ink, a deep body, the colour, a pale end (src/art/field.ts `customPalette`). */
    static int[] ramp(int color) {
        return new int[] {INK, mix(INK, color, 0.42), color, mix(color, IVORY, 0.55)};
    }

    /**
     * The colour of a cell of light `v` (0..1) at (x, y): between two steps of the ramp, the dither picks
     * the lower or the upper one, so a smooth light reads as cells of a few tones. 0: no cell.
     */
    static int cell(int[] ramp, double v, int x, int y) {
        if (v <= 0) return 0;
        double t = Math.min(0.999, v) * (ramp.length - 1);
        int k = (int) Math.floor(t);
        int c = lit(t - k, x, y) ? ramp[k + 1] : ramp[k];
        return c == INK ? 0 : c;
    }

    /** A cell's size in device pixels: 1.5dp, whole. */
    static int cellPx(float density) {
        return Math.max(2, Math.round(1.5f * density));
    }

    /**
     * The band's light at (u, w) in a tile (0..1 each, w down): nothing above its crest (about half way,
     * a slow wave across), rising to the foot, brighter on the left where the one light comes from, with
     * two slow swirls so the dither stands as the field's dunes, never as a plain checker.
     */
    static double band(double u, double w) {
        double crest = 0.50 + 0.06 * Math.sin(u * Math.PI * 1.7 + 0.5);
        double rise = (w - crest) / (1 - crest);
        if (rise <= 0) return 0;
        double v = Math.pow(rise, 1.4) * (0.52 - 0.22 * u) + 0.07 * Math.sin(u * 11.0 + w * 7.0) + 0.04 * Math.sin(u * 23.0 - w * 13.0);
        return Math.max(0, Math.min(0.6, v));
    }

    /**
     * cook r13: how much of the band stands at (u, w) against the system's own cut of the icon (a circle on a Pixel, a
     * rounded square elsewhere): whole inside, thinning over the last stretch to nothing at the inscribed circle, so no
     * solid band meets a corner the system cuts (its foot stood cut by the round corners).
     */
    static double edge(double u, double w) {
        double dx = u - 0.5;
        double dy = w - 0.5;
        double t = (0.49 - Math.sqrt(dx * dx + dy * dy)) / 0.1;
        return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
    }

    /** The agent's mark on ink with the field's band under it, `dp` square, its corners the system's own cut. */
    static Icon tile(Context c, String agent, int dp) {
        return tilePx(c, agent, Math.round(dp * c.getResources().getDisplayMetrics().density));
    }

    /**
     * cook r13: the large icon at the size the system draws it (`notification_large_icon_width`), so it is shown 1:1:
     * made at 44dp it was scaled up and read soft on a Pixel.
     */
    static Icon largeIcon(Context c, String agent) {
        int px = 0;
        try {
            px = c.getResources().getDimensionPixelSize(android.R.dimen.notification_large_icon_width);
        } catch (Exception ignored) {
        }
        return px > 0 ? tilePx(c, agent, px) : tile(c, agent, 44);
    }

    /** The tile `size` device px square: whole cells, centred (the remainder of a cell split round them). */
    static synchronized Icon tilePx(Context c, String agent, int size) {
        float d = c.getResources().getDisplayMetrics().density;
        int cell = cellPx(d);
        int n = Math.max(12, size / cell);
        size = Math.max(size, n * cell);
        int off = (size - n * cell) / 2;
        String key = "tile|" + agent + "|" + size;
        Object hit = cache.get(key);
        if (hit instanceof Icon) return (Icon) hit;
        Bitmap bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(bmp);
        Paint p = new Paint();
        p.setAntiAlias(true);
        p.setColor(INK);
        float r = size * 0.22f;
        cv.drawRoundRect(new RectF(0, 0, size, size), r, r, p);
        // The band: whole cells, clipped to the tile's own corners.
        Path clip = new Path();
        clip.addRoundRect(new RectF(0, 0, size, size), r, r, Path.Direction.CW);
        cv.save();
        cv.clipPath(clip);
        Paint cp = new Paint();
        int color = agentColor(agent);
        int[] ramp = {INK, color, mix(color, IVORY, 0.5)};
        for (int y = 0; y < n; y++) {
            for (int x = 0; x < n; x++) {
                double u = (x + 0.5) / n;
                double w = (y + 0.5) / n;
                int col = cell(ramp, band(u, w) * edge(u, w), x, y);
                if (col == 0) continue;
                cp.setColor(col);
                cv.drawRect(off + x * cell, off + y * cell, off + (x + 1) * cell, off + (y + 1) * cell, cp);
            }
        }
        cv.restore();
        // The mark above the band, in its own colour (Codex and OpenCode in ivory).
        Drawable m = ContextCompat.getDrawable(c, LiveCards.agentIcon(agent));
        if (m != null) {
            m = m.mutate();
            if (LiveCards.agentInked(agent)) m.setTint(IVORY);
            int ms = Math.round(size * 0.40f);
            int left = (size - ms) / 2;
            int top = Math.round(size * 0.10f);
            m.setBounds(left, top, left + ms, top + ms);
            m.draw(cv);
        }
        Icon icon = Icon.createWithBitmap(bmp);
        cache.put(key, icon);
        return icon;
    }

    /**
     * The tracker: Sable's mark, its 14 cells in the agent's colour, riding the bar where the turn stands.
     * 20dp, the size the system draws a tracker at, so its cells stay whole.
     */
    static synchronized Icon tracker(Context c, String agent) {
        float d = c.getResources().getDisplayMetrics().density;
        int cell = Math.max(2, Math.round(5 * d));
        int size = cell * 4;
        int color = LiveCards.barColor(c, agent);
        String key = "track|" + color + "|" + size;
        Object hit = cache.get(key);
        if (hit instanceof Icon) return (Icon) hit;
        Bitmap bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(bmp);
        Paint p = new Paint();
        p.setColor(color);
        for (int[] at : CELLS) cv.drawRect(at[0] * cell, at[1] * cell, (at[0] + 1) * cell, (at[1] + 1) * cell, p);
        Icon icon = Icon.createWithBitmap(bmp);
        cache.put(key, icon);
        return icon;
    }

    /**
     * The light of the strip's column `x` of `n`, with `done` checkpoints closed: a segment per checkpoint
     * (one empty column between), the closed ones dense, the open one a head that thins out along it.
     * Negative: a gap.
     */
    static double stripLevel(int x, int n, int done, int gap) {
        int bars = Math.max(0, done) + 1;
        double seg = (n - gap * (bars - 1)) / (double) bars;
        int i = (int) Math.floor(x / (seg + gap));
        double at = x - i * (seg + gap);
        if (i >= bars) i = bars - 1;
        if (at >= seg) return -1;
        if (i < bars - 1) return 2 / 3.0;
        // The open checkpoint: its head bright, falling away over its first half, a faint weave after.
        double t = at / Math.max(1, seg);
        return Math.max(0.1, 0.92 - t * 1.7);
    }

    /** Android 14 and 15's meter: four rows of cells across `widthPx`. */
    static synchronized Bitmap strip(Context c, String agent, int done, int widthPx) {
        float d = c.getResources().getDisplayMetrics().density;
        int cell = cellPx(d);
        int n = Math.max(20, widthPx / cell);
        int rows = 4;
        boolean night = LiveCards.night(c);
        String key = "strip|" + agent + "|" + Math.min(done, 10) + "|" + n + "|" + night;
        Object hit = cache.get(key);
        if (hit instanceof Bitmap) return (Bitmap) hit;
        Bitmap bmp = Bitmap.createBitmap(n * cell, rows * cell, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(bmp);
        Paint cp = new Paint();
        int color = "codex".equals(agent) || "opencode".equals(agent) ? LiveCards.inkOn(c) : agentColor(agent);
        // On a light shade the ramp runs from the shade's white, not from ink.
        int[] ramp = night ? ramp(color) : new int[] {0xFFFFFFFF, mix(0xFFFFFFFF, color, 0.45), color, mix(color, INK, 0.35)};
        Paint track = new Paint();
        track.setColor(LiveCards.inkOn(c));
        track.setAlpha(night ? 26 : 30);
        for (int x = 0; x < n; x++) {
            double v = stripLevel(x, n, Math.min(done, 10), 1);
            if (v < 0) continue;
            for (int y = 0; y < rows; y++) {
                int col = cell(ramp, v, x, y);
                if (col == 0 || col == 0xFFFFFFFF) {
                    cv.drawRect(x * cell, y * cell, (x + 1) * cell, (y + 1) * cell, track);
                    continue;
                }
                cp.setColor(col);
                cv.drawRect(x * cell, y * cell, (x + 1) * cell, (y + 1) * cell, cp);
            }
        }
        cache.put(key, bmp);
        return bmp;
    }

    /** The mark's cells (column, row), as mobile/src/ui/marks.tsx `MARK_CELLS`. */
    private static final int[][] CELLS = {
        {0, 0}, {2, 2}, {2, 0}, {0, 2}, {1, 1}, {3, 3}, {3, 1}, {1, 3},
        {1, 0}, {3, 0}, {1, 2}, {0, 1}, {2, 1}, {0, 3},
    };

    /** Sable's mark, `lit` of its 14 cells at full strength in dither order, the rest faint (14: the whole mark). */
    static synchronized Icon mark(Context c, int lit) {
        float d = c.getResources().getDisplayMetrics().density;
        int cell = Math.max(4, Math.round(4 * d));
        int size = cell * 6;
        int on = Math.max(0, Math.min(14, lit));
        String key = "mark|" + on + "|" + size;
        Object hit = cache.get(key);
        if (hit instanceof Icon) return (Icon) hit;
        Bitmap bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(bmp);
        Paint p = new Paint();
        p.setColor(0xFFFFFFFF);
        // The cells ranked by dither order: the first `on` of them are lit.
        Integer[] order = new Integer[CELLS.length];
        for (int i = 0; i < order.length; i++) order[i] = i;
        java.util.Arrays.sort(order, (a, b) -> ORDER[CELLS[a][1]][CELLS[a][0]] - ORDER[CELLS[b][1]][CELLS[b][0]]);
        boolean[] lights = new boolean[CELLS.length];
        for (int i = 0; i < on; i++) lights[order[i]] = true;
        for (int i = 0; i < CELLS.length; i++) {
            p.setAlpha(lights[i] ? 255 : 72);
            int x = cell + CELLS[i][0] * cell;
            int y = cell + CELLS[i][1] * cell;
            cv.drawRect(x, y, x + cell, y + cell, p);
        }
        Icon icon = Icon.createWithBitmap(bmp);
        cache.put(key, icon);
        return icon;
    }
}
