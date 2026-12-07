package io.github.leonxlnx.sable.mobile;

import android.app.Notification;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.widget.RemoteViews;
import androidx.core.app.NotificationCompat;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * One chat's live card while its agent works, drawn from the page's card (mobile/src/lib/note-live.ts
 * `liveCard`): the chat's name and agent, one line (what it does now by kind of step, then the rest of
 * the live set: "Editing 3 files · 2 more chats"), the turn's clock, the open checkpoint's steps, a
 * segment per checkpoint closed, and Open and Stop. It stands at the chat's own notification id, so the
 * chat's next news (done, waiting) takes its place: the same notification becomes the result (Notes.post).
 * Its pictures are Sable's own, drawn as bitmaps by LiveArt (the field's cells in the agent's colour).
 *
 * - Android 16: a ProgressStyle notification that asks to be promoted as a Live Update (no RemoteViews,
 *   not colorized, not a summary, a channel above MIN: the platform's rules). The large icon is the
 *   chat's tile (the agent's mark over the field's band); the bar's segments are the agent's colour,
 *   one per checkpoint closed and the open one after them, dimmed, with a cluster of cells as the
 *   tracker; before the first closes the bar moves by itself (indeterminate). The status bar chip is the
 *   small icon and a word of what works now (`chip`, setShortCriticalText), or the turn's clock (the
 *   chronometer counts up from when the work began, so it ticks without a redraw from the app).
 * - Android 14 and 15 (and older): the same facts in Sable's own layout inside the system's frame
 *   (DecoratedCustomViewStyle): expanded, the chat's tile, the name and the line, the strip of
 *   checkpoints (cells of the field filling as checkpoints close), the checkpoint and its own clock.
 *   Text takes the system's notification styles, so it reads on a light and a dark shade alike.
 * - HyperOS with focus notifications allowed (`focus`): the card carries Xiaomi's template too, so the
 *   chat's island shows its tile, its name and what works now. The service's summary never does.
 *
 * The small icon is Sable's mark with one cell lit per step in dither order (the app's working mark,
 * one frame per step, never an animation), the whole mark once the turn has ended.
 */
final class LiveCards {
    static final String EXTRA_LIVE = "sable.live";
    static final String EXTRA_SESSION = "sable.session";
    static final String GROUP = "sable.live";
    static final String ACTION_STOP_ASK = "io.github.leonxlnx.sable.mobile.LIVE_STOP_ASK";
    static final String ACTION_STOP = "io.github.leonxlnx.sable.mobile.LIVE_STOP";
    static final String ACTION_STOP_KEEP = "io.github.leonxlnx.sable.mobile.LIVE_STOP_KEEP";
    static final String ACTION_DISMISSED = "io.github.leonxlnx.sable.mobile.LIVE_DISMISSED";
    /** A card not refreshed for this long goes by itself (a process that died leaves no "Working" behind). */
    static final long TTL_MS = 10 * 60_000L;
    private static final int SEGMENTS = 10;

    private LiveCards() {}

