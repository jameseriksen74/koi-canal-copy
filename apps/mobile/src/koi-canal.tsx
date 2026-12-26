import { DOWN, LEFT, RIGHT, RecordedGame, TICKS_PER_SECOND, UP, type Dir } from "@koi/engine";
import { DelaGothicOne_400Regular } from "@expo-google-fonts/dela-gothic-one/400Regular";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { SkiaPictureView, useFont, type ISkiaViewApi } from "@shopify/react-native-skia";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo, Alert, AppState, Linking, PixelRatio, Pressable, ScrollView, StyleSheet, TextInput, View,
  useWindowDimensions,
  type GestureResponderEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SERVER, ServerError, reportScore, requestRun, saveScore, topScores, type Score } from "./api";
import { layoutFor } from "./layout";
import { Scene, TEXT_SIZE } from "./scene";
import { Sound } from "./sound";
import { color, font } from "./theme";
import { Button, Card, Lives, Pad, Words } from "./ui";

declare const global: { SkiaViewApi: ISkiaViewApi };

type Screen = "title" | "starting" | "playing" | "paused" | "over";
interface Hud { score: number; lives: number; level: number; ready: boolean }

const STEP = 1000 / TICKS_PER_SECOND;
const SWIPE = 16;
/** How long the list ignores touches after a game, as thumbs may still be on the pad. */
const SETTLE = 1000;
const START_HUD: Hud = { score: 0, lives: 3, level: 1, ready: true };

const store = {
  get: (key: string) => AsyncStorage.getItem(`koi-canal.${key}`).catch(() => null),
  set: (key: string, value: string) => void AsyncStorage.setItem(`koi-canal.${key}`, value).catch(() => {}),
};

