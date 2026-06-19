#!/usr/bin/env bash
set -u

APP_URL="http://127.0.0.1:5200"
PROFILE_DIR="/home/mint/.mozilla/aix-smarthome-kiosk"
LOG_FILE="/home/mint/SmartHome/kiosk.log"
LOCK_FILE="/tmp/aix-smarthome-kiosk.lock"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  exit 0
fi

log() {
  printf '%s %s\n' "$(date -Is)" "$*" >> "$LOG_FILE"
}

prepare_display() {
  export DISPLAY="${DISPLAY:-:0}"
  export XAUTHORITY="${XAUTHORITY:-/home/mint/.Xauthority}"

  xset s off >/dev/null 2>&1 || true
  xset s noblank >/dev/null 2>&1 || true
  xset -dpms >/dev/null 2>&1 || true
  xrandr --output eDP --brightness 1.0 >/dev/null 2>&1 || true
  xrandr --output eDP-1 --brightness 1.0 >/dev/null 2>&1 || true
  xrandr --output HDMI-A-0 --brightness 1.0 >/dev/null 2>&1 || true

  gsettings set org.cinnamon.desktop.session idle-delay 0 >/dev/null 2>&1 || true
  gsettings set org.gnome.desktop.session idle-delay 0 >/dev/null 2>&1 || true
  gsettings set org.cinnamon.desktop.screensaver idle-activation-enabled false >/dev/null 2>&1 || true
  gsettings set org.cinnamon.desktop.screensaver lock-enabled false >/dev/null 2>&1 || true
  gsettings set org.gnome.desktop.screensaver lock-enabled false >/dev/null 2>&1 || true
  gsettings set org.cinnamon.settings-daemon.plugins.power idle-dim-ac false >/dev/null 2>&1 || true
  gsettings set org.cinnamon.settings-daemon.plugins.power sleep-inactive-ac-type 'nothing' >/dev/null 2>&1 || true
  gsettings set org.cinnamon.settings-daemon.plugins.power sleep-inactive-battery-type 'nothing' >/dev/null 2>&1 || true
  gsettings set org.cinnamon.settings-daemon.plugins.power sleep-display-ac 0 >/dev/null 2>&1 || true
  gsettings set org.cinnamon.settings-daemon.plugins.power sleep-display-battery 0 >/dev/null 2>&1 || true
  gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type 'nothing' >/dev/null 2>&1 || true
  gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-battery-type 'nothing' >/dev/null 2>&1 || true
  gsettings set org.gnome.settings-daemon.plugins.power sleep-display-ac 0 >/dev/null 2>&1 || true
  gsettings set org.gnome.settings-daemon.plugins.power sleep-display-battery 0 >/dev/null 2>&1 || true
}

prepare_network() {
  nmcli radio wifi on >/dev/null 2>&1 || true
  nmcli connection up 'AixBox-2-Hotspot' >/dev/null 2>&1 || true
  nmcli connection up 'Auto EcoConstruct Gast' >/dev/null 2>&1 || true
}

prepare_firefox_profile() {
  mkdir -p "$PROFILE_DIR"
  cat > "$PROFILE_DIR/user.js" <<'PREFS'
user_pref("browser.sessionstore.resume_from_crash", false);
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.tabs.warnOnClose", false);
user_pref("browser.startup.page", 0);
user_pref("browser.startup.homepage", "about:blank");
user_pref("dom.w3c_touch_events.enabled", 1);
user_pref("ui.dragThresholdX", 20);
user_pref("ui.dragThresholdY", 20);
PREFS
}

wait_for_app() {
  for _ in $(seq 1 90); do
    if curl -fsS "$APP_URL/api/health" >/dev/null 2>&1 || curl -fsS "$APP_URL" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

start_cursor_hider() {
  pgrep -u mint -x unclutter-xfixes >/dev/null 2>&1 || \
    nohup unclutter-xfixes --timeout 1 --ignore-scrolling --start-hidden >/dev/null 2>&1 &
}

main_loop() {
  prepare_firefox_profile
  start_cursor_hider

  while true; do
    prepare_display
    prepare_network

    if wait_for_app; then
      log "Starting Firefox kiosk at $APP_URL"
      pkill -u mint -x firefox >/dev/null 2>&1 || true
      firefox --no-remote --profile "$PROFILE_DIR" --kiosk --new-window "$APP_URL" >> "$LOG_FILE" 2>&1
      log "Firefox exited; restarting in 3 seconds"
      sleep 3
    else
      log "SmartHome app did not become ready; retrying in 10 seconds"
      sleep 10
    fi
  done
}

main_loop