    static boolean night(Context c) {
        return (c.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    /** The ink of marks and the meter on this shade: ivory on a dark one, ink on a light one. */
    static int inkOn(Context c) {
        return night(c) ? Notes.IVORY : 0xFF141417;
    }

    /** Sable's mark, `lit` of its 14 cells at full strength in dither order, the rest faint (14: the whole mark). */
    static Icon mark(Context c, int lit) {
        return LiveArt.mark(c, lit);
    }

    /**
     * How many cells the icon lights for a turn of `steps` steps: one more per step, round again after
     * the whole mark; the whole mark while no step is known (a chat the phone has not opened).
     */
    static int litFor(int steps) {
        return steps <= 0 ? 14 : 1 + Math.floorMod(steps - 1, 14);
    }

    static int agentIcon(String agent) {
        if ("claude".equals(agent)) return R.drawable.ic_agent_claude;
        if ("codex".equals(agent)) return R.drawable.ic_agent_codex;
        if ("opencode".equals(agent)) return R.drawable.ic_agent_opencode;
        return R.drawable.ic_agent_demo;
    }

    /** Codex and OpenCode wear the ink of the text; Claude Code and the Demo their own colour. */
    static boolean agentInked(String agent) {
        return "codex".equals(agent) || "opencode".equals(agent);
    }

    static Icon agentMark(Context c, String agent) {
        Icon i = Icon.createWithResource(c, agentIcon(agent));
        if (agentInked(agent)) i.setTint(inkOn(c));
        return i;
    }

    /**
     * The width the expanded layout gives the strip: the shade's width less the card's margins, and from
     * Android 12 the column the system keeps for the icon (measured on 15: the content runs from 68dp to
     * 32dp before the edge). The strip is shown 1:1, so a guess too wide would be cut at its end.
     */
    static int meterWidth(Context c) {
        DisplayMetrics m = c.getResources().getDisplayMetrics();
        int shade = Math.min(m.widthPixels, Math.round(560 * m.density));
        return Math.max(80, shade - Math.round((Build.VERSION.SDK_INT >= 31 ? 104 : 64) * m.density));
    }

    static PendingIntent broadcast(Context c, String action, String sessionId, int code) {
        Intent i = new Intent(c, NoteActionReceiver.class);
        i.setAction(action);
        i.setData(new Uri.Builder().scheme("sable").authority("live").appendPath(sessionId).appendPath(action).build());
        i.putExtra("sessionId", sessionId);
        return PendingIntent.getBroadcast(c, code, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** The card for one chat. `asking`: Stop was pressed and waits for its confirmation. */
    static Notification build(Context c, JSONObject card, int noteId, boolean asking, boolean stopping) {
        String sid = card.optString("id", "");
        String title = Notes.cut(card.optString("title", "Chat"), 80);
        String line = Notes.cut(card.optString("line", "Working"), 120);
        String meta = Notes.cut(card.optString("meta", ""), 80);
        String others = Notes.cut(card.optString("others", ""), 80);
        String agent = card.optString("agent", "");
        long since = card.optLong("since", System.currentTimeMillis());
        long at = card.optLong("at", 0);
        int steps = card.optInt("steps", 0);
        int done = Math.max(0, Math.min(SEGMENTS, card.optInt("done", 0)));
        boolean canStop = false;
        JSONArray keys = card.optJSONArray("keys");
        for (int i = 0; keys != null && i < keys.length(); i++) if ("stop".equals(keys.optString(i))) canStop = true;
        if (stopping) line = "Stopping";
        else if (asking) line = "Stop this turn?";
        PendingIntent tap = Notes.open(c, Notes.chatUri(sid, "turn"), noteId);
        PendingIntent gone = broadcast(c, ACTION_DISMISSED, sid, noteId ^ 0x5a5a);
        List<Notification.Action> actions = new ArrayList<>();
        List<NotificationCompat.Action> compat = new ArrayList<>();
        if (asking && canStop && !stopping) {
            PendingIntent now = broadcast(c, ACTION_STOP, sid, noteId ^ 0x2b2b);
            PendingIntent keep = broadcast(c, ACTION_STOP_KEEP, sid, noteId ^ 0x3c3c);
            actions.add(new Notification.Action.Builder(null, "Stop now", now).setAuthenticationRequired(true).build());
            actions.add(new Notification.Action.Builder(null, "Keep going", keep).build());
            compat.add(new NotificationCompat.Action.Builder(0, "Stop now", now).setAuthenticationRequired(true).build());
            compat.add(new NotificationCompat.Action.Builder(0, "Keep going", keep).build());
        } else {
            actions.add(new Notification.Action.Builder(null, "Open", tap).build());
            compat.add(new NotificationCompat.Action.Builder(0, "Open", tap).build());
            if (canStop && !stopping) {
                PendingIntent ask = broadcast(c, ACTION_STOP_ASK, sid, noteId ^ 0x1a1a);
                actions.add(new Notification.Action.Builder(null, "Stop", ask).build());
                compat.add(new NotificationCompat.Action.Builder(0, "Stop", ask).build());
            }
        }
        // One line: what it does, then the rest of the live set ("2 jobs running · 2 more chats"); the
        // header beside the app's name says the checkpoint. Asking or stopping, the line says that alone.
        String said = asking || stopping ? line : joined(line, others);
        String chip = stopping ? "Stopping" : Notes.cut(card.optString("chip", ""), 12);
        Icon small = mark(c, litFor(steps));
        Notification n = Build.VERSION.SDK_INT >= 36
            ? promoted(c, card, title, said, meta, chip, since, done, agent, small, tap, gone, actions)
            : custom(c, title, line, said, meta, since, at, done, agent, small, tap, gone, compat, sid);
        focus(c, n, title, chip.isEmpty() ? line : chip, said, agent);
        return n;
    }

    /** "2 jobs running · 2 more chats": a line and what follows it, or the line alone. */
    static String joined(String line, String rest) {
        return rest == null || rest.isEmpty() ? line : line + " · " + rest;
    }

    /** The bar's colour: the agent's own (Codex and OpenCode in the shade's ink). */
    static int barColor(Context c, String agent) {
        return agentInked(agent) ? inkOn(c) : LiveArt.agentColor(agent);
    }

    /** The public version: only the chat's name and that it works (the lock screen of a person who hides details). */
    private static Notification hidden(Context c, String title, long since) {
        return new NotificationCompat.Builder(c, Notes.CH_WORKING)
            .setSmallIcon(R.drawable.ic_stat_sable)
            .setColor(Notes.IVORY)
            .setContentTitle(title)
            .setContentText("Working")
            .setWhen(since)
            .setUsesChronometer(true)
            .setShowWhen(true)
            .build();
    }

    private static Notification promoted(Context c, JSONObject card, String title, String said, String meta, String chip, long since, int done, String agent, Icon small,
                                         PendingIntent tap, PendingIntent gone, List<Notification.Action> actions) {
        // One segment per checkpoint closed and the open one after them, all in the agent's colour: the
        // closed ones in full, the open one dimmed by the style (styled by progress); the tracker, a
        // cluster of the field's cells, stands where the turn is. Before a checkpoint closes the bar
        // moves by itself (indeterminate), in the same colour.
        int tone = barColor(c, agent);
        Notification.ProgressStyle style = new Notification.ProgressStyle().setStyledByProgress(true);
        if (done == 0) {
            style.setProgressIndeterminate(true);
            style.addProgressSegment(new Notification.ProgressStyle.Segment(100).setColor(tone));
        } else {
            for (int i = 0; i <= done; i++) style.addProgressSegment(new Notification.ProgressStyle.Segment(100).setColor(tone));
            style.setProgress(done * 100);
            style.setProgressTrackerIcon(LiveArt.tracker(c, agent));
        }
        Notification.Builder b = new Notification.Builder(c, Notes.CH_WORKING)
            .setSmallIcon(small)
            .setLargeIcon(LiveArt.largeIcon(c, agent))
            .setColor(Notes.IVORY)
            .setContentTitle(title)
            .setContentText(said)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setWhen(since)
            .setUsesChronometer(true)
            .setShowWhen(true)
            .setCategory(Notification.CATEGORY_PROGRESS)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(hidden(c, title, since))
            .setGroup(GROUP)
            .setTimeoutAfter(TTL_MS)
            .setContentIntent(tap)
            .setDeleteIntent(gone)
            .setStyle(style);
        // The status bar chip: the mark and what works now in a word; without one, the turn's clock.
        if (!chip.isEmpty()) b.setShortCriticalText(chip);
        if (!meta.isEmpty()) b.setSubText(meta);
        for (Notification.Action a : actions) b.addAction(a);
        Bundle ex = new Bundle();
        // Notification.EXTRA_REQUEST_PROMOTED_ONGOING (public from Android 16 QPR2; read by 16 as well).
        ex.putBoolean("android.requestPromotedOngoing", true);
        ex.putBoolean(EXTRA_LIVE, true);
        ex.putString(EXTRA_SESSION, card.optString("id", ""));
        b.addExtras(ex);
        return b.build();
    }

    private static Notification custom(Context c, String title, String line, String said, String meta, long since, long at, int done, String agent, Icon small,
                                       PendingIntent tap, PendingIntent gone, List<NotificationCompat.Action> actions, String sid) {
        String pkg = c.getPackageName();
        RemoteViews small1 = new RemoteViews(pkg, R.layout.notif_live);
        small1.setImageViewIcon(R.id.live_agent, agentMark(c, agent));
        small1.setTextViewText(R.id.live_title, title);
        small1.setTextViewText(R.id.live_line, said);

        RemoteViews big = new RemoteViews(pkg, R.layout.notif_live_big);
        big.setImageViewIcon(R.id.live_agent, LiveArt.tile(c, agent, 40));
        big.setTextViewText(R.id.live_title, title);
        big.setTextViewText(R.id.live_line, said);
        big.setImageViewBitmap(R.id.live_meter, LiveArt.strip(c, agent, done, meterWidth(c)));
        big.setTextViewText(R.id.live_meta, meta.isEmpty() ? "Working" : meta);
        // The checkpoint's own clock (the header's counts the whole turn).
        long from = at > 0 ? at : since;
        big.setChronometer(R.id.live_clock, SystemClock.elapsedRealtime() - Math.max(0, System.currentTimeMillis() - from), null, true);

        NotificationCompat.Builder b = new NotificationCompat.Builder(c, Notes.CH_WORKING)
            .setSmallIcon(androidx.core.graphics.drawable.IconCompat.createFromIcon(c, small))
            .setColor(Notes.IVORY)
            .setContentTitle(title)
            // What a collapsed group lists under its summary: the line alone (each card there says the rest of the live set again otherwise).
            .setContentText(line)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setWhen(since)
            .setUsesChronometer(true)
            .setShowWhen(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(hidden(c, title, since))
            .setGroup(GROUP)
            .setTimeoutAfter(TTL_MS)
            .setContentIntent(tap)
            .setDeleteIntent(gone)
            .setStyle(new NotificationCompat.DecoratedCustomViewStyle())
            .setCustomContentView(small1)
            .setCustomBigContentView(big);
        for (NotificationCompat.Action a : actions) b.addAction(a);
        b.getExtras().putBoolean(EXTRA_LIVE, true);
        b.getExtras().putString(EXTRA_SESSION, sid);
        return b.build();
    }

    /** The picture the focus template names (the chat's tile, in `miui.focus.pics`). */
    static final String FOCUS_PIC = "miui.focus.pic_tile";
    /** Whether HyperOS shows this app's focus notifications, asked once per service start (a provider call). */
    private static Boolean focus;

    static void askFocusAgain() {
        focus = null;
    }

    /**
     * Xiaomi's focus template (dev.mi.com/xiaomihyperos, Super Island's development guide:
     * `miui.focus.param`, `param_v2`) on a chat's own card, where HyperOS says it shows this app's
     * focus notifications: then the card is the chat's island, with the chat's tile as its picture, the
     * chat's name and what works now beside it, and the card's line in its expanded state. Nothing
     * else asks to be an island (2.46: the service's summary carried the template with the bare title
     * "Sable" and no text, an island with nothing in it beside each chat's own).
     */
    static void focus(Context c, Notification n, String title, String state, String said, String agent) {
        if (!focusAllowed(c)) return;
        try {
            String param = focusParam(title, state, said);
            if (param == null) return;
            Bundle pics = new Bundle();
            pics.putParcelable(FOCUS_PIC, LiveArt.largeIcon(c, agent));
            n.extras.putString("miui.focus.param", param);
            n.extras.putBundle("miui.focus.pics", pics);
        } catch (Exception ignored) {
            // a template that cannot be written: the plain notification
        }
    }

    /** The template's text: every field the island shows is filled; null when it would pass the 3072 bytes Xiaomi allows. */
    static String focusParam(String title, String state, String said) throws Exception {
        String t = Notes.cut(title, 40);
        String s = Notes.cut(state, 40);
        JSONObject pic = new JSONObject().put("type", 1).put("pic", FOCUS_PIC);
        JSONObject island = new JSONObject()
            .put("islandProperty", 1)
            .put("bigIslandArea", new JSONObject()
                .put("imageTextInfoLeft", new JSONObject().put("type", 1).put("picInfo", pic)
                    .put("textInfo", new JSONObject().put("title", t).put("content", s))))
            .put("smallIslandArea", new JSONObject().put("picInfo", pic));
        JSONObject v2 = new JSONObject()
            .put("protocol", 1)
            .put("business", "sable_working")
            .put("updatable", true)
            .put("islandFirstFloat", false)
            .put("enableFloat", false)
            .put("ticker", t + " · " + s)
            .put("aodTitle", t)
            .put("param_island", island)
            .put("baseInfo", new JSONObject().put("type", 2).put("title", t).put("content", Notes.cut(said, 80)));
        String param = new JSONObject().put("param_v2", v2).toString();
        return param.getBytes("UTF-8").length > 3072 ? null : param;
    }

    /**
     * Only where HyperOS says it shows focus notifications from this app (the setting
     * `notification_focus_protocol`, then `canShowFocus` for the package): that permission comes from
     * Xiaomi's review of an app listed in its store or the person's own switch, so most phones never
     * see the template.
     */
    static boolean focusAllowed(Context c) {
        if (focus == null) focus = readFocus(c);
        return focus;
    }

    private static boolean readFocus(Context c) {
        if (!"xiaomi".equalsIgnoreCase(Build.MANUFACTURER)) return false;
        try {
            if (android.provider.Settings.System.getInt(c.getContentResolver(), "notification_focus_protocol", 0) < 1) return false;
            Bundle extras = new Bundle();
            extras.putString("package", c.getPackageName());
            Bundle r = c.getContentResolver().call(Uri.parse("content://miui.statusbar.notification.public"), "canShowFocus", null, extras);
            return r != null && r.getBoolean("canShowFocus", false);
        } catch (Exception e) {
            return false;
        }
    }
}