export function KoiCanal() {
  const [scene] = useState(() => new Scene());
  const [sound] = useState(() => new Sound());
  const game = useRef(new RecordedGame(1));
  const runId = useRef<string | null>(null);
  const screenRef = useRef<Screen>("title");
  const endedAt = useRef(-SETTLE);

  const [screen, setScreenState] = useState<Screen>("title");
  const [hud, setHud] = useState<Hud>(START_HUD);
  const [best, setBest] = useState(0);
  const [muted, setMuted] = useState(false);
  const [name, setName] = useState("");
  const [scores, setScores] = useState<Score[] | null>(null);
  const [hidden, setHidden] = useState<number[]>([]);
  const [scoresFailed, setScoresFailed] = useState(false);
  const [saving, setSaving] = useState<"no" | "busy" | "done">("no");
  const [saveError, setSaveError] = useState("");
  const [mine, setMine] = useState<{ id: number; rank: number } | null>(null);

  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const layout = layoutFor(window.width - insets.left - insets.right, window.height - insets.top - insets.bottom);
  const boardHeight = (layout.board * 22) / 21;
  scene.resize(layout.board, PixelRatio.get());
  scene.font = useFont(DelaGothicOne_400Regular, TEXT_SIZE);
  const canvas = useRef<SkiaPictureView>(null);

  const setScreen = useCallback((next: Screen) => {
    screenRef.current = next;
    setScreenState(next);
  }, []);

  const loadScores = useCallback(() => {
    setScoresFailed(false);
    topScores().then(setScores, () => setScoresFailed(true));
  }, []);

  useEffect(() => {
    sound.load();
    loadScores();
    void store.get("best").then((v) => setBest(Number(v) || 0));
    void store.get("name").then((v) => setName(v ?? ""));
    void store.get("hidden").then((v) => setHidden(v ? v.split(",").map(Number) : []));
    void store.get("muted").then((v) => {
      sound.muted = v === "1";
      setMuted(sound.muted);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then((on) => { scene.calm = on; });
    const calm = AccessibilityInfo.addEventListener("reduceMotionChanged", (on) => { scene.calm = on; });
    return () => {
      calm.remove();
      sound.unload();
    };
  }, [loadScores, scene, sound]);

  const start = async () => {
    if (screenRef.current === "starting" || screenRef.current === "playing") return;
    setScreen("starting");
    const run = await requestRun();
    runId.current = run.runId;
    game.current = new RecordedGame(run.seed);
    setHud(START_HUD);
    setSaving("no");
    setSaveError("");
    setMine(null);
    // The app may have gone to the background while the server answered.
    setScreen(AppState.currentState === "active" ? "playing" : "paused");
  };

  const togglePause = () => {
    if (screenRef.current === "playing") setScreen("paused");
    else if (screenRef.current === "paused") setScreen("playing");
  };

  const toggleMute = () => {
    sound.muted = !sound.muted;
    store.set("muted", sound.muted ? "1" : "0");
    setMuted(sound.muted);
  };

  // Calls, notifications pulled down and the app switcher all pause the game.
  useEffect(() => {
    const change = AppState.addEventListener("change", (state) => {
      if (state !== "active" && screenRef.current === "playing") setScreen("paused");
    });
    return () => change.remove();
  }, [setScreen]);

  // The game loop
  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    let owed = 0;
    let shown = "";
    let still = "";
    const loop = () => {
      frame = requestAnimationFrame(loop);
      const now = performance.now();
      const g = game.current;
      // After a long gap (the app was away), carry on from where the game was.
      const elapsed = Math.min(now - last, 100);
      last = now;
      if (screenRef.current === "playing") {
        owed += elapsed;
        while (owed >= STEP && g.phase !== "over") {
          owed -= STEP;
          scene.remember(g);
          g.step();
          for (const event of g.events) {
            sound.play(event);
            scene.react(event, g, now);
          }
        }
        const next: Hud = { score: g.score, lives: g.lives, level: g.level, ready: g.phase === "ready" };
        const key = JSON.stringify(next);
        if (key !== shown) {
          shown = key;
          setHud(next);
        }
        if (g.phase === "over") {
          owed = 0;
          endedAt.current = now;
          setScreen("over");
          setBest((old) => {
            const top = Math.max(old, g.score);
            store.set("best", String(top));
            return top;
          });
        }
      }
      const view = canvas.current;
      if (!view) return;
      // A paused game is drawn once for each view and size, then left alone.
      const paused = screenRef.current === "paused" ? `${view.nativeId}:${scene.size}` : "";
      if (paused && paused === still) return;
      still = paused;
      // The view keeps its own reference, so ours is let go at once. Left to the
      // garbage collector, a picture for every frame fills the phone's memory.
      const picture = scene.draw(g, Math.min(1, owed / STEP), now);
      global.SkiaViewApi.setJsiProperty(view.nativeId, "picture", picture);
      picture.dispose();
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [scene, setScreen, sound]);

  // Swipes anywhere on the screen, buttons included
  const from = useRef<{ id: number; x: number; y: number } | null>(null);
  const touchStart = ({ nativeEvent: t }: GestureResponderEvent) => {
    from.current = { id: t.identifier, x: t.pageX, y: t.pageY };
  };
  // A quick flick may only show how far it went when the finger lifts.
  const swipe = ({ nativeEvent: t }: GestureResponderEvent) => {
    const f = from.current;
    if (!f || t.identifier !== f.id || screenRef.current !== "playing") return;
    const dx = t.pageX - f.x;
    const dy = t.pageY - f.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE) return;
    const dir: Dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? RIGHT : LEFT) : dy > 0 ? DOWN : UP;
    game.current.steer(dir);
    // Start again from here, so one long drag can steer through several turns.
    from.current = { id: f.id, x: t.pageX, y: t.pageY };
  };

  const save = async () => {
    if (saving !== "no" || !runId.current) return;
    if (!name.trim()) return setSaveError("Enter a name.");
    setSaving("busy");
    setSaveError("");
    store.set("name", name.trim());
    try {
      const saved = await saveScore(runId.current, name, game.current.inputs);
      setScores(saved.scores);
      setScoresFailed(false);
      setMine({ id: saved.id, rank: saved.rank });
      setSaving("done");
    } catch (error) {
      setSaving("no");
      setSaveError((error instanceof ServerError && error.message) || "The score could not be saved. Try again.");
    }
  };

  // A reported name disappears here at once, whether or not the server agrees.
  const report = (s: Score) => {
    if (performance.now() - endedAt.current < SETTLE) return;
    const send = async () => {
      const next = [...hidden, s.id];
      setHidden(next);
      store.set("hidden", next.join(","));
      try {
        await reportScore(s.id);
      } catch {
        Alert.alert("The report was not sent", "The score is hidden on this device. To have it checked, write to us from the Support page.");
      }
    };
    Alert.alert(`Report “${s.name}”?`, "This score will be hidden on this device, and we will check the name.", [
      { text: "Cancel", style: "cancel" },
      { text: "Report and hide", style: "destructive", onPress: () => void send() },
    ]);
  };

  const listed = scores?.map((s, i) => ({ ...s, place: i + 1 })).filter((s) => !hidden.includes(s.id));
  const active = screen === "playing" || screen === "paused";
  const stacked = layout.shape === "stacked";
  const wide = layout.shape === "wide";
  const cardWidth = Math.min(384, layout.board - 32);

  const masthead = (
    <View style={[styles.masthead, !stacked && styles.mastheadBeside, wide && styles.mastheadWide]}>
      <View style={[styles.row, !stacked && styles.rowBeside]}>
        <Words accessibilityRole="header" style={[styles.title, layout.shape === "sideways" && styles.titleSideways, wide && styles.titleWide]}>Koi Canal</Words>
        <Lives count={hud.lives} />
      </View>
      <View style={[styles.tally, wide && styles.tallyWide]}>
        <Tally name="Score" value={hud.score} big={wide} />
        <Tally name="Best" value={Math.max(best, hud.score)} />
        <Tally name="Pond" value={hud.level} />
      </View>
    </View>
  );

  const board = (
    <View style={{ width: layout.board, height: boardHeight }}>
      <SkiaPictureView ref={canvas} style={StyleSheet.absoluteFill} accessibilityLabel="The garden canals, seen from above" />
      <View style={styles.over} pointerEvents="box-none">
        {screen === "playing" && hud.ready && (
          <View style={[styles.sign, { top: boardHeight * 0.477 - 18 }]} pointerEvents="none">
            <Words style={styles.signText}>Pond {hud.level}</Words>
          </View>
        )}
        {(screen === "title" || screen === "starting") && (
          <Card width={cardWidth} tight={!stacked && !wide}>
            <Words>Eat every grain of rice. Don’t let the turtles catch you. A lotus sends them into their shells, so you can knock them home for points.</Words>
            <Button main label={screen === "starting" ? "Filling the pond" : "Start swimming"} onPress={start} disabled={screen === "starting"} />
            <Words style={styles.hint}>Swipe anywhere, or use the arrows</Words>
          </Card>
        )}
        {screen === "paused" && (
          <Card width={cardWidth} tight={!stacked && !wide}>
            <Words style={styles.cardTitle}>Paused</Words>
            <Button main label="Resume" onPress={togglePause} />
          </Card>
        )}
        {screen === "over" && (
          <Card width={cardWidth} tight={!stacked && !wide}>
            <Words style={styles.cardTitle}>{count(hud.score)} points</Words>
            {saving === "done" && mine ? (
              <Words>Saved. You are number {count(mine.rank)} on the list.</Words>
            ) : runId.current ? (
              <View style={styles.form}>
                <Words style={styles.strong}>Your name</Words>
                <View style={styles.field}>
                  <TextInput
                    accessibilityLabel="Your name"
                    autoComplete="nickname"
                    autoCorrect={false}
                    maxFontSizeMultiplier={1.3}
                    maxLength={12}
                    onChangeText={setName}
                    onSubmitEditing={save}
                    returnKeyType="done"
                    style={styles.input}
                    value={name}
                  />
                  <Button label={saving === "busy" ? "Saving" : "Save score"} onPress={save} disabled={saving === "busy"} />
                </View>
                {saveError !== "" && <Words accessibilityRole="alert" style={styles.error}>{saveError}</Words>}
              </View>
            ) : (
              <Words>The score server could not be reached when this game started, so it can’t go on the list.</Words>
            )}
            <Button main label="Swim again" onPress={start} />
          </Card>
        )}
      </View>
    </View>
  );

  const pad = (
    <Pad
      keySize={layout.key}
      muted={muted}
      onMute={toggleMute}
      onPause={togglePause}
      onSteer={(dir) => game.current.steer(dir)}
      paused={screen === "paused"}
      width={stacked ? Math.min(420, layout.board - 32) : layout.side}
    />
  );

  const list = (
    <View style={stacked ? { width: layout.board, paddingHorizontal: 16 } : undefined}>
      <View style={styles.listHead}>
        <Words accessibilityRole="header" style={styles.listTitle}>Top scores</Words>
        <Button label={muted ? "Sound off" : "Sound on"} onPress={toggleMute} selected={muted} />
      </View>
      {listed?.length ? (
        <>
          {listed.map((s) => (
            <Pressable
              key={s.id}
              accessibilityHint="Reports this name"
              accessibilityLabel={`${s.place}. ${s.name}, ${count(s.score)} points`}
              accessibilityRole="button"
              onPress={() => report(s)}
              style={({ pressed }) => [styles.line, pressed && styles.pressed]}
            >
              <Words style={styles.place}>{s.place}</Words>
              <Words numberOfLines={1} style={[styles.who, s.id === mine?.id && styles.mine]}>{s.name}</Words>
              <Words style={[styles.strong, s.id === mine?.id && styles.mine]}>{count(s.score)}</Words>
            </Pressable>
          ))}
          <Words style={[styles.hint, styles.below]}>Tap a score to report its name.</Words>
        </>
      ) : scoresFailed ? (
        <View style={styles.failed}>
          <Words>The list could not be loaded.</Words>
          <Button label="Try again" onPress={loadScores} />
        </View>
      ) : (
        <Words>{scores ? "No scores yet. The first one is yours to set." : "Loading the list"}</Words>
      )}
      <View style={styles.links}>
        <PageLink label="Privacy" page="privacy" />
        <PageLink label="Support" page="support" />
      </View>
    </View>
  );

  const edges = { paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right };
  return (
    <View style={styles.garden} onTouchStart={touchStart} onTouchMove={swipe} onTouchEnd={swipe}>
      {stacked ? (
        <ScrollView
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={[styles.stack, edges]}
          keyboardShouldPersistTaps="handled"
          scrollEnabled={!active}
        >
          <View style={{ width: layout.board }}>{masthead}</View>
          {board}
          {active ? pad : list}
        </ScrollView>
      ) : (
        <ScrollView
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={[styles.beside, edges, { gap: layout.gap }]}
          keyboardShouldPersistTaps="handled"
          scrollEnabled={!active}
        >
          <View style={{ width: layout.side, height: boardHeight }}>
            <ScrollView contentContainerStyle={[styles.sideContent, active && styles.sidePlaying]} scrollEnabled={!active} showsVerticalScrollIndicator={false}>
              {masthead}
              {active ? pad : list}
            </ScrollView>
          </View>
          {board}
        </ScrollView>
      )}
    </View>
  );
}

