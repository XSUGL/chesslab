import { useEffect, useRef, useState } from "react";
import { Settings as Gear } from "lucide-react";
import { BOARD_THEMES, updateSettings, useSettings, type BoardTheme } from "../lib/settings";

export function SettingsMenu() {
  const s = useSettings();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  const toggle = (key: "sound" | "coords" | "animations", label: string) => (
    <label className="check">
      <input type="checkbox" checked={s[key]} onChange={(e) => updateSettings({ [key]: e.target.checked })} />
      {label}
    </label>
  );

  return (
    <div className="settings" ref={ref}>
      <button className={"icon-btn" + (open ? " on" : "")} onClick={() => setOpen((o) => !o)} title="Настройки" aria-label="Настройки">
        <Gear size={20} />
      </button>
      {open && (
        <div className="settings-pop">
          <div className="lbl">Доска</div>
          <div className="themes">
            {(Object.keys(BOARD_THEMES) as BoardTheme[]).map((k) => (
              <button
                key={k}
                className={"theme" + (s.theme === k ? " active" : "")}
                onClick={() => updateSettings({ theme: k })}
                title={BOARD_THEMES[k].name}
              >
                <span style={{ background: BOARD_THEMES[k].light }} />
                <span style={{ background: BOARD_THEMES[k].dark }} />
                <span style={{ background: BOARD_THEMES[k].dark }} />
                <span style={{ background: BOARD_THEMES[k].light }} />
              </button>
            ))}
          </div>
          {toggle("sound", "Звуки ходов")}
          {toggle("coords", "Координаты на доске")}
          {toggle("animations", "Анимация фигур")}
        </div>
      )}
    </div>
  );
}
