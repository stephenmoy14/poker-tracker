import { useState } from "react";
import type { Avatar, GameState, PlayerId } from "../../engine/types";
import { AVATAR_COLORS, avatarOf, initials, type AvatarColor } from "../../engine/avatar";

// Avatars: a coloured circle with an emoji or the player's initials. No
// photos, so nothing to upload, store or moderate.

/** Mid shades that keep white initials readable in light and dark mode. */
export const AVATAR_HEX: Record<AvatarColor, string> = {
  red: "#d0433f",
  orange: "#dd6b20",
  amber: "#b7860b",
  lime: "#5f8f1c",
  green: "#2e8b57",
  teal: "#11857c",
  sky: "#2584c4",
  blue: "#3b5fd4",
  violet: "#7a4bd1",
  pink: "#cc4689",
  brown: "#8a5a3c",
  slate: "#5b6670",
};

/** Faces, animals and table things. The first row reads as "icons". */
const EMOJI = [
  "♠️", "♥️", "♦️", "♣️", "🃏", "🎲", "👑", "💎",
  "🍀", "🔥", "⚡", "🚀", "🎯", "🍕", "☕", "🍺",
  "😎", "🤠", "🥸", "🤓", "😈", "👻", "🤖", "👽",
  "🦊", "🐻", "🐼", "🐯", "🦁", "🐸", "🐙", "🦈",
  "🦄", "🐲", "🐢", "🦉", "🐧", "🐝", "🦖", "🐒",
];

const hex = (color: string) => AVATAR_HEX[color as AvatarColor] ?? AVATAR_HEX.slate;

export function AvatarIcon({ avatar, name, size = 28 }: { avatar: Avatar; name: string; size?: number }) {
  const text = avatar.emoji ?? initials(name);
  return (
    <span
      className={`avatar ${avatar.emoji ? "is-emoji" : ""}`}
      style={{
        background: hex(avatar.color),
        width: size,
        height: size,
        fontSize: Math.round(size * (avatar.emoji ? 0.56 : text.length > 1 ? 0.38 : 0.46)),
      }}
      aria-hidden="true"
    >
      {text}
    </span>
  );
}

/** A player's avatar by id; renders nothing for an unknown id. */
export function PlayerAvatar({ state, id, size }: { state: GameState; id: PlayerId; size?: number }) {
  const p = state.players[id];
  if (!p) return null;
  return <AvatarIcon avatar={avatarOf(p)} name={p.name} size={size} />;
}

/** Avatar and name side by side, for inline use in sentences and lists. */
export function PlayerTag({ state, id, size = 20 }: { state: GameState; id: PlayerId; size?: number }) {
  return (
    <span className="player-tag">
      <PlayerAvatar state={state} id={id} size={size} />
      <span>{state.players[id]?.name ?? id}</span>
    </span>
  );
}

export function AvatarPicker({ name, value, onChange }: { name: string; value: Avatar; onChange: (a: Avatar) => void }) {
  return (
    <div className="avatar-picker">
      <div className="avatar-preview">
        <AvatarIcon avatar={value} name={name} size={52} />
        <strong>{name.trim() || "New player"}</strong>
      </div>
      <div className="swatches" role="group" aria-label="Colour">
        {AVATAR_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            className="swatch"
            style={{ background: AVATAR_HEX[c] }}
            aria-label={c}
            aria-pressed={value.color === c}
            onClick={() => onChange({ ...value, color: c })}
          />
        ))}
      </div>
      <div className="emoji-grid" role="group" aria-label="Icon">
        <button
          type="button"
          className="emoji-cell initials-cell"
          aria-label="Initials"
          aria-pressed={!value.emoji}
          onClick={() => onChange({ color: value.color })}
        >
          {initials(name)}
        </button>
        {EMOJI.map((e) => (
          <button
            key={e}
            type="button"
            className="emoji-cell"
            aria-label={e}
            aria-pressed={value.emoji === e}
            onClick={() => onChange({ color: value.color, emoji: e })}
          >
            {e}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Collapsed avatar with a "Change" toggle that opens the picker. For forms. */
export function AvatarField({ name, value, onChange }: { name: string; value: Avatar; onChange: (a: Avatar) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="avatar-field">
      {open ? (
        <AvatarPicker name={name} value={value} onChange={onChange} />
      ) : (
        <div className="avatar-preview">
          <AvatarIcon avatar={value} name={name} size={40} />
          <button type="button" className="link" onClick={() => setOpen(true)}>
            Change look
          </button>
        </div>
      )}
      {open && (
        <button type="button" className="link small-text" onClick={() => setOpen(false)}>
          Done
        </button>
      )}
    </div>
  );
}