function PageLink({ label, page }: { label: string; page: string }) {
  return (
    <Pressable accessibilityRole="link" hitSlop={8} onPress={() => void Linking.openURL(`${SERVER}/${page}`)} style={styles.link}>
      <Words style={styles.linkText}>{label}</Words>
    </Pressable>
  );
}

const count = (n: number) => n.toLocaleString("en");

function Tally({ name, value, big }: { name: string; value: number; big?: boolean }) {
  return (
    <View accessible accessibilityLabel={`${name} ${value}`} style={big && styles.wholeRow}>
      <Words style={styles.tallyName}>{name}</Words>
      <Words style={[styles.tallyValue, big && styles.tallyBig]}>{count(value)}</Words>
    </View>
  );
}

const styles = StyleSheet.create({
  garden: { flex: 1, backgroundColor: color.sand },
  stack: { flexGrow: 1, alignItems: "center", gap: 12 },
  beside: { flexGrow: 1, flexDirection: "row", alignItems: "center", justifyContent: "center" },
  sideContent: { gap: 24 },
  sidePlaying: { flexGrow: 1, justifyContent: "space-between" },
  masthead: { gap: 8, paddingHorizontal: 16, paddingTop: 8 },
  mastheadBeside: { paddingHorizontal: 0 },
  mastheadWide: { gap: 20, paddingTop: 16 },
  title: { fontFamily: font.display, fontSize: 24, lineHeight: 30 },
  titleSideways: { fontSize: 28, lineHeight: 34 },
  titleWide: { fontSize: 50, lineHeight: 56 },
  tally: { flexDirection: "row", gap: 28 },
  tallyWide: { flexWrap: "wrap", rowGap: 12 },
  wholeRow: { width: "100%" },
  tallyName: { fontSize: 14, lineHeight: 18, color: color.soft },
  tallyValue: { fontFamily: font.display, fontSize: 21, lineHeight: 26 },
  tallyBig: { fontSize: 40, lineHeight: 48 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  rowBeside: { flexDirection: "column", alignItems: "flex-start", gap: 10 },
  over: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center" },
  sign: {
    position: "absolute",
    paddingHorizontal: 16,
    paddingVertical: 4,
    backgroundColor: color.koi,
    borderWidth: 2,
    borderColor: color.ink,
    borderRadius: 8,
  },
  signText: { fontFamily: font.display, fontSize: 17, lineHeight: 24, color: "#fff" },
  cardTitle: { fontFamily: font.display, fontSize: 27, lineHeight: 34 },
  hint: { fontSize: 14, lineHeight: 20, color: color.soft },
  form: { gap: 6, alignSelf: "stretch" },
  field: { flexDirection: "row", gap: 8 },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    paddingHorizontal: 13,
    borderWidth: 2,
    borderColor: color.ink,
    borderRadius: 11,
    backgroundColor: "#fff",
    color: color.ink,
    fontFamily: font.body,
    fontSize: 16,
  },
  strong: { fontFamily: font.bold },
  error: { color: color.mine, fontFamily: font.bold },
  listTitle: { fontFamily: font.display, fontSize: 18, lineHeight: 24 },
  listHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
  line: { flexDirection: "row", gap: 12, paddingVertical: 6, borderBottomWidth: 2, borderBottomColor: color.rake },
  place: { width: 22, color: color.soft, fontVariant: ["tabular-nums"] },
  who: { flex: 1 },
  mine: { color: color.mine, fontFamily: font.bold },
  pressed: { opacity: 0.6 },
  below: { marginTop: 8 },
  links: { flexDirection: "row", gap: 24, marginTop: 4 },
  link: { minHeight: 44, justifyContent: "center" },
  linkText: { fontFamily: font.bold, textDecorationLine: "underline" },
  failed: { gap: 10, alignItems: "flex-start" },
});
