import { Canvas, Circle, Group, Path } from "@shopify/react-native-skia";
import { DOWN, LEFT, RIGHT, UP, type Dir } from "@koi/engine";
import { useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, type GestureResponderEvent, type TextProps } from "react-native";
import { color, font } from "./theme";

/** Text grows with the system's text size, but only as far as the layout can hold. */
export function Words({ style, ...props }: TextProps) {
  return <Text maxFontSizeMultiplier={1.3} style={[styles.words, style]} {...props} />;
}

export function Button({ label, onPress, disabled, main, selected }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  main?: boolean;
  selected?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [styles.button, main && styles.main, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <Words style={[styles.label, main && styles.mainLabel]}>{label}</Words>
    </Pressable>
  );
}

export function Card({ width, tight, children }: { width: number; tight: boolean; children: ReactNode }) {
  return (
    <View style={[styles.card, { width }]}>
      <View style={[styles.cardInside, tight && styles.tight]}>{children}</View>
    </View>
  );
}

const LIFE = 34;
export function Lives({ count }: { count: number }) {
  const shown = Math.min(count, 5);
  return (
    <View accessible accessibilityLabel={`${count} ${count === 1 ? "life" : "lives"} left`} style={styles.lives}>
      <Canvas style={{ width: LIFE * shown, height: LIFE }}>
        {Array.from({ length: shown }, (_, i) => (
          <Group key={i} transform={[{ translateX: LIFE * (i + 0.5) }, { translateY: LIFE / 2 }, { rotate: 0.66 }, { scale: 1.05 }, { translateX: -16 }, { translateY: -16 }]}>
            <Path path={BODY} color="#fff8ea" />
            <Path path={BODY} color={color.ink} style="stroke" strokeWidth={1.5} strokeJoin="round" />
            <Circle cx={16} cy={9} r={3.2} color={color.koi} />
            <Path path="M11.7 17c3-2 6-1 8.700 1.5L18.5 23c-3 0-6-2-6.8-6z" color={color.koi} />
          </Group>
        ))}
      </Canvas>
    </View>
  );
}
const BODY = "M16 3c5 3 6 9 4.5 15-.8 3-2 5-2.5 6.5L23 29l-7-1.5L9 29l5-4.500C13.5 23 12.3 21 11.5 18 10 12 11 6 16 3z";

interface PadProps {
  keySize: number;
  width: number;
  muted: boolean;
  paused: boolean;
  onSteer: (dir: Dir) => void;
  onMute: () => void;
  onPause: () => void;
}

const GAP = 8;
const KEYS = [
  [null, { label: "Up", dir: UP, turn: 0 }, null],
  [{ label: "Left", dir: LEFT, turn: -90 }, { label: "Down", dir: DOWN, turn: 180 }, { label: "Right", dir: RIGHT, turn: 90 }],
];

/**
 * Laid out like arrow keys, with Sound and Pause in the free corners. An arrow
 * steers as soon as it is touched, and again when the finger slides to another.
 */
export function Pad({ keySize, width, muted, paused, onSteer, onMute, onPause }: PadProps) {
  const [held, setHeld] = useState<Dir | null>(null);
  const touch = useRef<{ id: number; left: number; top: number; dir: Dir } | null>(null);
  const keyWidth = (width - 2 * GAP) / 3;

  const press = (id: number, left: number, top: number, dir: Dir) => {
    touch.current = { id, left, top, dir };
    setHeld(dir);
    onSteer(dir);
  };
  // The events stop here, so that the garden doesn't read them as swipes too.
  const start = (event: GestureResponderEvent, row: number, column: number, dir: Dir) => {
    event.stopPropagation();
    const t = event.nativeEvent;
    press(t.identifier, t.pageX - t.locationX - column * (keyWidth + GAP), t.pageY - t.locationY - row * (keySize + GAP), dir);
  };
  const move = (event: GestureResponderEvent) => {
    event.stopPropagation();
    const t = event.nativeEvent;
    const was = touch.current;
    if (!was || was.id !== t.identifier) return;
    const key = KEYS[Math.floor((t.pageY - was.top) / (keySize + GAP))]?.[Math.floor((t.pageX - was.left) / (keyWidth + GAP))];
    if (key && key.dir !== was.dir) press(was.id, was.left, was.top, key.dir);
  };
  const end = (event: GestureResponderEvent) => {
    event.stopPropagation();
    if (touch.current?.id !== event.nativeEvent.identifier) return;
    touch.current = null;
    setHeld(null);
  };

  const arrow = (row: number, column: number) => {
    const { label, dir, turn } = KEYS[row]![column]!;
    const down = held === dir && !paused;
    return (
      <View
        accessible
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ disabled: paused }}
        onAccessibilityTap={() => { if (!paused) onSteer(dir); }}
        onTouchStart={(event) => { if (!paused) start(event, row, column, dir); }}
        onTouchMove={move}
        onTouchEnd={end}
        onTouchCancel={end}
        style={[styles.key, styles.arrow, { height: keySize }, down && styles.keyDown, paused && styles.disabled]}
      >
        <View pointerEvents="none" style={[styles.triangle, { transform: [{ rotate: `${turn}deg` }] }, down && styles.triangleDown]} />
      </View>
    );
  };
  return (
    <View style={[styles.pad, { width }]}>
      <View style={styles.padRow}>
        <PadButton label={muted ? "Sound off" : "Sound on"} height={keySize} onPress={onMute} />
        {arrow(0, 1)}
        <PadButton label={paused ? "Resume" : "Pause"} height={keySize} onPress={onPause} />
      </View>
      <View style={styles.padRow}>
        {arrow(1, 0)}
        {arrow(1, 1)}
        {arrow(1, 2)}
      </View>
    </View>
  );
}

function PadButton({ label, height, onPress }: { label: string; height: number; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.key, { height }, pressed && styles.pressed]}>
      <Words numberOfLines={1} style={styles.label}>{label}</Words>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  words: { color: color.ink, fontFamily: font.body, fontSize: 16, lineHeight: 23 },
  button: {
    minHeight: 44,
    paddingHorizontal: 15,
    justifyContent: "center",
    borderWidth: 2,
    borderColor: color.ink,
    borderRadius: 22,
    backgroundColor: color.stone,
  },
  main: { backgroundColor: color.ink, paddingHorizontal: 24 },
  pressed: { transform: [{ translateY: 1 }], opacity: 0.8 },
  disabled: { opacity: 0.5 },
  label: { fontFamily: font.bold },
  mainLabel: { color: color.stone },
  card: { borderWidth: 3, borderColor: color.ink, borderRadius: 22, backgroundColor: color.stone, padding: 5 },
  cardInside: { backgroundColor: color.sand, borderRadius: 14, padding: 17, gap: 16, alignItems: "flex-start" },
  tight: { gap: 9, padding: 11 },
  lives: { height: LIFE },
  pad: { gap: GAP },
  padRow: { flexDirection: "row", gap: GAP },
  key: { flex: 1, alignItems: "center", justifyContent: "center", borderRadius: 16 },
  arrow: { borderWidth: 2, borderColor: color.ink, backgroundColor: color.stone },
  keyDown: { backgroundColor: color.ink },
  triangle: {
    borderLeftWidth: 13,
    borderRightWidth: 13,
    borderBottomWidth: 20,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderBottomColor: color.ink,
  },
  triangleDown: { borderBottomColor: color.stone },
});
